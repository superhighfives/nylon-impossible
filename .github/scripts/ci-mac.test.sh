#!/bin/bash
# Tests for the shared CI Mac's lock and DerivedData scripts (#844), in a
# throwaway directory. Runs on Linux in CI and on macOS by hand.
#
#   .github/scripts/ci-mac.test.sh

set -u

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$tmp"' EXIT

pass=0 fail=0
expect() { # name expected actual
  if [ "$2" = "$3" ]; then pass=$((pass + 1)); printf '  ok    %s\n' "$1"
  else fail=$((fail + 1)); printf '  FAIL  %s\n        expected: %s\n        actual:   %s\n' "$1" "$2" "$3"; fi
}

# macOS's stat -f %m is Linux's stat -c %Y; the script only uses it for a
# lock with no owner file, which a test makes below.
if ! stat -f %m "$tmp" >/dev/null 2>&1; then
  mkdir -p "$tmp/bin"
  # shellcheck disable=SC2016 # the fake's own $1 and $@
  printf '#!/bin/sh\n[ "$1" = -f ] && shift 2\nexec /usr/bin/stat -c %%Y "$@"\n' > "$tmp/bin/stat"
  chmod +x "$tmp/bin/stat"; export PATH="$tmp/bin:$PATH"
fi

export CI_MAC_LOCK="$tmp/ci-mac.lock" CI_MAC_LOCK_POLL=1
export GITHUB_REPOSITORY=superhighfives/nylon-impossible GITHUB_SERVER_URL=https://github.com GITHUB_RUN_ATTEMPT=1
lock() { # run-id job take|release
  GITHUB_RUN_ID="$1" GITHUB_JOB="$2" "$here/ci-mac-lock.sh" "$3"
}

echo "the lock"
out=$(lock 1 ui-test take)
expect "a free lock is taken at once" "ci-mac-lock: took the lock after 0s: superhighfives/nylon-impossible https://github.com/superhighfives/nylon-impossible/actions/runs/1/attempts/1 ui-test" "$out"
expect "its owner file names the run" "superhighfives/nylon-impossible https://github.com/superhighfives/nylon-impossible/actions/runs/1/attempts/1 ui-test" "$(sed -n 's/^job=//p' "$CI_MAC_LOCK/owner")"

lock 2 capture take > "$tmp/second.log" 2>&1 &
second=$!
sleep 2
expect "a second job waits, and says for whom" yes "$(grep -q 'waiting for superhighfives/nylon-impossible .*runs/1/attempts/1 ui-test' "$tmp/second.log" && echo yes)"
expect "and doesn't hold it" "runs/1/" "$(grep -o 'runs/[0-9]*/' "$CI_MAC_LOCK/owner")"

expect "another job can't release it" "ci-mac-lock: not releasing: the lock is held by superhighfives/nylon-impossible https://github.com/superhighfives/nylon-impossible/actions/runs/1/attempts/1 ui-test, not this job" "$(lock 3 ui-test release)"
expect "nor a rerun of the same job" "runs/1/" "$(GITHUB_RUN_ATTEMPT=2 lock 1 ui-test release >/dev/null; grep -o 'runs/[0-9]*/' "$CI_MAC_LOCK/owner")"

expect_release=$(lock 1 ui-test release)
wait "$second"
expect "its holder releases it" "ci-mac-lock: released the lock: superhighfives/nylon-impossible https://github.com/superhighfives/nylon-impossible/actions/runs/1/attempts/1 ui-test" "$expect_release"
expect "then the waiting job takes it" "yes runs/2/" "$(grep -q 'took the lock after' "$tmp/second.log" && echo yes) $(grep -o 'runs/[0-9]*/' "$CI_MAC_LOCK/owner")"
lock 2 capture release >/dev/null
expect "released, it's gone" gone "$([ -e "$CI_MAC_LOCK" ] && echo there || echo gone)"
expect "and nothing is left beside it" "" "$(cd "$tmp" && echo ci-mac.lock* | grep -v '\*' || true)"
expect "releasing with no lock is fine" "ci-mac-lock: no lock to release" "$(lock 2 capture release)"

mkdir "$CI_MAC_LOCK"
printf 'job=london https://github.com/superhighfives/london/actions/runs/9/attempts/1 build\nstarted=%s\n' $(($(date +%s) - 21600)) > "$CI_MAC_LOCK/owner"
out=$(lock 4 ui-test take)
expect "a lock 6 hours old is taken over, with a log line" yes "$(grep -q 'took over a stale lock (older than 6 hours) from london' <<<"$out" && echo yes)"
expect "and then held by the new job" "runs/4/" "$(grep -o 'runs/[0-9]*/' "$CI_MAC_LOCK/owner")"
lock 4 ui-test release >/dev/null

mkdir "$CI_MAC_LOCK"
printf 'job=london build\nstarted=%s\n' $(($(date +%s) - 21000)) > "$CI_MAC_LOCK/owner"
# The script itself in the background, not the lock function, so the kill below stops it.
CI_MAC_LOCK_STALE=21600 GITHUB_RUN_ID=5 GITHUB_JOB=ui-test "$here/ci-mac-lock.sh" take > "$tmp/fresh.log" 2>&1 &
fresh=$!
sleep 2
expect "a lock under 6 hours old isn't" "london build" "$(sed -n 's/^job=//p' "$CI_MAC_LOCK/owner")"
kill "$fresh" 2>/dev/null; wait "$fresh" 2>/dev/null
lock 5 ui-test release >/dev/null
expect "a cancelled wait leaves nothing once its job releases" "ci-mac.lock" "$(cd "$tmp" && echo ci-mac.lock*)"
rm -rf "$CI_MAC_LOCK"

# A lock is never made without its owner file, but an old one with no
# owner (someone else's mkdir) goes stale like any other.
mkdir -p "$CI_MAC_LOCK/x"
touch -t 202001010000 "$CI_MAC_LOCK"
out=$(lock 6 ui-test take)
expect "an old lock with no owner file is stale too" "yes runs/6/" "$(grep -q 'took over a stale lock' <<<"$out" && echo yes) $(grep -o 'runs/[0-9]*/' "$CI_MAC_LOCK/owner")"
lock 6 ui-test release >/dev/null

echo "DerivedData"
export NYLON_DERIVED="$tmp/derived"
derived() { "$here/ci-mac-derived.sh" "$@"; }
folders() { (cd "$tmp/derived" && echo *); }
expect "use makes the job's folder" "$tmp/derived/ui-test" "$(derived use ui-test)"
expect "and refuses a path" 2 "$(derived use ../x 2>/dev/null; echo $?)"
mkdir -p "$tmp/derived/captures-ios" "$tmp/derived/captures-mac"
for d in ui-test captures-ios captures-mac; do head -c 2097152 /dev/zero > "$tmp/derived/$d/blob"; done
touch -t 202601010100 "$tmp/derived/captures-mac"
touch -t 202601010200 "$tmp/derived/ui-test"
touch -t 202601010300 "$tmp/derived/captures-ios"
# Three folders of about 2MB, and a cap of about two of them.
out=$(NYLON_DERIVED_CAP_KB=5000 derived prune)
expect "over the cap, the least recently used goes first, until it's under" "captures-ios ui-test" "$(folders)"
expect "it's logged, and then the size" "1 yes" "$(grep -c 'DerivedData: removed captures-mac' <<<"$out") $(tail -1 <<<"$out" | grep -q '^DerivedData: 4MB in .*(cap 0GB)$' && echo yes)"
out=$(derived prune)
expect "under the cap, nothing goes" "captures-ios ui-test|yes" "$(folders)|$(grep -q '^DerivedData: 4MB in .*(cap 30GB)$' <<<"$out" && echo yes)"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
