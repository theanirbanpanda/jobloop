#!/usr/bin/env bash
# Remove the JobLoop macOS LaunchAgent. Your data in ./data is kept.
set -euo pipefail

LABEL="com.jobloop.agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST"

echo "JobLoop background service removed. Your data folder was not changed."
