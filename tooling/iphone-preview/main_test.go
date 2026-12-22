package main

import (
	"encoding/json"
	"testing"
	"time"
)

func TestBoundGrant(t *testing.T) {
	r := newRoom("https://127.0.0.1:3000")
	defer r.close()
	grant := []string{"ticket." + r.tickets[view]}
	if r.accept(publish, grant, r.origin) == nil || r.accept(view, grant, "https://untrusted.invalid") == nil {
		t.Fatal("wrong role or origin accepted")
	}
	if r.accept(view, grant, r.origin) != nil || r.accept(view, grant, r.origin) == nil {
		t.Fatal("grant must be single use")
	}
	r.expires = time.Now().Add(-time.Second)
	if r.accept(publish, []string{"ticket." + r.tickets[publish]}, r.origin) == nil {
		t.Fatal("expired grant")
	}
}

func TestSingleDirection(t *testing.T) {
	const base = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 106\r\na="
	for _, s := range []struct {
		who       role
		kind, sdp string
		want      bool
	}{
		{view, "offer", base + "recvonly\r\n", true},
		{publish, "answer", base + "sendonly\r\n", true},
		{view, "answer", base + "sendonly\r\n", false},
		{view, "offer", base + "sendrecv\r\n", false},
		{view, "offer", base + "recvonly\r\nm=audio 9 UDP/TLS/RTP/SAVPF 0\r\n", false},
		{view, "offer", base + "recvonly\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n", false},
		{publish, "ended", "", true}, {view, "ended", "", false},
	} {
		b, _ := json.Marshal(signal{s.kind, s.sdp})
		if _, err := parse(s.who, string(b)); (err == nil) != s.want {
			t.Fatalf("role %v signal %v", s.who, s.kind)
		}
	}
	for _, text := range []string{`{"type":"ended","params":{}}`, `{"type":"ended"} {}`, `{"type":"command"}`} {
		if _, err := parse(publish, text); err == nil {
			t.Fatal("unexpected payload accepted")
		}
	}
}
