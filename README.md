# Dontool - API (Go Single-Binary Server & Wails Desktop)

Self-hosted Go platform for **Dontool - API** (*DataOn Collaborative REST API Client*):

- **Single-Binary Server (`cmd/api-space`)** — embeds the React + PWA frontend (`web/dist`) via `go:embed`, uses pure-Go SQLite (`modernc.org/sqlite`, `CGO_ENABLED=0`), and serves both UI (`/`) and Control API (`/api/*`) on **1 single port (`47832`)** with ~15–25 MB RAM.
- **Native Desktop App (`desktop/`)** — Wails v2 client for **macOS (`.dmg`)**, **Windows (`.exe`)**, and **Linux** with a pre-login **Connect to Server** screen, CORS-free Go server bridge, **Local Go HTTP Runner** (hit `localhost` & LAN APIs directly + opt-in *Allow Insecure TLS*), and native **OpenCollection (YAML)** folder import/export.

100% compatible with the existing SQLite database (`api-space.db`) and bcrypt password hashes.

---

## Build Server Binaries (Linux, Windows, macOS)

```bash
# 1. Install frontend dependencies (first time only)
make frontend-install

# 2. Sync latest Web + PWA frontend build from ./frontend
make sync-web

# 3. Run all tests (frontend + Go server + desktop)
make frontend-test && make test-all

# 3. Cross-compile Linux amd64 binary (zero CGO)
make build-linux
# Output: bin/dontool-api-server-linux

# Or build all server platforms at once:
make build-server-all
# Outputs:
#   bin/dontool-api-server-linux
#   bin/dontool-api-server-windows.exe
#   bin/dontool-api-server-mac-intel
#   bin/dontool-api-server-mac-arm64
```

---

## Build Desktop App (Wails v2)

```bash
# 1. Sync Desktop frontend build (no PWA/SW) from ./frontend
make sync-desktop

# 2. Build macOS DMGs (Apple Silicon + Intel)
make desktop-build-mac-dmg
# Outputs:
#   desktop/build/bin/dontool-api-mac-arm64.dmg
#   desktop/build/bin/dontool-api-mac-intel.dmg

# 3. Cross-compile Windows x64 GUI .exe directly from macOS/Linux
make desktop-build-win
# Output:
#   desktop/build/bin/dontool-api-windows.exe
```

> Linux Desktop (`dontool-api-linux`) is built on Linux (`libgtk-3-dev` + `libwebkit2gtk-4.0-dev`) or automatically via GitHub Actions (`.github/workflows/release-desktop.yml`).

---

## Deploy Server to VPS (No Docker, No Node.js Required)

### 1. Copy Binary to VPS
```bash
ssh ubuntu@<VPS_IP> "sudo mkdir -p /opt/apps/dontool-api && sudo chown ubuntu:ubuntu /opt/apps/dontool-api"
scp bin/dontool-api-server-linux ubuntu@<VPS_IP>:/opt/apps/dontool-api/dontool-api
scp .env.example ubuntu@<VPS_IP>:/opt/apps/dontool-api/.env
```

### 2. Configure `.env` on VPS
```bash
ssh ubuntu@<VPS_IP>
cd /opt/apps/dontool-api
chmod +x dontool-api
nano .env
```
Set `JWT_SECRET` (`openssl rand -hex 32`), `APP_PUBLIC_URL=https://dontool-api.domainkamu.com`, `EMAIL_API_URL`, `EMAIL_API_TOKEN`, `EMAIL_ACC_NAME`.

### 3. Setup `systemd` Service
```bash
sudo tee /etc/systemd/system/dontool-api.service > /dev/null <<'EOF'
[Unit]
Description=Dontool - API (Go Single Binary)
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/apps/dontool-api
EnvironmentFile=/opt/apps/dontool-api/.env
ExecStart=/opt/apps/dontool-api/dontool-api
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now dontool-api
curl http://127.0.0.1:47832/health
```

### 4. Setup Nginx + HTTPS (for Web PWA Install)
```nginx
server {
    listen 80;
    server_name dontool-api.domainkamu.com;
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:47832;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 65s;
    }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/dontool-api /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d dontool-api.domainkamu.com
```

### Update VPS Later
```bash
make sync-web && make build-linux
scp bin/dontool-api-server-linux ubuntu@<VPS_IP>:/opt/apps/dontool-api/dontool-api.new && \
ssh ubuntu@<VPS_IP> "mv /opt/apps/dontool-api/dontool-api.new /opt/apps/dontool-api/dontool-api && chmod +x /opt/apps/dontool-api/dontool-api && sudo systemctl restart dontool-api"
```
