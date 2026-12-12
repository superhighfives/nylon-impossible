#!/bin/bash
# The machine-wide lock on the shared CI Mac (#844). Every job on it takes
# the lock before it builds and releases it when it ends, so two jobs never
# run at once and the simulator is quiet for the timing checks. London
# (superhighfives/london) runs on the same Mac and copies this script.
#
#   ci-mac-lock.sh take      wait for the lock, then hold it
#   ci-mac-lock.sh release   free the lock, if this job holds it
#
# The lock is a directory (macOS has no flock), made whole beside it and
# renamed into place, which fails while it exists. Its `owner` file holds
# the repo, the run URL, the job and the start time. A lock older than 6 hours is stale and is taken over: a killed runner can't release it,
# and London's longest build is 240 minutes. Written for macOS's bash 3.2.

set -u

LOCK="${CI_MAC_LOCK:-/Users/Shared/ci-mac.lock}"
STALE="${CI_MAC_LOCK_STALE:-21600}" # seconds
POLL="${CI_MAC_LOCK_POLL:-30}"      # seconds

now() { date +%s; }
say() { echo "ci-mac-lock: $*"; }

# This job, as one line. A rerun is a new attempt, so it doesn't match an
# older attempt's lock.
me() {
  echo "$GITHUB_REPOSITORY $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/${GITHUB_RUN_ATTEMPT:-1} $GITHUB_JOB"
}

# Where take builds its lock before the rename. Per job, so release can
# clear one a cancelled wait left behind.
pending() { echo "$LOCK.new.$GITHUB_RUN_ID-${GITHUB_RUN_ATTEMPT:-1}-$GITHUB_JOB"; }

holder() { sed -n 's/^job=//p' "$1/owner" 2>/dev/null; } # lock dir -> its job line

started() { # lock dir -> its start time; the directory's mtime when the owner file is missing
  local t
  t=$(sed -n 's/^started=//p' "$1/owner" 2>/dev/null)
  case "$t" in '' | *[!0-9]*) t=$(stat -f %m "$1" 2>/dev/null || echo 0) ;; esac
  echo "$t"
}

# rename(2), which fails while the target holds a file (a lock always holds
# its owner file), where `mv` would move the directory inside it.
rename() { perl -e 'rename($ARGV[0], $ARGV[1]) or exit 1' "$1" "$2"; }

take_over() { # holder -> moves a stale lock aside, if it's still the one we saw
  local aside="$LOCK.stale.$$"
  rename "$LOCK" "$aside" || return 0
  if [ "$(holder "$aside")" != "$1" ]; then
    # Another job took it over and took it first. Put its lock back.
    rename "$aside" "$LOCK" || say "a lock moved aside isn't the stale one: $aside"
    return 0
  fi
  rm -rf "$aside"
  say "took over a stale lock (older than $((STALE / 3600)) hours) from $1"
}

take() {
  local job held age waited=0 new
  job=$(me); new=$(pending)
  rm -rf "$new"
  mkdir -p "$new" || { say "couldn't make $new"; return 1; }
  # Made whole and renamed into place, so a lock never exists without its
  # owner file: rename(2) fails while the lock is there.
  until printf 'job=%s\nstarted=%s\nstarted_at=%s\n' "$job" "$(now)" "$(date -u +%FT%TZ)" > "$new/owner" \
          && rename "$new" "$LOCK"; do
    held=$(holder "$LOCK")
    age=$(($(now) - $(started "$LOCK")))
    if [ "$age" -ge "$STALE" ]; then
      take_over "$held"
      continue
    fi
    say "waiting for ${held:-a lock with no owner file} (held ${age}s, waited ${waited}s)"
    sleep "$POLL"
    waited=$((waited + POLL))
  done
  say "took the lock after ${waited}s: $job"
}

release() {
  local job held
  job=$(me)
  rm -rf "$(pending)"
  [ -d "$LOCK" ] || { say "no lock to release"; return 0; }
  held=$(holder "$LOCK")
  if [ "$held" != "$job" ]; then
    say "not releasing: the lock is held by ${held:-a job with no owner file}, not this job"
    return 0
  fi
  rm -rf "$LOCK"
  say "released the lock: $job"
}

case "${1:-}" in
  take) take ;;
  release) release ;;
  *) echo "usage: $0 take|release" >&2; exit 2 ;;
esac
