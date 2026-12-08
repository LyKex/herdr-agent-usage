#!/usr/bin/env python3
# Codex's plan limits, asked of Codex itself: starts `codex app-server`, sends
# account/rateLimits/read over its JSON-RPC stdio, prints
#   {"plan": "...", "limits": [{"used": 4, "window": 10080, "resets_at": 1795381462}, ...]}
# or nothing when Codex is missing, logged out or unreachable.
import json, shutil, subprocess, sys, threading

TIMEOUT = 15


def main():
    codex = shutil.which("codex")
    if not codex:
        return
    p = subprocess.Popen([codex, "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, text=True)
    assert p.stdin and p.stdout
    timer = threading.Timer(TIMEOUT, p.kill)
    timer.start()
    try:
        for msg in (
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "usage-status", "version": "1"}}},
            {"jsonrpc": "2.0", "method": "initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read"},
        ):
            p.stdin.write(json.dumps(msg) + "\n")
        p.stdin.flush()
        for line in p.stdout:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            if m.get("id") != 2:
                continue
            r = (m.get("result") or {}).get("rateLimits")
            if not r:
                return
            limits = [
                {"used": w.get("usedPercent"), "window": w.get("windowDurationMins"), "resets_at": w.get("resetsAt")}
                for w in (r.get("primary"), r.get("secondary")) if w
            ]
            json.dump({"plan": r.get("planType"), "limits": limits}, sys.stdout)
            return
    finally:
        timer.cancel()
        p.kill()


if __name__ == "__main__":
    main()
