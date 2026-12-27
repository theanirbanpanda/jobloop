#!/usr/bin/env bash
# Decide whether this event runs the agent, and handle the pause / resume issues from the site.
# Outputs: run=true|false, paused=true|false
set -euo pipefail

EVENT="${EVENT_NAME:-}"
ISSUE="${ISSUE_NUMBER:-}"
LABELS=" ${ISSUE_LABELS:-} "

out() { echo "$1=$2" >> "$GITHUB_OUTPUT"; }

has_label() {
  case "$LABELS" in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

open_paused() {
  gh issue list --repo "$GITHUB_REPOSITORY" --label agent-paused --state open --limit 50 --json number --jq 'length'
}

if [ "$EVENT" = "issues" ] && [ -n "$ISSUE" ]; then
  if has_label "pause-agent"; then
    out run false
    out apply false
    out paused true
    if has_label "agent-paused"; then
      exit 0
    fi
    gh issue edit "$ISSUE" --repo "$GITHUB_REPOSITORY" --add-label agent-paused >/dev/null
    gh issue comment "$ISSUE" --repo "$GITHUB_REPOSITORY" --body "Automatic searches are paused. Close this issue or press \"Resume automatic runs\" on the site to turn them back on. The \"Search jobs now\" button still works." >/dev/null
    echo "Automatic searches are paused."
    exit 0
  fi

  if has_label "resume-agent"; then
    for n in $(gh issue list --repo "$GITHUB_REPOSITORY" --label agent-paused --state open --limit 50 --json number --jq '.[].number'); do
      gh issue close "$n" --repo "$GITHUB_REPOSITORY" --comment "Automatic searches are back on." >/dev/null
    done
    gh issue close "$ISSUE" --repo "$GITHUB_REPOSITORY" >/dev/null
    out run false
    out apply false
    out paused false
    echo "Automatic searches are back on."
    exit 0
  fi

  if has_label "update-preferences" || has_label "upload-resume" || has_label "add-job"; then
    out run false
    out apply true
    if [ "$(open_paused)" -gt 0 ]; then out paused true; else out paused false; fi
    echo "A preferences, resume or job link update was requested from the site."
    exit 0
  fi

  if has_label "run-agent"; then
    out run true
    if [ "$(open_paused)" -gt 0 ]; then out paused true; else out paused false; fi
    echo "Manual search requested. The pause switch does not block it."
    exit 0
  fi
fi

# Scheduled or manually dispatched workflow.
PAUSED=false
if [ "$(open_paused)" -gt 0 ]; then PAUSED=true; fi
out paused "$PAUSED"
if [ "$EVENT" = "schedule" ] && [ "$PAUSED" = "true" ]; then
  out run false
  echo "Automatic searches are paused. Skipping this scheduled run."
  exit 0
fi
out run true
echo "Running the agent (paused=$PAUSED)."
