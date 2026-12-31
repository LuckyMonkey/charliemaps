#!/usr/bin/env python3
"""The busiest stations, from the MBTA's own fare gate counts (MBTA Gated Station Entries, CC0) -> web/src/popular.json.

The MBTA puts out new counts now and then, so this is run by hand and its result is committed. Weekdays only, the last
eight weeks there are. Gates count entries: stations without gates (street stops, most of Commuter Rail) are not in it.
"""
import datetime, json, os, sys, urllib.parse, urllib.request

URL = 'https://services1.arcgis.com/ceiitspzDAHrdGO1/arcgis/rest/services/GSE/FeatureServer/0/query'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web', 'src', 'popular.json')

def ask(**q):
    q['f'] = 'json'
    if 'outStatistics' in q:
        q['outStatistics'] = json.dumps(q['outStatistics'])
    with urllib.request.urlopen(urllib.request.Request(URL, urllib.parse.urlencode(q).encode()), timeout=100) as r:
        d = json.load(r)
    if 'error' in d:
        sys.exit(f"the MBTA's data service said no: {d['error']}")
    if d.get('exceededTransferLimit'):
        sys.exit("the MBTA's data service cut the answer short")
    return [f['attributes'] for f in d['features']]

def main():
    top = ask(where='1=1', outStatistics=[{'statisticType': 'max', 'onStatisticField': 'service_date', 'outStatisticFieldName': 'd'}])[0]['d']
    last = datetime.date.fromisoformat(top[:10]) if isinstance(top, str) else datetime.datetime.fromtimestamp(top / 1000, datetime.timezone.utc).date()
    monday = last - datetime.timedelta(days=last.weekday())
    rows = []
    for week in range(8):   # a week at a time: the service cuts long answers off
        a = monday - datetime.timedelta(weeks=week)
        rows += ask(where=f"service_date >= TIMESTAMP '{a} 00:00:00' AND service_date < TIMESTAMP '{a + datetime.timedelta(days=5)} 00:00:00'",
                    groupByFieldsForStatistics='stop_id,service_date',
                    outStatistics=[{'statisticType': 'sum', 'onStatisticField': 'CAST(gated_entries AS FLOAT)', 'outStatisticFieldName': 'n'}])
    total, days = {}, set()
    for r in rows:
        d = r['service_date']
        d = datetime.date.fromisoformat(d[:10]) if isinstance(d, str) else datetime.datetime.fromtimestamp(d / 1000, datetime.timezone.utc).date()
        if d.weekday() > 4 or not str(r['stop_id']).startswith('place-'):
            continue
        days.add(d); total[r['stop_id']] = total.get(r['stop_id'], 0) + float(r["n"] or 0)
    if len(days) < 20 or len(total) < 40:
        sys.exit(f'too little to go by: {len(days)} weekdays, {len(total)} stations')
    best = sorted(total.items(), key=lambda x: (-x[1], x[0]))[:24]
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump({'source': 'MBTA Gated Station Entries', 'from': str(min(days)), 'to': str(max(days)), 'weekdays': len(days),
                   'stations': [[s, round(n / len(days))] for s, n in best]}, f, indent=1)
        f.write('\n')
    print(f'{len(rows)} rows, {len(days)} weekdays {min(days)} to {max(days)}, {len(total)} stations'); print(best[:12])

if __name__ == '__main__':
    main()
