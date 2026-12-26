#!/usr/bin/env python3
"""Small regression fixture for the station builder's explicit complex merge."""
import csv
import json
import os
import subprocess
import sys
import tempfile


ROOT = os.path.dirname(__file__)


def write(path, name, rows, fields):
    with open(os.path.join(path, name), 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)


def main():
    with tempfile.TemporaryDirectory(prefix='cm-st-fixture-') as feed, tempfile.TemporaryDirectory(prefix='cm-st-out-') as out:
        stops = [
            {'stop_id': 'place-clmnl', 'stop_name': 'Cleveland Circle', 'location_type': '1', 'parent_station': '', 'stop_lat': '42.3369', 'stop_lon': '-71.1490'},
            {'stop_id': 'place-rsmnl', 'stop_name': 'Reservoir', 'location_type': '1', 'parent_station': '', 'stop_lat': '42.3357', 'stop_lon': '-71.1480'},
            {'stop_id': 'place-chill', 'stop_name': 'Chestnut Hill Ave', 'location_type': '1', 'parent_station': '', 'stop_lat': '42.3265', 'stop_lon': '-71.1640'},
            {'stop_id': 'place-sthld', 'stop_name': 'Sutherland Road', 'location_type': '1', 'parent_station': '', 'stop_lat': '42.3258', 'stop_lon': '-71.1660'},
        ]
        for i, row in enumerate(stops):
            row.update({'stop_desc': '', 'platform_name': '', 'level_id': ''})
        write(feed, 'stops.txt', stops + [
            {'stop_id': f'p{i}', 'stop_name': s['stop_name'] + ' platform', 'location_type': '0', 'parent_station': s['stop_id'], 'stop_lat': s['stop_lat'], 'stop_lon': s['stop_lon'], 'stop_desc': 'x - Green Line - Riverside', 'platform_name': 'Riverside', 'level_id': ''}
            for i, s in enumerate(stops)
        ], ['stop_id', 'stop_name', 'location_type', 'parent_station', 'stop_lat', 'stop_lon', 'stop_desc', 'platform_name', 'level_id'])
        write(feed, 'levels.txt', [], ['level_id', 'level_index', 'level_name'])
        write(feed, 'pathways.txt', [], ['from_stop_id', 'to_stop_id', 'pathway_mode', 'length', 'traversal_time', 'stair_count', 'is_bidirectional', 'signposted_as', 'pathway_name'])
        write(feed, 'routes.txt', [], ['route_id', 'route_type', 'route_long_name'])
        write(feed, 'directions.txt', [], ['route_id', 'direction_id', 'direction_destination'])
        write(feed, 'route_patterns.txt', [], ['route_id', 'direction_id', 'representative_trip_id', 'route_pattern_typicality'])
        write(feed, 'trips.txt', [], ['trip_id', 'shape_id'])
        write(feed, 'shapes.txt', [], ['shape_id', 'shape_pt_sequence', 'shape_pt_lat', 'shape_pt_lon'])
        subprocess.run(['nice', '-n', '15', sys.executable, os.path.join(ROOT, 'build-stations.py'), feed, out], check=True, stdout=subprocess.DEVNULL)
        docs = [json.load(open(os.path.join(out, f'{sid}.json'))) for sid in ('place-clmnl', 'place-rsmnl', 'place-chill', 'place-sthld')]
        assert all(d['stations'] == ['place-chill', 'place-clmnl', 'place-rsmnl', 'place-sthld'] for d in docs)
        assert all(sum(e[2] == 'street' for e in d['edges']) == 6 for d in docs)
        assert all({'Chiswick Rd / Beacon St', 'Cleveland Circle', 'Chestnut Hill Ave'} <= {e[5] for e in d['edges'] if e[2] == 'street'} for d in docs)
        assert all(d['kind'] == 'surface' for d in docs)
    print('builder fixture: complex merge and street edges ok')


if __name__ == '__main__':
    main()
