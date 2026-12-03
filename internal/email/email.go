package email

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"api-space-go/internal/config"
)

type Message struct {
	Recipient string
	Subject   string
	Content   string
	CC        string
}

type Sender func(ctx context.Context, msg Message) error

var ErrEmailDelivery = errors.New("email delivery failed")

func BuildOTPEmail(purpose, otpCode string, ttlMinutes int) (subject, content string) {
	isRegister := purpose == "register"
	title := "Reset Your Dontool - API Password"
	intro := "Use the verification code below to reset your Dontool - API account password:"
	subject = fmt.Sprintf("[Dontool - API] Password Reset Code: %s", otpCode)
	if isRegister {
		title = "Verify Your Dontool - API Account"
		intro = "Use the verification code below to complete your Dontool - API account registration:"
		subject = fmt.Sprintf("[Dontool - API] Registration Verification Code: %s", otpCode)
	}

	content = strings.Join([]string{
		`<div style="font-family:Inter,system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">`,
		`  <div style="font-size:18px;font-weight:700;color:#4f46e5;margin-bottom:8px;">Dontool - API</div>`,
		fmt.Sprintf(`  <h2 style="font-size:16px;font-weight:600;margin:0 0 12px 0;color:#0f172a;">%s</h2>`, title),
		fmt.Sprintf(`  <p style="font-size:14px;line-height:1.6;margin:0 0 20px 0;color:#334155;">%s</p>`, intro),
		`  <div style="text-align:center;margin:20px 0;padding:16px;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:10px;">`,
		fmt.Sprintf(`    <span style="font-family:JetBrains Mono,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0f172a;">%s</span>`, html.EscapeString(otpCode)),
		`  </div>`,
		fmt.Sprintf(`  <p style="font-size:13px;line-height:1.5;margin:0 0 8px 0;color:#475569;">This code expires in <strong>%d minutes</strong> and can only be used once.</p>`, ttlMinutes),
		`  <p style="font-size:12px;line-height:1.5;margin:0;color:#94a3b8;">If you did not request this code, you can safely ignore this email.</p>`,
		`</div>`,
	}, "\n")
	return subject, content
}

func BuildInvitationEmail(workspaceName, inviterName, role, inviteURL string, expiresHours int) (subject, content string) {
	safeWs := html.EscapeString(workspaceName)
	safeInviter := html.EscapeString(inviterName)
	safeURL := html.EscapeString(inviteURL)
	roleLabel := role
	if len(role) > 0 {
		roleLabel = strings.ToUpper(role[:1]) + role[1:]
	}
	subject = fmt.Sprintf(`[Dontool - API] You're invited to join "%s"`, workspaceName)
	content = strings.Join([]string{
		`<div style="font-family:Inter,system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">`,
		`  <div style="font-size:18px;font-weight:700;color:#4f46e5;margin-bottom:8px;">Dontool - API</div>`,
		`  <h2 style="font-size:16px;font-weight:600;margin:0 0 12px 0;color:#0f172a;">Organization Invitation</h2>`,
		fmt.Sprintf(`  <p style="font-size:14px;line-height:1.6;margin:0 0 18px 0;color:#334155;"><strong>%s</strong> invited you to join <strong>%s</strong> as <strong>%s</strong>.</p>`, safeInviter, safeWs, html.EscapeString(roleLabel)),
		`  <div style="text-align:center;margin:22px 0;">`,
		fmt.Sprintf(`    <a href="%s" style="display:inline-block;padding:12px 24px;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;">Accept Invitation</a>`, safeURL),
		`  </div>`,
		fmt.Sprintf(`  <p style="font-size:12px;line-height:1.5;margin:0 0 8px 0;color:#475569;">Or copy and open this link in your browser:<br /><a href="%s" style="color:#4f46e5;word-break:break-all;">%s</a></p>`, safeURL, safeURL),
		fmt.Sprintf(`  <p style="font-size:12px;line-height:1.5;margin:0;color:#94a3b8;">This one-time invitation link expires in %d hours.</p>`, expiresHours),
		`</div>`,
	}, "\n")
	return subject, content
}

func NewSender(cfg *config.Config) Sender {
	client := &http.Client{Timeout: 15 * time.Second}
	return func(ctx context.Context, msg Message) error {
		if cfg.EmailAPIURL == "" {
			if cfg.NodeEnv == "production" {
				return fmt.Errorf("%w: email gateway is not configured on this server", ErrEmailDelivery)
			}
			log.Printf("[api-space-dev-email] To: %s | Subject: %s", msg.Recipient, msg.Subject)
			return nil
		}

		payload := map[string]string{
			"RECIPIENT":  msg.Recipient,
			"CC":         msg.CC,
			"EMAIL_MASK": cfg.EmailMask,
			"REPLY_TO":   cfg.EmailReplyTo,
			"SUBJECT":    msg.Subject,
			"CONTENT":    msg.Content,
			"ATTACHMENT": "",
			"ACC_NAME":   cfg.EmailAccName,
		}
		raw, err := json.Marshal(payload)
		if err != nil {
			return fmt.Errorf("%w: %v", ErrEmailDelivery, err)
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.EmailAPIURL, bytes.NewReader(raw))
		if err != nil {
			return fmt.Errorf("%w: %v", ErrEmailDelivery, err)
		}
		req.Header.Set("Content-Type", "application/json")
		if cfg.EmailAPIToken != "" {
			req.Header.Set("Token", cfg.EmailAPIToken)
		}

		res, err := client.Do(req)
		if err != nil {
			log.Printf("[api-space-email] network error: %v", err)
			return fmt.Errorf("%w: failed to reach email gateway", ErrEmailDelivery)
		}
		defer res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode >= 300 {
			body, _ := io.ReadAll(io.LimitReader(res.Body, 512))
			log.Printf("[api-space-email] gateway HTTP %d: %s", res.StatusCode, string(body))
			return fmt.Errorf("%w: email gateway returned HTTP %d", ErrEmailDelivery, res.StatusCode)
		}
		return nil
	}
}
