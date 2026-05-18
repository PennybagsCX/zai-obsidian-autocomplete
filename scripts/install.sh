#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="${HOME}/.local/share/zai-obsidian-proxy"
LAUNCH_AGENTS="${HOME}/Library/LaunchAgents"
PLIST_NAME="com.zai.obsidian-proxy"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "==> Installing zai-obsidian-proxy..."

# Create install directory
mkdir -p "$INSTALL_DIR"

# Copy proxy script
cp "$PROJECT_DIR/proxy/proxy.mjs" "$INSTALL_DIR/proxy.mjs"
chmod +x "$INSTALL_DIR/proxy.mjs"
echo "    Copied proxy.mjs -> $INSTALL_DIR/proxy.mjs"

# Resolve Node.js path (user may use volta, nvm, or system node)
NODE_PATH="$(command -v node)"
echo "    Using Node.js at: $NODE_PATH"

# Build plist with resolved node path
sed "s|/Users/dts/.volta/bin/node|$NODE_PATH|g" \
  "$PROJECT_DIR/plist/$PLIST_NAME.plist" \
  > "$LAUNCH_AGENTS/$PLIST_NAME.plist"

echo "    Installed plist -> $LAUNCH_AGENTS/$PLIST_NAME.plist"

# Load the launchd agent
launchctl unload "$LAUNCH_AGENTS/$PLIST_NAME.plist" 2>/dev/null || true
launchctl load "$LAUNCH_AGENTS/$PLIST_NAME.plist"
echo "    Loaded launchd agent"

# Wait and verify
sleep 2
if curl -s http://127.0.0.1:11435/health | grep -q "ok"; then
  echo "==> Proxy is running on :11435"
else
  echo "==> WARNING: Proxy not responding on :11435. Check /tmp/zai-obsidian-proxy.err"
  exit 1
fi

echo ""
echo "==> Next steps:"
echo "    1. Open Obsidian -> Settings -> Community Plugins -> Browse"
echo "    2. Search for 'Copilot Auto Completion' and install it"
echo "    3. Configure the plugin (see README.md for settings)"
echo "    4. Toggle the plugin ON and start typing"
