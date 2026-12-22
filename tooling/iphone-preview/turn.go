package main

import (
	"crypto/rand"
	"errors"
	"io"
	"net"
	"sync"
	"time"

	"github.com/pion/logging"
	"github.com/pion/turn/v5"
)

const relayRealm = "iphone-preview.local"
const relayLifetime = 90 * time.Second

var errRelayDenied = errors.New("local relay unavailable")

// The two ephemeral UDP allocations are the only destinations of this
// TURN-over-TCP session. No RFC 6062 TCP relay listeners or dial-outs.
type localRelay struct {
	net.Listener
	mu       sync.Mutex
	username string
	expires  time.Time
	closed   bool
	clients  map[*relayClient]struct{}
	ports    map[int]*relayPacket
	lan      *lanPair
}

type relayClient struct {
	net.Conn
	owner *localRelay
}

type relayPacket struct {
	net.PacketConn
	owner *localRelay
	port  int
}

func relayLogger() logging.LoggerFactory {
	return &logging.DefaultLoggerFactory{Writer: io.Discard, DefaultLogLevel: logging.LogLevelDisabled}
}

func startRelay() (port int, username, credential string, stop func(), err error) {
	return startRestrictedRelay(nil)
}

func startRestrictedRelay(lan *lanPair) (port int, username, credential string, stop func(), err error) {
	host := "127.0.0.1"
	if lan != nil {
		host = lan.host.String()
	}
	listener, err := net.Listen("tcp4", host+":0")
	if err != nil {
		return 0, "", "", nil, err
	}
	username, credential = rand.Text(), rand.Text()
	relay := &localRelay{
		Listener: listener, username: username, expires: time.Now().Add(relayLifetime), lan: lan,
		clients: make(map[*relayClient]struct{}), ports: make(map[int]*relayPacket),
	}
	key := turn.GenerateAuthKey(username, relayRealm, credential)
	srv, err := turn.NewServer(turn.ServerConfig{
		Realm:              relayRealm,
		LoggerFactory:      relayLogger(),
		AllocationLifetime: relayLifetime,
		AuthHandler: func(req *turn.RequestAttributes) (string, []byte, bool) {
			if req.Username != username || req.Realm != relayRealm || !relay.client(req.SrcAddr) || !time.Now().Before(relay.expires) {
				return "", nil, false
			}
			return username, key, true
		},
		ListenerConfigs: []turn.ListenerConfig{{
			Listener:              relay,
			RelayAddressGenerator: relay,
			PermissionHandler: func(client net.Addr, peer net.IP) bool {
				return relay.client(client) && peer.Equal(net.IPv4(127, 0, 0, 1))
			},
		}},
	})
	if err != nil {
		_ = relay.Close()
		return 0, "", "", nil, err
	}
	closeServer := sync.OnceFunc(func() { _ = srv.Close() })
	timer := time.AfterFunc(time.Until(relay.expires), closeServer)
	stop = func() {
		timer.Stop()
		closeServer()
	}
	return listener.Addr().(*net.TCPAddr).Port, username, credential, stop, nil
}

func (r *localRelay) client(addr net.Addr) bool {
	client, ok := addr.(*net.TCPAddr)
	if r.lan != nil {
		return ok && (client.IP.Equal(r.lan.host) || client.IP.Equal(r.lan.peer))
	}
	return ok && client.IP.Equal(net.IPv4(127, 0, 0, 1))
}

func (r *localRelay) Accept() (net.Conn, error) {
	for {
		socket, err := r.Listener.Accept()
		if err != nil {
			return nil, err
		}
		r.mu.Lock()
		if !r.closed && len(r.clients) < 8 && r.client(socket.RemoteAddr()) && socket.SetDeadline(r.expires) == nil {
			c := &relayClient{socket, r}
			r.clients[c] = struct{}{}
			r.mu.Unlock()
			return c, nil
		}
		r.mu.Unlock()
		_ = socket.Close()
	}
}

func (c *relayClient) Close() error {
	c.owner.mu.Lock()
	delete(c.owner.clients, c)
	c.owner.mu.Unlock()
	return c.Conn.Close()
}

// Pion closes its listener, but already accepted connections must be
// closed too, including clients still waiting to authenticate.
func (r *localRelay) Close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.closed = true
	for c := range r.clients {
		_ = c.Conn.Close()
	}
	for _, p := range r.ports {
		_ = p.PacketConn.Close()
	}
	clear(r.clients)
	clear(r.ports)
	return r.Listener.Close()
}

func (r *localRelay) Validate() error {
	if r.username == "" || !r.client(r.Listener.Addr()) {
		return errRelayDenied
	}
	return nil
}

func (r *localRelay) AllocateListener(turn.AllocateListenerConfig) (net.Listener, net.Addr, error) {
	return nil, nil, errRelayDenied
}

func (r *localRelay) AllocateConn(turn.AllocateConnConfig) (net.Conn, error) {
	return nil, errRelayDenied
}

func (r *localRelay) AllocatePacketConn(cfg turn.AllocateListenerConfig) (net.PacketConn, net.Addr, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || len(r.ports) >= 2 || !time.Now().Before(r.expires) ||
		cfg.Network != "udp4" || cfg.RequestedPort != 0 || cfg.UserID != r.username || cfg.Realm != relayRealm {
		return nil, nil, errRelayDenied
	}
	socket, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		return nil, nil, err
	}
	if err := socket.SetDeadline(r.expires); err != nil {
		_ = socket.Close()
		return nil, nil, err
	}
	addr := socket.LocalAddr().(*net.UDPAddr)
	p := &relayPacket{socket, r, addr.Port}
	r.ports[p.port] = p
	return p, addr, nil
}

// TURN permissions are IP-only. Also enforce the live port pair on both
// paths, including ChannelData and packets arriving directly via UDP.
// The caller holds owner.mu to prevent port recycling during a write.
func (p *relayPacket) permits(addr net.Addr) bool {
	peer, ok := addr.(*net.UDPAddr)
	r := p.owner
	return ok && peer.Zone == "" && peer.IP.Equal(net.IPv4(127, 0, 0, 1)) &&
		peer.Port != p.port && r.ports[p.port] == p && r.ports[peer.Port] != nil &&
		!r.closed && time.Now().Before(r.expires)
}

func (p *relayPacket) WriteTo(data []byte, peer net.Addr) (int, error) {
	p.owner.mu.Lock()
	defer p.owner.mu.Unlock()
	if !p.permits(peer) {
		return 0, errRelayDenied
	}
	return p.PacketConn.WriteTo(data, peer)
}

func (p *relayPacket) ReadFrom(data []byte) (int, net.Addr, error) {
	for {
		n, peer, err := p.PacketConn.ReadFrom(data)
		if err != nil {
			return 0, nil, err
		}
		p.owner.mu.Lock()
		allowed := p.permits(peer)
		p.owner.mu.Unlock()
		if allowed {
			return n, peer, nil
		}
	}
}

func (p *relayPacket) Close() error {
	p.owner.mu.Lock()
	defer p.owner.mu.Unlock()
	if p.owner.ports[p.port] == p {
		delete(p.owner.ports, p.port)
	}
	return p.PacketConn.Close()
}
