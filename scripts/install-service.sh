#!/usr/bin/env bash
# Install JobLoop as a macOS LaunchAgent so the daily schedule keeps running
# without a terminal window. Run with: npm run service:install
set -euo pipefail

LABEL="com.jobloop.agent"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST="$PLIST_DIR/$LABEL.plist"
# Some terminals export PORT=0; the service always needs a real port.
PORT="${PORT:-8787}"
if [ -z "$PORT" ] || [ "$PORT" = "0" ]; then
  PORT=8787
fi
NODE_BIN="$(command -v node || true)"

if [ -z "$NODE_BIN" ]; then
  echo "Node.js was not found on PATH. Install Node 22 or newer, then run this again." >&2
  exit 1
fi
if [ ! -f "$PROJECT_DIR/dist/web/index.html" ]; then
  echo "Note: dist/web is missing. Run 'npm run build' first so the web UI is available."
fi

TSX_BIN="$PROJECT_DIR/node_modules/.bin/tsx"
if [ ! -x "$TSX_BIN" ]; then
  echo "Dependencies are missing. Run 'npm install' first." >&2
  exit 1
fi

NODE_DIR="$(dirname "$NODE_BIN")"
mkdir -p "$PLIST_DIR" "$PROJECT_DIR/logs"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$TSX_BIN</string>
    <string>$PROJECT_DIR/server/index.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$PROJECT_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key>
    <string>production</string>
    <key>PORT</key>
    <string>$PORT</string>
    <key>HOST</key>
    <string>127.0.0.1</string>
    <key>PATH</key>
    <string>$NODE_DIR:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$PROJECT_DIR/logs/jobloop.out.log</string>
  <key>StandardErrorPath</key>
  <string>$PROJECT_DIR/logs/jobloop.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
sleep 1
if ! launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null; then
  # launchd can reject an immediate reload after bootout. One short retry is enough.
  sleep 2
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
fi
launchctl kickstart -k "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true

echo "JobLoop is installed as a background service."
echo "  Open:    http://127.0.0.1:$PORT"
echo "  Logs:    $PROJECT_DIR/logs/jobloop.out.log"
echo "  Stop:    npm run service:uninstall"
echo "The service starts at login and keeps the daily schedule running."
