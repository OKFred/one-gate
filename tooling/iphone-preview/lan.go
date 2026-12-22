package main

import (
	"crypto/tls"
	"io"
	"log"
	"net"
	"net/http"
	"time"
)

// Only explicitly paired private addresses may use the publisher endpoint.
// The HTTP viewer, its grants and frame channels remain on the PC.
type lanPair struct{ host, peer net.IP }

func privatePair(host, peer string) (*lanPair, error) {
	if host == "" && peer == "" {
		return nil, nil
	}
	h, p := net.ParseIP(host), net.ParseIP(peer)
	if h.To4() == nil || p.To4() == nil || !h.IsPrivate() || !p.IsPrivate() || h.Equal(p) || h.String() != host || p.String() != peer {
		return nil, denied
	}
	return &lanPair{h, p}, nil
}

type sourceListener struct {
	net.Listener
	peer net.IP
}

func (l sourceListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if a, ok := c.RemoteAddr().(*net.TCPAddr); ok && a.IP.Equal(l.peer) {
			return c, nil
		}
		c.Close()
	}
}

func (r *room) servePublisher(l net.Listener, lan *lanPair, cert tls.Certificate) func() {
	handler := r.socket(publish)
	address := l.Addr().String()
	svc := &http.Server{ReadHeaderTimeout: 4 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0), Handler: http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Host != address || q.URL.RequestURI() != "/publish" || q.Method != "GET" {
			http.Error(w, "denied", 403)
			return
		}
		handler.ServeHTTP(w, q)
	})}
	secure := tls.NewListener(sourceListener{l, lan.peer}, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12})
	go func() { _ = svc.Serve(secure); r.close() }()
	return func() { _ = svc.Close() }
}
