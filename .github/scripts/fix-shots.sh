#!/usr/bin/env bash
# The shell of fix-shots.yml (#1010): the before/after shots of an agent PR
# that changes the Apple app, taken on `nylon-mac` instead of the foreman's
# Mac. scripts/foreman/test.sh tests it.
#
#   fix-shots.sh check <pr> <sha>     who may run on the Mac, and the saved plan (GITHUB_OUTPUT)
#   fix-shots.sh retake <pr> <head>   after a push: dispatch a run for the head if src/ios changed
#   fix-shots.sh swap <sha> [<sha>]   in main's checkout: src/ios from the first, the UI tests from the second
#   fix-shots.sh publish <dir> <pr> <issue> <sha> <plan-file> <log-url>
#                                     the images to feedback-assets, the table to the PR's "Try it"
#
# The layout is the foreman's from before #1010, so older PRs' tables and
# retakes still work: the table and the saved plan sit between the
# fix-shots markers in "Try it", and the images go to feedback-assets under
# fixes/<issue>/<sha>/.

set -euo pipefail

REPO="${GITHUB_REPOSITORY:-superhighfives/nylon-impossible}"
WORKFLOW=fix-shots.yml
# The same rule as ui-test in ios-ui-test.yml, without Dependabot, whose
# PRs have no plan. The Mac runs these PRs' code.
TRUSTED='["superhighfives", "nylon-foreman"]'
UI_TESTS="src/ios/Nylon Impossible/Nylon ImpossibleUITests"

# ---- the PR body (copies of foreman.sh's, which writes the queued section) ----

saved_plan() { # PR body (stdin) -> the shot plan saved in it, or nothing
  perl -0777 -ne 'print $1 if /<!-- fix-shots:plan (.*?) -->/s'
}

splice_shots() { # section, then a PR body (stdin) -> the body with the section between the fix-shots markers, in "Try it"
  SECTION="$1" perl -0777 -pe '
    my $block = "<!-- fix-shots:start -->\n$ENV{SECTION}\n<!-- fix-shots:end -->";
    if (s/<!-- fix-shots:start -->.*?<!-- fix-shots:end -->/$block/s) {}
    elsif (s/(^##+ Try it[^\n]*\n.*?)\s*(?=^## |\z)/$1\n\n$block\n\n/ms) {}
    else { s/\s*\z/\n\n## Try it\n\n$block\n/ }'
}

shots_sha() { # PR body (stdin) -> the branch commit its current table shows, or nothing
  perl -0777 -ne 'if (/<!-- fix-shots:start -->(.*?)<!-- fix-shots:end -->/s) { my $b = $1;
    print $1 if $b =~ /this branch at `?([0-9a-f]{7,40})/ }'
}

plan_comment() { # plan JSON -> the hidden comment a retake reads it back from
  printf '<!-- fix-shots:plan %s -->' "$(jq -c . <<<"$1" | sed 's/</\\u003c/g; s/>/\\u003e/g')"
}

# ---- who may run on the Mac ----

trusted() { # the pulls API's PR (stdin) -> 0 if it's an open, same-repo PR by the owner or nylon-foreman
  jq -e --arg r "$REPO" --argjson who "$TRUSTED" \
    '.state == "open" and .head.repo.full_name == $r and (.user.login as $l | $who | index($l)) != null' >/dev/null
}

cmd_check() { # pr sha -> run=true and the plan in GITHUB_OUTPUT, or run=false and why
  local pr="$1" sha="$2" json plan issue why=""
  out() { printf '%s\n' "$@" >> "${GITHUB_OUTPUT:-/dev/stdout}"; }
  # The inputs come from whoever dispatched the run: check their shape first.
  if ! [[ "$pr" =~ ^[0-9]+$ && "$sha" =~ ^[0-9a-f]{40}$ ]]; then why="the pr input isn't a number or the sha input isn't a full commit id"
  elif ! json=$(gh api "repos/$REPO/pulls/$pr"); then why="couldn't read #$pr"
  elif ! trusted <<<"$json"; then why="#$pr isn't an open, same-repo PR by the owner or nylon-foreman"
  elif ! plan=$(jq -r '.body // ""' <<<"$json" | saved_plan | jq -c . 2>/dev/null) || [ -z "$plan" ]; then why="#$pr has no saved plan"
  fi
  if [ -n "$why" ]; then
    echo "Not run: $why" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
    out "run=false"; return 0
  fi
  # foreman/<n>-… and feedback/<n> name their issue; anything else files under the PR.
  issue=$(jq -r .head.ref <<<"$json" | sed -nE 's#^(foreman|feedback)/([0-9]+).*#\2#p')
  out "run=true" "issue=${issue:-$pr}" "plan=$plan" \
    "videos=$(jq '(.videos // []) | length > 0' <<<"$plan")" \
    "mac=$(jq '(.shots // []) | any(.device == "mac")' <<<"$plan")"
  echo "Shots for #$pr at ${sha:0:7}: $(jq '(.shots // []) | length' <<<"$plan") shots, $(jq '(.videos // []) | length' <<<"$plan") videos"
}

# ---- retakes ----

last_run_sha() { # pr -> the head the newest dispatched run for the PR was for, or nothing
  gh run list -R "$REPO" --workflow "$WORKFLOW" --event workflow_dispatch --limit 100 --json displayTitle --jq '.[].displayTitle' 2>/dev/null \
    | sed -nE "s/^Fix shots for #$1 at ([0-9a-f]{40})\$/\\1/p" | head -n 1
}

ios_changed() { # from to -> "yes" or "no" for a change under src/ios between them; nothing if GitHub can't say
  local files
  files=$(gh api "repos/$REPO/compare/$1...$2" --jq '.files[] | .filename, (.previous_filename // empty)' 2>/dev/null) || return 0
  if grep -q '^src/ios/' <<<"$files"; then echo yes; else echo no; fi
}

retake_decision() { # pr head, then the PR body (stdin) -> "dispatch: why" or "skip: why"
  local pr="$1" head="$2" body plan shown from="the table"
  body=$(cat)
  plan=$(saved_plan <<<"$body")
  [ -n "$plan" ] || { echo "skip: no saved plan"; return; }
  jq -e '((.shots // []) + (.videos // [])) | length > 0' <<<"$plan" >/dev/null 2>&1 \
    || { echo "skip: the plan takes no shots"; return; }
  shown=$(shots_sha <<<"$body")
  # No table yet: a run is queued or running, or the last one failed before
  # it wrote one. Compare with the head that run was for.
  [ -n "$shown" ] || { shown=$(last_run_sha "$pr"); from="the last run"; }
  [ -n "$shown" ] || { echo "dispatch: no table yet, and no run for one"; return; }
  case "$head" in "$shown"*) echo "skip: $from already shows ${head:0:7}"; return ;; esac
  case "$(ios_changed "$shown" "$head")" in
    yes) echo "dispatch: src/ios changed since ${shown:0:7}, which $from shows" ;;
    no)  echo "skip: no src/ios change since ${shown:0:7}, which $from shows" ;;
    *)   echo "dispatch: couldn't compare ${shown:0:7} with ${head:0:7}, so taking them again" ;;
  esac
}

cmd_retake() { # pr head -> a run dispatched for the head when its shots are out of date; never fails
  local pr="$1" head="$2" body decision
  [[ "$pr" =~ ^[0-9]+$ && "$head" =~ ^[0-9a-f]{40}$ ]] || { echo "skip: no PR or head"; return 0; }
  body=$(gh api "repos/$REPO/pulls/$pr" --jq '.body // ""') || { echo "skip: couldn't read #$pr"; return 0; }
  decision=$(retake_decision "$pr" "$head" <<<"$body")
  echo "$decision" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  case "$decision" in
    dispatch:*) gh workflow run "$WORKFLOW" -R "$REPO" --ref main -f pr="$pr" -f sha="$head" \
                  || echo "::warning title=No retake::couldn't dispatch $WORKFLOW for #$pr" ;;
  esac
  return 0
}

# ---- the capture ----

cmd_swap() { # app-sha [tests-sha] -> in main's checkout, src/ios as of app-sha; the UI tests as of tests-sha, if given
  # Only these paths change: the capture scripts stay main's (#1010).
  rm -rf src/ios && git checkout -q "$1" -- src/ios
  [ -z "${2:-}" ] || { rm -rf "$UI_TESTS" && git checkout -q "$2" -- "$UI_TESTS"; }
}

# ---- publishing ----

put_tree() { # commit path tree -> the commit's root tree with <path> set to <tree>
  # Built from tree objects alone, so none of feedback-assets' images are
  # downloaded or checked out.
  local base="$1" path="$2" tree="$3" dir name at
  while :; do
    case "$path" in */*) dir="${path%/*}" name="${path##*/}" ;; *) dir="" name="$path" ;; esac
    at="$base:$dir"
    tree=$({ if [ "$(git cat-file -t "$at" 2>/dev/null)" = tree ]; then
               git ls-tree "$at" | awk -F'\t' -v n="$name" '$2 != n'
             fi
             printf '040000 tree %s\t%s\n' "$tree" "$name"; } | git mktree --missing) || return 1
    [ -n "$dir" ] || break
    path="$dir"
  done
  echo "$tree"
}

push_shots() { # dir-of-images path-on-branch message -> one commit adding its PNGs and GIFs to feedback-assets; non-zero if it couldn't
  local src f leaf tree parent commit try
  src=$(cd "$1" && pwd) || return 1
  leaf=$(for f in "$src"/*.png "$src"/*.gif; do
           [ -e "$f" ] || continue
           printf '100644 blob %s\t%s\n' "$(git hash-object -w "$f")" "$(basename "$f")"
         done | git mktree) || return 1
  # The API commits reports here too, so a rejected push means fetch and try
  # again on top. Never forced. Only the tip, and (in the workflow's blobless
  # checkout) none of its images.
  for try in 1 2 3; do
    git fetch -q --depth 1 origin "+refs/heads/feedback-assets:refs/remotes/origin/feedback-assets" || return 1
    parent=$(git rev-parse -q --verify "refs/remotes/origin/feedback-assets^{commit}") || return 1
    tree=$(put_tree "$parent" "$2" "$leaf") || return 1
    commit=$(git commit-tree "$tree" -p "$parent" -m "$3") || return 1
    git push -q origin "$commit:refs/heads/feedback-assets" 2>/dev/null && return 0
    echo "push to feedback-assets rejected (try $try)"
  done
  return 1
}

shots_section() { # dir pr issue sha plan-file log-url -> the section for "Try it", after pushing what was captured
  local dir="$1" pr="$2" issue="$3" sha="$4" plan path want got section note=""
  plan=$(cat "$5")
  path="fixes/$issue/${sha:0:12}"
  want=$(( $(jq '(.shots // [] | length) + (.videos // [] | length)' <<<"$plan") * 2 ))
  got=$(find "$dir" \( -name '*.png' -o -name '*.gif' \) 2>/dev/null | wc -l | tr -d ' ')
  if [ ! -s "$dir/report.md" ]; then
    section="### Before / after

Not taken: the capture job ended without a table.

$(plan_comment "$plan")"
  elif [ "$got" -gt 0 ] && ! push_shots "$dir" "$path" "Before/after for #$pr (#$issue)" >&2; then
    # Don't link images that never reached the branch.
    section="### Before / after

The shots were taken but couldn't be pushed to feedback-assets.

$(plan_comment "$plan")"
  else
    section=$(cat "$dir/report.md")
    [ "$got" -ge "$want" ] || note="$((want - got)) of $want images weren't captured. "
  fi
  printf '%s\n\n%sLog: [the Fix shots run](%s).\n' "$section" "$note" "$6"
}

cmd_publish() { # dir pr issue sha plan-file log-url -> the table in the PR's "Try it"
  local section body
  section=$(shots_section "$@")
  body=$(gh api "repos/$REPO/pulls/$2" --jq '.body // ""') || { echo "::error::couldn't read #$2"; return 1; }
  splice_shots "$section" <<<"$body" | jq -Rs '{body: .}' | gh api -X PATCH "repos/$REPO/pulls/$2" --input - >/dev/null
  echo "$section" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
}

main() {
  local cmd="${1:-}"; shift || true
  case "$cmd" in
    check)   cmd_check "$@" ;;
    retake)  cmd_retake "$@" ;;
    swap)    cmd_swap "$@" ;;
    publish) cmd_publish "$@" ;;
    *) echo "usage: fix-shots.sh check|retake|swap|publish …" >&2; return 2 ;;
  esac
}

# Sourced (as scripts/foreman/test.sh does), it only defines the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
