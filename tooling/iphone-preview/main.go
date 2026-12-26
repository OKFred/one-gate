// Command iphone-preview is a one-room WSS gateway. The viewer stays on loopback.
// No device address, task dispatch, file browser or shared application session.
package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/websocket"
)

type role int

const (
	view role = iota
	publish
)

type signal struct {
	Type string `json:"type"`
	SDP  string `json:"sdp,omitempty"`
}
type server struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username"`
	Credential string   `json:"credential"`
}
type ready struct {
	Type  string   `json:"type"`
	Relay bool     `json:"relay"`
	Ice   []server `json:"iceServers"`
}
type message struct {
	who  role
	data signal
}
type room struct {
	mu              sync.Mutex
	origin          string
	publisherOrigin string
	expires         time.Time
	tickets         [2]string
	policy          ready
	join            chan member
	in              chan message
	ctx             context.Context
	close           context.CancelFunc
}
type member struct {
	who  role
	conn *websocket.Conn
}

func token() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func newRoom(origin string) *room {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	return &room{origin: origin, expires: time.Now().Add(60 * time.Second), tickets: [2]string{token(), token()},
		policy: ready{"ready", false, []server{}}, join: make(chan member), in: make(chan message), ctx: ctx, close: cancel}
}

var denied = errors.New("session unavailable")

func (r *room) accept(who role, protocols []string, origin string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	expected := r.origin
	if who == publish && r.publisherOrigin != "" {
		expected = r.publisherOrigin
	}
	if r.ctx.Err() != nil || !time.Now().Before(r.expires) || origin != expected || len(protocols) != 1 || r.tickets[who] == "" || protocols[0] != "ticket."+r.tickets[who] {
		return denied
	}
	r.tickets[who] = ""
	return nil
}

func (r *room) socket(who role) websocket.Server {
	return websocket.Server{
		Handshake: func(c *websocket.Config, req *http.Request) error {
			if req.URL.RawQuery != "" || req.Method != http.MethodGet {
				return denied
			}
			return r.accept(who, c.Protocol, req.Header.Get("Origin"))
		},
		Handler: func(c *websocket.Conn) {
			defer r.close()
			c.MaxPayloadBytes = 64 << 10
			select {
			case r.join <- member{who, c}:
			case <-r.ctx.Done():
				return
			}
			for {
				var text string
				if err := websocket.Message.Receive(c, &text); err != nil {
					return
				}
				data, err := parse(who, text)
				if err != nil {
					return
				}
				select {
				case r.in <- message{who, data}:
				case <-r.ctx.Done():
					return
				}
				if data.Type == "ended" {
					<-r.ctx.Done()
					return
				}
			}
		}}
}

func parse(who role, text string) (signal, error) {
	d := json.NewDecoder(bytes.NewBufferString(text))
	d.DisallowUnknownFields()
	var s signal
	if len(text) > 64<<10 || d.Decode(&s) != nil || d.Decode(new(any)) != io.EOF {
		return signal{}, denied
	}
	if s.Type == "ended" && s.SDP == "" && who == publish {
		return s, nil
	}
	direction, kind := "recvonly", "offer"
	if who == publish {
		direction, kind = "sendonly", "answer"
	}
	if s.Type != kind || !strings.HasPrefix(s.SDP, "v=0\r\n") || strings.ContainsRune(s.SDP, 0) {
		return signal{}, denied
	}
	media, dirs := 0, 0
	for _, line := range strings.Split(strings.ReplaceAll(s.SDP, "\r\n", "\n"), "\n") {
		if strings.HasPrefix(line, "m=") {
			if !strings.HasPrefix(line, "m=video ") || !strings.Contains(line, " UDP/TLS/RTP/SAVPF ") {
				return signal{}, denied
			}
			media++
		}
		switch line {
		case "a=sendrecv", "a=sendonly", "a=recvonly", "a=inactive":
			if line != "a="+direction || media != 1 {
				return signal{}, denied
			}
			dirs++
		}
	}
	if media != 1 || dirs != 1 {
		return signal{}, denied
	}
	return s, nil
}

func send(c *websocket.Conn, v any) error {
	if err := c.SetWriteDeadline(time.Now().Add(time.Second)); err != nil {
		return err
	}
	return websocket.JSON.Send(c, v)
}

// Serialize all outgoing messages and expire even when a peer stops reading.
func (r *room) run() {
	var peers [2]*websocket.Conn
	defer func() {
		r.close()
		for _, c := range peers {
			if c != nil {
				c.Close()
			}
		}
	}()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var pending *signal
	answered := false
	for {
		select {
		case <-r.ctx.Done():
			return
		case p := <-r.join:
			peers[p.who] = p.conn
			if send(p.conn, r.policy) != nil {
				return
			}
			if p.who == publish && pending != nil && send(p.conn, pending) != nil {
				return
			}
		case m := <-r.in:
			switch m.data.Type {
			case "offer":
				if pending != nil {
					return
				}
				pending = &m.data
				if c := peers[publish]; c != nil && send(c, pending) != nil {
					return
				}
			case "answer":
				if pending == nil || answered || send(peers[view], m.data) != nil {
					return
				}
				answered = true
			case "ended":
				if c := peers[view]; c != nil {
					send(c, signal{Type: "ended"})
				}
				return
			}
		case <-ticker.C:
			for _, c := range peers {
				if c != nil && send(c, signal{Type: "lease"}) != nil {
					return
				}
			}
		}
	}
}

// Only the public certificate and its SPKI pin leave the process.
func certificate(extra ...net.IP) (tls.Certificate, string, string, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, "", "", err
	}
	now := time.Now()
	t := &x509.Certificate{SerialNumber: big.NewInt(now.UnixNano()), NotBefore: now.Add(-time.Minute), NotAfter: now.Add(5 * time.Minute),
		IPAddresses: append([]net.IP{net.IPv4(127, 0, 0, 1)}, extra...), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, t, t, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, "", "", err
	}
	pub, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return tls.Certificate{}, "", "", err
	}
	digest := sha256.Sum256(pub)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})), base64.StdEncoding.EncodeToString(digest[:]), nil
}

func serve() error {
	dir := flag.String("session", "", "new private session directory")
	page := flag.String("page", "", "compiled one-gate media viewer")
	relay := flag.Bool("relay", false, "restrict ICE to the private loopback TURN/TCP relay")
	enableFrames := flag.Bool("frames", false, "enable independent synthetic WebP fallback")
	host := flag.String("lan", "", "private IPv4 to accept a paired publisher, requires -peer and -relay")
	peer := flag.String("peer", "", "private IPv4 of the only permitted publisher")
	flag.Parse()
	lan, err := privatePair(*host, *peer)
	if err != nil || lan != nil && (!*relay || *enableFrames) {
		return denied
	}
	if *dir == "" || *page == "" {
		return errors.New("missing session or page")
	}
	html, err := os.ReadFile(*page)
	if err != nil {
		return err
	}
	if err = os.Mkdir(*dir, 0700); err != nil {
		return err
	}
	var extra []net.IP
	turnHost := "127.0.0.1"
	if lan != nil {
		extra = []net.IP{lan.host}
		turnHost = *host
	}
	cert, ca, pin, err := certificate(extra...)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	address := listener.Addr().String()
	r := newRoom("https://" + address)
	defer r.close()
	var turnPort int
	if *relay {
		port, user, credential, stop, err := startRestrictedRelay(lan)
		if err != nil {
			return err
		}
		defer stop()
		turnPort = port
		url := fmt.Sprintf("turn:%s:%d?transport=tcp", turnHost, port)
		r.policy = ready{"ready", true, []server{{[]string{url}, user, credential}}}
	}
	mux := http.NewServeMux()
	var frames [2]string
	if *enableFrames {
		frames = r.registerFrames(mux)
	}
	var publisher net.Listener
	if lan != nil {
		publisher, err = net.Listen("tcp4", *host+":0")
		if err != nil {
			return err
		}
		defer publisher.Close()
		r.publisherOrigin = "https://" + publisher.Addr().String()
	}
	for id, name := range []string{"view", "publish"} {
		cfg := map[string]any{"port": listener.Addr().(*net.TCPAddr).Port, "ticket": r.tickets[id], "caPem": ca}
		if frames[id] != "" {
			cfg["frameTicket"] = frames[id]
		}
		if id == 0 {
			cfg["pin"] = pin
			cfg["turnPort"] = turnPort
		} else if lan != nil {
			cfg["host"] = *host
			cfg["port"] = publisher.Addr().(*net.TCPAddr).Port
		}
		data, err := json.Marshal(cfg)
		if err != nil {
			return err
		}
		path := filepath.Join(*dir, name+".json")
		if err = os.WriteFile(path, data, 0600); err != nil {
			return err
		}
		defer os.Remove(path)
	}
	mux.Handle("/view", r.socket(view))
	if lan == nil {
		mux.Handle("/publish", r.socket(publish))
	} else {
		defer r.servePublisher(publisher, lan, cert)()
	}
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, req *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), display-capture=()")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src data: blob:; media-src blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; connect-src wss://"+address)
		w.Write(html)
	})
	svc := http.Server{ReadHeaderTimeout: 4 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Host != address {
			http.Error(w, "denied", 403)
			return
		}
		mux.ServeHTTP(w, q)
	})}
	go r.run()
	go func() { <-r.ctx.Done(); svc.Close() }()
	fmt.Println("loopback preview ready")
	err = svc.Serve(tls.NewListener(listener, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}))
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func main() {
	if err := serve(); err != nil {
		fmt.Fprintln(os.Stderr, "preview unavailable:", err)
		os.Exit(1)
	}
}
