# Agent usage for Herdr

See Claude Code, Codex and Antigravity usage limits and reset times in Herdr's status bar.
Hover for details; click a service to choose which limit stays visible.

![Claude Code, Codex and Antigravity usage in the Herdr status bar](preview.png)

## Supported harnesses

| Harness | What you need |
| --- | --- |
| **Codex CLI** | Install Codex and sign in. Herdr must be able to find `codex`. No status-line hook needed. |
| **Claude Code** | Enable the included status-line hook to collect reported plan limits. |
| **Antigravity CLI** | Enable the included status-line hook to collect reported quotas. |

The CLIs can run in **any terminal**, including tmux, under the same user account;
they don't need to run inside Herdr.

## Install

Clone this repository, then run from its folder:

```sh
python3 scripts/install_mod.py --integrate --activate
```

Requires Herdr, Python 3.9+ and a Unix shell on macOS or Linux. Claude Code and
Antigravity hooks also need `jq`.

Enable the hooks for the harnesses you use:

```sh
sh ~/.config/herdr-app/mods/usage-status/setup.sh claude on
sh ~/.config/herdr-app/mods/usage-status/setup.sh agy on
```

Replace `on` with `off` to restore your previous status-line settings.

## Limitations

- **Codex:** needs an existing CLI login; refreshes every two minutes.
- **Claude / Antigravity:** fresh numbers arrive when their status-line hooks run.
  Without new reports, displayed values can become stale. Antigravity shows a dash
  until quotas arrive.
- These are reported account/plan limits, not usage attributable only to Herdr or
  a billing report. The API-cost display is disabled.
- On multiple connected machines, Antigravity values are matched by plan, not
  account. Avoid combining different accounts on the same plan.

[Installation options, data access and technical details for agents → RECIPE.md](RECIPE.md)
