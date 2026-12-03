package server

import (
	"database/sql"
	"net/http"
	"strings"

	"api-space-go/internal/auth"
	"github.com/google/uuid"
)

type workspaceRow struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Kind           string  `json:"kind"`
	PersonalUserID *string `json:"personal_user_id"`
	Version        int     `json:"version"`
	CreatedAt      string  `json:"created_at"`
}

type workspaceListItem struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Role      string `json:"role"`
	Version   int    `json:"version"`
	CreatedAt string `json:"createdAt"`
}

func (s *Server) bootstrapPersonalWorkspace(user *auth.User) (*workspaceRow, error) {
	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		return nil, err
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = s.db.Exec(`ROLLBACK`)
		}
	}()

	var existing workspaceRow
	var puid sql.NullString
	err := s.db.QueryRow(
		`SELECT id, name, kind, personal_user_id, version, created_at
		 FROM workspaces WHERE personal_user_id = ? AND kind = 'personal' LIMIT 1`,
		user.ID,
	).Scan(&existing.ID, &existing.Name, &existing.Kind, &puid, &existing.Version, &existing.CreatedAt)
	if err == nil {
		if puid.Valid {
			v := puid.String
			existing.PersonalUserID = &v
		}
		_, _ = s.db.Exec(`COMMIT`)
		committed = true
		return &existing, nil
	}

	nowStr := nowISO()
	id := uuid.NewString()
	if _, err := s.db.Exec(
		`INSERT INTO workspaces (id, name, kind, personal_user_id, version, created_at)
		 VALUES (?, 'Personal Workspace', 'personal', ?, 1, ?)`,
		id, user.ID, nowStr,
	); err != nil {
		return nil, err
	}
	_, _ = s.db.Exec(
		`INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at)
		 VALUES (?, ?, 'owner', ?)`,
		id, user.ID, nowStr,
	)
	_, _ = s.db.Exec(
		`INSERT OR IGNORE INTO workspace_events (workspace_id, revision, updated_at)
		 VALUES (?, 1, ?)`,
		id, nowStr,
	)

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		return nil, err
	}
	committed = true
	uidCopy := user.ID
	return &workspaceRow{
		ID:             id,
		Name:           "Personal Workspace",
		Kind:           "personal",
		PersonalUserID: &uidCopy,
		Version:        1,
		CreatedAt:      nowStr,
	}, nil
}

func (s *Server) listUserWorkspaces(user *auth.User) ([]workspaceListItem, error) {
	rows, err := s.db.Query(
		`SELECT w.id, w.name, w.kind, w.version, w.created_at, m.role
		 FROM workspace_members m
		 JOIN workspaces w ON w.id = m.workspace_id
		 WHERE m.user_id = ?
		 ORDER BY m.joined_at ASC`,
		user.ID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]workspaceListItem, 0)
	seen := make(map[string]bool)
	for rows.Next() {
		var item workspaceListItem
		if err := rows.Scan(&item.ID, &item.Name, &item.Kind, &item.Version, &item.CreatedAt, &item.Role); err != nil {
			continue
		}
		if user.IsAdmin && item.Kind == "shared" {
			item.Role = "owner"
		}
		seen[item.ID] = true
		list = append(list, item)
	}

	if user.IsAdmin {
		sharedRows, err := s.db.Query(
			`SELECT id, name, kind, version, created_at FROM workspaces WHERE kind = 'shared' ORDER BY created_at ASC`,
		)
		if err == nil {
			defer sharedRows.Close()
			for sharedRows.Next() {
				var item workspaceListItem
				if err := sharedRows.Scan(&item.ID, &item.Name, &item.Kind, &item.Version, &item.CreatedAt); err != nil {
					continue
				}
				if !seen[item.ID] {
					item.Role = "owner"
					seen[item.ID] = true
					list = append(list, item)
				}
			}
		}
	}

	return list, nil
}

func (s *Server) getUserMustChangePassword(userID string) bool {
	var flag int
	if err := s.db.QueryRow(`SELECT must_change_password FROM users WHERE id = ? LIMIT 1`, userID).Scan(&flag); err != nil {
		return false
	}
	return flag == 1
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	personal, err := s.bootstrapPersonalWorkspace(user)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	workspaces, err := s.listUserWorkspaces(user)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{
		"personalWorkspaceId": personal.ID,
		"workspaces":          workspaces,
		"user":                user,
		"mustChangePassword":  s.getUserMustChangePassword(user.ID),
	})
}

func (s *Server) handleListWorkspaces(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	workspaces, err := s.listUserWorkspaces(user)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"workspaces": workspaces})
}

func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	var body struct {
		Name string `json:"name"`
		Kind string `json:"kind"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || len(name) > 120 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid workspace payload."))
		return
	}
	if body.Kind != "" && body.Kind != "shared" {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Only shared workspaces can be created."))
		return
	}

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
	id := uuid.NewString()
	if _, err := s.db.Exec(
		`INSERT INTO workspaces (id, name, kind, personal_user_id, version, created_at)
		 VALUES (?, ?, 'shared', NULL, 1, ?)`,
		id, name, nowStr,
	); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if _, err := s.db.Exec(
		`INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`,
		id, user.ID, nowStr,
	); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	_, _ = s.db.Exec(
		`INSERT INTO workspace_events (workspace_id, revision, updated_at) VALUES (?, 1, ?)`,
		id, nowStr,
	)
	recordAuditEvent(s.db, id, user.ID, "create_workspace", "workspace", &id)

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusCreated, map[string]any{
		"workspace": workspaceListItem{
			ID:        id,
			Name:      name,
			Kind:      "shared",
			Role:      "owner",
			Version:   1,
			CreatedAt: nowStr,
		},
	})
}

func (s *Server) handleRenameWorkspace(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	var body struct {
		Name            string `json:"name"`
		ExpectedVersion int    `json:"expectedVersion"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || len(name) > 120 || body.ExpectedVersion <= 0 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid rename payload."))
		return
	}
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var updated workspaceRow
	var puid sql.NullString
	err := s.db.QueryRow(
		`UPDATE workspaces SET name = ?, version = ? WHERE id = ? AND version = ?
		 RETURNING id, name, kind, personal_user_id, version, created_at`,
		name, body.ExpectedVersion+1, workspaceID, body.ExpectedVersion,
	).Scan(&updated.ID, &updated.Name, &updated.Kind, &puid, &updated.Version, &updated.CreatedAt)
	if err != nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "VERSION_CONFLICT", "Workspace version conflict."))
		return
	}
	if puid.Valid {
		v := puid.String
		updated.PersonalUserID = &v
	}
	recordAuditEvent(s.db, workspaceID, user.ID, "rename_workspace", "workspace", &workspaceID)
	writeJSON(w, r, http.StatusOK, map[string]any{"workspace": updated})
}

func (s *Server) handleDeleteWorkspace(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	var body struct {
		ExpectedVersion int  `json:"expectedVersion"`
		Confirm         bool `json:"confirm"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if !body.Confirm || body.ExpectedVersion <= 0 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Confirmation and expectedVersion are required."))
		return
	}
	_, kind, err := requireWorkspaceRole(s.db, workspaceID, user, "owner")
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if kind == "personal" {
		writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "PERSONAL_IMMUTABLE", "Personal workspace cannot be deleted."))
		return
	}

	res, err := s.db.Exec(
		`DELETE FROM workspaces WHERE id = ? AND kind = 'shared' AND version = ?`,
		workspaceID, body.ExpectedVersion,
	)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "VERSION_CONFLICT", "Workspace version conflict."))
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"deleted": true, "id": workspaceID})
}

func (s *Server) handleUpdateProfile(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	var body struct {
		DisplayName string `json:"displayName"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	name := strings.TrimSpace(body.DisplayName)
	if name == "" || len(name) > 80 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Display name is required (max 80 chars)."))
		return
	}
	_, _ = s.db.Exec(`UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?`, name, nowISO(), user.ID)
	writeJSON(w, r, http.StatusOK, map[string]any{"displayName": name})
}

func (s *Server) handleClearMustChangePassword(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	_, _ = s.db.Exec(`UPDATE users SET must_change_password = 0, updated_at = ? WHERE id = ?`, nowISO(), user.ID)
	writeJSON(w, r, http.StatusOK, map[string]any{"mustChangePassword": false})
}
