#!/bin/sh
# Wraps the debug sf-desktop binary in a minimal unsigned Superfocus.app so
# macOS can route superfocus:// links to it (LSRegisterURL needs an Info.plist).
# Unsigned build: sign and notarize later (GTD-275).
set -eu
cd "$(dirname "$0")/.."
cargo build -p sf-desktop --offline
APP="target/debug/Superfocus.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp target/debug/sf-desktop "$APP/Contents/MacOS/sf-desktop"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>sf-desktop</string>
  <key>CFBundleIdentifier</key><string>me.superfocus.clone.rust</string>
  <key>CFBundleName</key><string>Superfocus</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>Superfocus</string>
      <key>CFBundleURLSchemes</key><array><string>superfocus</string></array>
    </dict>
  </array>
</dict>
</plist>
PLIST
/usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes:0:CFBundleURLSchemes:0' "$APP/Contents/Info.plist"
