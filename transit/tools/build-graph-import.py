#!/usr/bin/env python3
"""Build and optionally import the Charlie Maps GTFS object graph.

Usage:
  build-graph-import.py MBTA_GTFS.zip --dry-run
  build-graph-import.py MBTA_GTFS.zip --uri bolt://gis-graph:7687 --user neo4j

The builder is deliberately independent of Neo4j.  It reads the same official GTFS
archive as the other transit builders, validates foreign keys, and creates stable
keys so rerunning one feed is idempotent.  Live mode requires the optional ``neo4j``
Python package; dry-run mode never imports it or opens a socket.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import sys
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Iterable


ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "graph" / "schema.cypher"
CHUNK = 1000


def read_rows(zf: zipfile.ZipFile, name: str) -> list[dict[str, str]]:
    try:
        with zf.open(name) as stream:
            return list(csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")))
    except KeyError:
        return []


def seconds(value: str) -> int | None:
    if not value:
        return None
    bits = value.split(":")
    if len(bits) != 3:
        raise ValueError(f"invalid GTFS time {value!r}")
    h, m, s = (int(x) for x in bits)
    if m > 59 or s > 59 or h < 0:
        raise ValueError(f"invalid GTFS time {value!r}")
    return h * 3600 + m * 60 + s


def mode_for(route: dict[str, str]) -> str:
    rt, network, rid = route.get("route_type", ""), route.get("network_id", ""), route.get("route_id", "")
    if network == "rail_replacement_bus":
        return "shuttle"
    if rid == "Mattapan":
        return "mattapan"
    if rt in {"0", "1"}:
        return "subway"
    if network == "sl_rapid_transit" or route.get("line_id", "").startswith("line-SL"):
        return "silver"
    return {"2": "rail", "3": "bus", "4": "ferry"}.get(rt, "other")


def checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def batch_rows(items: list[dict], size: int = CHUNK) -> Iterable[list[dict]]:
    for start in range(0, len(items), size):
        yield items[start:start + size]


def make_graph(archive: Path) -> tuple[dict[str, list[dict]], dict[str, str]]:
    digest = checksum(archive)
    with zipfile.ZipFile(archive) as zf:
        required = {"routes.txt", "stops.txt", "trips.txt", "stop_times.txt"}
        missing = sorted(name for name in required if name not in zf.namelist())
        if missing:
            raise ValueError("GTFS archive missing required files: " + ", ".join(missing))

        feed = (read_rows(zf, "feed_info.txt") or [{}])[0]
        version = feed.get("feed_version") or digest[:16]
        batch_key = f"mbta:{version}:{digest[:16]}"
        routes = read_rows(zf, "routes.txt")
        lines = read_rows(zf, "lines.txt")
        stops = read_rows(zf, "stops.txt")
        trips = read_rows(zf, "trips.txt")
        stop_times = read_rows(zf, "stop_times.txt")
        shapes = read_rows(zf, "shapes.txt")
        calendars = read_rows(zf, "calendar.txt")
        calendar_dates = read_rows(zf, "calendar_dates.txt")
        transfers = read_rows(zf, "transfers.txt")
        pathways = read_rows(zf, "pathways.txt")
        patterns_source = read_rows(zf, "route_patterns.txt")
        agencies = read_rows(zf, "agency.txt")

    route_ids = {r.get("route_id", "") for r in routes}
    stop_ids = {s.get("stop_id", "") for s in stops}
    trip_ids = {t.get("trip_id", "") for t in trips}
    service_ids = {c.get("service_id", "") for c in calendars} | {d.get("service_id", "") for d in calendar_dates}
    shape_ids = {s.get("shape_id", "") for s in shapes}
    errors: list[str] = []
    for s in stops:
        parent = s.get("parent_station", "")
        if parent and parent not in stop_ids:
            errors.append(f"stop {s.get('stop_id')} parent_station {parent} missing")
    for t in trips:
        if t.get("route_id") not in route_ids:
            errors.append(f"trip {t.get('trip_id')} route_id {t.get('route_id')} missing")
        if t.get("service_id") not in service_ids:
            errors.append(f"trip {t.get('trip_id')} service_id {t.get('service_id')} missing")
        if t.get("shape_id") and t["shape_id"] not in shape_ids:
            errors.append(f"trip {t.get('trip_id')} shape_id {t.get('shape_id')} missing")
    for c in stop_times:
        if c.get("trip_id") not in trip_ids:
            errors.append(f"stop_time trip_id {c.get('trip_id')} missing")
        if c.get("stop_id") not in stop_ids:
            errors.append(f"stop_time stop_id {c.get('stop_id')} missing")
    for tr in transfers:
        for field in ("from_stop_id", "to_stop_id"):
            if tr.get(field) not in stop_ids:
                errors.append(f"transfer {field} {tr.get(field)} missing")
    for p in pathways:
        for field in ("from_stop_id", "to_stop_id"):
            if p.get(field) not in stop_ids:
                errors.append(f"pathway {field} {p.get(field)} missing")
    if errors:
        raise ValueError("GTFS foreign-key validation failed:\n- " + "\n- ".join(errors[:20]) +
                         (f"\n- ... and {len(errors) - 20} more" if len(errors) > 20 else ""))

    times_by_trip: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in stop_times:
        times_by_trip[row["trip_id"]].append(row)
    for calls in times_by_trip.values():
        calls.sort(key=lambda c: int(c.get("stop_sequence") or 0))

    def pattern_id_for(trip: dict[str, str]) -> str:
        return trip.get("route_pattern_id") or f"derived:{trip.get('route_id')}:{','.join(c.get('stop_id', '') for c in times_by_trip[trip['trip_id']])}"

    line_rows = []
    line_ids = set()
    for line in lines:
        lid = line.get("line_id", "")
        if lid:
            line_ids.add(lid)
            line_rows.append({"id": lid, "name": line.get("line_long_name") or line.get("line_short_name") or lid,
                              "shortName": line.get("line_short_name", ""), "sourceBatch": batch_key})
    for route in routes:
        lid = route.get("line_id") or f"route:{route['route_id']}"
        if lid not in line_ids:
            line_ids.add(lid)
            line_rows.append({"id": lid, "name": route.get("route_long_name") or lid, "shortName": route.get("route_short_name", ""),
                              "synthetic": not bool(route.get("line_id")), "sourceBatch": batch_key})

    nodes: dict[str, list[dict]] = {
        "FeedBatch": [{"key": batch_key, "version": version, "checksum": digest, "status": "ready"}],
        "Agency": [{"id": a.get("agency_id") or a.get("agency_name") or "agency", **a, "sourceBatch": batch_key} for a in agencies],
        "Line": line_rows,
        "Route": [{"id": r["route_id"], "longName": r.get("route_long_name", ""), "shortName": r.get("route_short_name", ""),
                    "description": r.get("route_desc", ""), "mode": mode_for(r), "routeType": r.get("route_type", ""),
                    "color": r.get("route_color", ""), "textColor": r.get("route_text_color", ""), "lineId": r.get("line_id") or f"route:{r['route_id']}",
                    "sourceBatch": batch_key} for r in routes],
        "Stop": [{"id": s["stop_id"], "name": s.get("stop_name", ""), "lat": float(s["stop_lat"]) if s.get("stop_lat") else None,
                   "lon": float(s["stop_lon"]) if s.get("stop_lon") else None, "locationType": int(s.get("location_type") or 0),
                   "parentId": s.get("parent_station") or None, "levelId": s.get("level_id") or None,
                   "wheelchairBoarding": int(s.get("wheelchair_boarding") or 0), "sourceBatch": batch_key} for s in stops],
        "ServiceCalendar": [{"id": sid, **next((c for c in calendars if c.get("service_id") == sid), {}), "sourceBatch": batch_key}
                            for sid in sorted(service_ids)],
        "Shape": [{"id": sid, "points": [{"sequence": int(p.get("shape_pt_sequence") or 0), "lat": float(p["shape_pt_lat"]), "lon": float(p["shape_pt_lon"])}
                                             for p in shapes if p.get("shape_id") == sid], "sourceBatch": batch_key} for sid in sorted(shape_ids)],
        "Trip": [{"id": t["trip_id"], "routeId": t.get("route_id"), "serviceId": t.get("service_id"), "patternId": pattern_id_for(t),
                   "headsign": t.get("trip_headsign", ""), "directionId": t.get("direction_id", ""), "shapeId": t.get("shape_id") or None,
                   "sourceBatch": batch_key} for t in trips],
        "Transfer": [{"key": f"{tr.get('from_stop_id')}:{tr.get('to_stop_id')}:{i}", **tr, "sourceBatch": batch_key} for i, tr in enumerate(transfers)],
        "Pathway": [{"key": f"{p.get('pathway_id') or i}", **p, "sourceBatch": batch_key} for i, p in enumerate(pathways)],
    }
    nodes["CalendarDate"] = [{"key": f"{d.get('service_id')}:{d.get('date')}", **d, "sourceBatch": batch_key} for d in calendar_dates]

    patterns: dict[str, dict] = {}
    for p in patterns_source:
        if p.get("route_pattern_id"):
            patterns[p["route_pattern_id"]] = {"id": p["route_pattern_id"], "routeId": p.get("route_id"), "name": p.get("route_pattern_name", ""),
                                                  "directionId": p.get("direction_id", ""), "typical": p.get("route_pattern_typicality") == "1",
                                                  "representativeTripId": p.get("representative_trip_id") or None, "stopIds": [], "sourceBatch": batch_key}
    for trip in trips:
        tid = trip["trip_id"]
        pid = pattern_id_for(trip)
        if pid not in patterns:
            patterns[pid] = {"id": pid, "routeId": trip.get("route_id"), "name": "", "directionId": trip.get("direction_id", ""),
                             "typical": False, "representativeTripId": tid, "stopIds": [], "sourceBatch": batch_key}
        if not patterns[pid]["stopIds"]:
            patterns[pid]["stopIds"] = [c["stop_id"] for c in times_by_trip[tid]]
    nodes["RoutePattern"] = list(patterns.values())
    nodes["StopTime"] = []
    for c in stop_times:
        arr, dep = seconds(c.get("arrival_time", "")), seconds(c.get("departure_time", ""))
        nodes["StopTime"].append({"key": f"{c['trip_id']}:{c.get('stop_sequence')}", "tripId": c["trip_id"], "stopId": c["stop_id"],
                                   "sequence": int(c.get("stop_sequence") or 0), "arrivalSeconds": arr, "departureSeconds": dep,
                                   "pickupType": int(c.get("pickup_type") or 0), "dropOffType": int(c.get("drop_off_type") or 0), "sourceBatch": batch_key})
    meta = {"batchKey": batch_key, "version": version, "checksum": digest, "feedStart": feed.get("feed_start_date", ""), "feedEnd": feed.get("feed_end_date", "")}
    return nodes, meta


def counts(nodes: dict[str, list[dict]]) -> dict[str, int]:
    return {label: len(rows) for label, rows in sorted(nodes.items())}


def cypher_import(driver, nodes: dict[str, list[dict]], meta: dict[str, str]) -> None:
    labels = {label: f"MERGE (n:{label} {{{'key' if label in {'FeedBatch', 'StopTime', 'Transfer', 'Pathway', 'CalendarDate'} else 'id'}: row.{ 'key' if label in {'FeedBatch', 'StopTime', 'Transfer', 'Pathway', 'CalendarDate'} else 'id'}}}) SET n += row" for label in nodes}
    with driver.session() as session:
        schema = SCHEMA.read_text(encoding="utf-8")
        for statement in schema.split(";"):
            statement = "\n".join(line for line in statement.splitlines() if not line.lstrip().startswith("//")).strip()
            if statement:
                session.run(statement).consume()
        for label, rows in nodes.items():
            if not rows:
                continue
            query = labels[label]
            for batch in batch_rows(rows):
                session.run(f"UNWIND $rows AS row {query}", rows=batch).consume()
        session.run("""MATCH (b:FeedBatch {key: $batch})
        MATCH (n) WHERE n.sourceBatch = $batch AND n <> b
        MERGE (b)-[:CONTAINS]->(n)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (r:Route {sourceBatch: $batch}), (l:Line {id: r.lineId}) MERGE (l)-[:HAS_ROUTE]->(r)
        RETURN count(r)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (p:RoutePattern {sourceBatch: $batch}), (r:Route {id: p.routeId}) MERGE (r)-[:HAS_PATTERN]->(p)
        WITH p UNWIND range(0, size(p.stopIds) - 1) AS i
        MATCH (s:Stop {id: p.stopIds[i]})
        MERGE (p)-[:CALLS_AT {sequence: i}]->(s)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (t:Trip {sourceBatch: $batch}), (r:Route {id: t.routeId}), (s:ServiceCalendar {id: t.serviceId})
        MERGE (r)-[:RUNS_TRIP]->(t) MERGE (t)-[:USES_SERVICE]->(s)
        WITH t MATCH (t) RETURN count(t)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (c:StopTime {sourceBatch: $batch}), (t:Trip {id: c.tripId}), (s:Stop {id: c.stopId})
        MERGE (t)-[:HAS_CALL]->(c) MERGE (c)-[:AT_STOP]->(s)
        WITH c ORDER BY c.tripId, c.sequence
        WITH c.tripId AS trip, collect(c) AS calls
        UNWIND range(0, size(calls) - 2) AS i
        MERGE (calls[i])-[:NEXT_CALL]->(calls[i + 1])""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (t:Trip {sourceBatch: $batch}), (p:RoutePattern {id: t.patternId})
        MERGE (t)-[:FOLLOWS_PATTERN]->(p)
        WITH t MATCH (s:Shape {id: t.shapeId}) WHERE t.shapeId IS NOT NULL
        MERGE (t)-[:FOLLOWS_SHAPE]->(s)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (s:Stop {sourceBatch: $batch}) WHERE s.parentId IS NOT NULL
        MATCH (p:Stop {id: s.parentId}) MERGE (s)-[:PART_OF_STATION]->(p)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (a:Agency {sourceBatch: $batch}), (b:FeedBatch {key: $batch})
        MERGE (b)-[:CONTAINS]->(a)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (d:CalendarDate {sourceBatch: $batch}), (s:ServiceCalendar {id: d.service_id})
        MERGE (s)-[:HAS_EXCEPTION]->(d)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (tr:Transfer {sourceBatch: $batch}), (a:Stop {id: tr.from_stop_id}), (b:Stop {id: tr.to_stop_id})
        MERGE (a)-[:CONNECTED_BY]->(tr) MERGE (tr)-[:TO_STOP]->(b)""", batch=meta["batchKey"]).consume()
        session.run("""MATCH (p:Pathway {sourceBatch: $batch}), (a:Stop {id: p.from_stop_id}), (b:Stop {id: p.to_stop_id})
        MERGE (a)-[:CONNECTED_BY]->(p) MERGE (p)-[:TO_STOP]->(b)""", batch=meta["batchKey"]).consume()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--dry-run", action="store_true", help="validate and print counts; never connect")
    parser.add_argument("--uri", default=os.getenv("NEO4J_URI"), help="Neo4j Bolt URI")
    parser.add_argument("--user", default=os.getenv("NEO4J_USER", "neo4j"))
    parser.add_argument("--password", default=os.getenv("NEO4J_PASSWORD"))
    args = parser.parse_args()
    nodes, meta = make_graph(args.archive)
    print(json.dumps({"mode": "dry-run" if args.dry_run else "import", "batch": meta, "counts": counts(nodes)}, sort_keys=True))
    if args.dry_run:
        return 0
    if not args.uri or args.password is None:
        parser.error("live import needs --uri/NEO4J_URI and --password/NEO4J_PASSWORD; use --dry-run without a database")
    try:
        from neo4j import GraphDatabase
    except ImportError:
        print("live import requires the official Python package: python3 -m pip install neo4j", file=sys.stderr)
        return 2
    driver = GraphDatabase.driver(args.uri, auth=(args.user, args.password))
    try:
        driver.verify_connectivity()
        cypher_import(driver, nodes, meta)
    finally:
        driver.close()
    print("Neo4j import complete: " + meta["batchKey"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
