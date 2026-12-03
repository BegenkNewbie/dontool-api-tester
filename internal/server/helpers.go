package server

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"time"

	"api-space-go/internal/auth"
	"github.com/google/uuid"
)

var uuidRegex = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type apiError struct {
	Status            int
	Code              string
	Message           string
	Details           any
	RetryAfterSeconds int
}

func (e *apiError) Error() string {
	return e.Message
}

func newAPIError(status int, code, message string) *apiError {
	return &apiError{Status: status, Code: code, Message: message}
}

func nowISO() string {
	return time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
}

func isTrustworthyRequest(r *http.Request) bool {
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		return true
	}
	host := strings.ToLower(r.Host)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

func setSecurityHeaders(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	if isTrustworthyRequest(r) {
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
	}
	if strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
	}
}

func writeJSON(w http.ResponseWriter, r *http.Request, status int, body any, extraHeaders ...[2]string) {
	setSecurityHeaders(w, r)
	h := w.Header()
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	for _, kv := range extraHeaders {
		h.Set(kv[0], kv[1])
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func writeAPIError(w http.ResponseWriter, r *http.Request, requestID string, err error) {
	var ae *apiError
	if errors.As(err, &ae) {
		payload := map[string]any{
			"code":      ae.Code,
			"message":   ae.Message,
			"requestId": requestID,
		}
		if ae.Details != nil {
			payload["details"] = ae.Details
		}
		var extra [][2]string
		if ae.RetryAfterSeconds > 0 {
			extra = append(extra, [2]string{"Retry-After", strconv.Itoa(ae.RetryAfterSeconds)})
		}
		writeJSON(w, r, ae.Status, payload, extra...)
		return
	}
	writeJSON(w, r, http.StatusInternalServerError, map[string]any{
		"code":      "INTERNAL_ERROR",
		"message":   "Internal server error.",
		"requestId": requestID,
	})
}

func readJSON(r *http.Request, maxBytes int64, dst any) error {
	if r.Body == nil {
		return nil
	}
	limited := io.LimitReader(r.Body, maxBytes+1)
	raw, err := io.ReadAll(limited)
	if err != nil {
		return newAPIError(http.StatusBadRequest, "INVALID_JSON", "Failed to read request body.")
	}
	if int64(len(raw)) > maxBytes {
		return newAPIError(http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "Request payload exceeds maximum allowed size.")
	}
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return nil
	}
	if err := json.Unmarshal([]byte(trimmed), dst); err != nil {
		return newAPIError(http.StatusBadRequest, "INVALID_JSON", "Malformed JSON body.")
	}
	return nil
}

func getClientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if first := strings.TrimSpace(strings.Split(xff, ",")[0]); first != "" {
				return first
			}
		}
		if realIP := strings.TrimSpace(r.Header.Get("X-Real-IP")); realIP != "" {
			return realIP
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	if r.RemoteAddr != "" {
		return r.RemoteAddr
	}
	return "unknown"
}

func isValidEmail(raw string) bool {
	s := strings.TrimSpace(raw)
	if s == "" || len(s) > 200 || strings.ContainsAny(s, " \t\r\n") {
		return false
	}
	addr, err := mail.ParseAddress(s)
	return err == nil && strings.EqualFold(addr.Address, s) && strings.Contains(s, "@")
}

func toStableUUID(workspaceID, clientID string) string {
	if uuidRegex.MatchString(clientID) {
		return strings.ToLower(clientID)
	}
	sum := sha256.Sum256([]byte(workspaceID + ":" + clientID))
	h := hex.EncodeToString(sum[:])[:32]
	return fmt.Sprintf("%s-%s-4%s-a%s-%s", h[0:8], h[8:12], h[13:16], h[17:20], h[20:32])
}

type queryable interface {
	Exec(query string, args ...any) (sql.Result, error)
	QueryRow(query string, args ...any) *sql.Row
}

func requireWorkspaceRole(q queryable, workspaceID string, user *auth.User, allowedRoles ...string) (role string, workspaceKind string, err error) {
	if !uuidRegex.MatchString(workspaceID) {
		return "", "", newAPIError(http.StatusNotFound, "WORKSPACE_NOT_FOUND", "Workspace not found.")
	}

	var wsID, kind string
	if err := q.QueryRow(`SELECT id, kind FROM workspaces WHERE id = ? LIMIT 1`, workspaceID).Scan(&wsID, &kind); err != nil {
		return "", "", newAPIError(http.StatusNotFound, "WORKSPACE_NOT_FOUND", "Workspace not found.")
	}

	var memberRole string
	err = q.QueryRow(
		`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? LIMIT 1`,
		workspaceID, user.ID,
	).Scan(&memberRole)

	effectiveRole := ""
	if err == nil {
		effectiveRole = memberRole
	} else if user.IsAdmin && kind == "shared" {
		effectiveRole = "owner"
	}

	if effectiveRole == "" {
		return "", "", newAPIError(http.StatusNotFound, "WORKSPACE_NOT_FOUND", "Workspace not found.")
	}

	if len(allowedRoles) > 0 {
		ok := false
		for _, r := range allowedRoles {
			if r == effectiveRole {
				ok = true
				break
			}
		}
		if !ok {
			return "", "", newAPIError(http.StatusForbidden, "FORBIDDEN", "Insufficient role in this workspace.")
		}
	}

	return effectiveRole, kind, nil
}

func bumpWorkspaceRevision(q queryable, workspaceID string) (int, error) {
	now := nowISO()
	var rev int
	err := q.QueryRow(
		`UPDATE workspace_events SET revision = revision + 1, updated_at = ? WHERE workspace_id = ? RETURNING revision`,
		now, workspaceID,
	).Scan(&rev)
	if err == nil {
		return rev, nil
	}

	_, err = q.Exec(
		`INSERT INTO workspace_events (workspace_id, revision, updated_at)
		 VALUES (?, 1, ?)
		 ON CONFLICT (workspace_id) DO UPDATE SET revision = revision + 1, updated_at = ?`,
		workspaceID, now, now,
	)
	if err != nil {
		return 1, err
	}
	if err := q.QueryRow(`SELECT revision FROM workspace_events WHERE workspace_id = ?`, workspaceID).Scan(&rev); err != nil {
		return 1, nil
	}
	return rev, nil
}

func recordAuditEvent(q queryable, workspaceID, actorID, action, resourceType string, resourceID *string) {
	var resVal any
	if resourceID != nil {
		resVal = *resourceID
	}
	_, _ = q.Exec(
		`INSERT INTO audit_events (id, workspace_id, actor_id, action, resource_type, resource_id, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		uuid.NewString(), workspaceID, actorID, action, resourceType, resVal, nowISO(),
	)
}

func maskEmail(e string) string {
	parts := strings.SplitN(e, "@", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "***"
	}
	local := parts[0]
	vis := 2
	if len(local) < vis {
		vis = len(local)
	}
	return local[:vis] + "***@" + parts[1]
}
