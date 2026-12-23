#!/usr/bin/env python3
"""Check a generated network against the photographed Orange Line strip and Oak Grove screen.

Usage: python3 tools/test-screen-connections.py /tmp/generated/network.json
"""
import json
import sys

network = json.load(open(sys.argv[1], encoding="utf-8"))
lines, stations = network["lines"], network["stations"]
expected = {
    "Oak Grove": {"CR-Haverhill"}, "Malden Center": {"CR-Haverhill"},
    "Wellington": set(), "Assembly": set(), "Sullivan Square": set(), "Community College": set(),
    "North Station": {"Green", "CR-Fitchburg", "CR-Haverhill", "CR-Lowell", "CR-Newburyport", "Boat-F10"},
    "Haymarket": {"Green"}, "State": {"Blue"}, "Downtown Crossing": {"Green", "Red", "SL5"},
    "Chinatown": {"SL4", "SL5"}, "Tufts Medical Center": {"SL4", "SL5"},
    "Back Bay": {"CR-Worcester", "CR-Franklin", "CR-Needham", "CR-Providence", "CR-Foxboro"},
    "Massachusetts Avenue": set(), "Ruggles": {"CR-Franklin", "CR-Needham", "CR-Providence"},
    "Roxbury Crossing": set(), "Jackson Square": set(), "Stony Brook": set(), "Green Street": set(),
    "Forest Hills": {"CR-Franklin", "CR-Needham", "CR-Providence"},
}
orange = next(line for line in lines if line["id"] == "Orange")
indices = {i for pattern in orange["patterns"] for i in pattern["stops"]}
assert len(indices) == len(expected), len(indices)
for index in indices:
    station = stations[index]
    actual = set()
    for line_index in station["connections"]:
        line = lines[line_index]
        if line["id"] == "Orange" or line["mode"] == "bus":
            continue
        actual.add("Green" if line["id"].startswith("Green-") else line["short"] if line["mode"] == "silver" else line["id"])
    assert actual == expected[station["name"]], (station["name"], actual, expected[station["name"]])
    if station["name"] == "Oak Grove":
        buses = {lines[i]["short"] for i in station["connections"] if lines[i]["mode"] == "bus"}
        assert buses == {"131", "132", "137"}, buses
print("All 20 Orange stations and the Oak Grove buses match the expected feed connections.")
