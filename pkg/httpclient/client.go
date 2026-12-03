package httpclient

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"time"
)

const MaxResponseBytes = 20 * 1024 * 1024 // 20 MiB

var ValidMethods = map[string]bool{
	"GET": true, "HEAD": true, "POST": true, "PUT": true,
	"PATCH": true, "DELETE": true, "OPTIONS": true,
}

var hopByHopHeaders = map[string]bool{
	"host": true, "connection": true, "keep-alive": true,
	"proxy-authenticate": true, "proxy-authorization": true,
	"te": true, "trailer": true, "transfer-encoding": true,
	"upgrade": true, "content-length": true,
}

type Header struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

type KeyValueEntry struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

type MultipartField struct {
	Kind       string `json:"kind"`
	Key        string `json:"key"`
	Value      string `json:"value"`
	FileName   string `json:"fileName"`
	MimeType   string `json:"mimeType"`
	Base64     string `json:"base64"`
	FileBase64 string `json:"fileBase64"`
}

type BodyPayload struct {
	Kind        string           `json:"kind"`
	ContentType string           `json:"contentType"`
	Text        string           `json:"text"`
	Entries     []KeyValueEntry  `json:"entries"`
	Fields      []MultipartField `json:"fields"`
}

type Request struct {
	Method                string      `json:"method"`
	URL                   string      `json:"url"`
	Headers               []Header    `json:"headers"`
	Body                  BodyPayload `json:"body"`
	TimeoutMs             int         `json:"timeoutMs"`
	AllowInsecureTLS      bool        `json:"allowInsecureTls"`
	BlockMetadataEndpoint bool        `json:"-"`
}

type Response struct {
	Status     int      `json:"status"`
	StatusText string   `json:"statusText"`
	Headers    []Header `json:"headers"`
	DurationMs int      `json:"durationMs"`
	Bytes      int      `json:"bytes"`
	Encoding   string   `json:"encoding"`
	Body       string   `json:"body"`
	Truncated  bool     `json:"truncated"`
}

type ExecError struct {
	HTTPStatus int
	Code       string
	Message    string
}

func (e *ExecError) Error() string {
	return e.Message
}

func IsBinaryContentType(contentType, contentDisposition string) bool {
	lower := strings.ToLower(contentType)
	disp := strings.ToLower(contentDisposition)
	if strings.HasPrefix(lower, "text/") || strings.Contains(lower, "json") || strings.Contains(lower, "xml") || strings.Contains(lower, "javascript") {
		return false
	}
	for _, prefix := range []string{"image/", "audio/", "video/", "font/"} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	for _, sub := range []string{
		"octet-stream", "pdf", "zip", "gzip", "x-tar",
		"ms-excel", "msword", "spreadsheetml", "wordprocessingml",
		"presentationml", "vnd.ms-",
	} {
		if strings.Contains(lower, sub) {
			return true
		}
	}
	return strings.Contains(disp, "attachment") && lower == ""
}

func Execute(parentCtx context.Context, req Request) (*Response, error) {
	method := strings.ToUpper(strings.TrimSpace(req.Method))
	if !ValidMethods[method] {
		return nil, &ExecError{HTTPStatus: http.StatusUnprocessableEntity, Code: "VALIDATION_ERROR", Message: "Invalid HTTP method."}
	}

	parsedURL, err := url.Parse(strings.TrimSpace(req.URL))
	if err != nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") || parsedURL.Host == "" {
		return nil, &ExecError{HTTPStatus: http.StatusBadRequest, Code: "INVALID_URL", Message: "Only http:// and https:// URLs are allowed."}
	}
	if req.BlockMetadataEndpoint && parsedURL.Hostname() == "169.254.169.254" {
		return nil, &ExecError{HTTPStatus: http.StatusForbidden, Code: "BLOCKED_TARGET", Message: "Metadata endpoint is blocked."}
	}

	timeoutMs := req.TimeoutMs
	if timeoutMs < 1000 {
		timeoutMs = 30000
	}
	if timeoutMs > 60000 {
		timeoutMs = 60000
	}

	var reqBody io.Reader
	var autoContentType string
	if method != "GET" && method != "HEAD" {
		switch req.Body.Kind {
		case "text":
			reqBody = strings.NewReader(req.Body.Text)
			autoContentType = req.Body.ContentType
		case "urlencoded":
			vals := url.Values{}
			for _, e := range req.Body.Entries {
				vals.Add(e.Key, e.Value)
			}
			reqBody = strings.NewReader(vals.Encode())
			autoContentType = "application/x-www-form-urlencoded"
		case "multipart":
			var buf bytes.Buffer
			mw := multipart.NewWriter(&buf)
			for _, f := range req.Body.Fields {
				if f.Kind == "file" {
					b64 := f.Base64
					if b64 == "" {
						b64 = f.FileBase64
					}
					decoded, decErr := base64.StdEncoding.DecodeString(b64)
					if decErr != nil {
						return nil, &ExecError{HTTPStatus: http.StatusBadRequest, Code: "INVALID_BASE64", Message: "Invalid file payload."}
					}
					mime := f.MimeType
					if mime == "" {
						mime = "application/octet-stream"
					}
					h := make(textproto.MIMEHeader)
					h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`,
						strings.ReplaceAll(f.Key, `"`, `\"`),
						strings.ReplaceAll(f.FileName, `"`, `\"`),
					))
					h.Set("Content-Type", mime)
					part, pErr := mw.CreatePart(h)
					if pErr == nil {
						_, _ = part.Write(decoded)
					}
				} else {
					_ = mw.WriteField(f.Key, f.Value)
				}
			}
			_ = mw.Close()
			reqBody = &buf
			autoContentType = mw.FormDataContentType()
		}
	}

	ctx, cancel := context.WithTimeout(parentCtx, time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()

	outReq, err := http.NewRequestWithContext(ctx, method, parsedURL.String(), reqBody)
	if err != nil {
		return nil, &ExecError{HTTPStatus: http.StatusBadRequest, Code: "INVALID_URL", Message: err.Error()}
	}

	for _, h := range req.Headers {
		k := strings.TrimSpace(h.Key)
		if k == "" || hopByHopHeaders[strings.ToLower(k)] {
			continue
		}
		if req.Body.Kind == "multipart" && strings.EqualFold(k, "content-type") {
			continue
		}
		outReq.Header.Add(k, h.Value)
	}
	if autoContentType != "" && outReq.Header.Get("Content-Type") == "" {
		outReq.Header.Set("Content-Type", autoContentType)
	}

	transport := http.DefaultTransport.(*http.Transport).Clone()
	if req.AllowInsecureTLS {
		transport.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} //nolint:gosec // explicit user opt-in for local self-signed endpoints
	}

	started := time.Now()
	client := &http.Client{
		Timeout:   time.Duration(timeoutMs) * time.Millisecond,
		Transport: transport,
	}
	resp, err := client.Do(outReq)
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, &ExecError{HTTPStatus: http.StatusGatewayTimeout, Code: "TIMEOUT", Message: fmt.Sprintf("Request timed out after %d ms.", timeoutMs)}
		}
		return nil, &ExecError{HTTPStatus: http.StatusBadGateway, Code: "CORS_OR_NETWORK", Message: fmt.Sprintf("Could not reach target endpoint (%v).", err)}
	}
	defer resp.Body.Close()

	respHeaders := make([]Header, 0, len(resp.Header))
	for k, vals := range resp.Header {
		lowerK := strings.ToLower(k)
		for _, v := range vals {
			respHeaders = append(respHeaders, Header{Key: lowerK, Value: v})
		}
	}

	limited := io.LimitReader(resp.Body, MaxResponseBytes+1)
	rawBytes, err := io.ReadAll(limited)
	if err != nil {
		return nil, &ExecError{HTTPStatus: http.StatusBadGateway, Code: "CORS_OR_NETWORK", Message: "Failed reading upstream response body."}
	}

	truncated := false
	if len(rawBytes) > MaxResponseBytes {
		rawBytes = rawBytes[:MaxResponseBytes]
		truncated = true
	}

	durationMs := int(time.Since(started).Milliseconds())
	binary := IsBinaryContentType(resp.Header.Get("Content-Type"), resp.Header.Get("Content-Disposition"))

	encoding := "utf8"
	bodyOut := string(rawBytes)
	if binary {
		encoding = "base64"
		bodyOut = base64.StdEncoding.EncodeToString(rawBytes)
	}

	statusText := strings.TrimSpace(strings.TrimPrefix(resp.Status, fmt.Sprintf("%d", resp.StatusCode)))
	if statusText == "" {
		statusText = http.StatusText(resp.StatusCode)
	}

	return &Response{
		Status:     resp.StatusCode,
		StatusText: statusText,
		Headers:    respHeaders,
		DurationMs: durationMs,
		Bytes:      len(rawBytes),
		Encoding:   encoding,
		Body:       bodyOut,
		Truncated:  truncated,
	}, nil
}
