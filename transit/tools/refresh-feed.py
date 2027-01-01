#!/usr/bin/env python3
"""refresh-feed: keep Charlie Maps' timetable current. Run by the charliemaps-feed CronJob (every 6 hours).

Downloads MBTA_GTFS.zip only when it changed (ETag / Last-Modified), builds network.json, server.json and
schedule.json into <root>/<version>/ with the app's own builders, checks them, and only then points <root>/current
at the new folder (one atomic rename). The API notices within a minute and reloads. Keeps the current version and
the two before it; writes <root>/status.json. Exit 0 when the feed is current (changed or not), 1 on failure: a bad
or partial feed never replaces a good one.

Env: FEED_ROOT (default /data/feed), GTFS_DIR (/data/gtfs), GTFS_URL (MBTA's), TZ_NAME (America/New_York).
"""
import datetime
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(os.environ.get("FEED_ROOT", "/data/feed"))
GTFS = Path(os.environ.get("GTFS_DIR", "/data/gtfs"))
URL = os.environ.get("GTFS_URL", "https://cdn.mbta.com/MBTA_GTFS.zip")
TOOLS = Path(__file__).resolve().parent
TODAY = datetime.datetime.now(ZoneInfo(os.environ.get("TZ_NAME", "America/New_York"))).strftime("%Y%m%d")
RAPID = ("Red", "Orange", "Blue", "Green-B", "Green-C", "Green-D", "Green-E", "Mattapan")


def status(**kw):
    ROOT.mkdir(parents=True, exist_ok=True)
    kw["checkedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    tmp = ROOT / ".status.json"
    tmp.write_text(json.dumps(kw, indent=1))
    os.replace(tmp, ROOT / "status.json")
    print(json.dumps(kw))


def download() -> Path:
    """The current archive in GTFS_DIR (downloaded only if MBTA's copy changed)."""
    GTFS.mkdir(parents=True, exist_ok=True)
    zpath, meta_path = GTFS / "MBTA_GTFS.zip", GTFS / "MBTA_GTFS.meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() and zpath.exists() else {}
    req = urllib.request.Request(URL, headers={"User-Agent": "charlie-maps-feed (fridge.run)"})
    if meta.get("etag"):
        req.add_header("If-None-Match", meta["etag"])
    if meta.get("lastModified"):
        req.add_header("If-Modified-Since", meta["lastModified"])
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            tmp = GTFS / ".MBTA_GTFS.zip.tmp"
            with open(tmp, "wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            zipfile.ZipFile(tmp).testzip()
            os.replace(tmp, zpath)
            meta = {"etag": r.headers.get("ETag", ""), "lastModified": r.headers.get("Last-Modified", ""), "fetchedAt": int(time.time())}
            meta_path.write_text(json.dumps(meta))
    except urllib.error.HTTPError as e:
        if e.code != 304:
            raise
    return zpath


def feed_info(zpath: Path) -> dict:
    with zipfile.ZipFile(zpath) as z:
        rows = io.TextIOWrapper(z.open("feed_info.txt"), "utf-8-sig").read().splitlines()
    import csv
    return next(csv.DictReader(rows))


def check(folder: Path, info: dict):
    """Refuse a feed that would make the planner wrong: not in service today, too small, rapid transit missing."""
    if not (info["feed_start_date"] <= TODAY <= info["feed_end_date"]):
        raise ValueError(f"feed {info['feed_start_date']}..{info['feed_end_date']} does not cover today {TODAY}")
    net = json.loads((folder / "network.json").read_text())
    srv = json.loads((folder / "server.json").read_text())
    ids = {l["id"] for l in net["lines"]}
    missing = [r for r in RAPID if r not in ids]
    if missing or len(net["lines"]) < 100 or len(net["stations"]) < 5000:
        raise ValueError(f"network too small or missing {missing}: {len(net['lines'])} lines, {len(net['stations'])} stations")
    if len(srv.get("stopName", {})) < 5000 or len(srv.get("routes", {})) < 100:
        raise ValueError(f"server index too small: {len(srv.get('stopName', {}))} stops, {len(srv.get('routes', {}))} routes")
    with open(folder / "schedule.json") as f:
        sched = json.load(f)
    if len(sched["trips"]["id"]) < 50000:
        raise ValueError(f"only {len(sched['trips']['id'])} trips")


def current_target() -> str:
    try:
        return os.readlink(ROOT / "current")
    except OSError:
        return ""


def check_stations(folder: Path):
    """Refuse a feed without the station index needed by the in-station view."""
    check_station_dir(folder / "stations")


def check_station_dir(stations: Path):
    index_path = stations / "index.json"
    if not index_path.exists():
        raise ValueError(f"missing station index: {index_path}")
    index = json.loads(index_path.read_text())
    if not isinstance(index, list) or len(index) < 50:
        raise ValueError(f"station index too small: {len(index) if isinstance(index, list) else 'invalid'} stations")


def stations_stamp() -> str:
    """The station builder's own fingerprint: when the builder (or its specials) changes, the station files of an
    unchanged feed are rebuilt on the next run, so builder releases (and a fresh tools/fetch-osm.py run) reach production
    without a new feed."""
    h = hashlib.sha256((TOOLS / "build-stations.py").read_bytes())
    for extra in ("station-specials.json", "osm-stations.json"):   # the specials, and the OpenStreetMap shapes
        path = TOOLS / extra
        if path.exists():
            h.update(path.read_bytes())
    return h.hexdigest()[:12]


def feed_folder(info: dict, digest: str) -> str:
    """The folder of this feed as today's timetable and fare builders make it. Their fingerprint is part of the name, so a
    changed builder gives a new folder on the next run although the feed is the same. It has to be a new folder: the API
    reloads when the pointer moves, and would never notice a schedule.json changed in place."""
    version = re.sub(r"[^a-z0-9]+", "-", info.get("feed_version", "feed").lower()).strip("-")[:60]
    builders = b"".join((TOOLS / tool).read_bytes() for tool in ("build-schedule.py", "build-fares.py"))
    return f"{version}-{digest}-{hashlib.sha256(builders).hexdigest()[:8]}"


def stations_current(stations: Path) -> bool:
    stamp = stations / ".builder"
    return (stations / "index.json").exists() and stamp.exists() and stamp.read_text().strip() == stations_stamp()


def build_stations(zpath: Path, out: Path):
    subprocess.run([sys.executable, "-I", str(TOOLS / "build-stations.py"), str(zpath), str(out)],
                   check=True, stdout=subprocess.DEVNULL, timeout=1800)
    check_station_dir(out)
    (out / ".builder").write_text(stations_stamp())


def swap_in(new: Path, target: Path):
    """Put a freshly built folder in place of the old one: two renames, the old one removed after."""
    old = target.with_name(target.name + ".old")
    shutil.rmtree(old, ignore_errors=True)
    if target.exists():
        os.replace(target, old)
    os.replace(new, target)
    shutil.rmtree(old, ignore_errors=True)

def build_fares(zpath: Path, out: Path):
    subprocess.run([sys.executable, "-I", str(TOOLS / "build-fares.py"), str(zpath), str(out)],
                   check=True, stdout=subprocess.DEVNULL, timeout=1800)


def main():
    try:
        zpath = download()
        info = feed_info(zpath)
        digest = hashlib.sha256(zpath.read_bytes()).hexdigest()[:12]
        slug = feed_folder(info, digest)
        folder = ROOT / slug
        if current_target() == slug and (folder / "schedule.json").exists():
            stations_note = ""
            if not stations_current(folder / "stations"):
                # station maps are extra: a failure here is reported, never blocks or fails the timetable;
                # a newer builder rebuilds them (stations_stamp)
                tmp_stations = folder / "stations.tmp"
                shutil.rmtree(tmp_stations, ignore_errors=True)
                had = (folder / "stations" / "index.json").exists()
                try:
                    build_stations(zpath, tmp_stations)
                    swap_in(tmp_stations, folder / "stations")
                    stations_note = "rebuilt" if had else "added"
                except Exception as e:  # noqa: BLE001
                    shutil.rmtree(tmp_stations, ignore_errors=True)
                    stations_note = f"failed: {type(e).__name__}: {e}"[:300]
            fares_note = ""
            if not (folder / "fares.json").exists():
                tmp_fares = folder / "fares.json.tmp"
                tmp_fares.unlink(missing_ok=True)
                try:
                    build_fares(zpath, tmp_fares)
                    os.replace(tmp_fares, folder / "fares.json")
                    fares_note = "added"
                except Exception as e:  # noqa: BLE001 - fares are optional to the timetable
                    tmp_fares.unlink(missing_ok=True)
                    fares_note = f"failed: {type(e).__name__}: {e}"[:300]
            status(result="unchanged", version=info.get("feed_version", ""), folder=slug,
                   **({"stations": stations_note} if stations_note else {}),
                   **({"fares": fares_note} if fares_note else {}))
            return 0
        if not (folder / "schedule.json").exists():
            tmp = ROOT / f".{slug}.tmp"
            shutil.rmtree(tmp, ignore_errors=True)
            tmp.mkdir(parents=True)
            for tool in ("build-network-data.py", "build-schedule.py"):
                subprocess.run([sys.executable, "-I", str(TOOLS / tool), str(zpath), str(tmp)], check=True,
                               stdout=subprocess.DEVNULL, timeout=1800)
            try:  # station maps are extra: without them the new timetable still goes live (backfilled next run)
                build_stations(zpath, tmp / "stations")
            except Exception:  # noqa: BLE001
                shutil.rmtree(tmp / "stations", ignore_errors=True)
            try:  # fares are extra: without them the new timetable still goes live (backfilled next run)
                build_fares(zpath, tmp / "fares.json.tmp")
                os.replace(tmp / "fares.json.tmp", tmp / "fares.json")
            except Exception:  # noqa: BLE001
                (tmp / "fares.json.tmp").unlink(missing_ok=True)
            try:
                check(tmp, info)
            except Exception:
                shutil.rmtree(tmp, ignore_errors=True)  # a refused build must not fill the disk
                raise
            os.replace(tmp, folder)
        else:
            check(folder, info)
        link = ROOT / ".current.tmp"
        if link.is_symlink() or link.exists():
            link.unlink()
        os.symlink(slug, link)
        os.replace(link, ROOT / "current")
        # keep the current folder and the two newest others
        others = sorted((p for p in ROOT.iterdir() if p.is_dir() and not p.name.startswith(".") and p.name != slug),
                        key=lambda p: p.stat().st_mtime, reverse=True)
        for old in others[2:]:
            shutil.rmtree(old, ignore_errors=True)
        status(result="installed", version=info.get("feed_version", ""), folder=slug, start=info["feed_start_date"], end=info["feed_end_date"])
        return 0
    except Exception as e:  # noqa: BLE001 - every failure is reported and leaves the current feed alone
        status(result="failed", error=f"{type(e).__name__}: {e}"[:400], current=current_target())
        return 1


if __name__ == "__main__":
    sys.exit(main())
