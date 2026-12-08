#!/bin/sh
# Antigravity CLI (agy) status line for usage-status, stacked under agy's own
# (stack_with_default). agy hands its quota only to its status line, so this
# records it in ~/.cache/usage-status/antigravity.json and shows context plus
# the 5h and weekly limits of the current model's quota group (gemini-*, or 3p-*
# for Claude/GPT), then the other group's. Needs jq. Installed by ../setup.sh agy on.
in=$(cat)
u="$HOME/.cache/usage-status"; mkdir -p "$u"

# Every running agy writes here, some with numbers seen a while ago, so each
# bucket keeps the newest: the later reset, and for the same reset the most used.
saved=$(jq -c . "$u/antigravity.json" 2>/dev/null); [ -n "$saved" ] || saved={}
printf '%s' "$in" | jq -ce --argjson saved "$saved" '
  def newest($old):
    if $old == null or (.reset_time // "") > ($old.reset_time // "") then .
    elif (.reset_time // "") < ($old.reset_time // "") then $old
    elif ($old.remaining_fraction // 1) < (.remaining_fraction // 1) then .remaining_fraction = $old.remaining_fraction
    else . end;
  select(.quota != null)
  | {at: (now | floor), plan: .plan_tier,
     quota: (.quota | with_entries(.key as $k | .value |= newest($saved.quota[$k])))}' \
  > "$u/antigravity.json.tmp" 2>/dev/null && mv "$u/antigravity.json.tmp" "$u/antigravity.json" || rm -f "$u/antigravity.json.tmp"

printf '%s' "$in" | jq -r '
  def left: (. // 0) as $s | if $s <= 0 then "now"
    elif $s < 3600 then "\($s / 60 | floor)m"
    elif $s < 86400 then "\($s / 3600 | floor)h \($s % 3600 / 60 | floor)m"
    else "\($s / 86400 | floor)d \($s % 86400 / 3600 | floor)h" end;
  def color: (if . >= 80 then "31" elif . >= 50 then "33" else "32" end) as $c | "\u001b[\($c)m\(round)%\u001b[0m";
  def dim: "\u001b[2m\(.)\u001b[0m";
  def bucket($q; $k; $label): $q[$k] // empty
    | "\($label) \((1 - (.remaining_fraction // 1)) * 100 | color) " + ("· \(.reset_in_seconds | left)" | dim);
  def limits($q; $p): [bucket($q; "\($p)-5h"; "5h"), bucket($q; "\($p)-weekly"; "week")];
  (.quota // {}) as $q
  | ((.model.display_name // "") | test("^Gemini"; "i")) as $gem
  | (if $gem then ["gemini", "3p", "Claude/GPT"] else ["3p", "gemini", "Gemini"] end) as [$mine, $other, $otherName]
  | [ (.context_window.used_percentage // empty | "context \(color)"),
      limits($q; $mine)[],
      (limits($q; $other) | select(length > 0) | "\($otherName) " + join("   ")) ]
  | join("   ")' 2>/dev/null
