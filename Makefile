.PHONY: frontend-install frontend-test sync-web sync-desktop build build-linux build-server-all desktop-dev desktop-build desktop-build-mac-dmg desktop-build-win test test-all run

WEB_SRC_DIR ?= ./frontend
PNPM ?= npx --yes pnpm@9.15.4

frontend-install:
	cd $(WEB_SRC_DIR) && $(PNPM) install

frontend-test:
	cd $(WEB_SRC_DIR) && $(PNPM) -r typecheck && $(PNPM) -r test

# Rebuild Web + PWA frontend and copy into web/dist for API Server go:embed
sync-web:
	cd $(WEB_SRC_DIR) && $(PNPM) --filter @api-space/web build
	rm -rf web/dist
	mkdir -p web/dist
	cp -R $(WEB_SRC_DIR)/apps/web/dist/. web/dist/

# Rebuild Desktop frontend (no PWA/SW) and copy into desktop/frontend/dist for Wails
sync-desktop:
	cd $(WEB_SRC_DIR) && $(PNPM) --filter @api-space/web build:desktop
	rm -rf desktop/frontend/dist
	mkdir -p desktop/frontend/dist
	cp -R $(WEB_SRC_DIR)/apps/web/dist-desktop/. desktop/frontend/dist/

# Build API Server binary for current OS (macOS / Linux)
build:
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/api-space ./cmd/api-space

# Cross-compile static Linux amd64 API Server binary for VPS deployment (no CGO needed)
build-linux:
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/dontool-api-server-linux ./cmd/api-space

# Cross-compile API Server binaries for all platforms (pure Go, CGO_ENABLED=0)
build-server-all:
	mkdir -p bin
	CGO_ENABLED=0 GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/dontool-api-server-linux ./cmd/api-space
	CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/dontool-api-server-windows.exe ./cmd/api-space
	CGO_ENABLED=0 GOOS=darwin  GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/dontool-api-server-mac-intel ./cmd/api-space
	CGO_ENABLED=0 GOOS=darwin  GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o bin/dontool-api-server-mac-arm64 ./cmd/api-space

# Run Wails Desktop app in dev mode (expects frontend dev server or embedded dist)
desktop-dev:
	cd desktop && CGO_ENABLED=1 CGO_LDFLAGS="-framework UniformTypeIdentifiers" go run -tags desktop,dev .

# Build Wails Desktop app for macOS Intel & Apple Silicon
desktop-build:
	cd desktop && mkdir -p build/bin && CGO_ENABLED=1 CGO_LDFLAGS="-framework UniformTypeIdentifiers" go build -tags desktop,production -trimpath -ldflags="-s -w" -o build/bin/dontool-api-mac-intel .
	cd desktop && bash build/package-mac.sh build/bin/dontool-api-mac-intel

# Build macOS DMGs (dontool-api-mac-arm64.dmg + dontool-api-mac-intel.dmg)
desktop-build-mac-dmg:
	cd desktop && mkdir -p build/bin \
		&& CGO_ENABLED=1 GOOS=darwin GOARCH=arm64 CGO_LDFLAGS="-framework UniformTypeIdentifiers" go build -tags desktop,production -trimpath -ldflags="-s -w" -o build/bin/.tmp-arm64 . \
		&& bash build/package-mac.sh build/bin/.tmp-arm64 build/bin/dontool-api-mac-arm64.dmg \
		&& CGO_ENABLED=1 GOOS=darwin GOARCH=amd64 CGO_LDFLAGS="-framework UniformTypeIdentifiers" go build -tags desktop,production -trimpath -ldflags="-s -w" -o build/bin/.tmp-amd64 . \
		&& bash build/package-mac.sh build/bin/.tmp-amd64 build/bin/dontool-api-mac-intel.dmg \
		&& rm -f build/bin/.tmp-arm64 build/bin/.tmp-amd64

# Cross-compile Windows amd64 GUI .exe directly from macOS/Linux (no CGO needed)
desktop-build-win:
	cd desktop && mkdir -p build/bin && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -tags desktop,production -trimpath -ldflags="-s -w -H=windowsgui" -o build/bin/dontool-api-windows.exe .

test:
	go test -v ./...

test-all:
	go test -v ./...
	cd desktop && go test -v ./...

run:
	go run ./cmd/api-space
