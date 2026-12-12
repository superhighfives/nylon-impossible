#!/bin/bash
# DerivedData on the shared CI Mac (#844), kept warm between jobs: one
# folder per kind of job in ~/nylon-derived, capped at 30GB in all. The same
# pruning as the foreman's on the Mac mini (derived_prune in
# scripts/foreman/foreman.sh), with a larger cap: the runner's disk is 1TB.
#
#   ci-mac-derived.sh use <job>   print <job>'s folder, made and marked as just used
#   ci-mac-derived.sh prune       while over the cap, delete the least recently used folder; log the size

set -u

DERIVED="${NYLON_DERIVED:-$HOME/nylon-derived}"
CAP_KB=${NYLON_DERIVED_CAP_KB:-$((${NYLON_DERIVED_CAP_GB:-30} * 1048576))} # KB only for the tests

use() {
  case "$1" in '' | */* | .*) echo "ci-mac-derived: not a job name: '$1'" >&2; return 2 ;; esac
  mkdir -p "$DERIVED/$1" && touch "$DERIVED/$1" && echo "$DERIVED/$1"
}

prune() {
  local d kb total=0 sizes=""
  [ -d "$DERIVED" ] || { echo "DerivedData: none in $DERIVED"; return 0; }
  # Oldest first: `use` touches a job's folder when it starts. The names are
  # the workflows' own, so ls is safe.
  # shellcheck disable=SC2045
  for d in $(ls -1tr "$DERIVED"); do
    [ -d "$DERIVED/$d" ] || continue
    kb=$(du -sk "$DERIVED/$d" | awk '{print $1}')
    total=$((total + kb)); sizes="$sizes$d $kb"$'\n'
  done
  while read -r d kb; do
    [ -n "$d" ] || continue
    [ "$total" -gt "$CAP_KB" ] || break
    rm -rf "${DERIVED:?}/$d"; total=$((total - kb))
    echo "DerivedData: removed $d ($((kb / 1024))MB), as $DERIVED was over $((CAP_KB / 1048576))GB"
  done <<<"$sizes"
  echo "DerivedData: $((total / 1024))MB in $DERIVED (cap $((CAP_KB / 1048576))GB)"
}

case "${1:-}" in
  use) use "${2:-}" ;;
  prune) prune ;;
  *) echo "usage: $0 use <job> | prune" >&2; exit 2 ;;
esac
