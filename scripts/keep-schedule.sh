#!/usr/bin/env bash
# GitHub pauses scheduled workflows in public repositories after 60 days without repository activity.
# This writes a small heartbeat file to the default branch about once every 3 weeks.
set -euo pipefail

FILE=".github/last-run.txt"
today="$(date -u +%Y-%m-%d)"
age=999
if [ -f "$FILE" ]; then
  last="$(tr -d '[:space:]' < "$FILE")"
  last_ts="$(date -u -d "$last" +%s 2>/dev/null || echo 0)"
  now_ts="$(date -u +%s)"
  if [ "$last_ts" -gt 0 ]; then
    age=$(( (now_ts - last_ts) / 86400 ))
  fi
fi

if [ "$age" -lt 20 ]; then
  echo "Schedule heartbeat is ${age} day(s) old. No commit needed."
  exit 0
fi

echo "$today" > "$FILE"
git config user.name "JobLoop Agent"
git config user.email "jobloop-agent@users.noreply.github.com"
git add "$FILE"
git commit -q -m "Keep the JobLoop schedule active [skip ci]"
git push -q origin "HEAD:${DEFAULT_BRANCH:-main}"
echo "Schedule heartbeat updated."
