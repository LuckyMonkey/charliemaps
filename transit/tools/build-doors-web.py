#!/usr/bin/env python3
"""Door sides for the ride screen: a small lookup the web app bundles.

Usage: python3 -I tools/build-doors-web.py data/doors.json MBTA_GTFS.zip web/src/plugins/doors-data.json

The app's trips know their stations in order but not the GTFS direction, so the lookup is keyed by the station the
train comes from: "<route>|<previous station>|<station>" -> "L" | "R" | "B" (left, right, both sides, relative to the
direction of travel). Only sides found with high or medium confidence are kept (docs/DOORS.md); low-confidence
guesses and terminals stay out, so the screen says nothing rather than something wrong.
"""
import csv
import io
import json
import sys
import zipfile
from collections import defaultdict

SIDE = {"left": "L", "right": "R", "both": "B"}
KEEP = {"high", "medium"}


def rows(zf, name):
    with zf.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))


def main(doors_path, gtfs_path, out_path):
    doors = json.load(open(doors_path, encoding="utf-8"))
    side = {}   # (route, direction_id, parent) -> L/R/B
    for p in doors["platforms"]:
        s = SIDE.get(p.get("side") or "")
        if s and p.get("confidence") in KEEP and not p.get("terminal"):
            side[(p["route"], str(p["direction_id"]), p["parent"])] = s
    routes = {r for (r, _, _) in side}
    zf = zipfile.ZipFile(gtfs_path)
    parent = {s["stop_id"]: (s.get("parent_station") or s["stop_id"]) for s in rows(zf, "stops.txt")}
    trip_key = {t["trip_id"]: (t["route_id"], t["direction_id"]) for t in rows(zf, "trips.txt") if t["route_id"] in routes}
    seqs = defaultdict(list)
    for st in rows(zf, "stop_times.txt"):
        if st["trip_id"] in trip_key:
            seqs[st["trip_id"]].append((int(st["stop_sequence"]), parent.get(st["stop_id"], st["stop_id"])))
    out, clash = {}, set()
    for trip, seq in seqs.items():
        route, d = trip_key[trip]
        seq.sort()
        for (_, prev), (_, here) in zip(seq, seq[1:]):
            s = side.get((route, d, here))
            if not s or prev == here:
                continue
            k = f"{route}|{prev}|{here}"
            if out.get(k, s) != s:
                clash.add(k)
            out[k] = s
    for k in clash:   # the same approach gives different sides (should not happen): say nothing there
        out.pop(k, None)
    data = {"what": "Door side per route, previous station and station (L/R/B), from data/doors.json (high and medium "
                    "confidence only) and the MBTA GTFS stop order. Built by tools/build-doors-web.py.",
            "generated": doors.get("generated"), "sides": dict(sorted(out.items()))}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
        f.write("\n")
    print(json.dumps({"pairs": len(out), "clashes": len(clash), "platforms_kept": len(side)}))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
