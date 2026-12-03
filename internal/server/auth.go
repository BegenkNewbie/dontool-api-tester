package server

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"net/http"
	"regexp"
	"strings"
	"time"

	"api-space-go/internal/auth"
	"api-space-go/internal/email"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

// Hardcoded pentest-ready OTP security constants
const (
	otpTTLSeconds            = 300 // 5 minutes
	otpResendCooldownSeconds = 60  // 60 seconds
	otpMaxPerHour            = 3   // per (email, purpose)
	otpMaxPerDay             = 5   // per (email, purpose)
	otpMaxVerifyAttempts     = 5
)

var sixDigitRegex = regexp.MustCompile(`^\d{6}$`)

type sessionUserDTO struct {
	ID                 string `json:"id"`
	Email              string `json:"email"`
	DisplayName        string `json:"displayName"`
	EmailVerified      bool   `json:"emailVerified"`
	IsAdmin            bool   `json:"isAdmin"`
	MustChangePassword bool   `json:"mustChangePassword"`
}

type sessionDTO struct {
	AccessToken          string         `json:"accessToken"`
	AccessTokenExpiresIn int            `json:"accessTokenExpiresIn"`
	RefreshToken         string         `json:"refreshToken"`
	User                 sessionUserDTO `json:"user"`
}

func generateSixDigitOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", 100000+n.Int64()), nil
}

func randomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func (s *Server) assertAllowedDomain(addr string) error {
	if !auth.IsAllowedEmailDomain(addr, s.cfg.AllowedEmailDomains) {
		labels := make([]string, len(s.cfg.AllowedEmailDomains))
		for i, d := range s.cfg.AllowedEmailDomains {
			labels[i] = "@" + d
		}
		return newAPIError(
			http.StatusForbidden,
			"EMAIL_DOMAIN_NOT_ALLOWED",
			fmt.Sprintf("Only company email addresses (%s) are permitted.", strings.Join(labels, ", ")),
		)
	}
	return nil
}

func (s *Server) createSessionTx(q queryable, userID, userEmail, displayName string, isAdmin, mustChangePw bool) (*sessionDTO, error) {
	accessToken, err := auth.SignAccessToken(userID, userEmail, s.cfg.JWTSecret, s.cfg.JWTAccessTTLSeconds)
	if err != nil {
		return nil, err
	}
	refreshToken, err := randomHex(32)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	expiresAt := now.Add(time.Duration(s.cfg.RefreshTokenTTLDays) * 24 * time.Hour).Format("2006-01-02T15:04:05.000Z")

	_, err = q.Exec(
		`INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at)
		 VALUES (?, ?, ?, ?, ?)`,
		uuid.NewString(), userID, auth.HashToken(refreshToken), expiresAt, now.Format("2006-01-02T15:04:05.000Z"),
	)
	if err != nil {
		return nil, err
	}

	return &sessionDTO{
		AccessToken:          accessToken,
		AccessTokenExpiresIn: s.cfg.JWTAccessTTLSeconds,
		RefreshToken:         refreshToken,
		User: sessionUserDTO{
			ID:                 userID,
			Email:              strings.ToLower(userEmail),
			DisplayName:        displayName,
			EmailVerified:      true,
			IsAdmin:            isAdmin,
			MustChangePassword: mustChangePw,
		},
	}, nil
}

func (s *Server) reserveOTPRecord(addr, purpose string, payloadJSON *string) (otpID, otpCode string, err error) {
	otpCode, err = generateSixDigitOTP()
	if err != nil {
		return "", "", err
	}
	otpID = uuid.NewString()
	codeHash := auth.HashToken(otpCode)

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		return "", "", err
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = s.db.Exec(`ROLLBACK`)
		}
	}()

	now := time.Now().UTC()
	nowStr := now.Format("2006-01-02T15:04:05.000Z")
	oneHourAgo := now.Add(-time.Hour).Format("2006-01-02T15:04:05.000Z")
	oneDayAgo := now.Add(-24 * time.Hour).Format("2006-01-02T15:04:05.000Z")

	var latestCreated string
	if err := s.db.QueryRow(
		`SELECT created_at FROM email_otps WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1`,
		addr, purpose,
	).Scan(&latestCreated); err == nil {
		if t, parseErr := time.Parse(time.RFC3339Nano, latestCreated); parseErr == nil {
			elapsed := int(now.Sub(t).Seconds())
			if elapsed < otpResendCooldownSeconds {
				retryAfter := otpResendCooldownSeconds - elapsed
				if retryAfter < 1 {
					retryAfter = 1
				}
				return "", "", &apiError{
					Status:            http.StatusTooManyRequests,
					Code:              "OTP_COOLDOWN",
					Message:           fmt.Sprintf("Please wait %d seconds before requesting another verification code.", retryAfter),
					Details:           map[string]any{"retryAfterSeconds": retryAfter},
					RetryAfterSeconds: retryAfter,
				}
			}
		}
	}

	var hourCount int
	_ = s.db.QueryRow(
		`SELECT COUNT(*) FROM email_otps WHERE email = ? AND purpose = ? AND created_at >= ?`,
		addr, purpose, oneHourAgo,
	).Scan(&hourCount)
	if hourCount >= otpMaxPerHour {
		retryAfter := 3600
		var oldest string
		if err := s.db.QueryRow(
			`SELECT created_at FROM email_otps WHERE email = ? AND purpose = ? AND created_at >= ? ORDER BY created_at ASC LIMIT 1`,
			addr, purpose, oneHourAgo,
		).Scan(&oldest); err == nil {
			if t, pErr := time.Parse(time.RFC3339Nano, oldest); pErr == nil {
				sec := int(math.Ceil(t.Add(time.Hour).Sub(now).Seconds()))
				if sec > 60 {
					retryAfter = sec
				} else {
					retryAfter = 60
				}
			}
		}
		return "", "", &apiError{
			Status:            http.StatusTooManyRequests,
			Code:              "OTP_HOURLY_LIMIT",
			Message:           "Too many verification code requests this hour. Please try again later.",
			Details:           map[string]any{"retryAfterSeconds": retryAfter},
			RetryAfterSeconds: retryAfter,
		}
	}

	var dayCount int
	_ = s.db.QueryRow(
		`SELECT COUNT(*) FROM email_otps WHERE email = ? AND purpose = ? AND created_at >= ?`,
		addr, purpose, oneDayAgo,
	).Scan(&dayCount)
	if dayCount >= otpMaxPerDay {
		retryAfter := 86400
		var oldest string
		if err := s.db.QueryRow(
			`SELECT created_at FROM email_otps WHERE email = ? AND purpose = ? AND created_at >= ? ORDER BY created_at ASC LIMIT 1`,
			addr, purpose, oneDayAgo,
		).Scan(&oldest); err == nil {
			if t, pErr := time.Parse(time.RFC3339Nano, oldest); pErr == nil {
				sec := int(math.Ceil(t.Add(24 * time.Hour).Sub(now).Seconds()))
				if sec > 60 {
					retryAfter = sec
				} else {
					retryAfter = 60
				}
			}
		}
		return "", "", &apiError{
			Status:            http.StatusTooManyRequests,
			Code:              "OTP_DAILY_LIMIT",
			Message:           "Daily verification code limit reached for this email. Please try again tomorrow.",
			Details:           map[string]any{"retryAfterSeconds": retryAfter},
			RetryAfterSeconds: retryAfter,
		}
	}

	// Single active OTP: invalidate previous unconsumed OTPs
	_, _ = s.db.Exec(
		`UPDATE email_otps SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL`,
		nowStr, addr, purpose,
	)

	expiresAt := now.Add(time.Duration(otpTTLSeconds) * time.Second).Format("2006-01-02T15:04:05.000Z")
	var payloadVal any
	if payloadJSON != nil {
		payloadVal = *payloadJSON
	}
	if _, err := s.db.Exec(
		`INSERT INTO email_otps (id, email, purpose, code_hash, payload_json, attempts, expires_at, created_at)
		 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
		otpID, addr, purpose, codeHash, payloadVal, expiresAt, nowStr,
	); err != nil {
		return "", "", err
	}

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		return "", "", err
	}
	committed = true
	return otpID, otpCode, nil
}

type otpRecord struct {
	ID          string
	CodeHash    string
	PayloadJSON sql.NullString
	Attempts    int
	ExpiresAt   string
}

// verifyAndConsumeOTP checks OTP inside an active BEGIN IMMEDIATE transaction.
// It returns an *apiError WITHOUT rolling back so attempt increments and lockouts persist!
func (s *Server) verifyAndConsumeOTP(addr, purpose, otp string) (*otpRecord, *apiError) {
	var rec otpRecord
	err := s.db.QueryRow(
		`SELECT id, code_hash, payload_json, attempts, expires_at
		 FROM email_otps
		 WHERE email = ? AND purpose = ? AND consumed_at IS NULL
		 ORDER BY created_at DESC LIMIT 1`,
		addr, purpose,
	).Scan(&rec.ID, &rec.CodeHash, &rec.PayloadJSON, &rec.Attempts, &rec.ExpiresAt)
	if err != nil {
		return nil, newAPIError(http.StatusBadRequest, "INVALID_OTP", "Invalid or expired verification code.")
	}

	now := time.Now().UTC()
	nowStr := now.Format("2006-01-02T15:04:05.000Z")

	if expTime, pErr := time.Parse(time.RFC3339Nano, rec.ExpiresAt); pErr == nil && !expTime.After(now) {
		_, _ = s.db.Exec(`UPDATE email_otps SET consumed_at = ? WHERE id = ?`, nowStr, rec.ID)
		return nil, newAPIError(http.StatusBadRequest, "OTP_EXPIRED", "Verification code has expired. Please request a new one.")
	}

	if rec.Attempts >= otpMaxVerifyAttempts {
		_, _ = s.db.Exec(`UPDATE email_otps SET consumed_at = ? WHERE id = ?`, nowStr, rec.ID)
		return nil, newAPIError(http.StatusBadRequest, "OTP_LOCKED", "Too many invalid attempts. Please request a new verification code.")
	}

	candidateHash := auth.HashToken(otp)
	if !auth.TimingSafeHashEquals(rec.CodeHash, candidateHash) {
		nextAttempts := rec.Attempts + 1
		if nextAttempts >= otpMaxVerifyAttempts {
			_, _ = s.db.Exec(`UPDATE email_otps SET attempts = ?, consumed_at = ? WHERE id = ?`, nextAttempts, nowStr, rec.ID)
			return nil, newAPIError(http.StatusBadRequest, "OTP_LOCKED", "Too many invalid attempts. Please request a new verification code.")
		}
		_, _ = s.db.Exec(`UPDATE email_otps SET attempts = ? WHERE id = ?`, nextAttempts, rec.ID)
		return nil, newAPIError(
			http.StatusBadRequest,
			"INVALID_OTP",
			fmt.Sprintf("Invalid verification code (%d attempts remaining).", otpMaxVerifyAttempts-nextAttempts),
		)
	}

	_, _ = s.db.Exec(`UPDATE email_otps SET consumed_at = ? WHERE id = ?`, nowStr, rec.ID)
	return &rec, nil
}

func (s *Server) handleSignupRequestOTP(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	addr := strings.ToLower(strings.TrimSpace(body.Email))
	if !isValidEmail(addr) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "A valid email address is required."))
		return
	}
	if len(body.Password) < 9 || len(body.Password) > 128 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Password must be at least 9 characters."))
		return
	}
	if err := s.assertAllowedDomain(addr); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var existingID string
	if err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? LIMIT 1`, addr).Scan(&existingID); err == nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "EMAIL_EXISTS", "An account with this email already exists. Please sign in."))
		return
	}

	displayName := strings.TrimSpace(body.DisplayName)
	if displayName == "" {
		displayName = strings.SplitN(addr, "@", 2)[0]
	}
	if len(displayName) > 80 {
		displayName = displayName[:80]
	}

	hashBytes, err := bcrypt.GenerateFromPassword([]byte(body.Password), 10)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	pendingBytes, _ := json.Marshal(map[string]string{
		"displayName":  displayName,
		"passwordHash": string(hashBytes),
	})
	pendingStr := string(pendingBytes)

	otpID, otpCode, err := s.reserveOTPRecord(addr, "register", &pendingStr)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	subj, htmlContent := email.BuildOTPEmail("register", otpCode, otpTTLSeconds/60)
	if err := s.sendEmail(r.Context(), email.Message{
		Recipient: addr,
		Subject:   subj,
		Content:   htmlContent,
	}); err != nil {
		_, _ = s.db.Exec(`DELETE FROM email_otps WHERE id = ?`, otpID)
		writeAPIError(w, r, requestID, newAPIError(http.StatusBadGateway, "EMAIL_DELIVERY_FAILED", "Failed to send verification email. Please try again shortly."))
		return
	}

	writeJSON(w, r, http.StatusOK, map[string]any{
		"ok":                    true,
		"email":                 addr,
		"expiresInSeconds":      otpTTLSeconds,
		"resendCooldownSeconds": otpResendCooldownSeconds,
	})
}

func (s *Server) handleSignupVerifyOTP(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		Email string `json:"email"`
		OTP   string `json:"otp"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	addr := strings.ToLower(strings.TrimSpace(body.Email))
	otp := strings.TrimSpace(body.OTP)
	if !isValidEmail(addr) || !sixDigitRegex.MatchString(otp) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Valid email and 6-digit OTP are required."))
		return
	}
	if err := s.assertAllowedDomain(addr); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	rec, otpErr := s.verifyAndConsumeOTP(addr, "register", otp)
	if otpErr != nil {
		// Commit the attempt increment / lockout!
		_, _ = s.db.Exec(`COMMIT`)
		writeAPIError(w, r, requestID, otpErr)
		return
	}

	var existingID string
	if err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? LIMIT 1`, addr).Scan(&existingID); err == nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, newAPIError(http.StatusConflict, "EMAIL_EXISTS", "An account with this email already exists. Please sign in."))
		return
	}

	var pending struct {
		DisplayName  string `json:"displayName"`
		PasswordHash string `json:"passwordHash"`
	}
	if !rec.PayloadJSON.Valid || json.Unmarshal([]byte(rec.PayloadJSON.String), &pending) != nil || pending.PasswordHash == "" {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, newAPIError(http.StatusBadRequest, "INVALID_OTP", "Registration data is incomplete. Please register again."))
		return
	}

	var totalUsers int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&totalUsers)
	isAdminInt := 0
	if totalUsers == 0 {
		isAdminInt = 1
	}

	userID := uuid.NewString()
	nowStr := nowISO()
	displayName := strings.TrimSpace(pending.DisplayName)
	if displayName == "" {
		displayName = strings.SplitN(addr, "@", 2)[0]
	}

	if _, err := s.db.Exec(
		`INSERT INTO users (id, email, password_hash, display_name, is_admin, must_change_password, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
		userID, addr, pending.PasswordHash, displayName, isAdminInt, nowStr, nowStr,
	); err != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, err)
		return
	}

	sess, err := s.createSessionTx(s.db, userID, addr, displayName, isAdminInt == 1, false)
	if err != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, err)
		return
	}

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, err)
		return
	}

	writeJSON(w, r, http.StatusCreated, map[string]any{"session": sess})
}

func (s *Server) handleSignIn(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	addr := strings.ToLower(strings.TrimSpace(body.Email))
	if !isValidEmail(addr) || body.Password == "" {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Email and password are required."))
		return
	}

	var id, emailVal, passwordHash, displayName string
	var isAdmin, mustChange int
	err := s.db.QueryRow(
		`SELECT id, email, password_hash, display_name, is_admin, must_change_password FROM users WHERE email = ? LIMIT 1`,
		addr,
	).Scan(&id, &emailVal, &passwordHash, &displayName, &isAdmin, &mustChange)
	if err != nil || bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(body.Password)) != nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid email or password."))
		return
	}

	sess, err := s.createSessionTx(s.db, id, emailVal, displayName, isAdmin == 1, mustChange == 1)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"session": sess})
}

func (s *Server) handlePasswordResetRequestOTP(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		Email string `json:"email"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	addr := strings.ToLower(strings.TrimSpace(body.Email))
	if !isValidEmail(addr) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "A valid email address is required."))
		return
	}
	if err := s.assertAllowedDomain(addr); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	var userID string
	if err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? LIMIT 1`, addr).Scan(&userID); err != nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "USER_NOT_FOUND", "Email belum terdaftar."))
		return
	}

	otpID, otpCode, err := s.reserveOTPRecord(addr, "reset_password", nil)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	subj, htmlContent := email.BuildOTPEmail("reset_password", otpCode, otpTTLSeconds/60)
	if err := s.sendEmail(r.Context(), email.Message{
		Recipient: addr,
		Subject:   subj,
		Content:   htmlContent,
	}); err != nil {
		_, _ = s.db.Exec(`DELETE FROM email_otps WHERE id = ?`, otpID)
		writeAPIError(w, r, requestID, newAPIError(http.StatusBadGateway, "EMAIL_DELIVERY_FAILED", "Failed to send verification email. Please try again shortly."))
		return
	}

	writeJSON(w, r, http.StatusOK, map[string]any{
		"ok":                    true,
		"email":                 addr,
		"expiresInSeconds":      otpTTLSeconds,
		"resendCooldownSeconds": otpResendCooldownSeconds,
	})
}

func (s *Server) handlePasswordResetConfirm(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		Email       string `json:"email"`
		OTP         string `json:"otp"`
		NewPassword string `json:"newPassword"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	addr := strings.ToLower(strings.TrimSpace(body.Email))
	otp := strings.TrimSpace(body.OTP)
	if !isValidEmail(addr) || !sixDigitRegex.MatchString(otp) || len(body.NewPassword) < 9 || len(body.NewPassword) > 128 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Valid email, 6-digit OTP, and password (min 9 chars) are required."))
		return
	}
	if err := s.assertAllowedDomain(addr); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	hashBytes, err := bcrypt.GenerateFromPassword([]byte(body.NewPassword), 10)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	s.dbMu.Lock()
	defer s.dbMu.Unlock()

	if _, err := s.db.Exec(`BEGIN IMMEDIATE`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	_, otpErr := s.verifyAndConsumeOTP(addr, "reset_password", otp)
	if otpErr != nil {
		_, _ = s.db.Exec(`COMMIT`)
		writeAPIError(w, r, requestID, otpErr)
		return
	}

	var userID string
	if err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? LIMIT 1`, addr).Scan(&userID); err != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, newAPIError(http.StatusNotFound, "USER_NOT_FOUND", "Email belum terdaftar."))
		return
	}

	nowStr := nowISO()
	_, _ = s.db.Exec(
		`UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`,
		string(hashBytes), nowStr, userID,
	)
	_, _ = s.db.Exec(
		`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
		nowStr, userID,
	)

	if _, err := s.db.Exec(`COMMIT`); err != nil {
		_, _ = s.db.Exec(`ROLLBACK`)
		writeAPIError(w, r, requestID, err)
		return
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		RefreshToken string `json:"refreshToken"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	rt := strings.TrimSpace(body.RefreshToken)
	if len(rt) < 16 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnauthorized, "INVALID_REFRESH_TOKEN", "Refresh token is required."))
		return
	}

	tokenHash := auth.HashToken(rt)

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

	var tokenID, userID, expiresAt string
	var revokedAt sql.NullString
	err := s.db.QueryRow(
		`SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = ? LIMIT 1`,
		tokenHash,
	).Scan(&tokenID, &userID, &expiresAt, &revokedAt)
	if err != nil || revokedAt.Valid {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnauthorized, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired."))
		return
	}
	if exp, pErr := time.Parse(time.RFC3339Nano, expiresAt); pErr == nil && !exp.After(time.Now().UTC()) {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnauthorized, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired."))
		return
	}

	var uEmail, displayName string
	var isAdmin, mustChange int
	if err := s.db.QueryRow(
		`SELECT email, display_name, is_admin, must_change_password FROM users WHERE id = ? LIMIT 1`,
		userID,
	).Scan(&uEmail, &displayName, &isAdmin, &mustChange); err != nil {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnauthorized, "INVALID_REFRESH_TOKEN", "User no longer exists."))
		return
	}

	_, _ = s.db.Exec(`UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?`, nowISO(), tokenID)
	sess, err := s.createSessionTx(s.db, userID, uEmail, displayName, isAdmin == 1, mustChange == 1)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusOK, map[string]any{"session": sess})
}

func (s *Server) handleSignOut(w http.ResponseWriter, r *http.Request, requestID string) {
	var body struct {
		RefreshToken string `json:"refreshToken"`
	}
	_ = readJSON(r, 2<<20, &body)
	if rt := strings.TrimSpace(body.RefreshToken); len(rt) >= 16 {
		_, _ = s.db.Exec(
			`UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`,
			nowISO(), auth.HashToken(rt),
		)
	}
	writeJSON(w, r, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request, requestID string, user *auth.User) {
	var body struct {
		NewPassword string `json:"newPassword"`
	}
	if err := readJSON(r, 2<<20, &body); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if len(body.NewPassword) < 9 || len(body.NewPassword) > 128 {
		writeAPIError(w, r, requestID, newAPIError(http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Password must be at least 9 characters."))
		return
	}
	hashBytes, err := bcrypt.GenerateFromPassword([]byte(body.NewPassword), 10)
	if err != nil {
		writeAPIError(w, r, requestID, err)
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
	_, _ = s.db.Exec(
		`UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`,
		string(hashBytes), nowStr, user.ID,
	)
	_, _ = s.db.Exec(
		`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
		nowStr, user.ID,
	)

	sess, err := s.createSessionTx(s.db, user.ID, user.Email, user.DisplayName, user.IsAdmin, false)
	if err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	if _, err := s.db.Exec(`COMMIT`); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}
	committed = true

	writeJSON(w, r, http.StatusOK, map[string]any{"ok": true, "session": sess})
}
