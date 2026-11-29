#!/usr/bin/env bash
# watch: alerts the owner when the foreman stops ticking, and when it's back.
# It runs on GitHub Actions (.github/workflows/foreman-watch.yml), not on the
# Mac mini, so a mini that's asleep, off or offline can't stop it. Every tick
# sets the repo variable FOREMAN_HEARTBEAT to when it ran (foreman.sh,
# heartbeat).
#
#   HEARTBEAT=<epoch> WEBHOOK=<discord url> scripts/foreman/watch.sh <state-file>
#
# The state file holds the heartbeat an outage alert named, until the "back"
# alert empties it; the workflow keeps it in the Actions cache between runs,
# and saves it when $GITHUB_OUTPUT says changed=true.

set -euo pipefail

STALE_SECONDS="${FOREMAN_STALE_SECONDS:-1800}" # 30 minutes: three missed ticks, and room for a late one

now() { echo "${FOREMAN_NOW:-$(date +%s)}"; }
utc() { perl -MPOSIX=strftime -e 'print strftime("%Y-%m-%d %H:%M UTC", gmtime shift)' "$1"; }
output() { echo "$1" >> "${GITHUB_OUTPUT:-/dev/null}"; }

watch_decide() { # now heartbeat alerted -> "down", "back" or nothing; alerted is the state file's heartbeat, or empty
  local now=$1 beat=$2 alerted=$3
  if [ $((now - beat)) -ge "$STALE_SECONDS" ]; then
    # Once per outage, even if a stray tick moved the heartbeat on since.
    [ -n "$alerted" ] || echo down
  elif [ -n "$alerted" ]; then
    echo back
  fi
}

watch_message() { # down|back heartbeat -> the alert; for "back", the heartbeat the outage alert named
  case "$1" in
    down) echo "The foreman hasn't ticked since $(utc "$2"). The Mac mini may be asleep, off or offline." ;;
    back) echo "The foreman is back. Last tick before this: $(utc "$2")." ;;
  esac
}

post() { # webhook text -> one Discord message
  curl -fsS -H 'Content-Type: application/json' -d "$(jq -cn --arg c "$2" '{content:$c}')" "$1" >/dev/null
}

watch() { # state-file -> sends the alert watch_decide picks, and updates the file once it's sent
  local state=$1 beat="${HEARTBEAT:-}" alerted action
  alerted=$(cat "$state" 2>/dev/null || true)
  case "$beat" in
    ''|*[!0-9]*) echo "::warning::FOREMAN_HEARTBEAT isn't set, or isn't a time: '$beat'. Has the foreman ticked since #865?"; return 0 ;;
  esac
  action=$(watch_decide "$(now)" "$beat" "$alerted")
  echo "last tick: $(utc "$beat"), $(( ($(now) - beat) / 60 )) minutes ago; ${action:-nothing to send}"
  [ -n "$action" ] || return 0
  if [ -z "${WEBHOOK:-}" ]; then
    echo "::warning::No FOREMAN_ALERT_WEBHOOK secret, so the '$action' alert wasn't sent (scripts/foreman/README.md, \"The watcher\")"
    return 0
  fi
  if ! post "$WEBHOOK" "$(watch_message "$action" "${alerted:-$beat}")"; then
    echo "::error::Discord didn't take the '$action' alert; the next run tries again"
    return 1
  fi
  if [ "$action" = down ]; then echo "$beat" > "$state"; else : > "$state"; fi
  output changed=true
}

# Sourced (as test.sh does), it only defines the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then watch "${1:?state file}"; fi
