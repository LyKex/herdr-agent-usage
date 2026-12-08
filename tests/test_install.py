import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest

from scripts.install_mod import integrate_plan, install, nodes


class InstallTests(unittest.TestCase):
    def fixture(self, root):
        (root / "layouts").mkdir()
        layout = {"id": "root", "type": "row", "theme": "custom", "children": [
            {"id": "sidebar", "type": "block", "content": {"mod": "sheet-side"}},
            {"id": "work", "type": "column", "children": [
                {"id": "tabs", "type": "block", "content": {"mod": "sheet-tabs-hpc"}},
                {"id": "main", "type": "block", "content": {"tab": "active"}},
                {"id": "hpc", "type": "block", "content": {"mod": "hpc-monitor"}},
            ]},
        ]}
        source = root / "layouts/personal-hpc.json"
        source.write_text(json.dumps(layout))
        return source

    def test_clone_preserves_source_hpc_and_theme_and_reinstall_does_not_duplicate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = self.fixture(root)
            original = source.read_bytes()
            plan = integrate_plan(root, "personal-hpc")
            with contextlib.redirect_stdout(io.StringIO()):
                install(root / "mods/usage-status", plan)
            self.assertEqual(source.read_bytes(), original)
            self.assertEqual(plan["layout"]["theme"], "custom")
            self.assertTrue(any(n.get("content", {}).get("mod") == "hpc-monitor" for n in nodes(plan["layout"])))
            self.assertEqual(plan["layout"]["children"][1]["children"][-1]["content"], {"mod": "usage-status"})
            self.assertEqual(integrate_plan(root, "personal-hpc")["layout"], plan["layout"])
            again = integrate_plan(root, plan["name"])
            self.assertFalse(again["write"])
            self.assertEqual(again["name"], plan["name"])
            for name in ("main.js", "mod.json", "setup.sh", "codex-limits.py", "statusline/claude.sh", "statusline/agy.sh", "statusline/agy-title.sh"):
                self.assertTrue((root / "mods/usage-status" / name).is_file(), name)

    def test_existing_usage_block_is_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = self.fixture(root)
            layout = json.loads(source.read_text())
            layout["children"][1]["children"].append({"id": "status", "type": "block", "size": {"px": 32}, "content": {"mod": "usage-status", "props": {"example": True}}})
            source.write_text(json.dumps(layout))
            plan = integrate_plan(root, "personal-hpc")
            self.assertEqual(plan["layout"], layout)
            self.assertFalse(plan["write"])

    def test_collisions_and_unsupported_layout_fail_before_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = self.fixture(root)
            target = root / "layouts/personal-hpc-usage.json"
            target.write_text('{"id":"someone-elses-layout"}')
            with self.assertRaisesRegex(ValueError, "unrelated"):
                integrate_plan(root, "personal-hpc")
            self.assertFalse((root / "mods").exists())
            target.unlink()
            source.write_text('{"id":"root", "type":"stack", "children":[]}')
            with self.assertRaisesRegex(ValueError, "column"):
                integrate_plan(root, "personal-hpc")
            with self.assertRaisesRegex(ValueError, "Invalid"):
                integrate_plan(root, "../other")

    def test_unrelated_mod_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "usage-status"
            dest.mkdir()
            (dest / "main.js").write_text("another mod")
            with self.assertRaisesRegex(ValueError, "unrelated"):
                install(dest)
            self.assertEqual((dest / "main.js").read_text(), "another mod")

    def test_column_root_supported(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "layouts").mkdir()
            (root / "layouts/simple.json").write_text('{"id":"root", "type":"column", "children":[]}')
            plan = integrate_plan(root, "simple")
            self.assertEqual(plan["layout"]["children"][0]["size"], {"px": 28})


if __name__ == "__main__":
    unittest.main()
