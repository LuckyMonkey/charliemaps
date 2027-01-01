#!/usr/bin/env python3
"""Project the MBTA GTFS Fares v2 tables into the small fare model used by the planner."""
import csv, datetime, io, json, os, sys, zipfile
from collections import defaultdict

def feed(path):
    if os.path.isdir(path):
        return lambda n: open(os.path.join(path, n), encoding='utf-8-sig', newline='')
    z = zipfile.ZipFile(path)
    return lambda n: io.TextIOWrapper(z.open(n), encoding='utf-8-sig', newline='')

def rows(read, name):
    return list(csv.DictReader(read(name)))

def dates_for(calendar, exceptions):
    out = {}
    for r in calendar:
        d = datetime.date.fromisoformat(r['start_date'][:4]+'-'+r['start_date'][4:6]+'-'+r['start_date'][6:])
        end = datetime.date.fromisoformat(r['end_date'][:4]+'-'+r['end_date'][4:6]+'-'+r['end_date'][6:])
        bits = [r[x] == '1' for x in ('monday','tuesday','wednesday','thursday','friday','saturday','sunday')]
        out[r['service_id']] = {(d+datetime.timedelta(days=n)).strftime('%Y%m%d') for n in range((end-d).days+1) if bits[(d+datetime.timedelta(days=n)).weekday()]}
    for r in exceptions:
        s = out.setdefault(r['service_id'], set())
        if r['exception_type'] == '1': s.add(r['date'])
        elif r['exception_type'] == '2': s.discard(r['date'])
    return out

def cents(value):
    return int(round(float(value) * 100))

def main():
    if len(sys.argv) < 2: sys.exit(__doc__)
    read = feed(sys.argv[1])
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'data', 'fares.json')
    routes = {r['route_id']: r.get('network_id','') for r in rows(read, 'routes.txt') if r.get('network_id')}
    stops = {r['stop_id']: r for r in rows(read, 'stops.txt')}
    areas = defaultdict(set)
    for r in rows(read, 'stop_areas.txt'):
        s = stops.get(r['stop_id'])
        if s:
            # a stop without a station is a place of its own: the airport terminals, where the Silver Line is free
            areas[s.get('parent_station') or r['stop_id']].add(r['area_id'])
    # Keep stations with no explicit stop_areas row too. An empty set is meaningful: the
    # fare rules may contain wildcard area rows, but the feed did not assign a named area.
    for s in stops.values():
        if s.get('location_type') == '1': areas.setdefault(s['stop_id'], set())
    products = {}
    for r in rows(read, 'fare_products.txt'):
        p = products.setdefault(r['fare_product_id'], {'name': r['fare_product_name'], 'currency': r['currency'], 'amounts': {}})
        p['amounts'][r['fare_media_id']] = cents(r['amount'])
    service_dates = dates_for(rows(read, 'calendar.txt'), rows(read, 'calendar_dates.txt'))
    timeframes = []
    for r in rows(read, 'timeframes.txt'):
        timeframes.append({
            'group': r['timeframe_group_id'], 'start': r['start_time'], 'end': r['end_time'],
            'serviceId': r['service_id'], 'dates': sorted(service_dates.get(r['service_id'], [])),
        })
    doc = {
        'version': '2026-12-22', 'source': 'MBTA GTFS Fares v2 (MBTA_GTFS.zip)',
        'routes': routes, 'stations': {k: sorted(v) for k,v in sorted(areas.items())},
        'products': products,
        'timeframes': timeframes,
        'legRules': [{
            'group': r['leg_group_id'], 'network': r['network_id'], 'from': r['from_area_id'], 'to': r['to_area_id'],
            'product': r['fare_product_id'], 'fromTimeframe': r['from_timeframe_group_id'],
            'toTimeframe': r['to_timeframe_group_id'], 'transferOnly': r['transfer_only'] == '1',
        } for r in rows(read, 'fare_leg_rules.txt')],
        'transferRules': [{
            'from': r['from_leg_group_id'], 'to': r['to_leg_group_id'],
            'count': int(r['transfer_count']) if r['transfer_count'] else None,
            'duration': int(r['duration_limit']) if r['duration_limit'] else None,
            'durationType': int(r['duration_limit_type']) if r['duration_limit_type'] else None,
            'type': int(r['fare_transfer_type']) if r['fare_transfer_type'] else 0,
            'product': r['fare_product_id'], 'filterProduct': r['filter_fare_product_id'],
            'mediaBehavior': r['fare_media_behavior'], 'productBehavior': r['fare_product_behavior'],
        } for r in rows(read, 'fare_transfer_rules.txt')],
        'legJoinRules': rows(read, 'fare_leg_join_rules.txt'),
    }
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f: json.dump(doc, f, separators=(',', ':'), ensure_ascii=False)
    print(f"fares.json: {len(products)} products, {len(doc['legRules'])} leg rules, {len(doc['transferRules'])} transfer rules, {len(areas)} stations -> {out}")

if __name__ == '__main__': main()
