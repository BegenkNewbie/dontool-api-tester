package server

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"time"

	"api-space-go/internal/auth"
	"api-space-go/internal/email"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

func isValidWorkspaceRole(role string) bool {
	return role == "owner" || role == "editor" || role == "viewer"
}

func generateTempPassword() string {
	const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
	var sb strings.Builder
	sb.WriteString("Tmp#")
	max := big.NewInt(int64(len(chars)))
	for i := 0; i < 10; i++ {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			sb.WriteByte('A')
		} else {
			sb.WriteByte(chars[n.Int64()])
		}
	}
	sb.WriteByte('!')
	return sb.String()
}

func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner", "editor", "viewer"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	rows, err := s.db.Query(
		`SELECT m.user_id, m.role, m.joined_at, u.display_name, u.email
		 FROM workspace_members m
		 LEFT JOIN users u ON u.id = m.user_id
		 WHERE m.workspace_id = ?
		 ORDER BY m.joined_at ASC`,
		workspaceID,
	)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	defer rows.Close()

	members := make([]map[string]any, 0)
	for rows.Next() {
		var userID, role, joinedAt string
		var displayName, emailAddr sql.NullString
		if err := rows.Scan(&userID, &role, &joinedAt, &displayName, &emailAddr); err != nil {
			continue
		}
		name := "Developer"
		if displayName.Valid && strings.TrimSpace(displayName.String) != "" {
			name = displayName.String
		}
		entry := map[string]any{
			"userId":      userID,
			"role":        role,
			"joinedAt":    joinedAt,
			"displayName": name,
			"isSelf":      userID == user.ID,
		}
		if emailAddr.Valid && emailAddr.String != "" {
			entry["emailMasked"] = maskEmail(emailAddr.String)
		}
		members = append(members, entry)
	}

	writeJSON(w, r, http.StatusOK, map[string]any{"members": members})
}

func (s *Server) handleListInvitations(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	rows, err := s.db.Query(
		`SELECT id, email, role, expires_at, consumed_at, revoked_at, created_at
		 FROM workspace_invitations
		 WHERE workspace_id = ? AND consumed_at IS NULL AND revoked_at IS NULL
		 ORDER BY created_at DESC`,
		workspaceID,
	)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	defer rows.Close()

	invitations := make([]map[string]any, 0)
	for rows.Next() {
		var id, emailAddr, role, expiresAt, createdAt string
		var consumedAt, revokedAt sql.NullString
		if err := rows.Scan(&id, &emailAddr, &role, &expiresAt, &consumedAt, &revokedAt, &createdAt); err != nil {
			continue
		}
		var consVal, revVal any
		if consumedAt.Valid {
			consVal = consumedAt.String
		}
		if revokedAt.Valid {
			revVal = revokedAt.String
		}
		invitations = append(invitations, map[string]any{
			"id":          id,
			"email":       emailAddr,
			"role":        role,
			"expires_at":  expiresAt,
			"consumed_at": consVal,
			"revoked_at":  revVal,
			"created_at":  createdAt,
		})
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"invitations": invitations})
}

type createdInvitationDTO struct {
	ID          string `json:"id,omitempty"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	ExpiresAt   string `json:"expiresAt,omitempty"`
	EmailStatus string `json:"emailStatus"`
	Token       string `json:"token,omitempty"`
	EmailError  string `json:"emailError,omitempty"`
}

func (s *Server) handleCreateInvitations(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID, appBaseURL string) {
	var body struct {
		Emails []string `json:"emails"`
		Email  string   `json:"email"`
		Role   string   `json:"role"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	role := body.Role
	if role == "" {
		role = "editor"
	}
	if !isValidWorkspaceRole(role) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Role must be owner, editor, or viewer."))
		return
	}

	seen := make(map[string]bool)
	var emails []string
	for _, raw := range append(body.Emails, body.Email) {
		e := strings.ToLower(strings.TrimSpace(raw))
		if e == "" {
			continue
		}
		if !isValidEmail(e) {
			writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", fmt.Sprintf("Invalid email: %s", raw)))
			return
		}
		if !seen[e] {
			seen[e] = true
			emails = append(emails, e)
		}
	}
	if len(emails) == 0 || len(emails) > 50 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Between 1 and 50 valid emails are required."))
		return
	}
	for _, e := range emails {
		if err := s.assertAllowedDomain(e); err != nil {
			writeAPIError(w, r, requestID, err)
			return
		}
	}

	_, kind, err := requireWorkspaceRole(s.db, workspaceID, user, "owner")
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if kind == "personal" {
		writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "PERSONAL_NO_INVITES", "Personal workspace cannot invite members."))
		return
	}

	var workspaceName string
	_ = s.db.QueryRow(`SELECT name FROM workspaces WHERE id = ? LIMIT 1`, workspaceID).Scan(&workspaceName)
	if workspaceName == "" {
		workspaceName = "Organization"
	}

	nowStr := nowISO()
	expiresAt := time.Now().UTC().Add(time.Duration(s.cfg.InviteTTLHours) * time.Hour).Format("2006-01-02T15:04:05.000Z")

	type pendingInvite struct {
		id       string
		email    string
		rawToken string
	}
	var toEmail []pendingInvite
	results := make([]createdInvitationDTO, 0, len(emails))

	s.dbMu.Lock()
	_, err = s.db.Exec(`BEGIN IMMEDIATE`)
	if err != nil {
		s.dbMu.Unlock()
		writeAPIError(w, r, requestID, err)
		return
	}

	txErr := func() error {
		for _, addr := range emails {
			var existingUID string
			if err := s.db.QueryRow(
				`SELECT m.user_id FROM workspace_members m JOIN users u ON u.id = m.user_id
				 WHERE m.workspace_id = ? AND u.email = ? LIMIT 1`,
				workspaceID, addr,
			).Scan(&existingUID); err == nil {
				results = append(results, createdInvitationDTO{
					Email:       addr,
					Role:        role,
					EmailStatus: "already_member",
				})
				continue
			}

			// Replace any old pending invite
			_, _ = s.db.Exec(
				`UPDATE workspace_invitations SET revoked_at = ?
				 WHERE workspace_id = ? AND email = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
				nowStr, workspaceID, addr,
			)

			id := uuid.NewString()
			rawBytes := make([]byte, 24)
			if _, err := rand.Read(rawBytes); err != nil {
				return err
			}
			rawToken := base64.RawURLEncoding.EncodeToString(rawBytes)
			tokenHash := auth.HashToken(rawToken)

			if _, err := s.db.Exec(
				`INSERT INTO workspace_invitations (id, workspace_id, email, role, token_hash, expires_at, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
				id, workspaceID, addr, role, tokenHash, expiresAt, nowStr,
			); err != nil {
				return err
			}

			recordAuditEvent(s.db, workspaceID, user.ID, "create_invitation", "invitation", &id)
			toEmail = append(toEmail, pendingInvite{id: id, email: addr, rawToken: rawToken})
		}
		return nil
	}()

	if txErr != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		s.dbMu.Unlock()
		writeAPIError(w, r, requestID, txErr)
		return
	}
	if _, err := s.db.Exec(`COMMIT`); err != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		s.dbMu.Unlock()
		writeAPIError(w, r, requestID, err)
		return
	}
	s.dbMu.Unlock()

	cleanBase := strings.TrimRight(appBaseURL, "/")
	inviterName := user.DisplayName
	if inviterName == "" {
		inviterName = user.Email
	}

	for _, item := range toEmail {
		inviteURL := fmt.Sprintf("%s/?invite=%s", cleanBase, url.QueryEscape(item.rawToken))
		subj, htmlContent := email.BuildInvitationEmail(workspaceName, inviterName, role, inviteURL, s.cfg.InviteTTLHours)
		if err := s.sendEmail(r.Context(), email.Message{
			Recipient: item.email,
			Subject:   subj,
			Content:   htmlContent,
		}); err != nil {
			results = append(results, createdInvitationDTO{
				ID:          item.id,
				Email:       item.email,
				Role:        role,
				ExpiresAt:   expiresAt,
				EmailStatus: "failed",
				Token:       item.rawToken,
				EmailError:  err.Error(),
			})
		} else {
			results = append(results, createdInvitationDTO{
				ID:          item.id,
				Email:       item.email,
				Role:        role,
				ExpiresAt:   expiresAt,
				EmailStatus: "sent",
			})
		}
	}

	writeJSON(w, r, http.StatusCreated, map[string]any{"invitations": results})
}

func (s *Server) handleRevokeInvitation(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID, invitationID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	res, err := s.db.Exec(
		`UPDATE workspace_invitations SET revoked_at = ?
		 WHERE id = ? AND workspace_id = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
		nowISO(), invitationID, workspaceID,
	)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "INVITATION_NOT_FOUND", "Active invitation not found."))
		return
	}
	recordAuditEvent(s.db, workspaceID, user.ID, "revoke_invitation", "invitation", &invitationID)
	writeJSON(w, r, http.StatusOK, map[string]any{"revoked": true, "id": invitationID})
}

func (s *Server) handleAcceptInvitation(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	var body struct {
		Token string `json:"token"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	tok := strings.TrimSpace(body.Token)
	if len(tok) < 16 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Valid invitation token is required."))
		return
	}
	tokenHash := auth.HashToken(tok)

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = s.db.Exec(`ROLLBACK`)
		}
	}()

	var invID, wsID, invEmail, role, expiresAt string
	var consumedAt, revokedAt sql.NullString
	err := s.db.QueryRow(
		`SELECT id, workspace_id, email, role, expires_at, consumed_at, revoked_at
		 FROM workspace_invitations WHERE token_hash = ? LIMIT 1`,
		tokenHash,
	).Scan(&invID, &wsID, &invEmail, &role, &expiresAt, &consumedAt, &revokedAt)
	if err != nil || revokedAt.Valid {
		writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "INVITATION_INVALID", "Invitation is invalid or revoked."))
		return
	}
	if !strings.EqualFold(invEmail, user.Email) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "EMAIL_MISMATCH", "This invitation belongs to a different email address."))
		return
	}
	if exp, pErr := time.Parse(time.RFC3339Nano, expiresAt); pErr == nil && exp.Before(time.Now().UTC()) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusGone, "INVITATION_EXPIRED", "Invitation has expired."))
		return
	}

	nowStr := nowISO()
	if !consumedAt.Valid {
		res, err := s.db.Exec(
			`UPDATE workspace_invitations SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
			nowStr, invID,
		)
		if err != nil {
			writeAPIError(w, r, requestID, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "INVITATION_ALREADY_CONSUMED", "Invitation was already consumed."))
			return
		}
	}

	_, _ = s.db.Exec(
		`INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`,
		wsID, user.ID, role, nowStr,
	)
	recordAuditEvent(s.db, wsID, user.ID, "accept_invitation", "invitation", &invID)

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusOK, map[string]any{
		"joined":      true,
		"workspaceId": wsID,
		"role":        role,
	})
}

func (s *Server) handleUpdateMemberRole(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID, targetUserID string) {
	var body struct {
		Role string `json:"role"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if !isValidWorkspaceRole(body.Role) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Role must be owner, editor, or viewer."))
		return
	}
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var curRole string
	if err := s.db.QueryRow(
		`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? LIMIT 1`,
		workspaceID, targetUserID,
	).Scan(&curRole); err != nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "MEMBER_NOT_FOUND", "Member not found."))
		return
	}

	if curRole == "owner" && body.Role != "owner" {
		var ownerCount int
		_ = s.db.QueryRow(
			`SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ? AND role = 'owner'`,
			workspaceID,
		).Scan(&ownerCount)
		if ownerCount <= 1 {
			writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "LAST_OWNER", "Organization must have at least one owner."))
			return
		}
	}

	_, _ = s.db.Exec(
		`UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?`,
		body.Role, workspaceID, targetUserID,
	)
	recordAuditEvent(s.db, workspaceID, user.ID, "update_member_role", "member", &targetUserID)
	writeJSON(w, r, http.StatusOK, map[string]any{"updated": true, "userId": targetUserID, "role": body.Role})
}

func (s *Server) handleRemoveMember(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID, targetUserID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var curRole string
	if err := s.db.QueryRow(
		`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? LIMIT 1`,
		workspaceID, targetUserID,
	).Scan(&curRole); err != nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "MEMBER_NOT_FOUND", "Member not found."))
		return
	}

	if curRole == "owner" {
		var ownerCount int
		_ = s.db.QueryRow(
			`SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ? AND role = 'owner'`,
			workspaceID,
		).Scan(&ownerCount)
		if ownerCount <= 1 {
			writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "LAST_OWNER", "Organization must have at least one owner."))
			return
		}
	}

	_, _ = s.db.Exec(
		`DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
		workspaceID, targetUserID,
	)
	recordAuditEvent(s.db, workspaceID, user.ID, "remove_member", "member", &targetUserID)
	writeJSON(w, r, http.StatusOK, map[string]any{"removed": true, "userId": targetUserID})
}

type provisionResultDTO struct {
	Email             string `json:"email"`
	DisplayName       string `json:"displayName"`
	Role              string `json:"role"`
	Status            string `json:"status"`
	TemporaryPassword string `json:"temporaryPassword,omitempty"`
	Error             string `json:"error,omitempty"`
}

func (s *Server) handleProvisionMembers(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var body struct {
		Members []struct {
			Email       string  `json:"email"`
			DisplayName *string `json:"displayName"`
			Role        string  `json:"role"`
		} `json:"members"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if len(body.Members) == 0 || len(body.Members) > 200 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid member provision payload."))
		return
	}

	type entry struct {
		email       string
		displayName string
		role        string
	}
	seen := make(map[string]bool)
	var entries []entry
	for _, m := range body.Members {
		addr := strings.ToLower(strings.TrimSpace(m.Email))
		if !isValidEmail(addr) {
			writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid member email."))
			return
		}
		if addr == strings.ToLower(user.Email) || seen[addr] {
			continue
		}
		seen[addr] = true
		role := m.Role
		if role == "" {
			role = "editor"
		}
		if !isValidWorkspaceRole(role) {
			role = "editor"
		}
		name := strings.SplitN(addr, "@", 2)[0]
		if m.DisplayName != nil && strings.TrimSpace(*m.DisplayName) != "" {
			name = strings.TrimSpace(*m.DisplayName)
		}
		if len(name) > 80 {
			name = name[:80]
		}
		entries = append(entries, entry{email: addr, displayName: name, role: role})
	}

	if len(entries) == 0 {
		writeJSON(w, r, http.StatusOK, map[string]any{"results": []provisionResultDTO{}})
		return
	}

	labels := make([]string, len(s.cfg.AllowedEmailDomains))
	for i, d := range s.cfg.AllowedEmailDomains {
		labels[i] = "@" + d
	}
	allowedLabel := strings.Join(labels, ", ")

	results := make([]provisionResultDTO, 0, len(entries))

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = s.db.Exec(`ROLLBACK`)
		}
	}()

	nowStr := nowISO()
	insertedAny := false

	for _, e := range entries {
		if !auth.IsAllowedEmailDomain(e.email, s.cfg.AllowedEmailDomains) {
			results = append(results, provisionResultDTO{
				Email:       e.email,
				DisplayName: e.displayName,
				Role:        e.role,
				Status:      "FAILED",
				Error:       fmt.Sprintf("Only company email addresses (%s) are permitted.", allowedLabel),
			})
			continue
		}

		var existingUID, existingName string
		err := s.db.QueryRow(`SELECT id, display_name FROM users WHERE email = ? LIMIT 1`, e.email).Scan(&existingUID, &existingName)
		if err == nil {
			var curRole string
			if mErr := s.db.QueryRow(
				`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? LIMIT 1`,
				workspaceID, existingUID,
			).Scan(&curRole); mErr == nil {
				name := existingName
				if name == "" {
					name = e.displayName
				}
				results = append(results, provisionResultDTO{
					Email:       e.email,
					DisplayName: name,
					Role:        curRole,
					Status:      "ALREADY_MEMBER",
				})
			} else {
				_, _ = s.db.Exec(
					`INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`,
					workspaceID, existingUID, e.role, nowStr,
				)
				insertedAny = true
				name := existingName
				if name == "" {
					name = e.displayName
				}
				results = append(results, provisionResultDTO{
					Email:       e.email,
					DisplayName: name,
					Role:        e.role,
					Status:      "EXISTING_ACCOUNT",
				})
			}
			continue
		}

		tempPw := generateTempPassword()
		hashBytes, err := bcrypt.GenerateFromPassword([]byte(tempPw), 10)
		if err != nil {
			results = append(results, provisionResultDTO{
				Email:       e.email,
				DisplayName: e.displayName,
				Role:        e.role,
				Status:      "FAILED",
				Error:       "Failed to hash password.",
			})
			continue
		}
		newUID := uuid.NewString()
		if _, err := s.db.Exec(
			`INSERT INTO users (id, email, password_hash, display_name, is_admin, must_change_password, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 0, 1, ?, ?)`,
			newUID, e.email, string(hashBytes), e.displayName, nowStr, nowStr,
		); err != nil {
			results = append(results, provisionResultDTO{
				Email:       e.email,
				DisplayName: e.displayName,
				Role:        e.role,
				Status:      "FAILED",
				Error:       err.Error(),
			})
			continue
		}
		_, _ = s.db.Exec(
			`INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`,
			workspaceID, newUID, e.role, nowStr,
		)
		insertedAny = true
		results = append(results, provisionResultDTO{
			Email:             e.email,
			DisplayName:       e.displayName,
			Role:              e.role,
			Status:            "NEW_ACCOUNT",
			TemporaryPassword: tempPw,
		})
	}

	if insertedAny {
		recordAuditEvent(s.db, workspaceID, user.ID, "provision_members", "member", nil)
	}
	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusOK, map[string]any{"results": results})
}

func (s *Server) handleBulkMembers(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	var body struct {
		Action  string   `json:"action"`
		UserIDs []string `json:"userIds"`
		Role    string   `json:"role"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if (body.Action != "set-role" && body.Action != "remove") || len(body.UserIDs) == 0 || len(body.UserIDs) > 200 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid bulk member action payload."))
		return
	}
	if body.Action == "set-role" && !isValidWorkspaceRole(body.Role) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Target role is required."))
		return
	}

	var targetIDs []string
	for _, id := range body.UserIDs {
		if id != user.ID && uuidRegex.MatchString(id) {
			targetIDs = append(targetIDs, id)
		}
	}
	if len(targetIDs) == 0 {
		writeJSON(w, r, http.StatusOK, map[string]any{"affected": 0})
		return
	}

	placeholders := strings.TrimRight(strings.Repeat("?,", len(targetIDs)), ",")

	wouldRemoveOwners := body.Action == "remove" || body.Role != "owner"
	if wouldRemoveOwners {
		args := make([]any, 0, len(targetIDs)+1)
		args = append(args, workspaceID)
		for _, id := range targetIDs {
			args = append(args, id)
		}
		var remainingOwners int
		_ = s.db.QueryRow(
			fmt.Sprintf(`SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ? AND role = 'owner' AND user_id NOT IN (%s)`, placeholders),
			args...,
		).Scan(&remainingOwners)
		if remainingOwners <= 0 {
			writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "LAST_OWNER", "Organization must have at least one owner."))
			return
		}
	}

	if body.Action == "set-role" {
		args := make([]any, 0, len(targetIDs)+2)
		args = append(args, body.Role, workspaceID)
		for _, id := range targetIDs {
			args = append(args, id)
		}
		res, err := s.db.Exec(
			fmt.Sprintf(`UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id IN (%s)`, placeholders),
			args...,
		)
		if err != nil {
			writeAPIError(w, r, requestID, err)
			return
		}
		n, _ := res.RowsAffected()
		writeJSON(w, r, http.StatusOK, map[string]any{"affected": n})
		return
	}

	args := make([]any, 0, len(targetIDs)+1)
	args = append(args, workspaceID)
	for _, id := range targetIDs {
		args = append(args, id)
	}
	res, err := s.db.Exec(
		fmt.Sprintf(`DELETE FROM workspace_members WHERE workspace_id = ? AND user_id IN (%s)`, placeholders),
		args...,
	)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	n, _ := res.RowsAffected()
	writeJSON(w, r, http.StatusOK, map[string]any{"affected": n})
}

func (s *Server) handleResetTempPasswords(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	var body struct {
		UserIDs []string `json:"userIds"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if len(body.UserIDs) == 0 || len(body.UserIDs) > 50 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid userIds payload."))
		return
	}

	seen := make(map[string]bool)
	var targetIDs []string
	for _, id := range body.UserIDs {
		if id != user.ID && uuidRegex.MatchString(id) && !seen[id] {
			seen[id] = true
			targetIDs = append(targetIDs, id)
		}
	}
	if len(targetIDs) == 0 {
		writeJSON(w, r, http.StatusOK, map[string]any{"results": []provisionResultDTO{}})
		return
	}

	placeholders := strings.TrimRight(strings.Repeat("?,", len(targetIDs)), ",")
	args := make([]any, 0, len(targetIDs)+1)
	args = append(args, workspaceID)
	for _, id := range targetIDs {
		args = append(args, id)
	}

	rows, err := s.db.Query(
		fmt.Sprintf(
			`SELECT m.user_id, m.role, u.email, u.display_name
			 FROM workspace_members m
			 JOIN users u ON u.id = m.user_id
			 WHERE m.workspace_id = ? AND m.user_id IN (%s)`,
			placeholders,
		),
		args...,
	)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	type targetRow struct {
		uid, role, email, name string
	}
	var targets []targetRow
	for rows.Next() {
		var t targetRow
		if err := rows.Scan(&t.uid, &t.role, &t.email, &t.name); err == nil {
			targets = append(targets, t)
		}
	}
	_ = rows.Close()

	if len(targets) == 0 {
		writeJSON(w, r, http.StatusOK, map[string]any{"results": []provisionResultDTO{}})
		return
	}

	results := make([]provisionResultDTO, 0, len(targets))

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = s.db.Exec(`ROLLBACK`)
		}
	}()

	nowStr := nowISO()
	for _, t := range targets {
		tempPw := generateTempPassword()
		hashBytes, err := bcrypt.GenerateFromPassword([]byte(tempPw), 10)
		if err != nil {
			continue
		}
		_, _ = s.db.Exec(
			`UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?`,
			string(hashBytes), nowStr, t.uid,
		)
		_, _ = s.db.Exec(
			`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
			nowStr, t.uid,
		)
		name := t.name
		if name == "" {
			name = strings.SplitN(t.email, "@", 2)[0]
		}
		results = append(results, provisionResultDTO{
			Email:             t.email,
			DisplayName:       name,
			Role:              t.role,
			Status:            "NEW_ACCOUNT",
			TemporaryPassword: tempPw,
		})
	}
	recordAuditEvent(s.db, workspaceID, user.ID, "reset_member_temp_passwords", "member", nil)

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusOK, map[string]any{"results": results})
}
