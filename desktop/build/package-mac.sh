#!/usr/bin/env bash
set -euo pipefail

BIN_PATH="${1:-build/bin/api-space-mac-arm64}"
DMG_OUT="${2:-}"
APP_DIR="build/bin/Dontool - API.app"
ICON_PNG="build/appicon.png"

rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"
cp "$BIN_PATH" "$APP_DIR/Contents/MacOS/api-space-desktop"
chmod +x "$APP_DIR/Contents/MacOS/api-space-desktop"

if [ -f "$ICON_PNG" ] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_DIR="$(mktemp -d)/AppIcon.iconset"
  mkdir -p "$ICONSET_DIR"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_PNG" --out "$ICONSET_DIR/icon_${size}x${size}.png" >/dev/null
    dbl=$((size * 2))
    if [ "$dbl" -le 512 ]; then
      sips -z "$dbl" "$dbl" "$ICON_PNG" --out "$ICONSET_DIR/icon_${size}x${size}@2x.png" >/dev/null
    fi
  done
  iconutil -c icns "$ICONSET_DIR" -o "$APP_DIR/Contents/Resources/iconfile.icns" || true
  rm -rf "$(dirname "$ICONSET_DIR")"
fi

cat > "$APP_DIR/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleName</key>
  <string>Dontool - API</string>
  <key>CFBundleExecutable</key>
  <string>api-space-desktop</string>
  <key>CFBundleIdentifier</key>
  <string>com.dataon.dontool.api</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleIconFile</key>
  <string>iconfile</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsArbitraryLoads</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true

if [ -n "$DMG_OUT" ]; then
  STAGE_DIR="$(mktemp -d)"
  cp -R "$APP_DIR" "$STAGE_DIR/Dontool - API.app"
  ln -s /Applications "$STAGE_DIR/Applications"
  rm -f "$DMG_OUT"
  hdiutil create -volname "Dontool - API" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_OUT" >/dev/null
  rm -rf "$STAGE_DIR"
  echo "Packaged DMG: $DMG_OUT"
else
  echo "Packaged APP: $APP_DIR"
fi
