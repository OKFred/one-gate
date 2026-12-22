package main

import (
	"errors"
	"net"
	"strconv"
	"testing"
	"time"

	"github.com/pion/turn/v5"
)

func relayTestClient(t *testing.T, port int, username, credential string) *turn.Client {
	t.Helper()
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	socket, err := net.DialTimeout("tcp4", addr, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = socket.Close() })
	if err := socket.SetDeadline(time.Now().Add(4 * time.Second)); err != nil {
		t.Fatal(err)
	}
	c, err := turn.NewClient(&turn.ClientConfig{
		TURNServerAddr: addr, Conn: turn.NewSTUNConn(socket),
		Username: username, Password: credential, RTO: 10 * time.Millisecond,
		LoggerFactory: relayLogger(),
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	if err := c.Listen(); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestRelayTurnTCPAuthAndTraffic(t *testing.T) {
	port, user, credential, stop, err := startRelay()
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	idle, err := net.DialTimeout("tcp4", addr, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer idle.Close()
	_, user2, credential2, stop2, err := startRelay()
	if err != nil {
		t.Fatal(err)
	}
	stop2()
	if user == user2 || credential == credential2 {
		t.Fatal("credentials reused")
	}
	for _, invalid := range [][2]string{{user, credential2}, {user2, credential}} {
		if _, err := relayTestClient(t, port, invalid[0], invalid[1]).Allocate(); err == nil {
			t.Fatal("unexpected allocation for invalid credentials")
		}
	}
	a := relayTestClient(t, port, user, credential)
	b := relayTestClient(t, port, user, credential)
	from, err := a.Allocate()
	if err != nil {
		t.Fatal(err)
	}
	to, err := b.Allocate()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := relayTestClient(t, port, user, credential).Allocate(); err == nil {
		t.Fatal("third allocation accepted")
	}
	if err := b.CreatePermission(from.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	if err := a.CreatePermission(to.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	if _, err := from.WriteTo([]byte("preview"), to.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	readRelayPacket(t, to, from.LocalAddr())
	if _, err := to.WriteTo([]byte("preview"), from.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	readRelayPacket(t, from, to.LocalAddr())
	stop()
	if err := idle.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var deadlineErr net.Error
	if _, err := idle.Read(make([]byte, 1)); err == nil || (errors.As(err, &deadlineErr) && deadlineErr.Timeout()) {
		t.Fatal("idle connection survived stop")
	}
	if conn, err := net.DialTimeout("tcp4", addr, time.Second); err == nil {
		_ = conn.Close()
		t.Fatal("listener survived stop")
	}
}

func readRelayPacket(t *testing.T, p net.PacketConn, want net.Addr) {
	t.Helper()
	if err := p.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var buf [64]byte
	n, src, err := p.ReadFrom(buf[:])
	if err != nil {
		t.Fatal(err)
	}
	if string(buf[:n]) != "preview" || src.String() != want.String() {
		t.Fatal("unexpected packet")
	}
}

func TestRelayOnlyForwardsItsOwnLivePair(t *testing.T) {
	r := &localRelay{username: "demo", expires: time.Now().Add(time.Second * 10), ports: make(map[int]*relayPacket)}
	cfg := turn.AllocateListenerConfig{Network: "udp4", UserID: "demo", Realm: relayRealm}
	for _, change := range []func(*turn.AllocateListenerConfig){
		func(c *turn.AllocateListenerConfig) { c.RequestedPort = 4040 },
		func(c *turn.AllocateListenerConfig) { c.Network = "udp6" },
		func(c *turn.AllocateListenerConfig) { c.UserID = "another" },
		func(c *turn.AllocateListenerConfig) { c.Realm = "another" },
	} {
		invalid := cfg
		change(&invalid)
		if _, _, err := r.AllocatePacketConn(invalid); !errors.Is(err, errRelayDenied) {
			t.Fatal("unexpected allocation")
		}
	}
	if _, _, err := r.AllocateListener(cfg); !errors.Is(err, errRelayDenied) {
		t.Fatal("TCP listener enabled")
	}
	if _, err := r.AllocateConn(turn.AllocateConnConfig{}); !errors.Is(err, errRelayDenied) {
		t.Fatal("TCP dialing enabled")
	}
	a, aa, err := r.AllocatePacketConn(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	b, bb, err := r.AllocatePacketConn(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	other, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	for _, peer := range []net.Addr{aa, other.LocalAddr(), &net.UDPAddr{IP: net.IPv4(192, 0, 2, 1), Port: bb.(*net.UDPAddr).Port}} {
		if _, err := a.WriteTo([]byte("blocked"), peer); !errors.Is(err, errRelayDenied) {
			t.Fatal("unexpected remote or unrelated destination")
		}
	}
	if _, err := other.WriteTo([]byte("unrelated"), bb); err != nil {
		t.Fatal(err)
	}
	if _, err := a.WriteTo([]byte("preview"), bb); err != nil {
		t.Fatal(err)
	}
	readRelayPacket(t, b, aa)
	if err := b.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := a.WriteTo([]byte("stale"), bb); !errors.Is(err, errRelayDenied) {
		t.Fatal("closed port accepted")
	}
	r.expires = time.Now()
	if _, _, err := r.AllocatePacketConn(cfg); !errors.Is(err, errRelayDenied) {
		t.Fatal("expired relay allocated a port")
	}
}
