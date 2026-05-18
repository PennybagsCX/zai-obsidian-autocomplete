#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="${HOME}/.local/share/zai-obsidian-proxy"
LAUNCH_AGENTS="${HOME}/Library/LaunchAgents"
PLIST_NAME="com.zai.obsidian-proxy"

echo "==> Uninstalling zai-obsidian-proxy..."

# Unload launchd agent
if launchctl list | grep -q "$PLIST_NAME"; then
  launchctl unload "$LAUNCH_AGENTS/$PLIST_NAME.plist" 2>/dev/null || true
  echo "    Unloaded launchd agent"
fi

# Remove plist
if [ -f "$LAUNCH_AGENTS/$PLIST_NAME.plist" ]; then
  rm "$LAUNCH_AGENTS/$PLIST_NAME.plist"
  echo "    Removed plist"
fi

# Remove proxy files
if [ -d "$INSTALL_DIR" ]; then
  rm -rf "$INSTALL_DIR"
  echo "    Removed $INSTALL_DIR"
fi

# Remove logs
rm -f /tmp/zai-obsidian-proxy.log /tmp/zai-obsidian-proxy.err /tmp/zai-obsidian-proxy-detailed.log
echo "    Cleaned up logs"

echo "==> Uninstalled. The Obsidian plugin itself remains (disable it manually if desired)."
