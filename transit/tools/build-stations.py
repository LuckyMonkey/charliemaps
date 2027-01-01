#!/usr/bin/env python3
"""Station insides for the in-station view: levels, platforms, entrances and every walkway, stair, escalator,
elevator and fare gate between them, from the MBTA GTFS (levels.txt, pathways.txt, stops.txt).

Usage: build-stations.py MBTA_GTFS.zip|gtfs_dir [out_dir]   (default out_dir: ../web/public/data/stations)

Writes one small JSON file per station (<parent_station>.json, fetched only when a station view opens) and index.json
(the station ids that have one). Stations joined by a pathway (Park Street and Downtown Crossing, by the Winter St
concourse) share one graph: each of their files holds both. Specials (docs/STATIONS.md: State's rainbow hallway, ...)
come from tools/station-specials.json and are attached to the pathways they name ("match", on the pathway's name and stops),
or to the pathway that joins two stations ("joins": the label then names the station you come out at).

Tracks (derived, not surveyed): each rail platform is snapped onto its own line's track centreline (shapes.txt of a
typical trip for that line and direction: route_patterns.txt -> trips.txt -> shapes.txt) where it passes the station,
giving the platform a real spot, the way its track runs and a short stretch of rail either side. The feed puts every
platform of a station at one point, so without this they all coincide. The explorer draws these as Derived.

File shape (arrays, to keep files small):
  levels: [[level_id, index, name]]
  nodes:  [[stop_id, name, level#, kind, line, toward, lat, lon, station_id]]   kind: platform|entrance|node|area
  edges:  [[from#, to#, mode, metres, seconds, signposted_as, special#, extra]]  mode: walk|stairs|moving|escalator|
                                                                                 elevator|faregate|exitgate
          extra (only when there is one): on stairs the number of steps (up +, down -); on an elevator or escalator the
          MBTA's own number for it, as on its sign and in the outage alerts ("804")
  tracks: {node#: [lat, lon, east, south, [[lat, lon], ...]]}   snapped spot, unit heading, rail nearby (platforms)
  kind:   under | elevated | surface    from the platforms' level index (below, above, at the street)

Rail stations with no pathways in the feed (street-level stops like Longwood Medical Area or Sutherland Road) get a
small file too: their platforms and tracks, no walkways (there is nothing indoors to walk).
"""
import csv, io, json, math, os, sys, zipfile
from collections import defaultdict

MODES = {'1': 'walk', '2': 'stairs', '3': 'moving', '4': 'escalator', '5': 'elevator', '6': 'faregate', '7': 'exitgate'}
KINDS = {'0': 'platform', '2': 'entrance', '3': 'node', '4': 'area'}
# Walking seconds when the feed gives a length but no time: an easy indoor pace; stairs and escalators are slower per
# metre of slope; an elevator is mostly waiting.
PACE = {'walk': 1.25, 'moving': 1.6, 'stairs': 0.55, 'escalator': 0.7, 'faregate': 1.0, 'exitgate': 1.0}
ELEVATOR_S = 45
STEP_S = 0.6
SNAP_M = 250      # a platform's track must pass this close to the station's point
RAIL_M = 170      # rail kept either side of the snapped spot


def open_feed(path):
    if os.path.isdir(path):
        return lambda name: open(os.path.join(path, name), encoding='utf-8-sig', newline='')
    z = zipfile.ZipFile(path)
    return lambda name: io.TextIOWrapper(z.open(name), encoding='utf-8-sig', newline='')


def number(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def line_of(stop):
    """'State - Orange Line - Forest Hills' -> ('Orange Line', 'Forest Hills'); platforms only."""
    parts = [p.strip() for p in (stop.get('stop_desc') or '').split(' - ')]
    line = parts[1] if len(parts) >= 3 else ''
    toward = stop.get('platform_name') or (parts[2] if len(parts) >= 3 else '')
    if not line and toward in RAIL_WORDS:          # 'North Station - Commuter Rail': the line, before a track is posted
        return toward, ''
    return line, toward


def line_word(route_id, route_type, long_name):
    """The platform word for a route, as stops.txt descriptions say it ('Orange Line', 'Commuter Rail', ...)."""
    if route_id.startswith('CR-') or route_type == '2':
        return 'Commuter Rail'
    if route_id.startswith('Green'):
        return 'Green Line'
    if route_id == 'Mattapan':
        return 'Mattapan Line'
    if route_id in ('Red', 'Orange', 'Blue'):
        return f'{route_id} Line'
    if long_name.startswith('Silver Line'):
        return 'Silver Line'
    return ''          # buses: not snapped


def words(text):
    return {w for w in ''.join(c.lower() if c.isalnum() else ' ' for c in text).split() if len(w) > 2}


def load_tracks(read):
    """line word -> [(destination words, [(lat, lon), ...])], one shape per typical pattern (rail lines only)."""
    routes = {r['route_id']: line_word(r['route_id'], r.get('route_type', ''), r.get('route_long_name', '')) for r in csv.DictReader(read('routes.txt'))}
    dest = {(r['route_id'], r['direction_id']): r.get('direction_destination', '') for r in csv.DictReader(read('directions.txt'))}
    want = {}
    for r in csv.DictReader(read('route_patterns.txt')):
        word = routes.get(r['route_id'], '')
        if word and r.get('route_pattern_typicality') in ('1', '2'):
            want[r['representative_trip_id']] = (word, dest.get((r['route_id'], r['direction_id']), ''))
    shape_of = {}
    for r in csv.DictReader(read('trips.txt')):
        if r['trip_id'] in want and r.get('shape_id'):
            shape_of[r['shape_id']] = want[r['trip_id']]
    points = defaultdict(list)
    for r in csv.DictReader(read('shapes.txt')):
        if r['shape_id'] in shape_of:
            points[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lat']), float(r['shape_pt_lon'])))
    out = defaultdict(list)
    for sid, pts in points.items():
        word, d = shape_of[sid]
        out[word].append((words(d), [(la, lo) for _, la, lo in sorted(pts)]))
    return out


def snap(lat, lon, line, toward, tracks):
    """The platform's spot on its track: the matching direction's shape first, then the nearest; None if too far."""
    kx, kz = 111320 * math.cos(math.radians(lat)), 110540
    to_m = lambda p: ((p[1] - lon) * kx, (lat - p[0]) * kz)
    want, best = words(toward), None
    for dest, pts in tracks.get(line, []):
        m = [to_m(p) for p in pts]
        for k in range(len(m) - 1):
            (x0, z0), (x1, z1) = m[k], m[k + 1]
            dx, dz = x1 - x0, z1 - z0
            seg = dx * dx + dz * dz
            t = max(0.0, min(1.0, -(x0 * dx + z0 * dz) / seg)) if seg else 0.0
            d = math.hypot(x0 + dx * t, z0 + dz * t)
            score = (0 if want & dest else 1, d)
            if d <= SNAP_M and (best is None or score < best[0]):
                best = (score, m, k, t)
    if best is None:
        return None
    _, m, k, t = best
    (x0, z0), (x1, z1) = m[k], m[k + 1]
    l = math.hypot(x1 - x0, z1 - z0) or 1
    sx, sz = x0 + (x1 - x0) * t, z0 + (z1 - z0) * t
    # rail: walk back and forward from the spot along the shape
    rail, run = [(sx, sz)], 0.0
    for j in range(k, -1, -1):
        run += math.hypot(m[j][0] - rail[0][0], m[j][1] - rail[0][1])
        rail.insert(0, m[j])
        if run > RAIL_M:
            break
    run, last = 0.0, (sx, sz)
    for j in range(k + 1, len(m)):
        run += math.hypot(m[j][0] - last[0], m[j][1] - last[1])
        rail.append(m[j]); last = m[j]
        if run > RAIL_M:
            break
    back = lambda x, z: [round(lat - z / kz, 6), round(lon + x / kx, 6)]
    return [*back(sx, sz), round((x1 - x0) / l, 4), round((z1 - z0) / l, 4), [back(x, z) for x, z in rail]]


RAIL_WORDS = {'Red Line', 'Orange Line', 'Blue Line', 'Green Line', 'Mattapan Line', 'Commuter Rail', 'Silver Line'}


def station_kind(nodes, level_rows):
    """Below the street, above it, or at it: by the level of the station's rail platforms."""
    values = [level_rows[n[2]][1] for n in nodes if n[3] == 'platform' and n[4] in RAIL_WORDS]
    if not values:
        return 'surface'
    if min(values) < 0:
        return 'under'
    return 'elevated' if max(values) > 0 else 'surface'


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    read = open_feed(sys.argv[1])
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'data', 'stations')
    os.makedirs(out, exist_ok=True)
    stops = {r['stop_id']: r for r in csv.DictReader(read('stops.txt'))}
    levels = {r['level_id']: (float(r['level_index'] or 0), r['level_name'] or r['level_id']) for r in csv.DictReader(read('levels.txt'))}
    pathways = list(csv.DictReader(read('pathways.txt')))
    try:
        tracks = load_tracks(read)
    except KeyError as e:          # an older or trimmed feed: no tracks, the explorer guesses
        print(f'no track shapes ({e}); platforms keep the station point', file=sys.stderr)
        tracks = {}
    here = os.path.dirname(os.path.abspath(__file__))
    try:
        specials = json.load(open(os.path.join(here, 'station-specials.json')))
    except FileNotFoundError:
        specials = []

    def station(stop_id):
        stop = stops.get(stop_id)
        if not stop:
            return ''
        return stop['parent_station'] or (stop_id if stop.get('location_type') == '1' else '')

    # Stations joined by a pathway share one graph (union-find over the stations each pathway touches).
    parent = {}
    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    by_group = defaultdict(list)
    for p in pathways:
        a, b = station(p['from_stop_id']), station(p['to_stop_id'])
        if a and b:
            parent[find(a)] = find(b)
    for p in pathways:
        a = station(p['from_stop_id'])
        if a:
            by_group[find(a)].append(p)

    # A stop the feed gives no floor is on the floor of the place a level walk joins it to.
    beside = {}
    for p in pathways:
        a, b = stops.get(p['from_stop_id'], {}), stops.get(p['to_stop_id'], {})
        if p['pathway_mode'] != '1' or not a or not b:
            continue
        if not a.get('level_id') and b.get('level_id'):
            beside.setdefault(p['from_stop_id'], b['level_id'])
        if not b.get('level_id') and a.get('level_id'):
            beside.setdefault(p['to_stop_id'], a['level_id'])

    index = {}
    for group, paths in sorted(by_group.items()):
        members = sorted({station(p['from_stop_id']) for p in paths} | {station(p['to_stop_id']) for p in paths} - {''})
        node_ids, nodes, level_ids, level_rows, edges, used_specials = {}, [], {}, [], [], []

        def level_no(level_id):
            if level_id not in level_ids:
                level_ids[level_id] = len(level_rows)
                index_, name = levels.get(level_id, (0.0, level_id or 'Street'))
                level_rows.append([level_id, index_, name])
            return level_ids[level_id]

        def node_no(stop_id):
            if stop_id in node_ids:
                return node_ids[stop_id]
            stop = stops[stop_id]
            kind = KINDS.get(stop.get('location_type', ''), 'node')
            line, toward = line_of(stop) if kind == 'platform' else ('', '')
            name = stop['stop_name'] if kind != 'node' else (stop.get('stop_desc') or stop['stop_name']).split(' - ', 1)[-1]
            node_ids[stop_id] = len(nodes)
            nodes.append([stop_id, name, level_no(stop.get('level_id') or beside.get(stop_id, '')), kind, line, toward,
                          round(number(stop.get('stop_lat')), 6), round(number(stop.get('stop_lon')), 6), station(stop_id)])
            return node_ids[stop_id]

        def special_for(p, a_station):
            text = f"{p.get('pathway_name', '')} {p['from_stop_id']} {p['to_stop_id']}".lower()
            for k, s in enumerate(specials):
                if 'joins' in s:
                    if s['joins'] == [a_station, station(p['to_stop_id'])]:
                        return used(k)
                    continue
                long_enough = number(p['length']) >= s.get('min_metres', 0)
                if s['station'] in (a_station, station(p['to_stop_id'])) and long_enough and any(m.lower() in text for m in s['match']):
                    return used(k)
            return -1

        def used(k):
            if k not in used_specials:
                used_specials.append(k)
            return used_specials.index(k)

        for p in paths:
            if p['from_stop_id'] not in stops or p['to_stop_id'] not in stops:
                continue
            mode = MODES.get(p['pathway_mode'], 'walk')
            metres = number(p['length'])
            seconds = number(p['traversal_time'], -1)
            if seconds < 0:
                seconds = ELEVATOR_S if mode == 'elevator' else (metres / PACE.get(mode, 1.25) if metres else 8)
            flight = int(number(p['stair_count'])) if mode == 'stairs' else 0          # the feed counts down as negative
            if flight and not number(p['traversal_time']):
                seconds = max(seconds if metres else 0, abs(flight) * STEP_S)
            extra = flight or (p.get('facility_id') if mode in ('elevator', 'escalator') else '')
            a, b = node_no(p['from_stop_id']), node_no(p['to_stop_id'])
            row = [a, b, mode, round(metres, 1), round(seconds, 1), p.get('signposted_as') or '', special_for(p, station(p['from_stop_id']))]
            edges.append(row + [extra] if extra else row)
            if p.get('is_bidirectional') == '1':
                back = [b, a, mode, row[3], row[4], p.get('reversed_signposted_as') or '', row[6]]
                edges.append(back + [-flight if flight else extra] if extra else back)

        snapped = {}
        for i, n in enumerate(nodes):
            if n[3] == 'platform' and n[4] and n[6]:
                t = snap(n[6], n[7], n[4], n[5], tracks)
                if t:
                    snapped[str(i)] = t
        names = [stops[m]['stop_name'] for m in members if m in stops]
        doc = {'id': group, 'stations': members, 'names': names, 'kind': station_kind(nodes, level_rows), 'levels': level_rows, 'nodes': nodes, 'edges': edges,
               'specials': [{k: specials[i][k] for k in ('label', 'style') if k in specials[i]} for i in used_specials],
               'tracks': snapped, 'source': 'MBTA GTFS levels.txt + pathways.txt; tracks derived from shapes.txt'}
        text = json.dumps(doc, separators=(',', ':'), ensure_ascii=False)
        for m in members:
            with open(os.path.join(out, f'{m}.json'), 'w', encoding='utf-8') as f:
                f.write(text)
            index[m] = len(text)
    # street-level rail stops: platforms only
    children = defaultdict(list)
    for sid, stop in stops.items():
        if stop.get('location_type') == '0' and stop.get('parent_station'):
            children[stop['parent_station']].append(stop)
    surface = 0
    for parent_id, kids in sorted(children.items()):
        if parent_id in index or parent_id not in stops:
            continue
        rail = [k for k in kids if line_of(k)[0] in RAIL_WORDS]
        # a line's whole platform ('Commuter Rail') is left out where its tracks are listed
        rail = [k for k in rail if line_of(k)[1] or not any(line_of(j)[1] and line_of(j)[0] == line_of(k)[0] for j in rail)]
        if not rail:
            continue
        level_ids, level_rows, nodes, snapped = {}, [], [], {}
        for k in sorted(rail, key=lambda r: r['stop_id']):
            lid = k.get('level_id') or ''
            if lid not in level_ids:
                level_ids[lid] = len(level_rows)
                index_, name = levels.get(lid, (0.0, 'Street'))
                level_rows.append([lid, index_, name])
            line, toward = line_of(k)
            n = [k['stop_id'], k['stop_name'], level_ids[lid], 'platform', line, toward,
                 round(number(k.get('stop_lat')), 6), round(number(k.get('stop_lon')), 6), parent_id]
            t = snap(n[6], n[7], line, toward, tracks) if n[6] else None
            if t:
                snapped[str(len(nodes))] = t
            nodes.append(n)
        doc = {'id': parent_id, 'stations': [parent_id], 'names': [stops[parent_id]['stop_name']], 'kind': station_kind(nodes, level_rows),
               'levels': level_rows, 'nodes': nodes, 'edges': [], 'specials': [], 'tracks': snapped,
               'source': 'MBTA GTFS stops.txt (no pathways); tracks derived from shapes.txt'}
        text = json.dumps(doc, separators=(',', ':'), ensure_ascii=False)
        with open(os.path.join(out, f'{parent_id}.json'), 'w', encoding='utf-8') as f:
            f.write(text)
        index[parent_id] = len(text)
        surface += 1
    print(f'{surface} street-level stations with platforms only')
    with open(os.path.join(out, 'index.json'), 'w') as f:
        json.dump(sorted(index), f, separators=(',', ':'))
    total = sum(index.values())
    print(f'{len(index)} stations, {len(by_group)} graphs, {total // 1024} KiB in all, largest {max(index.values()) // 1024} KiB -> {out}')


if __name__ == '__main__':
    main()
