#!/usr/bin/env bash
# main-guard: open an issue when a commit reaches main without a pull request.
# Called by .github/workflows/main-guard.yml; tested by tools/test-main-guard.js
# with a stub `gh` on PATH.
#
# Why the retries: on 2026-12-08, merging PR #180 put seven commits on main,
# and for ONE of them `commits/{sha}/pulls` still answered [] seconds after
# the push. GitHub's commit-to-PR index catches up a little later (that same
# commit answered [180] minutes afterwards), so a single look opened a false
# "no pull request" issue (#184). Two defences:
#   1. A commit inside the pull request that the pushed head belongs to is
#      covered, whatever its own lookup says. That is the normal merge case.
#   2. A commit that still looks PR-less is looked up again, MG_TRIES times,
#      MG_WAIT seconds apart, before it counts. A real direct push still opens
#      the issue, about MG_WAIT * (MG_TRIES - 1) seconds later.
#
# Env: REPO, COMMITS (the push event's commits, as JSON), PUSHER, HEAD_SHA.
# Optional: MG_TRIES (default 4), MG_WAIT (default 15).
set -euo pipefail
tries="${MG_TRIES:-4}"
wait_s="${MG_WAIT:-15}"

pending="$(jq -r '.[].id' <<<"$COMMITS" | tr '\n' ' ')"
for ((i = 1; i <= tries; i++)); do
  covered=""
  for pr in $(gh api "repos/$REPO/commits/$HEAD_SHA/pulls" --jq '.[].number'); do
    covered="$covered $(gh api "repos/$REPO/pulls/$pr/commits?per_page=100" --jq '.[].sha' | tr '\n' ' ')"
  done
  still=""
  for sha in $pending; do
    case " $covered " in *" $sha "*) continue ;; esac
    n="$(gh api "repos/$REPO/commits/$sha/pulls" --jq 'length')"
    if [ "$n" = "0" ]; then still="$still $sha"; fi
  done
  pending="$(echo $still)"
  if [ -z "$pending" ]; then echo "Every commit came through a pull request."; exit 0; fi
  if [ "$i" -lt "$tries" ]; then sleep "$wait_s"; fi
done

orphans=""
for sha in $pending; do orphans="$orphans- $sha"$'\n'; done
body="$(printf 'These commits reached `main` without a pull request (pushed by %s):\n\n%s\nCheck them, then close this issue.' "$PUSHER" "$orphans")"
gh api "repos/$REPO/issues" -f title="Commit on main without a pull request" -f body="$body" --jq .html_url
