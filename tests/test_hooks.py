import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

MOD = Path(__file__).resolve().parents[1] / "mods/usage-status"


@unittest.skipUnless(shutil.which("jq"), "status-line hooks require jq")
class HookTests(unittest.TestCase):
    def run_hook(self, home, script, *args, payload=None):
        return subprocess.run(["sh", str(MOD / script), *args],
                              input=json.dumps(payload) if payload is not None else None,
                              text=True, capture_output=True, check=True,
                              env={**os.environ, "HOME": str(home)})

    def test_claude_hook_records_limits_and_setup_restores_prior_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            settings = home / ".claude/settings.json"
            settings.parent.mkdir()
            previous = {"statusLine": {"type": "command", "command": "old-status"}, "theme": "dark"}
            settings.write_text(json.dumps(previous))
            self.run_hook(home, "setup.sh", "claude", "on")
            self.run_hook(home, "setup.sh", "claude", "on")
            installed = json.loads(settings.read_text())
            self.assertIn(str(MOD / "statusline/claude.sh"), installed["statusLine"]["command"])
            limits = {"five_hour": {"used_percentage": 17, "resets_at": 2000000000}}
            self.run_hook(home, "statusline/claude.sh", payload={"rate_limits": limits})
            cache = json.loads((home / ".cache/usage-status/claude.json").read_text())
            self.assertEqual(cache["five_hour"], limits["five_hour"])
            self.run_hook(home, "setup.sh", "claude", "off")
            self.assertEqual(json.loads(settings.read_text()), previous)

    def test_antigravity_hooks_restore_both_settings_and_record_quota(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            settings = home / ".gemini/antigravity-cli/settings.json"
            settings.parent.mkdir(parents=True)
            previous = {"title": {"type": "command", "command": "old-title"}, "other": True}
            settings.write_text(json.dumps(previous))
            self.run_hook(home, "setup.sh", "agy", "on")
            quota = {"gemini-5h": {"remaining_fraction": 0.8, "reset_in_seconds": 600}}
            self.run_hook(home, "statusline/agy.sh", payload={"plan_tier": "Pro", "quota": quota})
            cache = json.loads((home / ".cache/usage-status/antigravity.json").read_text())
            self.assertEqual(cache["quota"], quota)
            self.run_hook(home, "setup.sh", "agy", "off")
            self.assertEqual(json.loads(settings.read_text()), previous)


if __name__ == "__main__":
    unittest.main()
