package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"api-space-go/internal/auth"
)

var validVarKeyRegex = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.-]{0,127}$`)

var validHTTPMethods = map[string]bool{
	"GET": true, "HEAD": true, "POST": true, "PUT": true,
	"PATCH": true, "DELETE": true, "OPTIONS": true,
}

func (s *Server) handlePullWorkspace(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner", "editor", "viewer"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	since := strings.TrimSpace(r.URL.Query().Get("since"))

	revision := 1
	_ = s.db.QueryRow(`SELECT revision FROM workspace_events WHERE workspace_id = ? LIMIT 1`, workspaceID).Scan(&revision)

	// Collections
	collections := make([]map[string]any, 0)
	if rows, err := s.db.Query(
		`SELECT id, workspace_id, name, sort_key, version FROM collections WHERE workspace_id = ? ORDER BY sort_key ASC`,
		workspaceID,
	); err == nil {
		defer rows.Close()
		for rows.Next() {
			var id, wsID, name string
			var sortKey, version int
			if rows.Scan(&id, &wsID, &name, &sortKey, &version) == nil {
				collections = append(collections, map[string]any{
					"id": id, "workspace_id": wsID, "name": name, "sort_key": sortKey, "version": version,
				})
			}
		}
	}

	// Folders
	folders := make([]map[string]any, 0)
	if rows, err := s.db.Query(
		`SELECT id, workspace_id, collection_id, parent_id, name, sort_key, version FROM folders WHERE workspace_id = ? ORDER BY sort_key ASC`,
		workspaceID,
	); err == nil {
		defer rows.Close()
		for rows.Next() {
			var id, wsID, colID, name string
			var parentID sql.NullString
			var sortKey, version int
			if rows.Scan(&id, &wsID, &colID, &parentID, &name, &sortKey, &version) == nil {
				var pVal any
				if parentID.Valid {
					pVal = parentID.String
				}
				folders = append(folders, map[string]any{
					"id": id, "workspace_id": wsID, "collection_id": colID, "parent_id": pVal,
					"name": name, "sort_key": sortKey, "version": version,
				})
			}
		}
	}

	// Requests
	requests := make([]map[string]any, 0)
	var reqRows *sql.Rows
	var reqErr error
	if since != "" {
		reqRows, reqErr = s.db.Query(
			`SELECT id, workspace_id, collection_id, folder_id, name, method, template, sort_key, version, updated_at
			 FROM requests WHERE workspace_id = ? AND updated_at > ? ORDER BY sort_key ASC`,
			workspaceID, since,
		)
	} else {
		reqRows, reqErr = s.db.Query(
			`SELECT id, workspace_id, collection_id, folder_id, name, method, template, sort_key, version, updated_at
			 FROM requests WHERE workspace_id = ? ORDER BY sort_key ASC`,
			workspaceID,
		)
	}
	if reqErr == nil {
		defer reqRows.Close()
		for reqRows.Next() {
			var id, wsID, colID, name, method, templateRaw, updatedAt string
			var folderID sql.NullString
			var sortKey, version int
			if reqRows.Scan(&id, &wsID, &colID, &folderID, &name, &method, &templateRaw, &sortKey, &version, &updatedAt) == nil {
				var fVal any
				if folderID.Valid {
					fVal = folderID.String
				}
				var tmpl any = map[string]any{}
				_ = json.Unmarshal([]byte(templateRaw), &tmpl)
				requests = append(requests, map[string]any{
					"id": id, "workspace_id": wsID, "collection_id": colID, "folder_id": fVal,
					"name": name, "method": method, "template": tmpl,
					"sort_key": sortKey, "version": version, "updated_at": updatedAt,
				})
			}
		}
	}

	activeRequestIDs := make([]string, 0)
	if since != "" {
		if rows, err := s.db.Query(`SELECT id FROM requests WHERE workspace_id = ?`, workspaceID); err == nil {
			defer rows.Close()
			for rows.Next() {
				var id string
				if rows.Scan(&id) == nil {
					activeRequestIDs = append(activeRequestIDs, id)
				}
			}
		}
	} else {
		for _, req := range requests {
			if id, ok := req["id"].(string); ok {
				activeRequestIDs = append(activeRequestIDs, id)
			}
		}
	}

	// Environments
	environments := make([]map[string]any, 0)
	if rows, err := s.db.Query(
		`SELECT id, workspace_id, name, version FROM environments WHERE workspace_id = ?`,
		workspaceID,
	); err == nil {
		defer rows.Close()
		for rows.Next() {
			var id, wsID, name string
			var version int
			if rows.Scan(&id, &wsID, &name, &version) == nil {
				environments = append(environments, map[string]any{
					"id": id, "workspace_id": wsID, "name": name, "version": version,
				})
			}
		}
	}

	// Environment Variables
	envVars := make([]map[string]any, 0)
	if rows, err := s.db.Query(
		`SELECT id, workspace_id, environment_id, key, value, enabled, version
		 FROM environment_variables WHERE workspace_id = ? ORDER BY key ASC`,
		workspaceID,
	); err == nil {
		defer rows.Close()
		for rows.Next() {
			var id, wsID, envID, key, val string
			var enabled, version int
			if rows.Scan(&id, &wsID, &envID, &key, &val, &enabled, &version) == nil {
				envVars = append(envVars, map[string]any{
					"id": id, "workspace_id": wsID, "environment_id": envID,
					"key": key, "value": val, "enabled": enabled == 1, "version": version,
				})
			}
		}
	}

	writeJSON(w, r, http.StatusOK, map[string]any{
		"revision":             revision,
		"serverTime":           nowISO(),
		"collections":          collections,
		"folders":              folders,
		"requests":             requests,
		"activeRequestIds":     activeRequestIDs,
		"environments":         environments,
		"environmentVariables": envVars,
	})
}

type syncItemInput struct {
	ResourceType    string         `json:"resourceType"`
	ResourceID      string         `json:"resourceId"`
	Action          string         `json:"action"`
	ExpectedVersion *int           `json:"expectedVersion"`
	Data            map[string]any `json:"data"`
}

type autoMergedDTO struct {
	ResourceType string `json:"resourceType"`
	ClientID     string `json:"clientId"`
	ServerID     string `json:"serverId"`
	Action       string `json:"action"`
	Version      int    `json:"version"`
	SyncedBy     string `json:"syncedBy"`
}

type conflictDTO struct {
	ResourceType    string         `json:"resourceType"`
	ClientID        string         `json:"clientId"`
	ServerID        string         `json:"serverId"`
	ServerVersion   int            `json:"serverVersion"`
	ServerUpdatedBy string         `json:"serverUpdatedBy"`
	ServerUpdatedAt string         `json:"serverUpdatedAt"`
	ServerData      map[string]any `json:"serverData"`
}

func strFromMap(m map[string]any, key, fallback string, maxLen int) string {
	if m == nil {
		return fallback
	}
	v, ok := m[key]
	if !ok || v == nil {
		return fallback
	}
	s := strings.TrimSpace(fmt.Sprint(v))
	if s == "" {
		return fallback
	}
	if maxLen > 0 && len(s) > maxLen {
		s = s[:maxLen]
	}
	return s
}

func intFromMap(m map[string]any, key string, fallback int) int {
	if m == nil {
		return fallback
	}
	v, ok := m[key]
	if !ok || v == nil {
		return fallback
	}
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	default:
		return fallback
	}
}

func (s *Server) handleSyncWorkspace(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User, workspaceID string) {
	var body struct {
		Changes []syncItemInput `json:"changes"`
	}
	if err := readJSON(r, 4<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if len(body.Changes) == 0 || len(body.Changes) > 200 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid sync batch payload."))
		return
	}
	if _, _, err := requireWorkspaceRole(s.db, workspaceID, user, "owner", "editor"); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var colItems, fldItems, reqItems, envItems []syncItemInput
	for _, c := range body.Changes {
		if c.ResourceID == "" || len(c.ResourceID) > 160 || (c.Action != "upsert" && c.Action != "delete") {
			writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Invalid sync item."))
			return
		}
		switch c.ResourceType {
		case "collection":
			colItems = append(colItems, c)
		case "folder":
			fldItems = append(fldItems, c)
		case "request":
			reqItems = append(reqItems, c)
		case "environment":
			envItems = append(envItems, c)
		default:
			writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Unknown resourceType."))
			return
		}
	}

	autoMerged := make([]autoMergedDTO, 0)
	conflicts := make([]conflictDTO, 0)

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

	// 1. Collections
	if len(colItems) > 0 {
		for _, item := range colItems {
			serverID := toStableUUID(workspaceID, item.ResourceID)
			if item.Action == "delete" {
				_, _ = s.db.Exec(`DELETE FROM collections WHERE id = ? AND workspace_id = ?`, serverID, workspaceID)
				autoMerged = append(autoMerged, autoMergedDTO{
					ResourceType: "collection", ClientID: item.ResourceID, ServerID: serverID,
					Action: "delete", Version: 0, SyncedBy: user.DisplayName,
				})
				continue
			}

			var curWs, curName, curUpdated string
			var curVer, curSort int
			exists := s.db.QueryRow(
				`SELECT workspace_id, version, name, sort_key, updated_at FROM collections WHERE id = ?`, serverID,
			).Scan(&curWs, &curVer, &curName, &curSort, &curUpdated) == nil

			if exists && curWs != workspaceID {
				writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "FORBIDDEN", "Resource belongs to another workspace."))
				return
			}
			if exists && item.ExpectedVersion != nil && curVer != *item.ExpectedVersion {
				conflicts = append(conflicts, conflictDTO{
					ResourceType: "collection", ClientID: item.ResourceID, ServerID: serverID,
					ServerVersion: curVer, ServerUpdatedBy: "Teammate", ServerUpdatedAt: curUpdated,
					ServerData: map[string]any{
						"id": serverID, "workspace_id": curWs, "version": curVer, "name": curName, "sort_key": curSort,
					},
				})
				continue
			}
			nextVer := 1
			action := "create"
			if exists {
				nextVer = curVer + 1
				action = "update"
			}
			name := strFromMap(item.Data, "name", "Collection", 120)
			sortKey := intFromMap(item.Data, "sortKey", 0)
			_, _ = s.db.Exec(
				`INSERT INTO collections (id, workspace_id, name, sort_key, version, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT (id) DO UPDATE SET name = excluded.name, sort_key = excluded.sort_key, version = excluded.version, updated_at = excluded.updated_at`,
				serverID, workspaceID, name, sortKey, nextVer, nowStr,
			)
			autoMerged = append(autoMerged, autoMergedDTO{
				ResourceType: "collection", ClientID: item.ResourceID, ServerID: serverID,
				Action: action, Version: nextVer, SyncedBy: user.DisplayName,
			})
		}
		recordAuditEvent(s.db, workspaceID, user.ID, "sync_batch", "collection", nil)
	}

	// 2. Folders
	if len(fldItems) > 0 {
		for _, item := range fldItems {
			serverID := toStableUUID(workspaceID, item.ResourceID)
			if item.Action == "delete" {
				_, _ = s.db.Exec(`DELETE FROM folders WHERE id = ? AND workspace_id = ?`, serverID, workspaceID)
				autoMerged = append(autoMerged, autoMergedDTO{
					ResourceType: "folder", ClientID: item.ResourceID, ServerID: serverID,
					Action: "delete", Version: 0, SyncedBy: user.DisplayName,
				})
				continue
			}

			var curWs, curCol, curName, curUpdated string
			var curParent sql.NullString
			var curVer, curSort int
			exists := s.db.QueryRow(
				`SELECT workspace_id, version, collection_id, parent_id, name, sort_key, updated_at FROM folders WHERE id = ?`, serverID,
			).Scan(&curWs, &curVer, &curCol, &curParent, &curName, &curSort, &curUpdated) == nil

			if exists && curWs != workspaceID {
				writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "FORBIDDEN", "Resource belongs to another workspace."))
				return
			}
			if exists && item.ExpectedVersion != nil && curVer != *item.ExpectedVersion {
				var pVal any
				if curParent.Valid {
					pVal = curParent.String
				}
				conflicts = append(conflicts, conflictDTO{
					ResourceType: "folder", ClientID: item.ResourceID, ServerID: serverID,
					ServerVersion: curVer, ServerUpdatedBy: "Teammate", ServerUpdatedAt: curUpdated,
					ServerData: map[string]any{
						"id": serverID, "workspace_id": curWs, "version": curVer, "collection_id": curCol,
						"parent_id": pVal, "name": curName, "sort_key": curSort,
					},
				})
				continue
			}
			nextVer := 1
			action := "create"
			if exists {
				nextVer = curVer + 1
				action = "update"
			}
			colID := toStableUUID(workspaceID, strFromMap(item.Data, "collectionId", "", 0))
			var parentVal any
			if p := strFromMap(item.Data, "parentId", "", 0); p != "" {
				parentVal = toStableUUID(workspaceID, p)
			}
			name := strFromMap(item.Data, "name", "Folder", 120)
			sortKey := intFromMap(item.Data, "sortKey", 0)
			_, _ = s.db.Exec(
				`INSERT INTO folders (id, workspace_id, collection_id, parent_id, name, sort_key, version, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT (id) DO UPDATE SET collection_id = excluded.collection_id, parent_id = excluded.parent_id,
				   name = excluded.name, sort_key = excluded.sort_key, version = excluded.version, updated_at = excluded.updated_at`,
				serverID, workspaceID, colID, parentVal, name, sortKey, nextVer, nowStr,
			)
			autoMerged = append(autoMerged, autoMergedDTO{
				ResourceType: "folder", ClientID: item.ResourceID, ServerID: serverID,
				Action: action, Version: nextVer, SyncedBy: user.DisplayName,
			})
		}
		recordAuditEvent(s.db, workspaceID, user.ID, "sync_batch", "folder", nil)
	}

	// 3. Requests
	if len(reqItems) > 0 {
		for _, item := range reqItems {
			serverID := toStableUUID(workspaceID, item.ResourceID)
			if item.Action == "delete" {
				_, _ = s.db.Exec(`DELETE FROM requests WHERE id = ? AND workspace_id = ?`, serverID, workspaceID)
				autoMerged = append(autoMerged, autoMergedDTO{
					ResourceType: "request", ClientID: item.ResourceID, ServerID: serverID,
					Action: "delete", Version: 0, SyncedBy: user.DisplayName,
				})
				continue
			}

			var curWs, curName, curMethod, curTmpl, curCol, curUpdated string
			var curFld sql.NullString
			var curVer, curSort int
			exists := s.db.QueryRow(
				`SELECT workspace_id, version, name, method, template, collection_id, folder_id, sort_key, updated_at
				 FROM requests WHERE id = ?`, serverID,
			).Scan(&curWs, &curVer, &curName, &curMethod, &curTmpl, &curCol, &curFld, &curSort, &curUpdated) == nil

			if exists && curWs != workspaceID {
				writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "FORBIDDEN", "Resource belongs to another workspace."))
				return
			}
			if exists && item.ExpectedVersion != nil && curVer != *item.ExpectedVersion {
				var fVal any
				if curFld.Valid {
					fVal = curFld.String
				}
				var parsedTmpl any = map[string]any{}
				_ = json.Unmarshal([]byte(curTmpl), &parsedTmpl)
				conflicts = append(conflicts, conflictDTO{
					ResourceType: "request", ClientID: item.ResourceID, ServerID: serverID,
					ServerVersion: curVer, ServerUpdatedBy: "Teammate", ServerUpdatedAt: curUpdated,
					ServerData: map[string]any{
						"id": serverID, "workspace_id": curWs, "version": curVer, "name": curName,
						"method": curMethod, "template": parsedTmpl, "collection_id": curCol,
						"folder_id": fVal, "sort_key": curSort, "updated_at": curUpdated,
					},
				})
				continue
			}
			tmplRaw, ok := item.Data["template"]
			if !ok || tmplRaw == nil {
				continue
			}
			tmplBytes, err := json.Marshal(tmplRaw)
			if err != nil {
				continue
			}

			nextVer := 1
			action := "create"
			if exists {
				nextVer = curVer + 1
				action = "update"
			}
			colID := toStableUUID(workspaceID, strFromMap(item.Data, "collectionId", "", 0))
			var fldVal any
			if f := strFromMap(item.Data, "folderId", "", 0); f != "" {
				fldVal = toStableUUID(workspaceID, f)
			}
			name := strFromMap(item.Data, "name", "Request", 120)
			method := strings.ToUpper(strFromMap(item.Data, "method", "GET", 16))
			if !validHTTPMethods[method] {
				method = "GET"
			}
			sortKey := intFromMap(item.Data, "sortKey", 0)

			_, _ = s.db.Exec(
				`INSERT INTO requests (id, workspace_id, collection_id, folder_id, name, method, template, sort_key, version, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT (id) DO UPDATE SET collection_id = excluded.collection_id, folder_id = excluded.folder_id,
				   name = excluded.name, method = excluded.method, template = excluded.template,
				   sort_key = excluded.sort_key, version = excluded.version, updated_at = excluded.updated_at`,
				serverID, workspaceID, colID, fldVal, name, method, string(tmplBytes), sortKey, nextVer, nowStr,
			)
			autoMerged = append(autoMerged, autoMergedDTO{
				ResourceType: "request", ClientID: item.ResourceID, ServerID: serverID,
				Action: action, Version: nextVer, SyncedBy: user.DisplayName,
			})
		}
		recordAuditEvent(s.db, workspaceID, user.ID, "sync_batch", "request", nil)
	}

	// 4. Environments
	if len(envItems) > 0 {
		for _, item := range envItems {
			serverID := toStableUUID(workspaceID, item.ResourceID)
			if item.Action == "delete" {
				_, _ = s.db.Exec(`DELETE FROM environments WHERE id = ? AND workspace_id = ?`, serverID, workspaceID)
				autoMerged = append(autoMerged, autoMergedDTO{
					ResourceType: "environment", ClientID: item.ResourceID, ServerID: serverID,
					Action: "delete", Version: 0, SyncedBy: user.DisplayName,
				})
				continue
			}

			var curWs, curName, curUpdated string
			var curVer int
			exists := s.db.QueryRow(
				`SELECT workspace_id, name, version, updated_at FROM environments WHERE id = ?`, serverID,
			).Scan(&curWs, &curName, &curVer, &curUpdated) == nil

			if exists && curWs != workspaceID {
				writeAPIError(w, r, requestID, newAPIError(http.StatusForbidden, "FORBIDDEN", "Resource belongs to another workspace."))
				return
			}
			if exists && item.ExpectedVersion != nil && curVer != *item.ExpectedVersion {
				curVars := make([]map[string]any, 0)
				if vRows, err := s.db.Query(
					`SELECT id, key, value, enabled FROM environment_variables WHERE environment_id = ? ORDER BY key ASC`, serverID,
				); err == nil {
					for vRows.Next() {
						var vid, vk, vv string
						var ven int
						if vRows.Scan(&vid, &vk, &vv, &ven) == nil {
							curVars = append(curVars, map[string]any{"id": vid, "key": vk, "value": vv, "enabled": ven == 1})
						}
					}
					_ = vRows.Close()
				}
				conflicts = append(conflicts, conflictDTO{
					ResourceType: "environment", ClientID: item.ResourceID, ServerID: serverID,
					ServerVersion: curVer, ServerUpdatedBy: "Teammate", ServerUpdatedAt: curUpdated,
					ServerData: map[string]any{
						"id": serverID, "workspace_id": curWs, "name": curName, "version": curVer, "variables": curVars,
					},
				})
				continue
			}

			nextVer := 1
			action := "create"
			if exists {
				nextVer = curVer + 1
				action = "update"
			}
			name := strFromMap(item.Data, "name", "Environment", 120)
			_, _ = s.db.Exec(
				`INSERT INTO environments (id, workspace_id, name, version, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT (id) DO UPDATE SET name = excluded.name, version = excluded.version, updated_at = excluded.updated_at`,
				serverID, workspaceID, name, nextVer, nowStr,
			)
			_, _ = s.db.Exec(`DELETE FROM environment_variables WHERE environment_id = ? AND workspace_id = ?`, serverID, workspaceID)

			if rawVars, ok := item.Data["variables"].([]any); ok {
				seenKeys := make(map[string]bool)
				for _, rv := range rawVars {
					vm, ok := rv.(map[string]any)
					if !ok {
						continue
					}
					if isSec, _ := vm["isSecret"].(bool); isSec {
						continue
					}
					k := strings.TrimSpace(strFromMap(vm, "key", "", 128))
					if !validVarKeyRegex.MatchString(k) || seenKeys[k] {
						continue
					}
					seenKeys[k] = true
					val := ""
					if rawV, ok := vm["value"]; ok && rawV != nil {
						val = fmt.Sprint(rawV)
						if len(val) > 8192 {
							val = val[:8192]
						}
					}
					enabledInt := 1
					if en, ok := vm["enabled"].(bool); ok && !en {
						enabledInt = 0
					}
					_, _ = s.db.Exec(
						`INSERT INTO environment_variables (id, workspace_id, environment_id, key, value, enabled, version)
						 VALUES (?, ?, ?, ?, ?, ?, 1)`,
						toStableUUID(workspaceID, serverID+":"+k), workspaceID, serverID, k, val, enabledInt,
					)
				}
			}

			autoMerged = append(autoMerged, autoMergedDTO{
				ResourceType: "environment", ClientID: item.ResourceID, ServerID: serverID,
				Action: action, Version: nextVer, SyncedBy: user.DisplayName,
			})
		}
		recordAuditEvent(s.db, workspaceID, user.ID, "sync_batch", "environment", nil)
	}

	// Resolve actor names for conflicts
	if len(conflicts) > 0 {
		placeholders := strings.TrimRight(strings.Repeat("?,", len(conflicts)), ",")
		args := make([]any, 0, len(conflicts)+1)
		args = append(args, workspaceID)
		for _, c := range conflicts {
			args = append(args, c.ServerID)
		}
		actorByRes := make(map[string]string)
		if rows, err := s.db.Query(
			fmt.Sprintf(
				`SELECT a.resource_id, u.display_name, u.email
				 FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
				 WHERE a.workspace_id = ? AND a.resource_id IN (%s)
				 ORDER BY a.created_at DESC LIMIT 50`,
				placeholders,
			),
			args...,
		); err == nil {
			for rows.Next() {
				var resID, dName, em sql.NullString
				if rows.Scan(&resID, &dName, &em) == nil && resID.Valid {
					if _, exists := actorByRes[resID.String]; !exists {
						if dName.Valid && dName.String != "" {
							actorByRes[resID.String] = dName.String
						} else if em.Valid && em.String != "" {
							actorByRes[resID.String] = em.String
						}
					}
				}
			}
			_ = rows.Close()
		}
		for i := range conflicts {
			if actor, ok := actorByRes[conflicts[i].ServerID]; ok {
				conflicts[i].ServerUpdatedBy = actor
			}
		}
	}

	rev, err := bumpWorkspaceRevision(s.db, workspaceID)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusOK, map[string]any{
		"revision":   rev,
		"autoMerged": autoMerged,
		"conflicts":  conflicts,
	})
}
