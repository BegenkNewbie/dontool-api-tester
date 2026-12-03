package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHealthCheckAndApiRequest(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"service":"api-space-go"}`))
			return
		}
		if r.URL.Path == "/api/v1/workspaces" && r.Header.Get("Authorization") == "Bearer tok" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"workspaces":[]}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer ts.Close()

	app := NewApp()
	health := app.HealthCheck(ts.URL)
	if !health.OK || health.Status != 200 || health.Service != "api-space-go" {
		t.Fatalf("unexpected health: %+v", health)
	}

	apiRes := app.ApiRequest(ApiRequestPayload{
		Host:    ts.URL,
		Path:    "/api/v1/workspaces",
		Method:  "GET",
		Headers: map[string]string{"Authorization": "Bearer tok"},
	})
	if apiRes.Status != 200 || apiRes.Body != `{"workspaces":[]}` {
		t.Fatalf("unexpected apiRes: %+v", apiRes)
	}
}
