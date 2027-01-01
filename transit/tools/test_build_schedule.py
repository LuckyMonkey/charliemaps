#!/usr/bin/env python3
"""The `stay` column of schedule.json, from a very small made-up feed."""
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

TOOL = Path(__file__).resolve().parent / "build-schedule.py"
STOPS = "stop_id,stop_name,parent_station,stop_lat,stop_lon\nA,A,,42.30,-71.00\nT,T,,42.32,-71.00\nT1,T one,T,42.32,-71.00\nT2,T two,T,42.32,-71.00\nC,C,,42.34,-71.00\n"
TRANSFERS = "from_stop_id,to_stop_id,transfer_type,min_transfer_time,min_walk_time,from_trip_id,to_trip_id\n"


def build(transfers: str) -> dict:
    """Trips out (A to T, platform 1) and on (T, platform 2, to C), away (A to C), lost (one stop: not kept)."""
    trips = {"out": ["A", "T1"], "on": ["T2", "C"], "away": ["A", "C"], "lost": ["T1"]}
    files = {
        "stops.txt": STOPS,
        "routes.txt": "route_id,route_type,route_long_name,route_short_name,route_color,route_text_color,network_id,line_id\n1,3,One,1,,,,\n",
        "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\ns,1,1,1,1,1,1,1,20270101,20270201\n",
        "calendar_dates.txt": "service_id,date,exception_type\n",
        "trips.txt": "trip_id,route_id,service_id,trip_headsign,block_id\n" + "".join(f"{t},1,s,X,b\n" for t in trips),
        "stop_times.txt": "trip_id,stop_sequence,stop_id,arrival_time,departure_time\n"
                          + "".join(f"{t},{i},{s},09:0{i}:00,09:0{i}:00\n" for t, stops in trips.items() for i, s in enumerate(stops)),
        "transfers.txt": TRANSFERS + transfers,
    }
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "feed.zip"
        with zipfile.ZipFile(archive, "w") as z:
            for name, text in files.items():
                z.writestr(name, text)
        subprocess.run([sys.executable, "-I", str(TOOL), str(archive), tmp], check=True, stdout=subprocess.DEVNULL)
        trips = json.loads((Path(tmp) / "schedule.json").read_text())["trips"]
    return dict(zip(trips["id"], trips["stay"]))


class StayTests(unittest.TestCase):
    def test_an_in_seat_transfer_across_platforms_of_one_station(self):
        self.assertEqual(build("T1,T2,4,,,out,on\n"), {"out": "on", "on": "", "away": ""})

    def test_nothing_else_counts(self):
        none = {"out": "", "on": "", "away": ""}
        self.assertEqual(build("T1,T2,2,60,,out,on\n"), none, "an ordinary transfer, and trips of one block")
        self.assertEqual(build("T1,T2,5,,,out,on\n"), none, "the vehicle goes on, its riders do not")
        self.assertEqual(build("C,T2,4,,,away,on\n"), none, "the next trip starts somewhere else")
        self.assertEqual(build("T1,T1,4,,,out,lost\n"), none, "a trip that is not kept")


if __name__ == "__main__":
    unittest.main()
