# Which side the doors open at each MBTA rapid-transit platform, from OSM platform/track geometry + GTFS direction.
# Usage: python3 -I tools/build-doors.py <work dir with gtfs/ (stops, trips, stop_times, shapes .txt) and osm/rt.json> -> <dir>/doors.json
# osm/rt.json comes from tools/doors-overpass.txt run against an Overpass API (retry with backoff; the public one is often busy).
import csv, json, math, sys, collections, os
D = sys.argv[1]
LAT0 = 42.35; KX = 111320 * math.cos(math.radians(LAT0)); KY = 110540
xy = lambda lat, lon: ((lon + 71.06) * KX, (lat - LAT0) * KY)
def rows(n): return csv.DictReader(open(os.path.join(D, 'gtfs', n), encoding='utf-8-sig'))
ROUTES = {'Red', 'Orange', 'Blue', 'Green-B', 'Green-C', 'Green-D', 'Green-E', 'Mattapan'}
stops = {r['stop_id']: r for r in rows('stops.txt')}
trips = [r for r in rows('trips.txt') if r['route_id'] in ROUTES]
# the most common shape per route+direction+headsign (branches: Red has two)
cnt = collections.Counter((t['route_id'], t['direction_id'], t['shape_id']) for t in trips)
rep = {}
for (r, d, sh), n in cnt.most_common():
    rep.setdefault((r, d, sh), None)
want = {}
for t in trips:
    k = (t['route_id'], t['direction_id'], t['shape_id'])
    if cnt[k] >= 10 and k not in want: want[k] = t['trip_id']
tid2k = {v: k for k, v in want.items()}
seqs = collections.defaultdict(list)
for r in rows('stop_times.txt'):
    if r['trip_id'] in tid2k: seqs[r['trip_id']].append((int(r['stop_sequence']), r['stop_id']))
shapes = collections.defaultdict(list)
need = {k[2] for k in want}
for r in rows('shapes.txt'):
    if r['shape_id'] in need: shapes[r['shape_id']].append((int(r['shape_pt_sequence']), xy(float(r['shape_pt_lat']), float(r['shape_pt_lon']))))
for s in shapes.values(): s.sort()
osm = json.load(open(os.path.join(D, 'osm', 'rt.json')))
tracks, plats = [], []
for e in osm['elements']:
    tg = e.get('tags', {})
    if e['type'] == 'way' and tg.get('railway') in ('subway', 'light_rail', 'tram') and tg.get('service') not in ('yard', 'siding', 'spur'):
        tracks.append([xy(p['lat'], p['lon']) for p in e['geometry']])
    elif tg.get('railway') == 'platform' or tg.get('public_transport') == 'platform':
        pts = [xy(p['lat'], p['lon']) for p in e['geometry']] if e['type'] == 'way' else [xy(p['lat'], p['lon']) for m in e.get('members', []) for p in m.get('geometry', [])]
        if pts: plats.append({'pts': pts, 'name': tg.get('name') or tg.get('ref') or '', 'id': f"{e['type']}/{e['id']}"})
def seg_near(p, a, b):
    ax, ay = a; bx, by = b; dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L))
    q = (ax + t * dx, ay + t * dy); return math.hypot(p[0] - q[0], p[1] - q[1]), q, (dx, dy)
def near_line(p, line):
    best = (1e9, None, None)
    for a, b in zip(line, line[1:]):
        r = seg_near(p, a, b)
        if r[0] < best[0]: best = r
    return best
def plat_dist(p, pl):
    pts = pl['pts']; best = min((seg_near(p, a, b)[0] for a, b in zip(pts, pts + pts[:1])), default=1e9)
    return best
def shape_dir(shape, p):
    pts = [q for _, q in shape]; d, q, v = near_line(p, pts)
    n = math.hypot(*v) or 1; return q, (v[0] / n, v[1] / n), d
out = {}
for k, tid in want.items():
    route, direction, sh = k; seq = [s for _, s in sorted(seqs[tid])]
    for i, sid in enumerate(seq):
        st = stops[sid]; p = xy(float(st['stop_lat']), float(st['stop_lon']))
        q, dvec, off = shape_dir(shapes[sh], p)
        # tracks near the shape point, and their own direction there
        cands = []
        for tr in tracks:
            d, tq, tv = near_line(q, tr)
            if d < 25:
                tq_line = tr
                n = math.hypot(*tv) or 1; tv = (tv[0] / n, tv[1] / n)
                if abs(tv[0] * dvec[0] + tv[1] * dvec[1]) > .8: cands.append((d, tq, tv, tr))
        # platforms near the stop
        pls = sorted(((plat_dist(q, pl), pl) for pl in plats), key=lambda x: x[0])[:4]
        pls = [x for x in pls if x[0] < 30]
        rec = {'route': route, 'direction_id': int(direction), 'stop_id': sid, 'stop': st['stop_name'], 'parent': st['parent_station'], 'terminal': i in (0, len(seq) - 1)}
        if not pls or not cands:
            rec.update(side=None, confidence='none', why='no OSM platform/track here'); out[(route, direction, sid)] = rec; continue
        # the train's track: right-hand running unless the GTFS shape clearly sits on one track
        cr = lambda v, w: v[0] * w[1] - v[1] * w[0]
        def lateral(pt): return cr(dvec, (pt[0] - q[0], pt[1] - q[1]))  # >0 = left of travel
        cands.sort(key=lambda c: lateral(c[1]))  # rightmost first
        uniq = []
        for c in cands:
            if all(abs(lateral(c[1]) - lateral(u[1])) > 1.5 for u in uniq): uniq.append(c)
        how = 'right-hand running'
        if len(uniq) == 1: tk = uniq[0]; how = 'only track'
        else:
            # trains keep right: of the two tracks nearest the line, the one on the right of travel
            pair = sorted(sorted(uniq, key=lambda c: c[0])[:2], key=lambda c: lateral(c[1])); tk = pair[0]
        # platforms whose edge runs along that track (within 4 m of its centre line), and which side they are on
        trk = tk[3]; seen = []
        for _, pl in pls:
            dmin, vq = 1e9, None
            for v in pl['pts']:
                d, nq, nv = near_line(v, trk)
                if d < dmin: dmin, vq, vv = d, nq, nv
            if dmin > 4: continue
            n = math.hypot(*vv) or 1; vv = (vv[0] / n, vv[1] / n)
            if vv[0] * dvec[0] + vv[1] * dvec[1] < 0: vv = (-vv[0], -vv[1])
            cx = sum(x for x, _ in pl['pts']) / len(pl['pts']); cy = sum(y for _, y in pl['pts']) / len(pl['pts'])
            seen.append(('left' if cr(vv, (cx - vq[0], cy - vq[1])) > 0 else 'right', pl['id']))
        if not seen:
            rec.update(side=None, confidence='low', why='no platform edge beside the track'); out[(route, direction, sid)] = rec; continue
        sides = {x for x, _ in seen}
        side = 'both' if len(sides) > 1 else sides.pop(); best = (0, {'id': seen[0][1]}); oside = None
        conf = 'medium' if how == 'only track' else 'high'
        rec.update(side=side, confidence=conf, why=how, platform=best[1]['id'])
        out[(route, direction, sid)] = rec
# fallback where OSM has no platform: where the timetable puts each direction's platform stop
bypar = collections.defaultdict(list)
for (route, direction, sid), r in out.items(): bypar[(route, r['parent'])].append(r)
dirvec = {}
for k, tid in want.items():
    route, direction, sh = k
    for sid in [x for _, x in sorted(seqs[tid])]:
        st = stops[sid]; p = xy(float(st['stop_lat']), float(st['stop_lon'])); q, dv, _ = shape_dir(shapes[sh], p); dirvec[(route, direction, sid)] = (p, dv)
for (route, direction, sid), r in out.items():
    if r['side'] is not None or r['terminal']: continue
    others = [o for o in bypar[(route, r['parent'])] if o['direction_id'] != r['direction_id']]
    if not others: continue
    p, dv = dirvec[(route, direction, sid)]; po, _ = dirvec[(route, str(others[0]['direction_id']), others[0]['stop_id'])]
    lat = dv[0] * (po[1] - p[1]) - dv[1] * (po[0] - p[0])  # >0: the other direction's stop is to my left
    if abs(lat) < 4 and others[0]['stop_id'] == sid: continue
    if abs(lat) < 4: r.update(side='left', confidence='low', why='both directions share one platform point (island)')
    elif lat > 0: r.update(side='right', confidence='medium', why='timetable platform stops sit on each side (side platforms)')
    else: r.update(side='left', confidence='low', why='timetable stops crossed (left-hand running?)')
res = sorted(out.values(), key=lambda r: (r['route'], r['direction_id'], r['stop']))
json.dump(res, open(os.path.join(D, 'doors.json'), 'w'), indent=1)
c = collections.Counter((r['side'], r['confidence']) for r in res); print(len(res), c.most_common())
