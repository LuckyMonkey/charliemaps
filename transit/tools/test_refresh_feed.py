#!/usr/bin/env python3
import importlib.util
import json
import subprocess
import sys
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

    def test_build_fares_projects_real_feed(self):
        archive = HERE.parent.parent / '.scratch' / 'MBTA_GTFS.zip'
        if not archive.exists():
            self.skipTest('real MBTA archive is not checked out')
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'fares.json'
            subprocess.run([sys.executable, str(HERE / 'build-fares.py'), str(archive), str(out)], check=True)
            data = json.loads(out.read_text())
            self.assertEqual(data['products']['prod_rapid_transit_smartcard']['amounts']['charliecard'], 240)
            self.assertEqual(data['products']['prod_local_bus_cash']['amounts']['cash'], 170)
            self.assertEqual(data['routes']['Red'], 'rapid_transit')
            self.assertEqual(data['routes']['Mattapan'], 'm_rapid_transit')
            for station in ('place-pktrm', 'place-state', 'place-harsq', 'place-sstat'):
                self.assertIn(station, data['stations'])
            self.assertEqual(data['stations']['17094'], ['area_sl_logan_terminal'])   # Terminal C: free to board

    def test_a_changed_timetable_builder_gives_an_unchanged_feed_a_new_folder(self):
        info = {"feed_version": "Winter 2027, 2026-12-28"}
        with tempfile.TemporaryDirectory() as tmp:
            here, refresh_feed.TOOLS = refresh_feed.TOOLS, Path(tmp)
            try:
                (Path(tmp) / "build-schedule.py").write_text("one")
                (Path(tmp) / "build-fares.py").write_text("one")
                first = refresh_feed.feed_folder(info, "abc")
                self.assertEqual(first, refresh_feed.feed_folder(info, "abc"))
                self.assertTrue(first.startswith("winter-2027-2026-12-28-abc-"))
                (Path(tmp) / "build-schedule.py").write_text("two")
                self.assertNotEqual(first, refresh_feed.feed_folder(info, "abc"))
            finally:
                refresh_feed.TOOLS = here


if __name__ == "__main__":
    unittest.main()
