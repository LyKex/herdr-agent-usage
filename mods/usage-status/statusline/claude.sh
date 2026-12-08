#!/bin/sh
# Claude Code status line for usage-status. Claude Code hands plan limits
# (rate_limits) only to its status line, so this records them in
# ~/.cache/usage-status/claude.json, or that Claude is billed by use (api-cost.py
# then works out its cost). Then it shows a line: the command saved in
# ~/.cache/usage-status/claude-next (your own status line, given the same input),
# else its own: model, context, prompt cache, 5h and weekly limits. Needs jq.
# Installed by ../setup.sh claude on.
in=$(cat)
u="$HOME/.cache/usage-status"; mkdir -p "$u"

# --- record -----------------------------------------------------------------
api=
case "${CLAUDE_CODE_USE_BEDROCK:-}" in ""|0|false) ;; *) api=Bedrock ;; esac
case "${CLAUDE_CODE_USE_VERTEX:-}" in ""|0|false) ;; *) api=Vertex ;; esac
case "${CLAUDE_CODE_USE_FOUNDRY:-}" in ""|0|false) ;; *) api=Foundry ;; esac
[ -n "$api" ] || ! printf '%s' "$in" | jq -e '.model.id // "" | test("(^|[.:/])anthropic\\.|arn:aws:bedrock")' >/dev/null 2>&1 || api=Bedrock
[ -n "$api" ] || ! printf '%s' "$in" | jq -e '.rate_limits == null and (.cost.total_cost_usd // 0) > 0' >/dev/null 2>&1 || api=API
[ -z "$api" ] || printf '{"at":%s,"api":"%s"}\n' "$(date +%s)" "$api" > "$u/claude.json"
printf '%s' "$in" | jq -ce 'select(.rate_limits != null) | {at: (now | floor), five_hour: .rate_limits.five_hour, seven_day: .rate_limits.seven_day}' \
  > "$u/claude.json.$$" 2>/dev/null && mv "$u/claude.json.$$" "$u/claude.json" || rm -f "$u/claude.json.$$"

# --- show -------------------------------------------------------------------
if [ -s "$u/claude-next" ]; then
  printf '%s' "$in" | sh -c "$(cat "$u/claude-next")"
  exit 0
fi

# When the prompt cache runs out: the last reply's time plus its cache lifetime
# (1 hour or 5 minutes, from what the last write used).
cache=null
tp=$(printf '%s' "$in" | jq -r '.transcript_path // empty')
if [ -f "$tp" ]; then
  cache=$(tail -n 400 "$tp" | jq -sc '[.[] | select(.type == "assistant" and .message.usage)]
    | if length == 0 then null else
        (last.timestamp | sub("\\.[0-9]+Z$"; "Z") | fromdate) as $at
        | ([.[].message.usage.cache_creation // {}
            | if (.ephemeral_1h_input_tokens // 0) > 0 then 3600
              elif (.ephemeral_5m_input_tokens // 0) > 0 then 300 else empty end] | last // 300) as $ttl
        | $at + $ttl end' 2>/dev/null) || cache=null
  [ -n "$cache" ] || cache=null
fi
# The last skill loaded in this session (by /name or by Claude): its text
# arrives as a user message starting "Base directory for this skill: <dir>".
skill=
if [ -f "$tp" ]; then
  skill=$(grep -F 'Base directory for this skill: ' "$tp" | jq -r 'select(.type == "user")
    | .message.content | if type == "array" then (.[0].text // "") else . end
    | capture("^Base directory for this skill: (?<d>[^\n]+)").d // empty' 2>/dev/null | tail -n 1)
  skill=${skill%/}; skill=${skill##*/}
fi
printf '%s' "$in" | jq -r --argjson cache "$cache" --arg skill "$skill" '
  def left: (. - now) as $s | if $s <= 0 then "now"
    elif $s < 3600 then "\($s / 60 | floor)m"
    elif $s < 86400 then "\($s / 3600 | floor)h \($s % 3600 / 60 | floor)m"
    else "\($s / 86400 | floor)d \($s % 86400 / 3600 | floor)h" end;
  def pct: (if . >= 80 then "31" elif . >= 50 then "33" else "32" end) as $c
    | "\u001b[\($c)m\(round)%\u001b[0m";
  def tokens: if . >= 1000000 then "\(. / 100000 | round / 10)M" | sub("\\.0M$"; "M")
    elif . >= 1000 then "\(. / 1000 | round)k" else "\(.)" end;
  def dim: "\u001b[2m\(.)\u001b[0m";
  def show($name): "\($name) \(.used_percentage | pct) " + ("· \(.resets_at | left)" | dim);
  [ ($skill | select(. != "") | "\u001b[36m/\(.)\u001b[0m"),
    ([.model.display_name, .effort.level] | map(select(. != null)) | join(" · ") | select(. != "")),
    (.context_window | select(.used_percentage != null)
      | "context \(.used_percentage | pct) "
        + ("(\((.current_usage | (.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)) | tokens)/\(.context_window_size | tokens))" | dim)),
    ($cache | select(. != null) | if . > now then "cache " + ("\(left)" | dim) else "cache \u001b[31mexp.\u001b[0m" end),
    (.rate_limits.five_hour // empty | show("5h")),
    (.rate_limits.seven_day // empty | show("week")) ]
  | join("   ")'
