package httpclient

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestExecuteHeadersAndBinary(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Set-Cookie", "a=1; Path=/")
		w.Header().Add("Set-Cookie", "b=2; Path=/")
		w.Header().Set("Content-Type", "application/pdf")
		_, _ = w.Write([]byte("%PDF-1.7"))
	}))
	defer ts.Close()

	res, err := Execute(context.Background(), Request{
		Method:    "GET",
		URL:       ts.URL,
		TimeoutMs: 5000,
	})
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if res.Status != 200 || res.Encoding != "base64" {
		t.Fatalf("unexpected status=%d encoding=%s", res.Status, res.Encoding)
	}
	decoded, _ := base64.StdEncoding.DecodeString(res.Body)
	if string(decoded) != "%PDF-1.7" {
		t.Fatalf("unexpected decoded body: %q", string(decoded))
	}
	cookies := 0
	for _, h := range res.Headers {
		if h.Key == "set-cookie" {
			cookies++
		}
	}
	if cookies != 2 {
		t.Fatalf("expected 2 set-cookie headers, got %d", cookies)
	}
}

func TestExecuteSelfSignedTLS(t *testing.T) {
	ts := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer ts.Close()

	// Strict TLS should fail against httptest self-signed cert
	if _, err := Execute(context.Background(), Request{
		Method:           "GET",
		URL:              ts.URL,
		TimeoutMs:        5000,
		AllowInsecureTLS: false,
	}); err == nil {
		t.Fatalf("expected TLS verification failure when AllowInsecureTLS is false")
	}

	// Opt-in AllowInsecureTLS should succeed
	res, err := Execute(context.Background(), Request{
		Method:           "GET",
		URL:              ts.URL,
		TimeoutMs:        5000,
		AllowInsecureTLS: true,
	})
	if err != nil {
		t.Fatalf("expected success with AllowInsecureTLS=true, got: %v", err)
	}
	if res.Status != 200 || res.Body != `{"ok":true}` {
		t.Fatalf("unexpected response: %+v", res)
	}
}
