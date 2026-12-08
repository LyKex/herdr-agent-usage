#!/bin/sh
# Hook usage-status into the agents that only report limits to their status line.
#   setup.sh claude on [next-command]   Claude Code's statusLine -> statusline/claude.sh.
#                                       next-command (e.g. ccstatusline) draws the line
#                                       from the same input; without it, the built-in line.
#   setup.sh claude off                 restore the status line that was there before
#   setup.sh agy on|off                 the same for Antigravity (statusLine + title)
#   setup.sh check                      what's missing
# Codex needs nothing: usage-status asks `codex app-server` directly. Needs jq.
set -u
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
u="$HOME/.cache/usage-status"; mkdir -p "$u"
need_jq() { command -v jq >/dev/null 2>&1 || { echo "usage-status needs jq" >&2; exit 4; }; }
# jqedit <file> <filter> [jq args...]: edit a JSON file in place.
jqedit() {
  f=$1; shift; mkdir -p "$(dirname "$f")"; [ -s "$f" ] || echo '{}' > "$f"
  tmp=$(mktemp) || exit 1
  if jq "$@" "$f" > "$tmp" && [ -s "$tmp" ]; then cat "$tmp" > "$f"; fi
  rm -f "$tmp"
}

case "${1:-}:${2:-}" in
claude:on)
  need_jq; s="$HOME/.claude/settings.json"; was="$u/claude-was.json"
  # Keep someone else's status line aside (once), so off can put it back.
  [ -s "$s" ] && [ ! -s "$was" ] && jq -e '(.statusLine.command // "") | length > 0 and (test("usage-status/statusline|over9k") | not)' "$s" >/dev/null 2>&1 \
    && jq '.statusLine' "$s" > "$was"
  if [ -n "${3:-}" ]; then printf '%s\n' "$3" > "$u/claude-next"; fi
  jqedit "$s" '.statusLine = {type: "command", command: $c, refreshInterval: 5}' --arg c "sh \"$here/statusline/claude.sh\""
  echo "Claude Code status line -> $here/statusline/claude.sh${3:+ (drawn by: $3)}" ;;
claude:off)
  need_jq; s="$HOME/.claude/settings.json"; was="$u/claude-was.json"
  if [ -s "$was" ]; then jqedit "$s" '.statusLine = $w[0]' --slurpfile w "$was" && rm -f "$was"
  else jqedit "$s" 'if ((.statusLine.command // "") | test("usage-status/statusline")) then del(.statusLine) else . end'; fi
  rm -f "$u/claude-next"; echo "Claude Code status line restored" ;;
agy:on)
  need_jq; d="$HOME/.gemini/antigravity-cli"; s="$d/settings.json"; was="$u/agy-was.json"
  [ -d "$d" ] || { echo "Antigravity isn't installed ($d)" >&2; exit 3; }
  [ -s "$s" ] && [ ! -s "$was" ] && jq -e '(.statusLine != null or .title != null) and ((.statusLine.command // "") | test("usage-status/statusline|over9k") | not)' "$s" >/dev/null 2>&1 \
    && jq '{statusLine, title}' "$s" > "$was"
  jqedit "$s" '.statusLine = {type: "command", command: $s, stack_with_default: true} | .title = {type: "command", command: $t}' \
    --arg s "sh \"$here/statusline/agy.sh\"" --arg t "sh \"$here/statusline/agy-title.sh\""
  echo "Antigravity status line -> $here/statusline/agy.sh" ;;
agy:off)
  need_jq; s="$HOME/.gemini/antigravity-cli/settings.json"; was="$u/agy-was.json"
  if [ -s "$was" ]; then jqedit "$s" 'del(.statusLine, .title) + ($w[0] | with_entries(select(.value != null)))' --slurpfile w "$was" && rm -f "$was"
  else jqedit "$s" 'if ((.statusLine.command // "") | test("usage-status/statusline")) then del(.statusLine, .title) else . end'; fi
  echo "Antigravity status line restored" ;;
check:*)
  command -v jq >/dev/null 2>&1 || echo "jq: missing (status lines, Codex limits)"
  command -v python3 >/dev/null 2>&1 || echo "python3: missing (Codex limits, API cost)"
  grep -q "usage-status/statusline" "$HOME/.claude/settings.json" 2>/dev/null || echo "Claude: not set up (setup.sh claude on)"
  [ ! -d "$HOME/.gemini/antigravity-cli" ] || grep -q "usage-status/statusline" "$HOME/.gemini/antigravity-cli/settings.json" 2>/dev/null \
    || echo "Antigravity: not set up (setup.sh agy on)"
  exit 0 ;;
*) sed -n '2,9s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
