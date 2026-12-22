package main

import (
	"crypto/x509"
	"net"
	"testing"
)

func TestPrivatePair(t *testing.T) {
	for _, pair := range [][2]string{{"127.0.0.1", "10.0.0.1"}, {"192.168.1.1", ""}, {"0.0.0.0", "10.0.0.1"}, {"10.0.0.1", "10.0.0.1"}, {"10.0.0.1", "2001:db8::12"}, {"10.0.0.1", "192.0.2.1"}} {
		if _, e := privatePair(pair[0], pair[1]); e == nil {
			t.Fatal("unsafe pair")
		}
	}
	lan, err := privatePair("192.168.1.2", "192.168.1.3")
	if err != nil {
		t.Fatal(err)
	}
	r := localRelay{lan: lan}
	for _, ip := range []string{"127.0.0.1", "192.168.1.4", "0.0.0.0"} {
		if r.client(&net.TCPAddr{IP: net.ParseIP(ip)}) {
			t.Fatal("unexpected relay client")
		}
	}
	if !r.client(&net.TCPAddr{IP: lan.host}) || !r.client(&net.TCPAddr{IP: lan.peer}) {
		t.Fatal("expected paired clients")
	}
	c, _, _, err := certificate(lan.host)
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := x509.ParseCertificate(c.Certificate[0])
	if err != nil || leaf.VerifyHostname(lan.host.String()) != nil || leaf.VerifyHostname(lan.peer.String()) == nil {
		t.Fatal("server binding")
	}
	room := newRoom("https://127.0.0.1:4133")
	defer room.close()
	room.publisherOrigin = "https://192.168.1.2:4321"
	ticket := []string{"ticket." + room.tickets[publish]}
	if room.accept(publish, ticket, room.origin) == nil || room.accept(publish, ticket, room.publisherOrigin) != nil {
		t.Fatal("publisher origin not bound")
	}
}
