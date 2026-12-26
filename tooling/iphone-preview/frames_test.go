package main

import (
	"bytes"
	"encoding/binary"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"golang.org/x/net/websocket"
)

func TestFrameAccess(t *testing.T) {
	r := newRoom("https://127.0.0.1:10000")
	defer r.close()
	f := &frameRelay{room: r, tickets: [2]string{token(), token()}}
	req := httptest.NewRequest(http.MethodGet, r.origin+"/frames/view", nil)
	req.Header.Set("Origin", r.origin)
	grant := []string{"ticket." + f.tickets[view]}
	signalGrant := []string{"ticket." + r.tickets[view]}
	if f.accept(view, grant, req) == nil || r.accept(view, signalGrant, r.origin) != nil {
		t.Fatal("signaling must be established before frame access")
	}
	if f.accept(view, signalGrant, req) == nil || f.accept(view, []string{"ticket." + f.tickets[publish]}, req) == nil {
		t.Fatal("wrong channel or role accepted")
	}
	req.Header.Set("Origin", "https://untrusted.invalid")
	if f.accept(view, grant, req) == nil {
		t.Fatal("wrong origin")
	}
	req.Header.Set("Origin", r.origin)
	if f.accept(view, grant, req) != nil || f.accept(view, grant, req) == nil {
		t.Fatal("grant must be single use")
	}
	if r.accept(publish, []string{"ticket." + r.tickets[publish]}, r.origin) != nil {
		t.Fatal("publisher")
	}
	r.expires = time.Now().Add(-time.Second)
	if f.accept(publish, []string{"ticket." + f.tickets[publish]}, req) == nil {
		t.Fatal("expired frame grant")
	}
}

// Container fixtures only. The browser integration uses actual encoded WebP.
const sampleVP8 = "VP8 \x0a\x00\x00\x00\x10\x00\x00\x9d\x01\x2a\xe0\x01\x56\x03"

func envelope(chunks string) []byte {
	b := []byte("RIFF....WEBP" + chunks)
	binary.LittleEndian.PutUint32(b[4:], uint32(len(b)-8))
	return b
}

func TestFrameEnvelope(t *testing.T) {
	const color = "VP8X\x0a\x00\x00\x00\x20\x00\x00\x00\xdf\x01\x00\x55\x03\x00ICCP\x02\x00\x00\x00ok"
	if b, err := staticWebP(envelope(color + sampleVP8)); err != nil || !bytes.Equal(b, envelope(sampleVP8)) {
		t.Fatal("expected one simple WebP")
	}
	for _, b := range [][]byte{
		nil, make([]byte, maxFrame+1), envelope(sampleVP8 + sampleVP8), envelope(sampleVP8[:16]),
		envelope("ANIM" + sampleVP8[4:]), envelope("EXIF" + sampleVP8[4:]),
		envelope("VP8 \xff\xff\xff\xff" + sampleVP8[8:]), envelope(sampleVP8[:16] + "\x00\x00"),
	} {
		if _, err := staticWebP(b); err == nil {
			t.Fatal("unexpected frame accepted")
		}
	}
}

func TestFrameRelay(t *testing.T) {
	for _, mode := range []string{"ack", "queue", "text", "wrong-ack", "oversize"} {
		t.Run(mode, func(t *testing.T) {
			mux := http.NewServeMux()
			s := httptest.NewTLSServer(mux)
			defer s.Close()
			r := newRoom(s.URL)
			defer r.close()
			tickets := r.registerFrames(mux)
			dial := func(who role, path string) *websocket.Conn {
				t.Helper()
				if r.accept(who, []string{"ticket." + r.tickets[who]}, r.origin) != nil {
					t.Fatal("signaling grant")
				}
				cfg, err := websocket.NewConfig("wss"+s.URL[5:]+"/frames/"+path, s.URL)
				if err != nil {
					t.Fatal(err)
				}
				cfg.Protocol = []string{"ticket." + tickets[who]}
				cfg.TlsConfig = s.Client().Transport.(*http.Transport).TLSClientConfig
				c, err := websocket.DialConfig(cfg)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { c.Close() })
				c.SetDeadline(time.Now().Add(3 * time.Second))
				return c
			}
			source := dial(publish, "publish")
			viewer := dial(view, "view")
			var data []byte
			ack := []byte{1}
			if frameCodec.Receive(source, &data) != nil || !bytes.Equal(data, ack) {
				t.Fatal("missing first grant")
			}
			frame := envelope(sampleVP8)
			if websocket.Message.Send(source, frame) != nil || frameCodec.Receive(viewer, &data) != nil || !bytes.Equal(data, frame) {
				t.Fatal("frame was not forwarded")
			}
			switch mode {
			case "ack":
				if websocket.Message.Send(viewer, ack) != nil || frameCodec.Receive(source, &data) != nil || !bytes.Equal(data, ack) {
					t.Fatal("missing next grant")
				}
				r.close()
				if frameCodec.Receive(viewer, &data) == nil || frameCodec.Receive(source, &data) == nil {
					t.Fatal("frame channel survived lease termination")
				}
			case "queue":
				websocket.Message.Send(source, frame)
			case "text":
				websocket.Message.Send(viewer, "\x01")
			case "wrong-ack":
				websocket.Message.Send(viewer, []byte{2})
			case "oversize":
				websocket.Message.Send(source, make([]byte, maxFrame+1))
			}
			select {
			case <-r.ctx.Done():
			case <-time.After(2 * time.Second):
				t.Fatal("room still active")
			}
		})
	}
}
