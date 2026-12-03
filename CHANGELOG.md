# Changelog

All notable changes to **Dontool - API** (Self-Hosted Server, Web, and Desktop) are documented here.

## [v1.0.0] - 2026-12-03

Initial public release of the self-hosted **Dontool - API** (*DataOn Collaborative REST API Client*) platform — powered by a single-binary Go + SQLite server and native Wails v2 Desktop clients.

### Highlights
- **Single-Binary Self-Hosted Server**
  - Pure Go (`CGO_ENABLED=0`) with embedded SQLite (`modernc.org/sqlite`, WAL mode) and embedded React/PWA frontend — deploy to any Linux VPS without Docker or Node.js.
  - Hardened JWT + rotating Refresh Token + 6-digit **Email OTP** auth (5-minute TTL, 60s resend cooldown, IP & email rate limits, 5-attempt lockout, atomic transaction checks).
  - First registered user automatically becomes Admin; supports **multi-owner organizations** (with last-owner protection) and **email invitations**.
- **Native Desktop App (Wails v2)**
  - Dedicated Desktop builds for **macOS (Apple Silicon & Intel `.dmg`)**, **Windows x64 (`.exe`)**, and **Linux x64**.
  - **Connect to Server** pre-login screen with automatic `/health` check, **Recent Servers**, and **Change Server** (full session + local IndexedDB cache reset).
  - **Local Go HTTP Runner** (no Server Proxy needed on Desktop) — hit `http://localhost` and private LAN APIs directly without CORS, with an opt-in **Allow Insecure TLS** toggle for self-signed certificates.
  - CORS-free Go bridge for Auth/Sync/Workspace communication (works seamlessly with plain HTTP VPS IPs).
- **OpenCollection (YAML) Level 1 Support**
  - Import OpenCollection from local folders (native OS folder picker on Desktop, folder picker on Web), `.zip` archives, or single `.yml`/`.yaml` files.
  - Export selected collections, folders, requests, and environments to OpenCollection YAML (`.zip` or direct local folder on Desktop) with secret variable values stripped by default (`Include secret values` opt-in checkbox).
- **REST Client Enhancements**
  - Server-side HTTP Proxy (Web mode) preserving all response headers (including multiple `Set-Cookie`) and up to **20 MiB** binary/file inline preview & real file download.
  - Inline `{{variable}}` green/red pill highlighting across URL, Params, Headers, URL-Encoded, and Multipart inputs.
  - Multipart row delete & enable/disable controls, plus uniform `<select>` input styling across light & dark themes.

### Release Artifacts
| Target | File |
| --- | --- |
| Desktop — macOS (Apple Silicon) | `dontool-api-mac-arm64.dmg` |
| Desktop — macOS (Intel) | `dontool-api-mac-intel.dmg` |
| Desktop — Windows (x64) | `dontool-api-windows.exe` |
| Desktop — Linux (x64) | `dontool-api-linux` |
| Server — Linux (x64) | `dontool-api-server-linux` |
| Server — Windows (x64) | `dontool-api-server-windows.exe` |
| Server — macOS (Intel) | `dontool-api-server-mac-intel` |
| Server — macOS (Apple Silicon) | `dontool-api-server-mac-arm64` |
