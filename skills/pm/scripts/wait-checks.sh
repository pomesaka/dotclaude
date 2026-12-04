#!/usr/bin/env bash
# Waits until every check of a PR has finished, then prints them.
# Usage: wait-checks.sh <owner/repo> <pr-number>
# Exits 0 when all passed or were skipped, 1 otherwise.
# WHY not /steward: it starts only from a line the user types, watches one PR per session on a checked-out branch, pushes its own fixes, and never merges (code.claude.com/docs/en/ship-command, 2026-12-05).
set -u
repo="$1"
pr="$2"
# WHY sleep first: right after push, gh pr checks prints nothing until the runs are queued.
sleep 30
while true; do
  out="$(gh pr checks "$pr" --repo "$repo" 2>&1)"
  # WHY "no checks reported": just after a push, gh says so until the runs are queued.
  if [ -z "$out" ] || printf '%s\n' "$out" | rg -q '\t(pending|queued|in_progress)\t|no checks reported'; then
    sleep 30
    continue
  fi
  printf '%s\n' "$out"
  if printf '%s\n' "$out" | rg -q '\t(fail|cancel)'; then
    exit 1
  fi
  exit 0
done
