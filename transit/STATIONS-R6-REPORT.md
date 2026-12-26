# Charlie Maps stations — round 6

Round 6 builds on the uncommitted round-5 work. No commits were made, no browser screenshots were used, and no
files under `/srv/data` or `/srv/data-dev` were written.

## Owner's A–C verdict

- **Calm by default:** the scene renderer now plates only the From and To marks. Entrance names are available from
  the tap popover, and a tapped platform reveals its plate. Floor names are hidden in the scene until that floor chip
  is selected; street names and feature prose are omitted from the resting scene. The resting contract is capped at
  five labels (`STATION_VIEW_CONTRACT.maxRestingLabels`), with the numbered steps treated separately.
- **Chunky:** platforms are solid route-colour slabs; the renderer suppresses rail/tactile/band/lane/trim detail;
  the walk is a 10 px dark ribbon over a 16 px white casing; step discs are 24 px; pins are 28 px minimum; plates
  remain 15 px bold; floor slabs remain broad colour areas. `separateStepPoints()` enforces 22 px marker spacing and
  emits a leader when a marker moves from its exact route point.
- **Room for imagination:** short line plates and the station's own geometry/art carry the scene. Aquarium's wall
  motif was raised to 55% pattern opacity while remaining behind labels. The wall/floor ratio remains 1.67:1; the
  dark walk remains 4.88:1 against the wall and 8.15:1 against the floor.

## Round-5 review points

1. **Line plates:** `linePlate()` now has a single all-caps prefix and a normal-case destination: `RED LINE`,
   `GREEN LINE B`, `SILVER LINE SL3`, and `COMMUTER RAIL`. Silver route codes are stripped from the destination so
   they cannot repeat. The test covers Red, Blue, Green branch, Silver, and Commuter Rail forms.
2. **Floor clipping:** selected floor labels are clamped inside the 560-unit viewport and use 11.5 px text.
   Resting scenes no longer draw them.
3. **South labels:** the old hard-coded South feature labels are no longer rendered in the scene; floor chips use the
   single `levelName()` result. The level rule now returns `Headhouse` for a street-level fare-gate level and otherwise
   derives the name from its actual platform lines.
4. **State rainbow hallway:** the six-stripe corridor and white casing remain connected between the Orange and Blue
   platform walk nodes, with the default camera fitting special corridors. Structural thin lines are hidden by the
   calm renderer.
5. **Walk-step pileups:** `separateStepPoints()` spaces every marker at least 22 px and adds a dashed leader to the
   exact walk point when it moves. The unit test exercises coincident State/Park-style points.
6. **Aquarium art:** all six original SVG motifs remain local drawings; Aquarium's wall motif is now visibly stronger
   without changing the wall/floor or walk contrast contracts. Credits remain in the station caption and link to the
   MBTA station page; no MBTA image or artwork image is embedded.
7. **Green Line area:** `station-complexes.json` explicitly groups `place-clmnl`, `place-rsmnl`, `place-chill`, and
   `place-sthld`. The loader now prefers any complete regenerated member file and otherwise merges all missing members,
   rather than only appending Sutherland Road. The builder was run from the current MBTA GTFS into `scratch-feed/`.
   Every generated member file contains all four stops, 10 platforms, six directed street walks, and B/C/D branch
   metadata. The configured street signs are `Chiswick Rd / Beacon St`, `Cleveland Circle`, and `Chestnut Hill Ave`.
   “Chestnut Hill” means **Chestnut Hill Avenue (`place-chill`)**, the B-branch stop at the requested convergence;
   `place-chhil` is the separate D-branch Newton stop.

## Verification

```text
cd transit/web && nice -n 15 npx tsc --noEmit
✓ passed

cd transit/web && nice -n 15 npm test
✓ 88 tests, 88 passed

cd transit/web && nice -n 15 npx vite build
✓ built successfully

nice -n 15 python3 transit/tools/test_build_stations.py
builder fixture: complex merge and street edges ok
```

The current-feed check was:

```text
nice -n 15 python3 transit/tools/build-stations.py /srv/data/charliemaps-transit/gtfs/MBTA_GTFS.zip scratch-feed
```

This reads the feed but writes only to the repository's `scratch-feed/` directory.
