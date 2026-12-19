import json
import tempfile
import unittest
from pathlib import Path

import server


class StudioServerTests(unittest.TestCase):
    def test_remote_backend_is_rejected_without_network_access(self):
        result = server.local_backend_health("https://example.com")
        self.assertFalse(result["ok"])
        self.assertIn("localhost", result["message"])

    def test_backend_requires_http_scheme(self):
        result = server.local_backend_health("file:///tmp/model")
        self.assertFalse(result["ok"])
        self.assertIn("HTTP", result["message"])

    def test_settings_only_save_allowlisted_keys(self):
        original_settings = server.SETTINGS_FILE
        original_config = server.CONFIG_ROOT
        try:
            with tempfile.TemporaryDirectory() as folder:
                server.CONFIG_ROOT = Path(folder)
                server.SETTINGS_FILE = Path(folder) / "settings.json"
                saved = server.save_settings({
                    "selected_voice": "studio-neutral",
                    "monitor_enabled": True,
                    "unexpected": "must not persist",
                })
                self.assertEqual(saved["selected_voice"], "studio-neutral")
                self.assertTrue(saved["monitor_enabled"])
                self.assertNotIn("unexpected", saved)
                stored = json.loads(server.SETTINGS_FILE.read_text(encoding="utf-8"))
                self.assertNotIn("unexpected", stored)
        finally:
            server.SETTINGS_FILE = original_settings
            server.CONFIG_ROOT = original_config

    def test_model_inventory_filters_extensions(self):
        original_models = server.MODEL_ROOT
        try:
            with tempfile.TemporaryDirectory() as folder:
                server.MODEL_ROOT = Path(folder)
                (server.MODEL_ROOT / "voice.pth").write_bytes(b"model")
                (server.MODEL_ROOT / "voice.index").write_bytes(b"index")
                (server.MODEL_ROOT / "notes.txt").write_text("ignore", encoding="utf-8")
                names = {item["name"] for item in server.model_inventory()}
                self.assertEqual(names, {"voice.pth", "voice.index"})
        finally:
            server.MODEL_ROOT = original_models


if __name__ == "__main__":
    unittest.main()
