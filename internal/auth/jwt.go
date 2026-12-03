package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strings"
	"time"
)

type User struct {
	ID            string `json:"id"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"emailVerified"`
	DisplayName   string `json:"displayName"`
	IsAdmin       bool   `json:"isAdmin"`
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Typ string `json:"typ"`
}

type JWTPayload struct {
	Sub   string `json:"sub"`
	Email string `json:"email"`
	Iat   int64  `json:"iat"`
	Exp   int64  `json:"exp"`
}

func SignAccessToken(userID, email, secret string, ttlSeconds int) (string, error) {
	now := time.Now().Unix()
	headerBytes, err := json.Marshal(jwtHeader{Alg: "HS256", Typ: "JWT"})
	if err != nil {
		return "", err
	}
	payloadBytes, err := json.Marshal(JWTPayload{
		Sub:   userID,
		Email: strings.ToLower(email),
		Iat:   now,
		Exp:   now + int64(ttlSeconds),
	})
	if err != nil {
		return "", err
	}
	hEnc := base64.RawURLEncoding.EncodeToString(headerBytes)
	pEnc := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := hEnc + "." + pEnc

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return signingInput + "." + sig, nil
}

func VerifyAccessToken(token, secret string) (*JWTPayload, bool) {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return nil, false
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, false
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil || hdr.Alg != "HS256" {
		return nil, false
	}

	signingInput := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(signingInput))
	expectedSig := mac.Sum(nil)

	actualSig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(actualSig) != len(expectedSig) {
		return nil, false
	}
	if subtle.ConstantTimeCompare(expectedSig, actualSig) != 1 {
		return nil, false
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, false
	}
	var payload JWTPayload
	if err := json.Unmarshal(payloadBytes, &payload); err != nil {
		return nil, false
	}
	if payload.Sub == "" || payload.Email == "" || payload.Exp <= time.Now().Unix() {
		return nil, false
	}
	return &payload, true
}

func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func TimingSafeHashEquals(aHex, bHex string) bool {
	a, err1 := hex.DecodeString(aHex)
	b, err2 := hex.DecodeString(bHex)
	if err1 != nil || err2 != nil || len(a) == 0 || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare(a, b) == 1
}

func IsAllowedEmailDomain(email string, allowedDomains []string) bool {
	norm := strings.ToLower(strings.TrimSpace(email))
	at := strings.LastIndexByte(norm, '@')
	if at <= 0 {
		return false
	}
	domain := norm[at+1:]
	for _, allowed := range allowedDomains {
		if strings.ToLower(allowed) == domain {
			return true
		}
	}
	return false
}

func VerifyUserFromToken(conn *sql.DB, token, secret string) (*User, bool) {
	payload, ok := VerifyAccessToken(token, secret)
	if !ok {
		return nil, false
	}
	var id, email, displayName string
	var isAdmin int
	err := conn.QueryRow(
		`SELECT id, email, display_name, is_admin FROM users WHERE id = ? LIMIT 1`,
		payload.Sub,
	).Scan(&id, &email, &displayName, &isAdmin)
	if err != nil {
		return nil, false
	}
	return &User{
		ID:            id,
		Email:         strings.ToLower(email),
		EmailVerified: true,
		DisplayName:   displayName,
		IsAdmin:       isAdmin == 1,
	}, true
}
