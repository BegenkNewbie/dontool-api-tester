package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"api-space-go/pkg/desktopfs"
	"api-space-go/pkg/httpclient"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type App struct {
	ctx context.Context
}

func NewApp() *App {
	return &App{}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) getCtx() context.Context {
	if a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

type HealthResult struct {
	OK      bool   `json:"ok"`
	Status  int    `json:"status"`
	Message string `json:"message,omitempty"`
	Service string `json:"service,omitempty"`
}

func (a *App) HealthCheck(host string) HealthResult {
	base := strings.TrimRight(strings.TrimSpace(host), "/")
	parsed, err := url.Parse(base)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return HealthResult{OK: false, Status: 0, Message: "Invalid server host URL."}
	}

	ctx, cancel := context.WithTimeout(a.getCtx(), 5*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/health", nil)
	if err != nil {
		return HealthResult{OK: false, Status: 0, Message: err.Error()}
	}

	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return HealthResult{OK: false, Status: 0, Message: fmt.Sprintf("Cannot reach server: %v", err)}
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	var payload map[string]any
	_ = json.Unmarshal(raw, &payload)

	service, _ := payload["service"].(string)
	okFlag := resp.StatusCode >= 200 && resp.StatusCode < 300
	if b, exists := payload["ok"].(bool); exists {
		okFlag = okFlag && b
	}
	msg := ""
	if !okFlag {
		msg = fmt.Sprintf("Health check failed (HTTP %d).", resp.StatusCode)
	}
	return HealthResult{
		OK:      okFlag,
		Status:  resp.StatusCode,
		Service: service,
		Message: msg,
	}
}

type ApiRequestPayload struct {
	Host    string            `json:"host"`
	Path    string            `json:"path"`
	Method  string            `json:"method"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}

type ApiResponsePayload struct {
	Status  int               `json:"status"`
	Body    string            `json:"body"`
	Headers map[string]string `json:"headers,omitempty"`
	Error   string            `json:"error,omitempty"`
}

// ApiRequest forwards auth/sync/workspace API calls to the configured API Space server.
// Always uses standard strict TLS verification.
func (a *App) ApiRequest(req ApiRequestPayload) ApiResponsePayload {
	base := strings.TrimRight(strings.TrimSpace(req.Host), "/")
	parsed, err := url.Parse(base)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return ApiResponsePayload{Status: 0, Error: "Invalid server host URL."}
	}

	method := strings.ToUpper(strings.TrimSpace(req.Method))
	if method == "" {
		method = http.MethodGet
	}

	path := req.Path
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}

	var bodyReader io.Reader
	if req.Body != "" && method != http.MethodGet && method != http.MethodHead {
		bodyReader = strings.NewReader(req.Body)
	}

	ctx, cancel := context.WithTimeout(a.getCtx(), 30*time.Second)
	defer cancel()

	outReq, err := http.NewRequestWithContext(ctx, method, base+path, bodyReader)
	if err != nil {
		return ApiResponsePayload{Status: 0, Error: err.Error()}
	}
	for k, v := range req.Headers {
		outReq.Header.Set(k, v)
	}

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(outReq)
	if err != nil {
		return ApiResponsePayload{Status: 0, Error: fmt.Sprintf("Network error reaching server: %v", err)}
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 20*1024*1024))
	if err != nil {
		return ApiResponsePayload{Status: 0, Error: "Failed reading server response."}
	}

	outHeaders := make(map[string]string, len(resp.Header))
	for k, vals := range resp.Header {
		if len(vals) > 0 {
			outHeaders[strings.ToLower(k)] = vals[0]
		}
	}

	return ApiResponsePayload{
		Status:  resp.StatusCode,
		Body:    string(raw),
		Headers: outHeaders,
	}
}

type DesktopHttpExecResult struct {
	Status     int                 `json:"status"`
	StatusText string              `json:"statusText"`
	Headers    []httpclient.Header `json:"headers"`
	DurationMs int                 `json:"durationMs"`
	Bytes      int                 `json:"bytes"`
	Encoding   string              `json:"encoding"`
	Body       string              `json:"body"`
	Truncated  bool                `json:"truncated"`
	Error      string              `json:"error,omitempty"`
}

// ExecuteHttpRequest runs API requests directly from the user's machine via Go net/http.
func (a *App) ExecuteHttpRequest(req httpclient.Request) DesktopHttpExecResult {
	req.BlockMetadataEndpoint = false
	res, err := httpclient.Execute(a.getCtx(), req)
	if err != nil {
		return DesktopHttpExecResult{Error: err.Error()}
	}
	return DesktopHttpExecResult{
		Status:     res.Status,
		StatusText: res.StatusText,
		Headers:    res.Headers,
		DurationMs: res.DurationMs,
		Bytes:      res.Bytes,
		Encoding:   res.Encoding,
		Body:       res.Body,
		Truncated:  res.Truncated,
	}
}

type FolderPickResult struct {
	Cancelled  bool              `json:"cancelled"`
	FolderName string            `json:"folderName,omitempty"`
	Files      map[string]string `json:"files,omitempty"`
	Error      string            `json:"error,omitempty"`
}

func (a *App) PickOpenCollectionFolder() FolderPickResult {
	dir, err := runtime.OpenDirectoryDialog(a.getCtx(), runtime.OpenDialogOptions{
		Title: "Select OpenCollection Folder",
	})
	if err != nil {
		return FolderPickResult{Error: err.Error()}
	}
	if strings.TrimSpace(dir) == "" {
		return FolderPickResult{Cancelled: true}
	}
	files, err := desktopfs.ReadOpenCollectionDir(dir)
	if err != nil {
		return FolderPickResult{Error: err.Error()}
	}
	return FolderPickResult{
		Cancelled:  false,
		FolderName: filepath.Base(dir),
		Files:      files,
	}
}

type FolderSaveResult struct {
	Cancelled bool   `json:"cancelled"`
	Path      string `json:"path,omitempty"`
	Count     int    `json:"count,omitempty"`
	Error     string `json:"error,omitempty"`
}

func (a *App) SaveOpenCollectionFolder(files map[string]string, suggestedName string) FolderSaveResult {
	dir, err := runtime.OpenDirectoryDialog(a.getCtx(), runtime.OpenDialogOptions{
		Title:                "Select Destination Folder for OpenCollection Export",
		CanCreateDirectories: true,
	})
	if err != nil {
		return FolderSaveResult{Error: err.Error()}
	}
	if strings.TrimSpace(dir) == "" {
		return FolderSaveResult{Cancelled: true}
	}

	target := dir
	if clean := strings.TrimSpace(suggestedName); clean != "" {
		target = filepath.Join(dir, filepath.Base(clean))
	}

	n, err := desktopfs.WriteOpenCollectionDir(target, files)
	if err != nil {
		return FolderSaveResult{Error: err.Error()}
	}
	return FolderSaveResult{
		Cancelled: false,
		Path:      target,
		Count:     n,
	}
}
