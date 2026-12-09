#!/usr/bin/env bash
# Each acceptance script uses fresh Playwright browser state. Keep the
# shared loopback test server(s), but limit independent browser jobs.
set -euo pipefail
parallelism=${BROWSER_JOBS:-2}
case "$parallelism" in 1|2|3|4) ;; *) echo "BROWSER_JOBS must be 1 through 4" >&2; exit 2 ;; esac
if (($# == 0)); then echo "Give at least one browser suite" >&2; exit 2; fi
for suite in "$@"; do
  if [[ ! "$suite" =~ ^test/[a-z0-9_]+\.py$ || ! -f "$suite" ]]; then
    echo "Invalid browser suite: $suite" >&2
    exit 2
  fi
done
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
export BROWSER_SUITE_LOG_DIR="$logs"
run_status=0
printf '%s\0' "$@" | xargs -0 -n 1 -P "$parallelism" bash -c '
  suite=$1
  log=$BROWSER_SUITE_LOG_DIR/${suite##*/}
  if python "$suite" >"$log" 2>&1; then
    printf "PASS %s\n" "$suite"
    touch "$log.ok"
  else
    printf "FAIL %s\n" "$suite" >&2
    exit 1
  fi
' -- || run_status=$?
if ((run_status)); then
  for suite in "$@"; do
    log=$logs/${suite##*/}
    if [[ ! -f "$log.ok" ]]; then
      printf '\n--- %s ---\n' "$suite" >&2
      if [[ -f "$log" ]]; then cat "$log" >&2; else echo "Suite did not run" >&2; fi
    fi
  done
  exit 1
fi
