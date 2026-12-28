#!/usr/bin/env bash
# Waits until every check of a PR has finished, then prints them.
# Usage: wait-checks.sh <owner/repo> <pr-number>
# Exits 0 when all passed or were skipped, 1 otherwise, 2 when the PR does not move to the head of its branch.
# WHY not /steward: it starts only from a line the user types, watches one PR per session on a checked-out branch, pushes its own fixes, and never merges (code.claude.com/docs/en/ship-command, 2026-12-05).
set -u
repo="$1"
pr="$2"
# WHY sleep first: right after push, gh pr checks prints nothing until the runs are queued.
sleep 30
# WHY wait for the head: gh pr checks reads the checks of the PR's last commit. GitHub moves the PR to a pushed commit
# a moment after the branch moves, and until then the passed checks of the commit before are read as the result.
# The branch ref moves before git push returns, so the PR is caught up when its headRefOid is the ref's sha.
head="$(gh pr view "$pr" --repo "$repo" --json headRefName,headRepository,headRepositoryOwner \
  --jq '"\(.headRepositoryOwner.login)/\(.headRepository.name) \(.headRefName)"')"
head_repo="${head%% *}"
head_branch="${head#* }"
tries=0
while true; do
  # A branch deleted after a merge has no ref: the PR's last commit is then the final one
  ref="$(gh api "repos/$head_repo/git/ref/heads/$head_branch" --jq .object.sha 2>/dev/null)" || break
  oid="$(gh pr view "$pr" --repo "$repo" --json headRefOid --jq .headRefOid)"
  [ "$oid" = "$ref" ] && break
  tries=$((tries + 1))
  if [ "$tries" -ge 20 ]; then
    echo "wait-checks.sh: PR #$pr still points at $oid, not $ref, the head of $head_branch, after 5 minutes" >&2
    exit 2
  fi
  sleep 15
done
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
