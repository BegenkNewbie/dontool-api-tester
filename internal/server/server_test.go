package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"

	"api-space-go/internal/config"
	"api-space-go/internal/db"
	"api-space-go/internal/email"
	"api-space-go/internal/server"
	"api-space-go/web"
)

var otpExtractRegex = regexp.MustCompile(`>(\d{6})<`)

type testHarness struct {
	ts         *httptest.Server
	mu         sync.Mutex
	sentEmails []email.Message
	cleanup    func()
}

func newHarness(t *testing.T) *testHarness {
	t.Helper()
	conn, err := db.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	distFS, err := web.DistFS()
	if err != nil {
		t.Fatalf("dist fs: %v", err)
	}

	cfg := &config.Config{
		Host:                "127.0.0.1",
		Port:                0,
		NodeEnv:             "test",
		DatabasePath:        ":memory:",
		JWTSecret:           "test-jwt-secret-super-long-32-chars-minimum",
		JWTAccessTTLSeconds: 3600,
		RefreshTokenTTLDays: 30,
		AllowedEmailDomains: []string{"dataon.com"},
		EmailAPIURL:         "https://mock-email.internal/send",
		EmailAPIToken:       "test-token",
		EmailAccName:        "dataon1",
		InviteTTLHours:      72,
		AppPublicURL:        "https://api-space.dataon.com",
		TrustProxy:          true,
		AllowedOrigins:      map[string]struct{}{"http://localhost:5182": {}},
	}

	h := &testHarness{}
	srv := server.New(server.Options{
		Config:   cfg,
		DB:       conn,
		StaticFS: distFS,
		SendEmail: func(_ context.Context, msg email.Message) error {
			h.mu.Lock()
			h.sentEmails = append(h.sentEmails, msg)
			h.mu.Unlock()
			return nil
		},
	})
	h.ts = httptest.NewServer(srv)
	h.cleanup = func() {
		h.ts.Close()
		_ = conn.Close()
	}
	t.Cleanup(h.cleanup)
	return h
}

func (h *testHarness) lastEmail() email.Message {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.sentEmails[len(h.sentEmails)-1]
}

func doJSON(t *testing.T, method, url, token, ip string, body any) (*http.Response, map[string]any) {
	t.Helper()
	var rdr *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		rdr = bytes.NewReader(raw)
	} else {
		rdr = bytes.NewReader(nil)
	}
	req, err := http.NewRequest(method, url, rdr)
	if err != nil {
		t.Fatalf("new req: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if ip != "" {
		req.Header.Set("X-Forwarded-For", ip)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("do req: %v", err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp, out
}

func registerUser(t *testing.T, h *testHarness, addr, password, displayName, ip string) (accessToken, refreshToken, userID string, isAdmin bool) {
	t.Helper()
	res, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/request-otp", "", ip, map[string]any{
		"email": addr, "password": password, "displayName": displayName,
	})
	if res.StatusCode != 200 {
		t.Fatalf("request-otp status = %d, want 200", res.StatusCode)
	}
	msg := h.lastEmail()
	m := otpExtractRegex.FindStringSubmatch(msg.Content)
	if len(m) < 2 {
		t.Fatalf("failed extracting OTP from email: %s", msg.Content)
	}
	res2, out2 := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/verify-otp", "", ip, map[string]any{
		"email": addr, "otp": m[1],
	})
	if res2.StatusCode != 201 {
		t.Fatalf("verify-otp status = %d, want 201: %v", res2.StatusCode, out2)
	}
	sess := out2["session"].(map[string]any)
	u := sess["user"].(map[string]any)
	return sess["accessToken"].(string), sess["refreshToken"].(string), u["id"].(string), u["isAdmin"].(bool)
}

func TestHealthAndEmbeddedPWA(t *testing.T) {
	h := newHarness(t)

	for _, p := range []string{"/api/health", "/", "/manifest.webmanifest", "/sw.js"} {
		resp, err := http.Get(h.ts.URL + p)
		if err != nil {
			t.Fatalf("GET %s: %v", p, err)
		}
		resp.Body.Close()
		if resp.StatusCode != 200 {
			t.Fatalf("GET %s status = %d, want 200", p, resp.StatusCode)
		}
		if resp.Header.Get("X-Frame-Options") != "DENY" {
			t.Fatalf("GET %s missing X-Frame-Options: DENY", p)
		}
	}

	res, _ := doJSON(t, http.MethodGet, h.ts.URL+"/api/v1/workspaces", "", "10.0.0.1", nil)
	if res.StatusCode != 401 {
		t.Fatalf("unauth status = %d, want 401", res.StatusCode)
	}
}

func TestAuthOTPPentestAndFirstUserAdmin(t *testing.T) {
	h := newHarness(t)

	// Reject non-company domain
	res, out := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/request-otp", "", "10.0.0.1", map[string]any{
		"email": "outsider@gmail.com", "password": "StrongPassword123!", "displayName": "Out",
	})
	if res.StatusCode != 403 || out["code"] != "EMAIL_DOMAIN_NOT_ALLOWED" {
		t.Fatalf("expected 403 EMAIL_DOMAIN_NOT_ALLOWED, got %d %v", res.StatusCode, out)
	}

	// First user -> admin, second -> non-admin
	_, _, _, isAdmin1 := registerUser(t, h, "admin@dataon.com", "StrongPassword123!", "Admin", "10.0.0.10")
	if !isAdmin1 {
		t.Fatalf("first user must be admin")
	}
	_, _, _, isAdmin2 := registerUser(t, h, "dev@dataon.com", "StrongPassword123!", "Dev", "10.0.0.11")
	if isAdmin2 {
		t.Fatalf("second user must NOT be admin")
	}

	// Cooldown 60s
	r1, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/request-otp", "", "10.0.0.12", map[string]any{
		"email": "third@dataon.com", "password": "StrongPassword123!", "displayName": "Third",
	})
	if r1.StatusCode != 200 {
		t.Fatalf("r1 status = %d", r1.StatusCode)
	}
	r2, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/request-otp", "", "10.0.0.12", map[string]any{
		"email": "third@dataon.com", "password": "StrongPassword123!", "displayName": "Third",
	})
	if r2.StatusCode != 429 || r2.Header.Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After, got %d", r2.StatusCode)
	}

	// 5 wrong OTP attempts locks OTP
	for i := 0; i < 5; i++ {
		bad, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/verify-otp", "", "10.0.0.12", map[string]any{
			"email": "third@dataon.com", "otp": "000000",
		})
		if bad.StatusCode != 400 {
			t.Fatalf("attempt %d status = %d, want 400", i, bad.StatusCode)
		}
	}
	realOTP := otpExtractRegex.FindStringSubmatch(h.lastEmail().Content)[1]
	afterLock, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signup/verify-otp", "", "10.0.0.12", map[string]any{
		"email": "third@dataon.com", "otp": realOTP,
	})
	if afterLock.StatusCode != 400 {
		t.Fatalf("expected locked OTP to return 400, got %d", afterLock.StatusCode)
	}
}

func TestRefreshRotationAndForgotPasswordOTP(t *testing.T) {
	h := newHarness(t)
	_, rt1, _, _ := registerUser(t, h, "alice@dataon.com", "InitialPass123!", "Alice", "10.0.1.1")

	res, out := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/refresh", "", "10.0.1.1", map[string]any{"refreshToken": rt1})
	if res.StatusCode != 200 {
		t.Fatalf("refresh status = %d", res.StatusCode)
	}
	rt2 := out["session"].(map[string]any)["refreshToken"].(string)
	if rt2 == rt1 {
		t.Fatalf("refresh token did not rotate")
	}
	replay, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/refresh", "", "10.0.1.1", map[string]any{"refreshToken": rt1})
	if replay.StatusCode != 401 {
		t.Fatalf("replayed refresh token should be 401, got %d", replay.StatusCode)
	}

	// Forgot password unregistered -> 404
	miss, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/password-reset/request-otp", "", "10.0.1.2", map[string]any{"email": "nobody@dataon.com"})
	if miss.StatusCode != 404 {
		t.Fatalf("unregistered forgot status = %d, want 404", miss.StatusCode)
	}

	// Forgot password OTP -> confirm -> revokes rt2
	reqOTP, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/password-reset/request-otp", "", "10.0.1.2", map[string]any{"email": "alice@dataon.com"})
	if reqOTP.StatusCode != 200 {
		t.Fatalf("reset request status = %d", reqOTP.StatusCode)
	}
	code := otpExtractRegex.FindStringSubmatch(h.lastEmail().Content)[1]
	conf, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/password-reset/confirm", "", "10.0.1.2", map[string]any{
		"email": "alice@dataon.com", "otp": code, "newPassword": "BrandNewPassword99!",
	})
	if conf.StatusCode != 200 {
		t.Fatalf("confirm status = %d", conf.StatusCode)
	}
	revoked, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/refresh", "", "10.0.1.2", map[string]any{"refreshToken": rt2})
	if revoked.StatusCode != 401 {
		t.Fatalf("rt2 should be revoked after password reset, got %d", revoked.StatusCode)
	}
	login, _ := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/auth/signin", "", "10.0.1.2", map[string]any{
		"email": "alice@dataon.com", "password": "BrandNewPassword99!",
	})
	if login.StatusCode != 200 {
		t.Fatalf("signin with new password failed: %d", login.StatusCode)
	}
}

func TestWorkspacesMultiOwnerInvitesSyncAndProxy(t *testing.T) {
	h := newHarness(t)
	adminTok, _, _, _ := registerUser(t, h, "boss@dataon.com", "BossPass12345!", "Boss", "10.0.2.1")
	devTok, _, _, _ := registerUser(t, h, "dev@dataon.com", "DevPass12345!", "Dev", "10.0.2.2")

	// Dev creates shared workspace
	wsRes, wsOut := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/workspaces", devTok, "10.0.2.2", map[string]any{
		"name": "Platform Team", "kind": "shared",
	})
	if wsRes.StatusCode != 201 {
		t.Fatalf("create ws status = %d", wsRes.StatusCode)
	}
	wsID := wsOut["workspace"].(map[string]any)["id"].(string)

	// Admin automatically sees shared workspace as owner
	listRes, listOut := doJSON(t, http.MethodGet, h.ts.URL+"/api/v1/workspaces", adminTok, "10.0.2.1", nil)
	if listRes.StatusCode != 200 {
		t.Fatalf("admin list ws = %d", listRes.StatusCode)
	}
	foundShared := false
	for _, raw := range listOut["workspaces"].([]any) {
		w := raw.(map[string]any)
		if w["id"] == wsID && w["role"] == "owner" {
			foundShared = true
		}
	}
	if !foundShared {
		t.Fatalf("admin did not see shared workspace as owner")
	}

	// Send email invitations (skip existing, hide token on sent)
	invRes, invOut := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/workspaces/"+wsID+"/invitations", devTok, "10.0.2.2", map[string]any{
		"emails": []string{"dev@dataon.com", "newbie@dataon.com"},
		"role":   "owner",
	})
	if invRes.StatusCode != 201 {
		t.Fatalf("invite status = %d %v", invRes.StatusCode, invOut)
	}
	for _, raw := range invOut["invitations"].([]any) {
		item := raw.(map[string]any)
		if item["email"] == "dev@dataon.com" && item["emailStatus"] != "already_member" {
			t.Fatalf("expected already_member, got %v", item)
		}
		if item["email"] == "newbie@dataon.com" {
			if item["emailStatus"] != "sent" || item["token"] != nil {
				t.Fatalf("expected sent with hidden token, got %v", item)
			}
		}
	}
	if !strings.Contains(h.lastEmail().Content, "https://api-space.dataon.com/?invite=") {
		t.Fatalf("invite email missing public invite URL")
	}

	// Batch sync + conflict detection
	s1Res, s1Out := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/workspaces/"+wsID+"/sync", devTok, "10.0.2.2", map[string]any{
		"changes": []map[string]any{
			{"resourceType": "collection", "resourceId": "col-1", "action": "upsert", "data": map[string]any{"name": "Auth APIs", "sortKey": 1}},
		},
	})
	if s1Res.StatusCode != 200 || len(s1Out["autoMerged"].([]any)) != 1 {
		t.Fatalf("sync1 failed: %d %v", s1Res.StatusCode, s1Out)
	}
	s2Res, s2Out := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/workspaces/"+wsID+"/sync", devTok, "10.0.2.2", map[string]any{
		"changes": []map[string]any{
			{"resourceType": "collection", "resourceId": "col-1", "action": "upsert", "expectedVersion": 99, "data": map[string]any{"name": "Conflict"}},
		},
	})
	if s2Res.StatusCode != 200 || len(s2Out["conflicts"].([]any)) != 1 {
		t.Fatalf("expected conflict, got %d %v", s2Res.StatusCode, s2Out)
	}

	// HTTP Proxy returns all response headers
	pxRes, pxOut := doJSON(t, http.MethodPost, h.ts.URL+"/api/v1/proxy", devTok, "10.0.2.2", map[string]any{
		"method": "GET",
		"url":    h.ts.URL + "/api/health",
		"body":   map[string]any{"kind": "none"},
	})
	if pxRes.StatusCode != 200 || pxOut["transportMode"] != "proxy" {
		t.Fatalf("proxy failed: %d %v", pxRes.StatusCode, pxOut)
	}
	foundFrameHeader := false
	for _, raw := range pxOut["headers"].([]any) {
		hdr := raw.(map[string]any)
		if hdr["key"] == "x-frame-options" {
			foundFrameHeader = true
		}
	}
	if !foundFrameHeader {
		t.Fatalf("proxy did not return x-frame-options header")
	}
}
