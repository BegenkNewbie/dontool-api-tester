package server

import (
	"errors"
	"net/http"

	"api-space-go/pkg/httpclient"
)

func (s *Server) handleProxy(w http.ResponseWriter, r *http.Request, requestID string) {
	var req httpclient.Request
	if err := readJSON(r, 10<<20, &req); err != nil {
		writeAPIError(w, r, requestID, err)
		return
	}

	// Server proxy always enforces strict TLS and blocks cloud metadata endpoint
	req.AllowInsecureTLS = false
	req.BlockMetadataEndpoint = true

	res, err := httpclient.Execute(r.Context(), req)
	if err != nil {
		var execErr *httpclient.ExecError
		if errors.As(err, &execErr) {
			writeAPIError(w, r, requestID, newAPIError(execErr.HTTPStatus, execErr.Code, execErr.Message))
			return
		}
		writeAPIError(w, r, requestID, newAPIError(http.StatusBadGateway, "CORS_OR_NETWORK", err.Error()))
		return
	}

	writeJSON(w, r, http.StatusOK, map[string]any{
		"status":        res.Status,
		"statusText":    res.StatusText,
		"headers":       res.Headers,
		"durationMs":    res.DurationMs,
		"bytes":         res.Bytes,
		"encoding":      res.Encoding,
		"body":          res.Body,
		"truncated":     res.Truncated,
		"transportMode": "proxy",
	})
}
