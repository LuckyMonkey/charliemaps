#!/usr/bin/env python3
"""The plain land behind the bus plugins, for towns beyond the detailed map (web/public/regional/land.json).

  python3 build-land.py LAND.geojson LAKES.geojson STATE_LINES.geojson COUNTRY_LINES.geojson OUT.json

Natural Earth (public domain, naturalearthdata.com): ne_10m_land, ne_10m_lakes, ne_50m_admin_1_states_provinces_lines,
ne_50m_admin_0_boundary_lines_land. Needed again only if the area changes. Standard library only.
"""
import json
import math
import sys

LAT0, LON0 = 42.3555, -71.0605                          # the projection of network.json and basemap.json
KX, KY = 111_320.0 * math.cos(math.radians(LAT0)), 110_574.0
W, S, E, N = -75.6, 40.2, -66.3, 47.9                   # everything a plugin reaches, and room around it
INSIDE = (-71.94, 41.56, -70.16, 42.94)                 # the detailed map's own box (build-basemap.py)


def project(lon, lat):
    return (lon - LON0) * KX, (LAT0 - lat) * KY


def clip_ring(pts):
    for axis, limit, keep_above in ((0, W, True), (0, E, False), (1, S, True), (1, N, False)):
        out = []
        for a, b in zip(pts, pts[1:] + pts[:1]):
            ia, ib = ((p[axis] >= limit) == keep_above or p[axis] == limit for p in (a, b))
            if ia:
                out.append(a)
            if ia != ib:
                t = (limit - a[axis]) / (b[axis] - a[axis])
                out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
        pts = out
        if len(pts) < 3:
            return []
    return pts


def thin(pts, tol):
    keep, stack = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        dx, dy = bx - ax, by - ay
        den, worst, at = dx * dx + dy * dy, tol * tol, None
        for i in range(a + 1, b):
            px, py = pts[i]
            t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / den)) if den else 0
            d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > worst:
                worst, at = d, i
        if at is not None:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [pts[i] for i in sorted(keep)]


def delta(pts):
    out, x, y = [], 0, 0
    for a, b in pts:
        a, b = round(a), round(b)
        out += [a - x, b - y]
        x, y = a, b
    return out


def rings(path, tol, smallest):
    for f in json.load(open(path))["features"]:
        g = f["geometry"]
        for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
            for ring in poly:
                c = clip_ring([(p[0], p[1]) for p in ring[:-1]])
                if len(c) < 3:
                    continue
                m = [project(*p) for p in c]
                half = len(m) // 2                        # a closed ring has no ends: thin its two halves
                m = thin(m[:half + 1], tol)[:-1] + thin(m[half:] + m[:1], tol)[:-1]
                area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(m, m[1:] + m[:1]))) / 2
                if len(m) >= 3 and area > smallest:
                    yield delta(m)


def lines(path, tol):
    for f in json.load(open(path))["features"]:
        g = f["geometry"]
        for line in [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]:
            run = []
            for p in [(q[0], q[1]) for q in line] + [(999, 999)]:
                if W <= p[0] <= E and S <= p[1] <= N:
                    run.append(project(*p))
                    continue
                if len(run) > 1:
                    yield delta(thin(run, tol))
                run = []


land, lakes, states, countries, out = sys.argv[1:6]
x0, y0 = project(INSIDE[0], INSIDE[3])
x1, y1 = project(INSIDE[2], INSIDE[1])
data = {"credit": "Natural Earth, public domain", "inside": [round(v) for v in (x0, y0, x1, y1)],
        "land": list(rings(land, 220, 2e6)), "water": list(rings(lakes, 220, 1.5e7)),
        "borders": list(lines(states, 300)) + list(lines(countries, 300))}
with open(out, "w") as f:
    json.dump(data, f, separators=(",", ":"))
print({k: len(v) for k, v in data.items()}, sum(len(r) for r in data["land"]) // 2, "land points")
