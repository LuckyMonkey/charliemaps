#!/usr/bin/env python3
"""Station insides for the in-station view: levels, platforms, entrances and every walkway, stair, escalator,
elevator and fare gate between them, from the MBTA GTFS (levels.txt, pathways.txt, stops.txt).

Usage: build-stations.py MBTA_GTFS.zip|gtfs_dir [out_dir]   (default out_dir: ../web/public/data/stations)

Writes one small JSON file per station (<parent_station>.json, fetched only when a station view opens), catalog.json
(the station browser: one row per graph, name, kind, lines) and index.json
(the station ids that have one). Stations joined by a pathway (Park Street and Downtown Crossing, by the Winter St
concourse) share one graph: each of their files holds both. Specials (docs/STATIONS.md: State's rainbow hallway, ...)
come from tools/station-specials.json and are attached to the pathways they name.

Tracks (derived, not surveyed): each rail platform is snapped onto its own line's track centreline (shapes.txt of a
typical trip for that line and direction: route_patterns.txt -> trips.txt -> shapes.txt) where it passes the station,
giving the platform a real spot, the way its track runs and a short stretch of rail either side. The feed puts every
platform of a station at one point, so without this they all coincide. The explorer draws these as Derived.

File shape (arrays, to keep files small):
  levels: [[level_id, index, name]]
  nodes:  [[stop_id, name, level#, kind, line, toward, lat, lon, station_id]]   kind: platform|entrance|node|area
  edges:  [[from#, to#, mode, metres, seconds, signposted_as, special#]]       mode: walk|stairs|moving|escalator|
                                                                                 elevator|faregate|exitgate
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


def haversine(lat1, lon1, lat2, lon2):
    """Approximate ground distance in metres; enough to mark a derived complex street walk."""
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def line_of(stop):
    """'State - Orange Line - Forest Hills' -> ('Orange Line', 'Forest Hills'); platforms only."""
    parts = [p.strip() for p in (stop.get('stop_desc') or '').split(' - ')]
    line = parts[1] if len(parts) >= 3 else ''
    toward = stop.get('platform_name') or (parts[2] if len(parts) >= 3 else '')
    return line, toward


def line_word(route_id, route_type, long_name):
    """The platform word for a route, as stops.txt descriptions say it ('Orange Line', 'Commuter Rail', ...)."""
    if route_id.startswith('CR-') or route_type == '2':
        return 'Commuter Rail'
    if route_id.startswith('Green'):
        return 'Green Line'
    if route_id == 'Mattapan':
        return 'Mattapan Trolley'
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


RAIL_WORDS = {'Red Line', 'Orange Line', 'Blue Line', 'Green Line', 'Mattapan Trolley', 'Commuter Rail', 'Silver Line'}


def station_kind(nodes, level_rows):
    """Below the street, above it, or at it: by the level of the station's rail platforms."""
    values = [level_rows[n[2]][1] for n in nodes if n[3] == 'platform' and n[4] in RAIL_WORDS]
    if not values:
        return 'surface'
    if min(values) < 0:
        return 'under'
    return 'elevated' if max(values) > 0 else 'surface'


OSM_KEEP_M = 350


def osm_form(tags):
    """What holds a stretch of track up, from its OpenStreetMap tags."""
    if tags.get('tunnel', 'no') != 'no':
        return 'tunnel'
    if tags.get('bridge', 'no') != 'no':
        return 'bridge'
    if tags.get('embankment') == 'yes':
        return 'embankment'
    if tags.get('cutting') == 'yes':
        return 'cutting'
    return 'ground'


def load_osm(here):
    """tools/osm-stations.json (tools/fetch-osm.py), or None: the stations still build without it."""
    path = os.environ.get('STATIONS_OSM') or os.path.join(here, 'osm-stations.json')
    if not os.path.exists(path):
        return None
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def osm_for(osm, members, lat0, lon0):
    """One station's OpenStreetMap shapes, compact: tracks [form, name, pts], platforms [covered, bus, name, pts],
    buildings [name, levels, pts], streets [name, pts]; points [lat, lon], kept to within OSM_KEEP_M of the middle."""
    if not osm:
        return None
    keys = sorted({k for m in members for k in osm['stations'].get(m, [])})
    if not keys:
        return None
    kx = 111320 * math.cos(math.radians(lat0))

    def keep(pts):
        near = [((p[0] - lat0) * 110540) ** 2 + ((p[1] - lon0) * kx) ** 2 <= OSM_KEEP_M ** 2 for p in pts]
        return [p for i, p in enumerate(pts) if near[i] or (i > 0 and near[i - 1]) or (i + 1 < len(pts) and near[i + 1])]

    out = {'tracks': [], 'platforms': [], 'buildings': [], 'streets': [], 'credit': osm.get('attribution', '')}
    for k in keys:
        e = osm['elements'][k]
        t, pts = e['tags'], e.get('pts')
        if not pts or len(pts) < 2:
            continue
        closed = len(pts) >= 4 and pts[0] == pts[-1]
        if t.get('railway') in ('subway', 'rail', 'light_rail', 'tram') and t.get('service') not in ('yard', 'spur'):
            kept = keep(pts)
            if len(kept) > 1:
                out['tracks'].append([osm_form(t), t.get('name', ''), kept])
        elif closed and (t.get('railway') == 'platform' or t.get('public_transport') == 'platform'):
            bus = t.get('highway') == 'platform' or 'bus' in t.get('name', '').lower()
            out['platforms'].append([1 if t.get('covered') == 'yes' else 0, 1 if bus else 0, t.get('name', '') or t.get('ref', ''), pts])
        elif closed and t.get('building') and (t.get('railway') == 'station' or t.get('public_transport') == 'station'
                                               or t.get('building') == 'train_station'):
            try:
                levels = int(float(t.get('building:levels', '0')))
            except ValueError:
                levels = 0
            out['buildings'].append([t.get('name', ''), levels, pts])
        elif t.get('highway') and t.get('name') and 'railway' not in t:
            kept = keep(pts)
            if len(kept) > 1:
                out['streets'].append([t['name'], kept])
    return out if any(out[k] for k in ('tracks', 'platforms', 'buildings', 'streets')) else None


def middle(nodes, fallback):
    pts = [(n[6], n[7]) for n in nodes if n[6] and n[7]]
    if not pts:
        return fallback
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


def catalog_row(doc):
    """One line of catalog.json (the station browser): [file id, name, kind, line words, has indoor walks, floors,
    member stations]. A super station (North Station's graph) is one row however many stops it joins."""
    names = []
    for n in doc['names']:
        if n not in names:
            names.append(n)
    lines = sorted({n[4] for n in doc['nodes'] if n[3] == 'platform' and n[4]})
    return [doc['stations'][0], ' · '.join(names), doc['kind'], lines, bool(doc['edges']), len(doc['levels']), doc['stations']]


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
    osm = load_osm(here)
    print(f"OpenStreetMap shapes: {len(osm['elements']) if osm else 'none'}")
    try:
        specials = json.load(open(os.path.join(here, 'station-specials.json')))
    except FileNotFoundError:
        specials = []

    def station(stop_id):
        stop = stops.get(stop_id)
        if not stop:
            return ''
        return stop['parent_station'] or (stop_id if stop.get('location_type') == '1' else '')

    try:
        complexes = json.load(open(os.path.join(here, 'station-complexes.json')))
    except FileNotFoundError:
        complexes = []

    # Stations joined by a pathway or an explicit named complex share one graph (union-find over station ids).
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
    for c in complexes:
        members = [m for m in c.get('members', []) if m in stops]
        for m in members[1:]:
            parent[find(members[0])] = find(m)
    for p in pathways:
        a = station(p['from_stop_id'])
        if a:
            by_group[find(a)].append(p)

    index = {}
    catalog = []
    for c in complexes:
        members = [m for m in c.get('members', []) if m in stops]
        if members:
            by_group.setdefault(find(members[0]), [])
    for sid in stops:
        if stops[sid].get('location_type') == '1' and find(sid) in parent:
            by_group.setdefault(find(sid), [])

    for group, paths in sorted(by_group.items()):
        members = sorted(({station(p['from_stop_id']) for p in paths} | {station(p['to_stop_id']) for p in paths} |
                         {m for c in complexes if c.get('members') and find(c['members'][0]) == group for m in c.get('members', [])}) - {''})
        if not members:
            continue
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
            nodes.append([stop_id, name, level_no(stop.get('level_id') or ''), kind, line, toward,
                          round(number(stop.get('stop_lat')), 6), round(number(stop.get('stop_lon')), 6), station(stop_id)])
            return node_ids[stop_id]

        def special_for(p, a_station):
            text = f"{p.get('pathway_name', '')} {p['from_stop_id']} {p['to_stop_id']}".lower()
            for k, s in enumerate(specials):
                long_enough = number(p['length']) >= s.get('min_metres', 0)
                if s['station'] in (a_station, station(p['to_stop_id'])) and long_enough and any(m.lower() in text for m in s['match']):
                    if k not in used_specials:
                        used_specials.append(k)
                    return used_specials.index(k)
            return -1

        for p in paths:
            if p['from_stop_id'] not in stops or p['to_stop_id'] not in stops:
                continue
            mode = MODES.get(p['pathway_mode'], 'walk')
            metres = number(p['length'])
            seconds = number(p['traversal_time'], -1)
            if seconds < 0:
                seconds = ELEVATOR_S if mode == 'elevator' else (metres / PACE.get(mode, 1.25) if metres else 8)
            if mode == 'stairs' and number(p['stair_count']) and not number(p['traversal_time']):
                seconds = max(seconds, number(p['stair_count']) * 0.6)
            a, b = node_no(p['from_stop_id']), node_no(p['to_stop_id'])
            row = [a, b, mode, round(metres, 1), round(seconds, 1), p.get('signposted_as') or '', special_for(p, station(p['from_stop_id']))]
            edges.append(row)
            if p.get('is_bidirectional') == '1':
                edges.append([b, a, mode, row[3], row[4], '', row[6]])

        # A complex also contains the members' stops when they have no pathway rows (the usual surface-stop case).
        member_stops = [sid for sid, stop in stops.items() if station(sid) in members]
        for sid in member_stops:
            node_no(sid)

        # Connect complex members by a clearly derived street walk. OSM is retained on the document for the renderer;
        # the graph edge remains a straight estimate when no connected OSM street route is available.
        complex_def = next((c for c in complexes if set(c.get('members', [])) <= set(members)), None)
        if complex_def and len(members) > 1:
            representatives = {}
            for member in members:
                candidates = [i for i, n in enumerate(nodes) if n[8] == member and n[3] in ('platform', 'entrance')]
                if candidates:
                    representatives[member] = min(candidates, key=lambda i: (0 if nodes[i][3] == 'platform' else 1, i))
            street_names = complex_def.get('street_names', [])
            for pair_no, (a_member, b_member) in enumerate(zip(members, members[1:])):
                if a_member not in representatives or b_member not in representatives:
                    continue
                a, b = representatives[a_member], representatives[b_member]
                metres = haversine(nodes[a][6], nodes[a][7], nodes[b][6], nodes[b][7])
                sign = street_names[pair_no] if pair_no < len(street_names) else 'Street walk'
                edges.append([a, b, 'street', round(metres, 1), round(metres / 1.25, 1), sign, -1])
                edges.append([b, a, 'street', round(metres, 1), round(metres / 1.25, 1), sign, -1])

        snapped = {}
        for i, n in enumerate(nodes):
            if n[3] == 'platform' and n[4] and n[6]:
                t = snap(n[6], n[7], n[4], n[5], tracks)
                if t:
                    snapped[str(i)] = t
        names = [stops[m]['stop_name'] for m in members if m in stops]
        forced_kind = complex_def.get('kind') if complex_def else None
        doc = {'id': group, 'stations': members, 'names': names, 'kind': forced_kind or station_kind(nodes, level_rows), 'levels': level_rows, 'nodes': nodes, 'edges': edges,
               'specials': [{k: specials[i][k] for k in ('label', 'style', 'min_metres') if k in specials[i]} for i in used_specials],
               'tracks': snapped, 'source': 'MBTA GTFS levels.txt + pathways.txt; tracks derived from shapes.txt'}
        lat0, lon0 = middle(nodes, (number(stops[members[0]].get('stop_lat')), number(stops[members[0]].get('stop_lon'))))
        shapes = osm_for(osm, members, lat0, lon0)
        if shapes:
            doc['osm'] = shapes
            doc['source'] += '; streets, track structure, platform outlines and buildings from OpenStreetMap'
        text = json.dumps(doc, separators=(',', ':'), ensure_ascii=False)
        catalog.append(catalog_row(doc))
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
        lat0, lon0 = middle(nodes, (number(stops[parent_id].get('stop_lat')), number(stops[parent_id].get('stop_lon'))))
        shapes = osm_for(osm, [parent_id], lat0, lon0)
        if shapes:
            doc['osm'] = shapes
            doc['source'] += '; streets, track structure, platform outlines and buildings from OpenStreetMap'
        text = json.dumps(doc, separators=(',', ':'), ensure_ascii=False)
        catalog.append(catalog_row(doc))
        with open(os.path.join(out, f'{parent_id}.json'), 'w', encoding='utf-8') as f:
            f.write(text)
        index[parent_id] = len(text)
        surface += 1
    print(f'{surface} street-level stations with platforms only')
    with open(os.path.join(out, 'index.json'), 'w') as f:
        json.dump(sorted(index), f, separators=(',', ':'))
    with open(os.path.join(out, 'catalog.json'), 'w', encoding='utf-8') as f:
        json.dump(sorted(catalog, key=lambda r: r[1].lower()), f, separators=(',', ':'), ensure_ascii=False)
    total = sum(index.values())
    print(f'{len(index)} stations, {len(by_group)} graphs, {total // 1024} KiB in all, largest {max(index.values()) // 1024} KiB -> {out}')


if __name__ == '__main__':
    main()
