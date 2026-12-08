# Usage status bar

A compact bottom status bar showing your connected computer, agent count and
Claude Code, Codex and Antigravity plan limits with reset countdowns.

![Usage status bar](preview.png)

The idea of using statusline hooks to collect usage data comes from
[herunan/herdr-over9k](https://github.com/herunan/herdr-over9k/).

## What you see

A 28px footer with a top border, theme chrome background, muted 11.8px text and
14px horizontal padding. From left to right: computer and optional branch, agent
count and blocked count, flexible space, service pills, and the command-palette
shortcut. Service icons are 13px. Used percentages are green below 50%, amber below
80%, then red. No custom theme or keyboard bindings are required.

## How it behaves

Agent totals include every status; blocked agents get an additional needs-you count.
Hover a service for all windows and reset times. Click to cycle pinned windows or
return to the most-used window. Pins persist in shared `usage-status.headline`.
Claude is omitted without reported subscription limits; Codex appears after a
successful read; Antigravity shows a pending dash before quotas arrive. The palette
label follows the configured shortcut and opens `app.palette` when clicked.
Local/remote cache refresh is every 30 seconds, with a local folder watcher;
Codex is polled every two minutes and retains its last result on failure.

## Built from

Read the installed Herdr `AGENTS.md` first. Install the whole `mods/usage-status`
folder. The module is independent of HPC and any personal Herdr config. Requires
Herdr desktop, Python 3.9+ and a Unix shell on macOS or Linux; status-line hooks
require `jq`. There is no npm or pip dependency.

### Installer

From the repository root:

```sh
python3 scripts/install_mod.py --integrate --activate
```

The installer copies the module and adds a 28px footer to a clone of the active
layout. It checks the mod before switching layouts. The source layout is retained.
Recognized existing usage-status installations can be updated; unrelated mod or
layout name collisions are rejected. Reinstalling an already integrated layout
preserves its usage block and props without adding another footer.

- `--layout NAME`: choose a source layout instead of the active one.
- `--app-home PATH` or `HERDR_APP_HOME`: select another Herdr home.
- Without `--integrate`: install the module files only.
- `--dest PATH`: install module files into a staging/custom directory.
- `--activate` requires `--integrate`; `--dest` cannot be combined with integration.

`mod.json` uses `place:none`. For a layout without a `work` column or column root,
install the files only and integrate this block manually:

```json
{"id":"usage-status","type":"block","size":{"px":28},"content":{"mod":"usage-status"}}
```

Append it to the layout's `work` column, below the terminal area. The installer
does this in a clone and can check/switch with `--integrate --activate`. It can
also append to a column root. It preserves an already integrated usage block.

### Harness setup

Every two minutes, Codex is queried locally and on each ready Herdr-connected
machine through `exec(..., {on: machine})`. Each target needs Python 3 and a
signed-in `codex` executable in the environment Herdr uses there. The mod sends
the bundled helper source as `python3 -c`, so remote machines do not need the mod
installed. Each helper starts `codex app-server` and requests
`account/rateLimits/read` using that machine's existing Codex authentication.
No active coding session or status-line hook is required.

Assume the same Codex account on all machines: there is no account-ID matching.
The most recent successful reply received by Herdr replaces the entire displayed
Codex report; usage is never summed. Freshness follows local receipt order rather
than remote timestamps, avoiding clock-skew comparisons. The API does not supply
a server-side freshness timestamp here, so this means latest successful refresh,
not a guarantee of the newest underlying server data. At most one Codex request
per machine is in flight, with a 20-second exec timeout and a 15-second helper
timeout. Failed/empty/malformed replies preserve the last good report. Replies
from machines that are no longer ready are ignored; an already displayed report
can remain until another successful reply. Newly connected machines are included
at the next two-minute poll.

Claude Code and Antigravity provide usage through status-line input. Hook setup
is an explicit per-machine opt-in; the installer does not edit agent settings.

```sh
S="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/usage-status/setup.sh"
sh "$S" claude on                  # install the built-in status line
sh "$S" claude on ccstatusline     # alternatively, delegate display to another command
sh "$S" agy on                     # stack beneath Antigravity's status line; also set title hook
sh "$S" check                     # report missing prerequisites or hooks
```

The delegated Claude command receives the same input after usage is recorded.
`claude off` / `agy off` restore saved prior settings. Hook paths and backups are
machine-local. Keep the installed folder stable so configured hook commands keep
working. Restart an existing CLI session if it has not picked up its new settings.

Neither CLI needs to run inside Herdr. Hooks write into the invoking user's
`~/.cache/usage-status/` from any terminal. Herdr reads that user's caches; different
users, containers or machines do not automatically share them. For a remote machine,
configure its hooks separately and connect it through Herdr.

### Data access and privacy

- Local cache files contain timestamps, usage windows, reset times and quota/plan
  metadata. The view also reads `~/.claude.json` to obtain the plan name and account
  UUID; it does not copy that file into this repository.
- On ready Herdr-connected machines, remote `exec` reads the Claude and Antigravity
  usage caches and the Claude account UUID. Claude values are matched by account;
  remote Antigravity values are matched by plan only.
- The Claude hook reads the session transcript for prompt-cache timing and the
  latest skill name when using its built-in status line. Delegating display to
  another command skips those built-in display helpers.
- The Antigravity title hook uses its input title, with a local SQLite summary
  lookup by conversation ID as a fallback. It is installed together with the quota hook.
- The inherited `api-cost.py` helper can scan Claude transcripts for estimated
  costs, but the view's API-cost row and calls to that helper remain disabled.
- Codex queries run both locally and on ready connected machines and may reach the
  network through each machine's Codex. Only helper source is sent; local auth files
  are not copied to remote machines. The module has no
  separate telemetry/upload endpoint. Agent settings, credentials, usage caches,
  transcripts and conversation databases are not bundled with the module.

### Rendering

The view uses gpui-kit and gpui-base, Herdr spaces/agents/machines/theme/keys,
shared state, readTextFile/watchFolder and exec. Program icons come from Herdr's
`icons/`; computer/branch icons come from shipped `workspace-chrome`. Python's
standard library drives the Codex app-server protocol. Shell hooks use jq;
Antigravity's optional title fallback uses sqlite3.

## Watch out

Keep the `usage-status` mod name because helper paths, hooks and saved state use
it. Keep network/process work behind `checking()` in the view. Hooks are a separate,
per-machine opt-in. No HPC code, personal theme, credentials or caches are bundled.
The existing remote Antigravity merge matches plan rather than account. Old values
can remain visible after a failed fetch. API cost display is disabled. Narrow
windows may have insufficient space for all footer items; there is no paging.

## Done when

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
node --test tests/test_codex.mjs
herdr-app check mods/usage-status
```

Installer tests pass, `herdr-app check` passes, and a live window shows the footer
alongside existing panels. Reinstallation does not duplicate the footer; the source
layout stays intact. Hover/click interactions work, and hook on/off restores prior
agent settings. Verify the two-module config in a separate Herdr home before deployment.
Keep the README preview focused on the usage section of the status bar, without
a hover tooltip. Exclude terminal content, machine/project names and other
personal information.
