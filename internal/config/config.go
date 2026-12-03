package config

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	Host                string
	Port                int
	NodeEnv             string
	DatabasePath        string
	JWTSecret           string
	JWTAccessTTLSeconds int
	RefreshTokenTTLDays int
	AllowedEmailDomains []string
	EmailAPIURL         string
	EmailAPIToken       string
	EmailAccName        string
	EmailMask           string
	EmailReplyTo        string
	InviteTTLHours      int
	AppPublicURL        string
	TrustProxy          bool
	AllowedOrigins      map[string]struct{}
	WebDistDir          string
}

func loadDotEnvIfPresent() {
	candidates := []string{".env", filepath.Join("..", ".env")}
	for _, p := range candidates {
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(f)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			eq := strings.IndexByte(line, '=')
			if eq <= 0 {
				continue
			}
			key := strings.TrimSpace(line[:eq])
			val := strings.TrimSpace(line[eq+1:])
			if _, exists := os.LookupEnv(key); !exists {
				_ = os.Setenv(key, val)
			}
		}
		_ = f.Close()
		break
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback, minVal int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < minVal {
		return fallback
	}
	return n
}

func Load() (*Config, error) {
	loadDotEnvIfPresent()

	nodeEnv := getEnv("NODE_ENV", "development")
	isProd := nodeEnv == "production"

	jwtSecret := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	if jwtSecret == "" {
		if isProd {
			return nil, fmt.Errorf("JWT_SECRET environment variable is required in production")
		}
		sum := sha256.Sum256([]byte("api-space-dev-jwt-secret"))
		jwtSecret = hex.EncodeToString(sum[:])
	}

	rawDomains := getEnv("ALLOWED_EMAIL_DOMAINS", "dataon.com")
	var allowedDomains []string
	for _, part := range strings.Split(rawDomains, ",") {
		d := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(part)), "@")
		if d != "" {
			allowedDomains = append(allowedDomains, d)
		}
	}
	if len(allowedDomains) == 0 {
		allowedDomains = []string{"dataon.com"}
	}

	rawOrigins := getEnv("APP_ALLOWED_ORIGINS", "http://localhost:5182,http://127.0.0.1:5182")
	allowedOrigins := make(map[string]struct{})
	for _, part := range strings.Split(rawOrigins, ",") {
		o := strings.TrimSpace(part)
		if o != "" {
			allowedOrigins[o] = struct{}{}
		}
	}

	defaultHost := "127.0.0.1"
	if isProd {
		defaultHost = "0.0.0.0"
	}

	port := getEnvInt("PORT", 0, 1)
	if port == 0 {
		port = getEnvInt("API_PORT", 47832, 1)
	}

	trustProxyDefault := "false"
	if isProd {
		trustProxyDefault = "true"
	}
	trustProxyRaw := strings.ToLower(getEnv("TRUST_PROXY", trustProxyDefault))
	trustProxy := trustProxyRaw == "true" || trustProxyRaw == "1"

	return &Config{
		Host:                getEnv("API_HOST", defaultHost),
		Port:                port,
		NodeEnv:             nodeEnv,
		DatabasePath:        getEnv("DATABASE_PATH", "./data/api-space.db"),
		JWTSecret:           jwtSecret,
		JWTAccessTTLSeconds: getEnvInt("JWT_ACCESS_TTL_SECONDS", 3600, 300),
		RefreshTokenTTLDays: getEnvInt("REFRESH_TOKEN_TTL_DAYS", 30, 1),
		AllowedEmailDomains: allowedDomains,
		EmailAPIURL:         strings.TrimSpace(os.Getenv("EMAIL_API_URL")),
		EmailAPIToken:       strings.TrimSpace(os.Getenv("EMAIL_API_TOKEN")),
		EmailAccName:        getEnv("EMAIL_ACC_NAME", "dataon1"),
		EmailMask:           strings.TrimSpace(os.Getenv("EMAIL_MASK")),
		EmailReplyTo:        strings.TrimSpace(os.Getenv("EMAIL_REPLY_TO")),
		InviteTTLHours:      getEnvInt("INVITE_TTL_HOURS", 72, 1),
		AppPublicURL:        strings.TrimRight(strings.TrimSpace(os.Getenv("APP_PUBLIC_URL")), "/"),
		TrustProxy:          trustProxy,
		AllowedOrigins:      allowedOrigins,
		WebDistDir:          strings.TrimSpace(os.Getenv("WEB_DIST_DIR")),
	}, nil
}
