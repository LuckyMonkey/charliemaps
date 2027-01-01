#!/usr/bin/env python3
"""Build the bus plugins: one folder per company in web/public/regional/<id>/ (docs/REGIONAL.md).

  python3 tools/build-regional.py [--only bat,lrta] [--cache DIR] [--out DIR] [--today YYYYMMDD]

Companies with a public timetable feed (GTFS) are listed in tools/regional/feeds.json, the ones drawn by hand from
their own web pages in tools/regional/drawn.json. Standard library only. A feed that does not download, does not parse or
has no buses left keeps the folder already there, and the exit code is 1 so a workflow can say so.
"""
import argparse
import csv
import datetime as dt
import hashlib
import io
import json
import math
import re
import shutil
import sys
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
HORIZON = 200          # days of service kept: nobody asks a bus stop about next winter
MAX_ZIP = 60_000_000   # bytes of a download
LAT0, KX, KY = 42.3555, 111_320.0 * math.cos(math.radians(42.3555)), 110_574.0


def day(s):
    return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def ymd(d):
    return d.strftime("%Y%m%d")


def rows(z, name):
    names = {n.split("/")[-1]: n for n in z.namelist()}
    if name not in names:
        return
    with z.open(names[name]) as f:
        for r in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig", errors="replace")):
            yield {k.strip(): (v or "").strip() for k, v in r.items() if k}


def minutes(s):
    h, m, _ = (s.split(":") + ["0"])[:3]
    return int(h) * 60 + int(m)


def clean(s, n=90):
    return re.sub(r"\s+", " ", s.replace("\\", "/")).strip()[:n]


def xy(p):
    return p[1] * KX, p[0] * KY


def simplify(pts, tol):
    """Douglas-Peucker on [(lat, lon)], tolerance in metres."""
    if len(pts) < 3:
        return pts
    P = [xy(p) for p in pts]
    keep = [False] * len(P)
    keep[0] = keep[-1] = True
    stack = [(0, len(P) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = P[a]
        dx, dy = P[b][0] - ax, P[b][1] - ay
        den = dx * dx + dy * dy
        worst, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = P[i]
            t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den)) if den else 0.0
            d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > worst:
                worst, idx = d, i
        if worst > tol * tol:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def delta(pts):
    out, la, lo = [], 0, 0
    for a, b in pts:
        a, b = round(a * 1e5), round(b * 1e5)
        out += [a - la, b - lo]
        la, lo = a, b
    return out


def samples(pts, step=60.0):
    for a, b in zip(pts, pts[1:]):
        (ax, ay), (bx, by) = xy(a), xy(b)
        n = max(1, int(math.hypot(bx - ax, by - ay) / step))
        for i in range(n):
            yield ax + (bx - ax) * i / n, ay + (by - ay) * i / n


def choose_shapes(shapes, counts):
    """The route's shapes, most used first; one that only repeats the track already drawn is left out."""
    cell, near, chosen = 60.0, set(), []
    for sid, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        pts = shapes.get(sid)
        if not pts or len(pts) < 2:
            continue
        s = list(samples(pts))
        if not s:
            continue
        fresh = sum((int(x // cell), int(y // cell)) not in near for x, y in s)
        if chosen and fresh * 60 < 400:
            continue
        chosen.append(pts)
        for x, y in s:
            for i in (-1, 0, 1):
                for j in (-1, 0, 1):
                    near.add((int(x // cell) + i, int(y // cell) + j))
        if len(chosen) >= 12:
            break
    return chosen


def service_days(z, today):
    """service id -> set of dates from today to the horizon."""
    last, out = today + dt.timedelta(days=HORIZON), defaultdict(set)
    for c in rows(z, "calendar.txt"):
        flags = [c[k] == "1" for k in ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")]
        d, e = max(day(c["start_date"]), today), min(day(c["end_date"]), last)
        while d <= e:
            if flags[d.weekday()]:
                out[c["service_id"]].add(d)
            d += dt.timedelta(days=1)
    for c in rows(z, "calendar_dates.txt"):
        d = day(c["date"])
        if today <= d <= last:
            (out[c["service_id"]].add if c["exception_type"] == "1" else out[c["service_id"]].discard)(d)
    return {k: v for k, v in out.items() if v}


def color(s, fallback):
    return f"#{s.lower()}" if re.fullmatch(r"[0-9a-fA-F]{6}", s or "") and s.lower() not in ("ffffff", "000000") else fallback


def in_order(pats):
    """The route's stops in the order of its longest run, then the ones only other runs call at."""
    out = []
    for _, seq, _ in sorted(pats, key=lambda k: -len(k[1])):
        out += [i for i in dict.fromkeys(seq) if i not in set(out)]
    return out


def route_key(r):
    s = r["short"]
    return (0, int(re.match(r"\d+", s).group()), s) if re.match(r"\d", s) else (1, 0, s + r["name"])


def from_feed(spec, blob, today):
    z = zipfile.ZipFile(io.BytesIO(blob))
    agencies = {a.get("agency_id", ""): a["agency_name"] for a in rows(z, "agency.txt")}
    days = service_days(z, today)
    want = spec.get("agency")
    routes = {r["route_id"]: r for r in rows(z, "routes.txt")
              if (not want or agencies.get(r.get("agency_id", "")) == want) and r["route_id"] not in spec.get("leave_out", {})}
    all_routes = len(routes)
    trips = {t["trip_id"]: t for t in rows(z, "trips.txt") if t["route_id"] in routes and t["service_id"] in days}
    if not trips:
        raise ValueError("no buses run after today in this feed")
    calls, skipped = defaultdict(list), 0
    for s in rows(z, "stop_times.txt"):
        if s["trip_id"] not in trips:
            continue
        up, off = s.get("pickup_type") == "1", s.get("drop_off_type") == "1"
        if up and off:       # an announcement point, not a stop
            skipped += 1
            continue
        t = s["departure_time"] or s["arrival_time"]
        calls[s["trip_id"]].append((int(s["stop_sequence"]), s["stop_id"], minutes(t) if t else None, up, s.get("stop_headsign", "")))
    places = {s["stop_id"]: s for s in rows(z, "stops.txt")}
    shapes = defaultdict(list)
    used = {t.get("shape_id") for t in trips.values()}
    for p in rows(z, "shapes.txt"):
        if p["shape_id"] in used:
            shapes[p["shape_id"]].append((float(p["shape_pt_sequence"]), float(p["shape_pt_lat"]), float(p["shape_pt_lon"])))
    shapes = {k: [(a, b) for _, a, b in sorted(v)] for k, v in shapes.items()}

    rename, stops, index, spots = spec.get("rename", {}), [], {}, {}

    def stop(sid):
        if sid not in index:
            p = places[sid]
            spot = (round(float(p["stop_lat"]) * 1e5), round(float(p["stop_lon"]) * 1e5))
            if spot not in spots:     # some feeds list one stop once for every route: a rider sees one stop
                spots[spot] = len(stops)
                name = clean(p["stop_name"])
                stops.append([rename.get(name, name), *spot])
            index[sid] = spots[spot]
        return index[sid]

    by_route = defaultdict(list)
    for tid, t in trips.items():
        if len(calls[tid]) > 1:
            by_route[t["route_id"]].append(tid)
    services, out_routes, out_times, last = {}, [], [], today
    for rid, ids in by_route.items():
        r = routes[rid]
        pats, profiles, runs, shape_use = {}, {}, {}, Counter()
        for tid in ids:
            t, c = trips[tid], sorted(calls[tid])
            shape_use[t.get("shape_id", "")] += len(days[t["service_id"]])
            start = next((x[2] for x in c if x[2] is not None), None)
            if start is None:
                continue
            seq = tuple(stop(x[1]) for x in c)
            quiet = tuple(i for i, x in enumerate(c) if x[3] or x[2] is None)
            to = clean(t.get("trip_headsign") or c[-1][4] or stops[seq[-1]][0], 60)
            pat = pats.setdefault((to, seq, quiet), len(pats))
            prev, prof = start, []
            for x in c:
                m = prev if x[2] is None else x[2]
                prof.append(m - prev)
                prev = m
            pf = profiles.setdefault(tuple(prof), len(profiles))
            runs.setdefault((pat, start, pf), set()).update(days[t["service_id"]])
        if not runs:
            continue
        flat = []
        for (pat, start, pf), ds in sorted(runs.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2])):
            last = max(last, max(ds))
            flat += [pat, services.setdefault(frozenset(ds), len(services)), start, pf]
        out_routes.append({
            "short": clean(r.get("route_short_name", ""), 14), "name": clean(r.get("route_long_name", "") or r.get("route_desc", ""), 80),
            "color": color(r.get("route_color"), spec["color"]),
            "stops": in_order(pats),
            "paths": [delta(simplify(s, 8)) for s in choose_shapes(shapes, shape_use)] or
                     [delta([(stops[i][1] / 1e5, stops[i][2] / 1e5) for i in max((k[1] for k in pats), key=len)])],
            "_times": {"patterns": [{"to": to, "stops": list(seq), **({"quiet": list(q)} if q else {})} for (to, seq, q) in pats],
                       "profiles": [list(p) for p in profiles], "trips": flat},
        })
    out_routes.sort(key=route_key)
    span = (last - today).days + 1
    bits = []
    for ds in services:
        b = ["0"] * span
        for d in ds:
            b[(d - today).days] = "1"
        bits.append("".join(b))
    info = next(iter(rows(z, "feed_info.txt")), {})
    end = last
    stated = info.get("feed_end_date", "")
    if re.fullmatch(r"\d{8}", stated) and today <= day(stated) < last:
        end = day(stated)
    printed = spec.get("printed_until")   # the company's printed timetable, when the feed's own end date is out of date
    if printed and re.fullmatch(r"\d{8}", stated) and day(stated) < today <= day(printed) < last:
        end = day(printed)
    for r in out_routes:
        out_times.append(r.pop("_times"))
    report = {"all": all_routes, "announcements": skipped, "feedEnd": stated}
    return {"stops": stops, "routes": out_routes, "services": bits}, out_times, end, report


def from_drawn(spec, shared):
    stops, index, out = [], {}, []
    places = {**shared, **spec.get("places", {})}
    for r in spec["routes"]:
        pts, ids = [], []
        for s in r["line"]:
            if isinstance(s, list):   # a bend in the line, not a stop
                pts.append(tuple(s))
                continue
            p = places[s]
            if s not in index:
                index[s] = len(stops)
                stops.append([p[0], round(p[1] * 1e5), round(p[2] * 1e5)] + ([1] if len(p) > 3 else []))
            ids.append(index[s])
            pts.append((p[1], p[2]))
        out.append({"short": "", "name": r["name"], "color": r.get("color", spec["color"]), "stops": list(dict.fromkeys(ids)), "paths": [delta(pts)]})
    return {"stops": stops, "routes": out, "services": []}


def dump(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":")).encode()


def write(out, spec, licence, source, shape_note, m, times, end, today):
    with_times = bool(times)
    lat = [s[1] for s in m["stops"]]
    lon = [s[2] for s in m["stops"]]
    version = hashlib.sha256(dump(m) + b"".join(dump(t) for t in times)).hexdigest()[:10]
    body = {"format": 1, "id": spec["id"], "from": ymd(today) if with_times else None, **m}
    files = {"map.json": dump(body)}
    for i, t in enumerate(times):
        files[f"times-{i}.json"] = dump({"format": 1, "id": spec["id"], "route": i, **t})
    manifest = {
        "format": 1, "id": spec["id"], "name": spec["name"], "short": spec["short"], "kind": spec["kind"], "color": spec["color"],
        "covers": spec["covers"], "site": spec["site"], "source": source,
        "licence": licence, **({"note": spec["note"]} if spec.get("note") else {}),
        "data": {
            "version": version, "built": ymd(today), "times": with_times, "from": ymd(today) if with_times else None,
            "to": ymd(end) if with_times else None, "shapes": shape_note, "routes": len(m["routes"]), "stops": len(m["stops"]),
            "mapBytes": len(files["map.json"]), "bytes": sum(map(len, files.values())),
            "box": [min(lat) / 1e5, min(lon) / 1e5, max(lat) / 1e5, max(lon) / 1e5],
        },
    }
    files["manifest.json"] = json.dumps(manifest, ensure_ascii=False, indent=2).encode() + b"\n"
    folder, new = out / spec["id"], out / f".{spec['id']}.new"
    shutil.rmtree(new, ignore_errors=True)
    new.mkdir(parents=True)
    for name, data in files.items():
        (new / name).write_bytes(data)
    shutil.rmtree(folder, ignore_errors=True)
    new.rename(folder)
    return manifest


def fetch(spec, cache):
    kept = cache / f"{spec['id']}.zip" if cache else None
    if kept and kept.exists():
        return kept.read_bytes()
    req = urllib.request.Request(spec["url"], headers={"User-Agent": "charlie-maps-regional"})
    with urllib.request.urlopen(req, timeout=60) as r:
        blob = r.read(MAX_ZIP + 1)
    if len(blob) > MAX_ZIP:
        raise ValueError("the download is too large")
    if kept:
        kept.write_bytes(blob)
    return blob


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--only", default="")
    a.add_argument("--cache", type=Path, help="keep and reuse the downloads here")
    a.add_argument("--out", type=Path, default=HERE.parent / "web" / "public" / "regional")
    a.add_argument("--today", default="")
    o = a.parse_args()
    today = day(o.today) if o.today else dt.datetime.now(dt.timezone(dt.timedelta(hours=-5))).date()
    only = set(filter(None, o.only.split(",")))
    if o.cache:
        o.cache.mkdir(parents=True, exist_ok=True)
    o.out.mkdir(parents=True, exist_ok=True)
    conf = json.loads((HERE / "regional" / "feeds.json").read_text())
    drawn = json.loads((HERE / "regional" / "drawn.json").read_text())
    failed = []
    for spec in conf["feeds"]:
        if only and spec["id"] not in only:
            continue
        try:
            m, times, end, rep = from_feed(spec, fetch(spec, o.cache), today)
            if not spec.get("times", True):
                times, m["services"] = [], []
            got = write(o.out, spec, conf["licences"][spec["licence"]], {"name": "Timetable feed (GTFS)", "url": spec["url"], "checked": ymd(today)},
                        "feed", m, times, end, today)["data"]
            print(f"{spec['id']:17} routes {got['routes']:3}/{rep['all']:<3} stops {got['stops']:5} to {got['to']} feed says {rep['feedEnd'] or '-':8} {got['bytes'] // 1000:5} KB (map {got['mapBytes'] // 1000})")
        except Exception as e:  # one bad feed must not cost the others
            failed.append(spec["id"])
            print(f"{spec['id']:17} FAILED, folder left as it was: {e}", file=sys.stderr)
    for spec in drawn["companies"]:
        if only and spec["id"] not in only:
            continue
        m = from_drawn(spec, drawn["places"])
        got = write(o.out, spec, spec["licence"], spec["source"], "simplified", m, [], today, today)["data"]
        print(f"{spec['id']:17} routes {got['routes']:3}     stops {got['stops']:5} no times {got['bytes'] // 1000:5} KB")
    order = [s["id"] for s in conf["feeds"]] + [s["id"] for s in drawn["companies"]]
    found = [json.loads((o.out / i / "manifest.json").read_text()) for i in order if (o.out / i / "manifest.json").exists()]
    (o.out / "index.json").write_bytes(dump({"format": 1, "plugins": found}))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
