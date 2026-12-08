#!/usr/bin/env python3
"""Install usage-status, optionally adding a footer to a copy of a Herdr layout."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
MARKER = ".usage-status-owned"
VERSION = "usage-status-v1"


def nodes(node):
    yield node
    for child in node.get("children", []):
        yield from nodes(child)


def integrate_plan(app_home, layout_name):
    """Validate before writing; preserve existing usage blocks and their props."""
    if not re.fullmatch(r"[A-Za-z0-9_-]+", layout_name):
        raise ValueError("Invalid layout name")
    source = app_home / "layouts" / f"{layout_name}.json"
    layout = json.loads(source.read_text())
    all_nodes = list(nodes(layout))
    if any(n.get("content", {}).get("mod") == "usage-status" for n in all_nodes):
        return {"name": layout_name, "output": source, "layout": layout, "write": False}
    if any(n.get("id") == "usage-status" for n in all_nodes):
        raise ValueError("Layout already has an unrelated usage-status id")
    target = next((n for n in all_nodes if n.get("id") == "work" and n.get("type") == "column"), None)
    if target is None and layout.get("type") == "column":
        target = layout
    if target is None:
        raise ValueError("Layout needs a work column or a column root; see RECIPE.md for manual integration")
    name = layout_name + "-usage"
    output = app_home / "layouts" / f"{name}.json"
    origin = {"name": layout_name, "version": VERSION}
    if output.exists() and json.loads(output.read_text()).get("cloned_from") != origin:
        raise ValueError(f"Refusing to overwrite an unrelated layout: {output}")
    target.setdefault("children", []).append({
        "id": "usage-status", "type": "block", "size": {"px": 28},
        "content": {"mod": "usage-status"},
    })
    layout["cloned_from"] = origin
    return {"name": name, "output": output, "layout": layout, "write": True}


def install(dest, plan=None):
    source = ROOT / "mods/usage-status"
    if dest == source.resolve():
        raise ValueError("Install destination must differ from the source mod")
    if dest.exists() and any(dest.iterdir()) and not (dest / MARKER).is_file():
        main = dest / "main.js"
        legacy = (main.is_file() and "export default class UsageStatus extends View" in main.read_text()
                  and (dest / "setup.sh").is_file() and (dest / "codex-limits.py").is_file())
        if not legacy:
            raise ValueError(f"Refusing to overwrite an unrelated mod: {dest}")
    shutil.copytree(source, dest, dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.d.ts", "jsconfig.json", "*.error"))
    (dest / MARKER).write_text("v1\n")
    print(f"Installed {dest}")
    if plan and plan["write"]:
        temporary = plan["output"].with_suffix(".json.tmp")
        temporary.write_text(json.dumps(plan["layout"], indent=2) + "\n")
        os.replace(temporary, plan["output"])
        print(f"Added usage footer to {plan['output']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, help="Install mod only to this folder")
    parser.add_argument("--app-home", type=Path, default=Path(os.environ.get("HERDR_APP_HOME", str(Path.home() / ".config/herdr-app"))))
    parser.add_argument("--integrate", action="store_true", help="Add a 28px footer to a copy of the current layout")
    parser.add_argument("--layout", help="Source layout (default: active layout)")
    parser.add_argument("--activate", action="store_true", help="Check the mod and switch to the integrated layout")
    args = parser.parse_args()
    if args.activate and not args.integrate:
        parser.error("--activate requires --integrate")
    if args.dest and args.integrate:
        parser.error("Use --app-home, not --dest, with --integrate")
    app_home = args.app_home.expanduser().resolve()
    plan = None
    if args.integrate:
        state = app_home / "shared.json"
        name = args.layout or (json.loads(state.read_text()).get("layout", "main") if state.exists() else "main")
        plan = integrate_plan(app_home, name)
    dest = args.dest.expanduser().resolve() if args.dest else app_home / "mods/usage-status"
    install(dest, plan)
    if args.activate:
        env = {**os.environ, "HERDR_APP_HOME": str(app_home)}
        subprocess.run(["herdr-app", "check", str(dest)], check=True, env=env, timeout=30)
        subprocess.run(["herdr-app", "do", "layout.switch", json.dumps({"name": plan["name"]})], check=True, env=env, timeout=10)
    elif plan:
        print(f"Check the mod, then switch: herdr-app do layout.switch '{{\"name\":\"{plan['name']}\"}}'")


if __name__ == "__main__":
    main()
