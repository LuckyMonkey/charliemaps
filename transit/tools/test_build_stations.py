#!/usr/bin/env python3
"""The station builder on a small made-up feed: run with python3 tools/test_build_stations.py"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
FEED = {
    'stops.txt': """stop_id,stop_name,stop_desc,platform_name,stop_lat,stop_lon,level_id,location_type,parent_station
place-a,Alpha,,,42.35,-71.06,,1,
place-b,Beta,,,42.351,-71.06,,1,
door-a,1 | Main St,1 | Main St,,42.35,-71.06,street,2,place-a
node-a,Alpha,Alpha - Lobby,,,,lobby,3,place-a
node-b,Beta,Beta - Lobby,,,,lobby,3,place-b
pa,Alpha,Alpha - Red Line - Alewife,Alewife,42.35,-71.06,,0,place-a
ma,Alpha,Alpha - Mattapan Line - Ashmont,Ashmont,42.35,-71.06,lobby,0,place-a
cr,Alpha,Alpha - Commuter Rail,Commuter Rail,42.35,-71.06,lobby,0,place-a
""",
    'levels.txt': "level_id,level_index,level_name\nstreet,0,On street\nlobby,-1,Lobby\n",
    'pathways.txt': """pathway_id,from_stop_id,to_stop_id,facility_id,pathway_mode,is_bidirectional,length,traversal_time,stair_count,pathway_name,signposted_as,reversed_signposted_as
1,door-a,node-a,,2,0,,,-50,Main St to lobby,,
2,node-a,door-a,,2,0,,,50,Lobby to Main St,Exit 1,
3,door-a,node-a,804,5,1,,60,,Main St to lobby,L (Lobby),G (Street)
4,node-a,pa,,1,1,10,,,Lobby to platform,Red Line - Alewife,Exit
5,node-a,node-b,,1,0,140,,,Alpha to Beta,Beta,
6,node-b,node-a,,1,0,140,,,Beta to Alpha,Alpha,
7,node-a,ma,,1,1,10,,,Lobby to Mattapan Line,,
8,node-a,cr,,1,1,10,,,Lobby to Commuter Rail,,
""",
    'routes.txt': "route_id,route_type,route_long_name\n", 'directions.txt': "route_id,direction_id,direction_destination\n",
    'route_patterns.txt': "route_id,direction_id,route_pattern_typicality,representative_trip_id\n", 'trips.txt': "trip_id,shape_id\n",
    'shapes.txt': "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n",
}


class BuildStations(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        feed, out = Path(cls.tmp.name, 'feed'), Path(cls.tmp.name, 'out')
        feed.mkdir()
        for name, text in FEED.items():
            (feed / name).write_text(text)
        subprocess.run([sys.executable, HERE / 'build-stations.py', feed, out], check=True, capture_output=True)
        cls.doc = json.loads((out / 'place-a.json').read_text())
        cls.no = {n[0]: i for i, n in enumerate(cls.doc['nodes'])}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def edge(self, a, b, mode):
        return next(e for e in self.doc['edges'] if e[:3] == [self.no[a], self.no[b], mode])

    def test_stairs_cost_the_same_down_as_up_and_keep_their_count(self):
        down, up = self.edge('door-a', 'node-a', 'stairs'), self.edge('node-a', 'door-a', 'stairs')
        self.assertEqual((down[4], up[4]), (30.0, 30.0))
        self.assertEqual((down[7], up[7]), (-50, 50))

    def test_an_elevator_keeps_its_number_and_both_signs(self):
        there, back = self.edge('door-a', 'node-a', 'elevator'), self.edge('node-a', 'door-a', 'elevator')
        self.assertEqual((there[7], back[7]), ('804', '804'))
        self.assertEqual((there[5], back[5]), ('L (Lobby)', 'G (Street)'))

    def test_a_platform_with_no_floor_is_on_the_floor_it_is_joined_to(self):
        self.assertEqual(self.doc['levels'][self.doc['nodes'][self.no['pa']][2]][2], 'Lobby')

    def test_lines_by_the_names_in_the_feed(self):
        self.assertEqual(self.doc['nodes'][self.no['ma']][4:6], ['Mattapan Line', 'Ashmont'])
        self.assertEqual(self.doc['nodes'][self.no['cr']][4:6], ['Commuter Rail', ''])

    def test_every_pathway_is_kept(self):
        self.assertEqual(len(self.doc['edges']), 8 + 4)           # four of the eight go both ways


if __name__ == '__main__':
    unittest.main()
