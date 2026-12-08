# Agent usage for Herdr

See Claude Code, Codex and Antigravity usage limits and reset times in Herdr's status bar.
Hover over a service for details, or click its logo to choose which limit to show.

![Claude Code, Codex and Antigravity usage in the Herdr status bar](preview.png)

## Install

Clone this repository, then run the following command from its folder:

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

## Notes

- Usage data is collected locally and from machines connected through Herdr.
- **Codex** needs Python 3 and a signed-in Codex CLI on each queried machine.
  It refreshes every two minutes without a status-line hook.
- **Claude Code / Antigravity** rely on status-line hooks. Their numbers update
  when a CLI with the hook enabled reports usage.
- We assume the same account for each harness across machines. The latest available report is displayed.

[See RECIPE.md for details](RECIPE.md)
