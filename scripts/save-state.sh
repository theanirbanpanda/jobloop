#!/usr/bin/env bash
# Save the agent database, resumes and screenshots to the "state" branch so the next run continues from it.
set -euo pipefail

STATE_DIR="$(mktemp -d)"
trap 'rm -rf "$STATE_DIR"' EXIT

git init -q "$STATE_DIR"
git -C "$STATE_DIR" remote add origin "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
if git -C "$STATE_DIR" fetch -q --depth=1 origin state 2>/dev/null; then
  git -C "$STATE_DIR" checkout -q FETCH_HEAD
fi

rm -rf "$STATE_DIR/data"
mkdir -p "$STATE_DIR/data"
cp data/jobloop.db "$STATE_DIR/data/jobloop.db"
if [ -d data/resumes ]; then
  cp -R data/resumes "$STATE_DIR/data/resumes"
fi
if [ -d data/screenshots ]; then
  cp -R data/screenshots "$STATE_DIR/data/screenshots"
  # Keep the state folder small: keep the 20 newest screenshots.
  find "$STATE_DIR/data/screenshots" -type f -name '*.png' -print0 2>/dev/null \
    | xargs -0 ls -t 2>/dev/null | tail -n +21 | xargs rm -f 2>/dev/null || true
fi

git -C "$STATE_DIR" add -A
if git -C "$STATE_DIR" diff --cached --quiet; then
  echo "Agent state did not change."
  exit 0
fi

git -C "$STATE_DIR" -c user.name="JobLoop Agent" -c user.email="jobloop-agent@users.noreply.github.com" \
  commit -q -m "Update agent state [skip ci]"
git -C "$STATE_DIR" push -q origin HEAD:refs/heads/state
echo "Agent state saved to the state branch."
