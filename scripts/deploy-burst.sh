#!/usr/bin/env bash
# When the present burst of site deploys began (Max 2026-12-29): a deploy within 25 minutes of the one before carries
# over that one's start, so the newest rollout watch also sees the errors an earlier deploy of the burst brought (a newer
# watch cancels the older one, and what broke before its own deploy looked «old» to it). The reader keeps the same in its
# machine's env (deploy.yml, ROLLOUT_*); the site reads its deploy log, as a hot deploy leaves no env.
# Usage: scripts/deploy-burst.sh <now, ISO> < the answer of /agent/deploys?days=1   → prints the start, or <now>.
set -u
jq -r --arg now "$1" '
  def t: sub("\\.[0-9]+Z$"; "Z") | fromdate;
  [.rows[] | select(.kind == "hot" or .kind == "probe") | .at] | sort | reverse
  | reduce .[] as $a ($now; if (t - ($a | t)) < 1500 then $a else . end)' 2>/dev/null | grep . || echo "$1"
