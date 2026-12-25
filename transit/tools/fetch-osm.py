#!/usr/bin/env python3
"""Fetch the OpenStreetMap shapes around every mapped station into tools/osm-stations.json.

Usage: fetch-osm.py MBTA_GTFS.zip STATIONS_INDEX.json OUT.json

Why (owner 25 Dec, "we gotta get the data right"): the MBTA's feed says where entrances and (now) platforms are, but not
what holds the tracks up or what shape a platform is. OpenStreetMap does: each stretch of track is tagged bridge,
embankment, tunnel or cutting; platforms are drawn as outlines; station buildings, entrances, elevators and the named
streets around a station are there too. build-stations.py reads this file (when present) and the explorer draws from it.

Run by hand now and then (not by the feed job): the result is committed, so the 6-hourly feed stays offline from OSM
and the drawing doesn't change under people between runs. Data (c) OpenStreetMap contributors, ODbL 1.0; the
explorer credits it wherever it is drawn.

Sends Overpass only the public coordinates of the stations, in batches, one at a time, with a pause between them.
"""
import csv
import io
import json
import sys
import time
import urllib.parse
import urllib.request
import zipfile

OVERPASS = 'https://overpass-api.de/api/interpreter'
AROUND_M = 300      # tracks, platforms, buildings, entrances, elevators
STREETS_M = 160     # named streets for orientation
BATCH = 15
PAUSE_S = 12
STREET_KINDS = 'primary|secondary|tertiary|residential|unclassified|pedestrian|living_street|trunk'
KEEP = ('railway', 'public_transport', 'name', 'ref', 'bridge', 'embankment', 'tunnel', 'cutting', 'layer', 'level',
        'covered', 'building', 'highway', 'usage', 'service', 'area', 'width', 'height', 'building:levels', 'indoor')


def query(points):
    parts = []
    for lat, lon in points:
        a = f'(around:{AROUND_M},{lat},{lon})'
        s = f'(around:{STREETS_M},{lat},{lon})'
        parts += [f'way{a}[railway~"^(subway|rail|light_rail|tram|platform)$"];',
                  f'way{a}[public_transport=platform];',
                  f'way{a}[building][railway=station];',
                  f'way{a}[building][public_transport=station];',
                  f'way{a}[building=train_station];',
                  f'node{a}[highway=elevator];',
                  f'node{a}[railway=subway_entrance];',
                  f'way{s}[highway~"^({STREET_KINDS})$"][name];']
    return '[out:json][timeout:180];(' + ''.join(parts) + ');out tags geom;'


def fetch(points):
    body = urllib.parse.urlencode({'data': query(points)}).encode()
    request = urllib.request.Request(OVERPASS, data=body, headers={'User-Agent': 'charliemaps-station-builder'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=240) as response:
                return json.load(response)['elements']
        except Exception as e:  # noqa: BLE001 - Overpass is busy now and then: wait and try again
            print(f'  overpass: {type(e).__name__}: {e}; retry {attempt + 1}', file=sys.stderr)
            time.sleep(30 * (attempt + 1))
    raise SystemExit('Overpass kept failing; nothing written')


def slim(e):
    out = {'t': e['type'][0], 'tags': {k: v for k, v in e.get('tags', {}).items() if k in KEEP}}
    if e['type'] == 'node':
        out['pt'] = [round(e['lat'], 6), round(e['lon'], 6)]
    else:
        out['pts'] = [[round(g['lat'], 6), round(g['lon'], 6)] for g in e.get('geometry', []) if g]
    return out


def near(e, lat, lon, metres):
    pts = [e['pt']] if 'pt' in e else e['pts']
    k = 111_320
    return any(((p[0] - lat) * k) ** 2 + ((p[1] - lon) * k * 0.74) ** 2 < metres ** 2 for p in pts)


def main():
    zpath, index_path, out = sys.argv[1:4]
    ids = json.load(open(index_path))
    with zipfile.ZipFile(zpath) as z:
        stops = {s['stop_id']: s for s in csv.DictReader(io.TextIOWrapper(z.open('stops.txt'), 'utf-8-sig'))}
    centres = {i: (float(stops[i]['stop_lat']), float(stops[i]['stop_lon'])) for i in ids if i in stops and stops[i]['stop_lat']}
    elements, stations = {}, {}
    order = sorted(centres)
    for b in range(0, len(order), BATCH):
        batch = order[b:b + BATCH]
        print(f'batch {b // BATCH + 1}/{(len(order) + BATCH - 1) // BATCH}: {batch[0]} .. {batch[-1]}', file=sys.stderr)
        got = [(f"{e['type'][0]}{e['id']}", slim(e)) for e in fetch([centres[i] for i in batch])]
        for key, e in got:
            elements[key] = e
        for i in batch:
            lat, lon = centres[i]
            stations[i] = sorted(key for key, e in got
                                 if near(e, lat, lon, STREETS_M if e['tags'].get('highway') and 'railway' not in e['tags'] else AROUND_M))
        time.sleep(PAUSE_S)
    doc = {'attribution': 'Map data (c) OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)',
           'fetched': time.strftime('%Y-%m-%d'), 'around_m': AROUND_M, 'streets_m': STREETS_M,
           'elements': elements, 'stations': stations}
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(doc, f, separators=(',', ':'), ensure_ascii=False, sort_keys=True)
    print(f'{len(stations)} stations, {len(elements)} shapes -> {out}', file=sys.stderr)


if __name__ == '__main__':
    main()
