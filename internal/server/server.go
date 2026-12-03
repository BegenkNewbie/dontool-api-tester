package server

import (
	"database/sql"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"api-space-go/internal/auth"
	"api-space-go/internal/config"
	"api-space-go/internal/email"
	"api-space-go/internal/ratelimit"
	"github.com/google/uuid"
)

var (
	wsRouteRegex = regexp.MustCompile(`^/v1/workspaces/([^/]+)(/.*)?$`)
	invSubRegex  = regexp.MustCompile(`^/invitations/([^/]+)$`)
	memSubRegex  = regexp.MustCompile(`^/members/([^/]+)$`)
)

var noCacheFiles = map[string]bool{
	"index.html":           true,
	"sw.js":                true,
	"registerSW.js":        true,
	"manifest.webmanifest": true,
	"version.json":         true,
}

type Server struct {
	cfg        *config.Config
	db         *sql.DB
	dbMu       sync.Mutex
	sendEmail  email.Sender
	staticFS   fs.FS
	genLimit   *ratelimit.Limiter
	otpLimit   *ratelimit.Limiter
	verifyLim  *ratelimit.Limiter
}

type Options struct {
	Config    *config.Config
	DB        *sql.DB
	SendEmail email.Sender
	StaticFS  fs.FS
}

func New(opts Options) *Server {
	sender := opts.SendEmail
	if sender == nil {
		sender = email.NewSender(opts.Config)
	}
	staticFS := opts.StaticFS
	if opts.Config.WebDistDir != "" {
		if info, err := os.Stat(opts.Config.WebDistDir); err == nil && info.IsDir() {
			staticFS = os.DirFS(opts.Config.WebDistDir)
		}
	}
	return &Server{
		cfg:       opts.Config,
		db:        opts.DB,
		sendEmail: sender,
		staticFS:  staticFS,
		genLimit:  ratelimit.New(200, time.Minute),
		otpLimit:  ratelimit.New(10, time.Hour),
		verifyLim: ratelimit.New(30, 15*time.Minute),
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	requestID := uuid.NewString()[:12]
	origin := r.Header.Get("Origin")
	if origin != "" {
		if _, ok := s.cfg.AllowedOrigins[origin]; ok {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
		}
	}

	if r.Method == http.MethodOptions {
		setSecurityHeaders(w, r)
		w.WriteHeader(http.StatusNoContent)
		return
	}

	rawPath := r.URL.Path
	if rawPath == "" {
		rawPath = "/"
	}

	isAPIRoute := rawPath == "/health" ||
		rawPath == "/api" ||
		strings.HasPrefix(rawPath, "/api/") ||
		strings.HasPrefix(rawPath, "/v1/")

	if !isAPIRoute && s.staticFS != nil {
		if s.tryServeStatic(w, r, rawPath) {
			return
		}
	}

	pathname := rawPath
	if pathname == "/api" {
		pathname = "/"
	} else if strings.HasPrefix(pathname, "/api/") {
		pathname = strings.TrimPrefix(pathname, "/api")
	}

	if r.Method == http.MethodGet && pathname == "/health" {
		writeJSON(w, r, http.StatusOK, map[string]any{"ok": true, "service": "api-space-control-api"})
		return
	}

	clientIP := getClientIP(r, s.cfg.TrustProxy)
	if ok, retry := s.genLimit.Check(clientIP); !ok {
		writeAPIError(w, r, requestID, &apiError{
			Status:            http.StatusTooManyRequests,
			Code:              "RATE_LIMITED",
			Message:           "Too many requests. Please slow down and try again shortly.",
			RetryAfterSeconds: retry,
		})
		return
	}

	// ─── Public Auth Routes ─────────────────────────────────────────────────
	if r.Method == http.MethodPost {
		switch pathname {
		case "/v1/auth/signup/request-otp":
			if ok, retry := s.otpLimit.Check("otp:" + clientIP); !ok {
				writeAPIError(w, r, requestID, &apiError{
					Status:            http.StatusTooManyRequests,
					Code:              "OTP_IP_RATE_LIMITED",
					Message:           "Too many verification code requests from this IP. Please try again later.",
					Details:           map[string]any{"retryAfterSeconds": retry},
					RetryAfterSeconds: retry,
				})
				return
			}
			s.handleSignupRequestOTP(w, r, requestID)
			return
		case "/v1/auth/signup/verify-otp":
			if ok, retry := s.verifyLim.Check("verify:" + clientIP); !ok {
				writeAPIError(w, r, requestID, &apiError{
					Status: http.StatusTooManyRequests, Code: "RATE_LIMITED",
					Message: "Too many verification attempts. Please try again later.", RetryAfterSeconds: retry,
				})
				return
			}
			s.handleSignupVerifyOTP(w, r, requestID)
			return
		case "/v1/auth/signin":
			if ok, retry := s.verifyLim.Check("signin:" + clientIP); !ok {
				writeAPIError(w, r, requestID, &apiError{
					Status: http.StatusTooManyRequests, Code: "RATE_LIMITED",
					Message: "Too many login attempts. Please try again later.", RetryAfterSeconds: retry,
				})
				return
			}
			s.handleSignIn(w, r, requestID)
			return
		case "/v1/auth/password-reset/request-otp":
			if ok, retry := s.otpLimit.Check("otp:" + clientIP); !ok {
				writeAPIError(w, r, requestID, &apiError{
					Status:            http.StatusTooManyRequests,
					Code:              "OTP_IP_RATE_LIMITED",
					Message:           "Too many verification code requests from this IP. Please try again later.",
					Details:           map[string]any{"retryAfterSeconds": retry},
					RetryAfterSeconds: retry,
				})
				return
			}
			s.handlePasswordResetRequestOTP(w, r, requestID)
			return
		case "/v1/auth/password-reset/confirm":
			if ok, retry := s.verifyLim.Check("reset:" + clientIP); !ok {
				writeAPIError(w, r, requestID, &apiError{
					Status: http.StatusTooManyRequests, Code: "RATE_LIMITED",
					Message: "Too many reset attempts. Please try again later.", RetryAfterSeconds: retry,
				})
				return
			}
			s.handlePasswordResetConfirm(w, r, requestID)
			return
		case "/v1/auth/refresh":
			s.handleRefresh(w, r, requestID)
			return
		case "/v1/auth/signout":
			s.handleSignOut(w, r, requestID)
			return
		}
	}

	// ─── Authenticated Routes ───────────────────────────────────────────────
	authHeader := r.Header.Get("Authorization")
	token := ""
	if strings.HasPrefix(authHeader, "Bearer ") {
		token = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
	}
	user, ok := auth.VerifyUserFromToken(s.db, token, s.cfg.JWTSecret)
	if !ok {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnauthorized, "UNAUTHORIZED", "Valid access token is required."))
		return
	}

	switch {
	case r.Method == http.MethodGet && pathname == "/v1/auth/me":
		writeJSON(w, r, http.StatusOK, map[string]any{
			"user": map[string]any{
				"id":                 user.ID,
				"email":              user.Email,
				"emailVerified":      user.EmailVerified,
				"displayName":        user.DisplayName,
				"isAdmin":            user.IsAdmin,
				"mustChangePassword": s.getUserMustChangePassword(user.ID),
			},
		})
		return
	case r.Method == http.MethodPost && pathname == "/v1/auth/change-password":
		s.handleChangePassword(w, r, requestID, user)
		return
	case r.Method == http.MethodPost && pathname == "/v1/bootstrap":
		s.handleBootstrap(w, r, requestID, user)
		return
	case r.Method == http.MethodGet && pathname == "/v1/workspaces":
		s.handleListWorkspaces(w, r, requestID, user)
		return
	case r.Method == http.MethodPost && pathname == "/v1/workspaces":
		s.handleCreateWorkspace(w, r, requestID, user)
		return
	case r.Method == http.MethodPost && pathname == "/v1/invitations/accept":
		s.handleAcceptInvitation(w, r, requestID, user)
		return
	case r.Method == http.MethodPatch && pathname == "/v1/me":
		s.handleUpdateProfile(w, r, requestID, user)
		return
	case r.Method == http.MethodPost && pathname == "/v1/me/password-changed":
		s.handleClearMustChangePassword(w, r, requestID, user)
		return
	case r.Method == http.MethodPost && pathname == "/v1/proxy":
		s.handleProxy(w, r, requestID)
		return
	}

	// Workspace-scoped routes: /v1/workspaces/:id/...
	if m := wsRouteRegex.FindStringSubmatch(pathname); m != nil {
		workspaceID := m[1]
		sub := m[2]

		if sub == "" {
			if r.Method == http.MethodPatch {
				s.handleRenameWorkspace(w, r, requestID, user, workspaceID)
				return
			}
			if r.Method == http.MethodDelete {
				s.handleDeleteWorkspace(w, r, requestID, user, workspaceID)
				return
			}
		}

		switch {
		case r.Method == http.MethodGet && sub == "/members":
			s.handleListMembers(w, r, requestID, user, workspaceID)
			return
		case r.Method == http.MethodPost && sub == "/members/provision":
			s.handleProvisionMembers(w, r, requestID, user, workspaceID)
			return
		case r.Method == http.MethodPost && sub == "/members/bulk":
			s.handleBulkMembers(w, r, requestID, user, workspaceID)
			return
		case r.Method == http.MethodPost && sub == "/members/reset-temp-passwords":
			s.handleResetTempPasswords(w, r, requestID, user, workspaceID)
			return
		case r.Method == http.MethodGet && sub == "/invitations":
			s.handleListInvitations(w, r, requestID, user, workspaceID)
			return
		case r.Method == http.MethodPost && sub == "/invitations":
			appBase := s.resolveAppBaseURL(r, origin)
			s.handleCreateInvitations(w, r, requestID, user, workspaceID, appBase)
			return
		case r.Method == http.MethodGet && sub == "/pull":
			s.handlePullWorkspace(w, r, requestID, user, workspaceID)
			return
		case r.Method == http.MethodPost && sub == "/sync":
			s.handleSyncWorkspace(w, r, requestID, user, workspaceID)
			return
		}

		if im := invSubRegex.FindStringSubmatch(sub); im != nil && r.Method == http.MethodDelete {
			s.handleRevokeInvitation(w, r, requestID, user, workspaceID, im[1])
			return
		}

		if mm := memSubRegex.FindStringSubmatch(sub); mm != nil {
			if r.Method == http.MethodPatch {
				s.handleUpdateMemberRole(w, r, requestID, user, workspaceID, mm[1])
				return
			}
			if r.Method == http.MethodDelete {
				s.handleRemoveMember(w, r, requestID, user, workspaceID, mm[1])
				return
			}
		}
	}

	writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "NOT_FOUND", "Route not found: "+r.Method+" "+pathname))
}

func (s *Server) resolveAppBaseURL(r *http.Request, origin string) string {
	if s.cfg.AppPublicURL != "" {
		return s.cfg.AppPublicURL
	}
	if origin != "" {
		return strings.TrimRight(origin, "/")
	}
	host := r.Header.Get("X-Forwarded-Host")
	if host == "" {
		host = r.Host
	}
	proto := "http"
	if strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		proto = "https"
	}
	return proto + "://" + host
}

func (s *Server) tryServeStatic(w http.ResponseWriter, r *http.Request, rawPath string) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}

	clean := strings.TrimPrefix(path.Clean("/"+rawPath), "/")
	if clean == "" {
		clean = "index.html"
	}

	target := clean
	f, err := s.staticFS.Open(target)
	if err != nil {
		// SPA fallback for client-side routes without file extension
		if filepath.Ext(clean) != "" {
			return false
		}
		target = "index.html"
		f, err = s.staticFS.Open(target)
		if err != nil {
			return false
		}
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil || info.IsDir() {
		if target != "index.html" {
			f2, err2 := s.staticFS.Open("index.html")
			if err2 != nil {
				return false
			}
			defer f2.Close()
			info2, err3 := f2.Stat()
			if err3 != nil || info2.IsDir() {
				return false
			}
			f = f2
			info = info2
			target = "index.html"
		} else {
			return false
		}
	}

	ext := strings.ToLower(filepath.Ext(target))
	contentType := contentTypeForExt(ext)
	baseName := path.Base(target)

	cacheControl := "public, max-age=3600"
	if noCacheFiles[baseName] {
		cacheControl = "no-store, no-cache, must-revalidate"
	} else if strings.HasPrefix(target, "assets/") {
		cacheControl = "public, max-age=31536000, immutable"
	}

	setSecurityHeaders(w, r)
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", cacheControl)

	if rs, ok := f.(io.ReadSeeker); ok {
		http.ServeContent(w, r, baseName, info.ModTime(), rs)
		return true
	}

	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, f)
	}
	return true
}

func contentTypeForExt(ext string) string {
	switch ext {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "application/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".webmanifest":
		return "application/manifest+json; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".ico":
		return "image/x-icon"
	case ".woff2":
		return "font/woff2"
	case ".woff":
		return "font/woff"
	default:
		if ct := mime.TypeByExtension(ext); ct != "" {
			return ct
		}
		return "application/octet-stream"
	}
}
