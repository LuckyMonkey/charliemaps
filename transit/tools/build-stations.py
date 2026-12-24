#!/usr/bin/env python3
"""Station insides for the in-station view: levels, platforms, entrances and every walkway, stair, escalator,
elevator and fare gate between them, from the MBTA GTFS (levels.txt, pathways.txt, stops.txt).

Usage: build-stations.py MBTA_GTFS.zip|gtfs_dir [out_dir]   (default out_dir: ../web/public/data/stations)

Writes one small JSON file per station (<parent_station>.json, fetched only when a station view opens) and index.json
(the station ids that have one). Stations joined by a pathway (Park Street and Downtown Crossing, by the Winter St
concourse) share one graph: each of their files holds both. Specials (docs/STATIONS.md: State's rainbow hallway, ...)
come from tools/station-specials.json and are attached to the pathways they name.

File shape (arrays, to keep files small):
  levels: [[level_id, index, name]]
  nodes:  [[stop_id, name, level#, kind, line, toward, lat, lon, station_id]]   kind: platform|entrance|node|area
  edges:  [[from#, to#, mode, metres, seconds, signposted_as, special#]]       mode: walk|stairs|moving|escalator|
                                                                                 elevator|faregate|exitgate
"""
import csv, io, json, math, os, sys, zipfile
from collections import defaultdict

MODES = {'1': 'walk', '2': 'stairs', '3': 'moving', '4': 'escalator', '5': 'elevator', '6': 'faregate', '7': 'exitgate'}
KINDS = {'0': 'platform', '2': 'entrance', '3': 'node', '4': 'area'}
# Walking seconds when the feed gives a length but no time: an easy indoor pace; stairs and escalators are slower per
# metre of slope; an elevator is mostly waiting.
PACE = {'walk': 1.25, 'moving': 1.6, 'stairs': 0.55, 'escalator': 0.7, 'faregate': 1.0, 'exitgate': 1.0}
ELEVATOR_S = 45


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
    return line, toward


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    read = open_feed(sys.argv[1])
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'data', 'stations')
    os.makedirs(out, exist_ok=True)
    stops = {r['stop_id']: r for r in csv.DictReader(read('stops.txt'))}
    levels = {r['level_id']: (float(r['level_index'] or 0), r['level_name'] or r['level_id']) for r in csv.DictReader(read('levels.txt'))}
    pathways = list(csv.DictReader(read('pathways.txt')))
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

        names = [stops[m]['stop_name'] for m in members if m in stops]
        doc = {'id': group, 'stations': members, 'names': names, 'levels': level_rows, 'nodes': nodes, 'edges': edges,
               'specials': [{k: specials[i][k] for k in ('label', 'style') if k in specials[i]} for i in used_specials],
               'source': 'MBTA GTFS levels.txt + pathways.txt'}
        text = json.dumps(doc, separators=(',', ':'), ensure_ascii=False)
        for m in members:
            with open(os.path.join(out, f'{m}.json'), 'w', encoding='utf-8') as f:
                f.write(text)
            index[m] = len(text)
    with open(os.path.join(out, 'index.json'), 'w') as f:
        json.dump(sorted(index), f, separators=(',', ':'))
    total = sum(index.values())
    print(f'{len(index)} stations, {len(by_group)} graphs, {total // 1024} KiB in all, largest {max(index.values()) // 1024} KiB -> {out}')


if __name__ == '__main__':
    main()
