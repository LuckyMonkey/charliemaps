#!/usr/bin/env python3
"""Builds web/src/landmarks.json and web/src/logan.json from OpenStreetMap (ODbL, credited on the map).

    python3 tools/build-landmarks.py              # asks the Overpass API
    python3 tools/build-landmarks.py answer.json  # from a saved answer

The list is chosen by hand: places a visitor to Greater Boston asks for. Each line names the OpenStreetMap object its
position comes from, so nothing here is a guessed coordinate. A place that is gone from OpenStreetMap stops the build.
"""
import json
import math
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "web" / "src"
# importance 1 shows first when zooming in, then 2, then 3 | OSM object | icon | name | other words people search for
PLACES = """
1|r11188464|ball|Fenway Park|red sox baseball
1|w29551702|hall|Faneuil Hall|freedom trail
2|w29573399|market|Quincy Market|faneuil hall marketplace food
1|w23787885|tree|Public Garden|swan boats boston
2|r17995454|tree|Boston Common|frog pond park
1|r21282658|science|Museum of Science|planetarium
1|w29660091|fish|New England Aquarium|whale penguins
1|r63938|museum|Museum of Fine Arts|mfa art
2|w29650851|museum|Gardner Museum|isabella stewart gardner art
1|r17336107|gate|Harvard Yard|harvard university cambridge
3|w29821531|museum|Harvard Art Museums|cambridge fogg
3|n367781130|museum|Harvard Museum of Natural History|cambridge glass flowers
1|w212124093|obelisk|Bunker Hill Monument|charlestown freedom trail
2|w166151194|ship|USS Constitution|old ironsides charlestown navy yard freedom trail
1|w217512570|library|JFK Library|john f kennedy presidential library and museum columbia point
1|r11192367|fort|Castle Island|fort independence south boston
1|w29718019|dome|State House|massachusetts capitol beacon hill freedom trail
2|w240376785|house|Paul Revere House|north end freedom trail
2|w29650592|church|Old North Church|north end freedom trail
2|w29608515|hall|Old State House|freedom trail massacre
3|n367781324|hall|Old South Meeting House|freedom trail
2|r64066|church|Trinity Church|copley square
2|r63755|library|Boston Public Library|central library copley bpl
2|w29869880|tower|Prudential Tower|view boston skywalk prudential center
3|w405843558|tower|200 Clarendon|john hancock tower
2|w29560864|stage|Symphony Hall|bso pops orchestra
1|w25123637|arena|TD Garden|celtics bruins north station arena
2|w29660099|kids|Boston Children's Museum|fort point
2|n358275870|ship|Boston Tea Party Ships|tea party museum
2|w117888922|museum|Institute of Contemporary Art|ica seaport art
2|w94482797|hall|Convention Center|boston convention and exhibition center bcec menino seaport
3|w29660112|stage|Leader Bank Pavilion|concert seaport
2|w832645690|stage|Hatch Shell|esplanade hatch memorial shell concert fireworks
2|r64871|tree|Arnold Arboretum|lilac jamaica plain
2|w504956903|paw|Franklin Park Zoo|animals
3|r11281269|tree|Jamaica Pond|emerald necklace
3|w814701583|museum|Museum of African American History|african meeting house beacon hill
2|n367781117|science|MIT Museum|kendall cambridge
3|w101309650|tree|Mount Auburn Cemetery|cambridge watertown
3|w29831146|house|Longfellow House|washington's headquarters cambridge
3|w212123982|gate|Chinatown Gate|china trade gate
3|w117744697|stage|Boston Opera House|ballet theatre district
2|w381868737|market|Assembly Row|somerville shops
2|w498135559|beach|Revere Beach|sand
3|r11192370|beach|Carson Beach|south boston sand
2|w100079194|museum|Salem Witch Museum|witches
2|w215901152|museum|Peabody Essex Museum|pem salem art
2|r18511570|arena|Gillette Stadium|patriots revolution foxborough foxboro football soccer
3|r7841564|house|Adams National Historical Park|quincy president
3|w228770377|arena|Harvard Stadium|allston football
3|r1723651|church|Christian Science Plaza|mother church mapparium
3|w102384832|arena|Agganis Arena|boston university bu hockey
3|w148755803|stage|MGM Music Hall|fenway concert
3|n2340900976|stage|Coolidge Corner Theatre|brookline cinema movies
3|w29868803|tree|Christopher Columbus Park|waterfront park north end
3|w29745239|tree|Piers Park|east boston skyline
3|w29861355|obelisk|Granary Burying Ground|freedom trail cemetery
3|w236603393|kids|Make Way for Ducklings|public garden statue
2|w687795571|star|Encore Boston Harbor|casino everett
3|w788015166|hall|Boston City Hall|government center plaza
"""
# ---- Logan. Shapes from OpenStreetMap; who stops where from Massport's own pages (read 31 December 2026):
#   massport.com/logan-airport/getting-to-logan/{on-airport-shuttle,private-bus-services,public-transportation}
# Stop ids are the MBTA's (GTFS). What those pages do not say is not here: no company is tied to a terminal.
TERMINALS = {
    "A": {"osm": "r18361837", "stops": ["17091"], "doors": ["A105"], "shuttle": ["22", "55", "66"]},
    "B": {"osm": "r63531", "stops": ["27092", "17093"], "doors": ["B105", "B115"], "shuttle": ["22", "55", "66"]},
    "C": {"osm": "w29518154", "stops": ["17094"], "doors": ["C102"], "shuttle": ["33", "55", "66"]},
    "E": {"osm": "r63530", "stops": ["17095"], "doors": ["E107"], "shuttle": ["33", "55", "66"]},
}
BUILDINGS = ["w341639825", "w200984267", "r64101", "w29518176", "w292000218", "w292000219", "w95034418", "w223121022", "w1220640572", "w200984269"]
SHUTTLES = [
    {"route": "11", "where": "All terminals", "hours": "9 AM to 10 PM"},
    {"route": "22", "where": "Terminals A and B, Airport station, Rental Car Center", "hours": "9 AM to 10 PM"},
    {"route": "33", "where": "Terminals C and E, Airport station, Rental Car Center", "hours": "9 AM to 10 PM"},
    {"route": "55", "where": "All terminals, Airport station, Rental Car Center", "hours": "early morning and late evening"},
    {"route": "66", "where": "All terminals, Airport station, Logan Office Center, ferry dock", "hours": "5 AM to 11 PM"},
    {"route": "88", "where": "All terminals, Economy Parking, from Airport station to the terminals", "hours": "24 hours"},
]
COMPANIES = ["Boston Express", "C&J", "Concord Coach Lines", "Dartmouth Coach", "Peter Pan", "Plymouth & Brockton"]
AREA = (42.3585, -71.0322, 42.3762, -71.0130)  # the roads drawn: the airport's own, not East Boston's streets
CITY = re.compile(r"Bennington|Bremen|Chelsea Street|Cottage|Jeffries|Maverick|Sumner|Frankfort|Prescott|Visconti|Neptune|Ida|Ruth")
KIND = {"r": "relation", "w": "way", "n": "node"}


def ask(ids):
    parts = "".join(f"{KIND[k]}(id:{','.join(i[1:] for i in ids if i[0] == k)});" for k in KIND if any(i[0] == k for i in ids))
    box = ",".join(map(str, AREA))
    query = f"""[out:json][timeout:55];({parts});out geom;
(way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]({box});way["aeroway"="runway"](42.34,-71.04,42.385,-70.98););out geom;"""
    request = urllib.request.Request("https://overpass-api.de/api/interpreter", urllib.parse.urlencode({"data": query}).encode(), {"User-Agent": "map-data-builder/1.0"})
    return json.load(urllib.request.urlopen(request, timeout=70))


def simplify(points, tolerance):
    """Douglas-Peucker in metres; points are (lat, lon)."""
    if len(points) < 3:
        return points
    kx, ky = 82263.0, 110574.0
    ax, ay = points[0][1] * kx, points[0][0] * ky
    dx, dy = points[-1][1] * kx - ax, points[-1][0] * ky - ay
    length = dx * dx + dy * dy
    worst, at = -1.0, 0
    for i in range(1, len(points) - 1):
        px, py = points[i][1] * kx - ax, points[i][0] * ky - ay
        t = max(0.0, min(1.0, (px * dx + py * dy) / length)) if length else 0.0
        d = math.hypot(px - t * dx, py - t * dy)
        if d > worst:
            worst, at = d, i
    if worst <= tolerance:
        return [points[0], points[-1]]
    return simplify(points[: at + 1], tolerance)[:-1] + simplify(points[at:], tolerance)


def flat(points, tolerance):
    return [round(v, 5) for p in simplify(points, tolerance) for v in p]


def line(geometry):
    return [(g["lat"], g["lon"]) for g in geometry]


def rings(element):
    """Every outline of a building; the pieces of a relation are joined end to end."""
    if element["type"] == "way":
        return [line(element["geometry"])]
    parts = [line(m["geometry"]) for m in element["members"] if m["type"] == "way" and m.get("role") in ("outer", "inner", "") and m.get("geometry")]
    done = []
    while parts:
        ring = parts.pop(0)
        while ring[0] != ring[-1]:
            for i, p in enumerate(parts):
                if p[0] == ring[-1] or p[-1] == ring[-1]:
                    ring += (p if p[0] == ring[-1] else p[::-1])[1:]
                    parts.pop(i)
                    break
            else:
                break
        if ring[0] == ring[-1]:
            done.append(ring)
    return done


def centre(element):
    if element["type"] == "node":
        return element["lat"], element["lon"]
    best = max(rings(element), key=len, default=None)
    if not best:
        b = element["bounds"]
        return (b["minlat"] + b["maxlat"]) / 2, (b["minlon"] + b["maxlon"]) / 2
    area = cx = cy = 0.0
    ox, oy = best[0]
    for (x0, y0), (x1, y1) in zip(best, best[1:]):
        x0, y0, x1, y1 = x0 - ox, y0 - oy, x1 - ox, y1 - oy
        k = x0 * y1 - x1 * y0
        area += k
        cx += (x0 + x1) * k
        cy += (y0 + y1) * k
    return ox + cx / (3 * area), oy + cy / (3 * area)


def main():
    rows = [r.split("|") for r in PLACES.strip().splitlines()]
    wanted = [r[1] for r in rows] + [t["osm"] for t in TERMINALS.values()] + BUILDINGS
    answer = json.loads(Path(sys.argv[1]).read_text()) if len(sys.argv) > 1 else ask(wanted)
    found = {e["type"][0] + str(e["id"]): e for e in answer["elements"]}
    missing = [i for i in wanted if i not in found]
    if missing:
        raise SystemExit(f"not in OpenStreetMap any more: {missing}")
    stamp = answer["osm3s"]["timestamp_osm_base"][:10]
    credit = {"source": "OpenStreetMap contributors", "license": "ODbL 1.0", "url": "https://www.openstreetmap.org/copyright", "date": stamp}
    places = []
    for rank, osm, icon, name, words in rows:
        lat, lon = centre(found[osm])
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower().replace("'", "")).strip("-")
        places.append({"id": slug, "name": name, "icon": icon, "rank": int(rank), "lat": round(lat, 5), "lon": round(lon, 5), "words": words, "osm": osm})
    if len({p["id"] for p in places}) != len(places):
        raise SystemExit("two places share an id")
    (OUT / "landmarks.json").write_text(json.dumps({**credit, "places": places}, indent=0, ensure_ascii=False) + "\n")

    roads, runways = [], []
    used = set(wanted)
    for key, e in found.items():
        tags = e.get("tags", {})
        if key in used or e["type"] != "way":
            continue
        if tags.get("aeroway") == "runway":
            runways.append(flat(line(e["geometry"]), 4))
        elif tags.get("highway") and not CITY.search(tags.get("name", "")) and int(tags.get("layer", "0")) >= -1 and tags.get("tunnel") != "yes":
            main_road = tags["highway"] in ("motorway", "trunk", "primary", "secondary")
            roads.append([1 if main_road else 0, *flat(line(e["geometry"]), 2)])
    logan = {
        **credit, "facts": "Massport, read 2026-12-31",
        "terminals": [{"id": k, "lat": round(centre(found[t["osm"]])[0], 5), "lon": round(centre(found[t["osm"]])[1], 5), "stops": t["stops"], "doors": t["doors"],
                       "shuttle": t["shuttle"], "shape": [flat(r, 2) for r in rings(found[t["osm"]])]} for k, t in TERMINALS.items()],
        "buildings": [[flat(r, 2) for r in rings(found[b])] for b in BUILDINGS],
        "roads": roads, "runways": runways, "shuttles": SHUTTLES, "companies": COMPANIES,
    }
    (OUT / "logan.json").write_text(json.dumps(logan, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"{len(places)} places, {len(roads)} airport roads, {len(runways)} runway pieces, {(OUT / 'logan.json').stat().st_size} bytes of airport, {stamp}")


if __name__ == "__main__":
    main()
