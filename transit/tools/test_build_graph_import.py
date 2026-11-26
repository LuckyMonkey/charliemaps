#!/usr/bin/env python3
import csv
import io
import json
import importlib.util
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

MODULE = Path(__file__).resolve().parent / "build-graph-import.py"
spec = importlib.util.spec_from_file_location("build_graph_import", MODULE)
importer = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(importer)


def put(zf, name, rows, fields):
    stream = io.StringIO()
    writer = csv.DictWriter(stream, fieldnames=fields)
    writer.writeheader()
    writer.writerows(rows)
    zf.writestr(name, stream.getvalue())


class GraphImportTests(unittest.TestCase):
    def archive(self):
        handle = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
        handle.close()
        with zipfile.ZipFile(handle.name, "w") as zf:
            put(zf, "feed_info.txt", [{"feed_version": "fixture-1", "feed_start_date": "20260101", "feed_end_date": "20261231"}], ["feed_version", "feed_start_date", "feed_end_date"])
            put(zf, "routes.txt", [{"route_id": "Red", "route_long_name": "Red Line", "route_short_name": "Red", "route_type": "1", "line_id": "line-RL", "route_color": "DA291C", "route_text_color": "FFFFFF"}], ["route_id", "route_long_name", "route_short_name", "route_type", "line_id", "route_color", "route_text_color"])
            put(zf, "lines.txt", [{"line_id": "line-RL", "line_long_name": "Red Line", "line_short_name": "Red"}], ["line_id", "line_long_name", "line_short_name"])
            put(zf, "stops.txt", [{"stop_id": "place-a", "stop_name": "A", "stop_lat": "42.3", "stop_lon": "-71.0", "location_type": "1", "parent_station": ""}, {"stop_id": "a-platform", "stop_name": "A platform", "stop_lat": "42.3", "stop_lon": "-71.0", "location_type": "0", "parent_station": "place-a"}, {"stop_id": "place-b", "stop_name": "B", "stop_lat": "42.31", "stop_lon": "-71.01", "location_type": "1", "parent_station": ""}], ["stop_id", "stop_name", "stop_lat", "stop_lon", "location_type", "parent_station"])
            put(zf, "calendar.txt", [{"service_id": "WK", "monday": "1", "tuesday": "1", "wednesday": "1", "thursday": "1", "friday": "1", "saturday": "0", "sunday": "0", "start_date": "20260101", "end_date": "20261231"}], ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"])
            put(zf, "trips.txt", [{"trip_id": "t1", "route_id": "Red", "service_id": "WK", "trip_headsign": "B", "direction_id": "0", "shape_id": ""}], ["trip_id", "route_id", "service_id", "trip_headsign", "direction_id", "shape_id"])
            put(zf, "stop_times.txt", [{"trip_id": "t1", "arrival_time": "25:00:00", "departure_time": "25:00:30", "stop_id": "a-platform", "stop_sequence": "1"}, {"trip_id": "t1", "arrival_time": "25:05:00", "departure_time": "25:05:00", "stop_id": "place-b", "stop_sequence": "2"}], ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"])
            put(zf, "transfers.txt", [{"from_stop_id": "place-a", "to_stop_id": "place-b", "transfer_type": "2", "min_transfer_time": "90"}], ["from_stop_id", "to_stop_id", "transfer_type", "min_transfer_time"])
            put(zf, "pathways.txt", [], ["pathway_id", "from_stop_id", "to_stop_id"])
        return Path(handle.name)

    def test_dry_graph_is_complete_and_preserves_gtfs_times(self):
        archive = self.archive()
        try:
            nodes, meta = importer.make_graph(archive)
            self.assertEqual(meta["version"], "fixture-1")
            self.assertEqual(len(nodes["Line"]), 1)
            self.assertEqual(len(nodes["RoutePattern"]), 1)
            self.assertEqual(nodes["StopTime"][0]["arrivalSeconds"], 90000)
            self.assertEqual(importer.counts(nodes)["Transfer"], 1)
            again, again_meta = importer.make_graph(archive)
            self.assertEqual(meta["batchKey"], again_meta["batchKey"])
            self.assertEqual(importer.counts(nodes), importer.counts(again))
            json.dumps({"counts": importer.counts(nodes), "meta": meta})
        finally:
            archive.unlink()

    def test_missing_parent_is_rejected(self):
        archive = self.archive()
        try:
            # Rebuild a minimal invalid archive from the valid fixture's contents.
            invalid = archive.with_name(archive.stem + "-invalid.zip")
            with zipfile.ZipFile(archive) as source, zipfile.ZipFile(invalid, "w") as target:
                for info in source.infolist():
                    data = source.read(info.filename)
                    if info.filename == "stops.txt":
                        data = data.replace(b"place-a", b"missing")
                    target.writestr(info, data)
            with self.assertRaises(ValueError):
                importer.make_graph(invalid)
            invalid.unlink()
        finally:
            archive.unlink()

    def test_cli_dry_run_never_needs_neo4j(self):
        archive = self.archive()
        try:
            result = subprocess.run([sys.executable, str(MODULE), str(archive), "--dry-run"],
                                    check=True, capture_output=True, text=True)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["mode"], "dry-run")
            self.assertEqual(payload["counts"]["Route"], 1)
            self.assertEqual(payload["counts"]["StopTime"], 2)
        finally:
            archive.unlink()


if __name__ == "__main__":
    unittest.main()
