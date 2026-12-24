#!/usr/bin/env python3
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path


HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("refresh_feed", HERE / "refresh-feed.py")
refresh_feed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(refresh_feed)


class StationCheckTests(unittest.TestCase):
    def test_check_stations_requires_at_least_fifty_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "stations").mkdir()
            (folder / "stations" / "index.json").write_text(json.dumps([f"place-{i}" for i in range(50)]))
            refresh_feed.check_stations(folder)

            (folder / "stations" / "index.json").write_text(json.dumps(["place-only"]))
            with self.assertRaises(ValueError):
                refresh_feed.check_stations(folder)

    def test_check_stations_rejects_missing_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                refresh_feed.check_stations(Path(tmp))


if __name__ == "__main__":
    unittest.main()
