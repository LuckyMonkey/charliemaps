# Charlie Maps stations — round 5

Implemented on `inside-3d` without changing the dev-data source.

## What changed

- Line plates now use a filled route-colour disc and compact `LINE` grammar (`RED LINE`, `B LINE`, `SL1`, `RAIL`), with terminal names shortened and labels wrapped at a 150 px measured width.
- Entrances and named places render as pointed map pins. Platform marks remain route-colour discs. Pin labels reserve the pin tip; walk-step boxes are also reserved before labels are placed.
- Walls are cool `#aeb9c2` and floors are warm `#f3ead9` / `#eee3d0`. Computed wall/floor contrast is **1.67:1**. The dark walk colour `#004f2d` measures **4.88:1** against the wall and **8.15:1** against the floor; dark plates exceed 4.5:1 against both.
- Added original, low-contrast SVG wall motifs in [`art.ts`](web/src/plugins/station/art.ts) for Aquarium, State, Park Street, South Station, North Station, and Government Center. No MBTA photos or artwork images are embedded. Credits link to the station pages:
  - https://www.mbta.com/stops/place-aqucl
  - https://www.mbta.com/stops/place-state
  - https://www.mbta.com/stops/place-pktrm
  - https://www.mbta.com/stops/place-sstat
  - https://www.mbta.com/stops/place-north
  - https://www.mbta.com/stops/place-gover
- State's rainbow corridor remains the default Orange-to-Blue walk, now with the existing six saturated stripes and a 15 px white casing (at least 10 px on screen at default zoom).
- Added `place-sthld` to the explicit Green Line complex. The builder regression now verifies Cleveland Circle, Reservoir, Chestnut Hill Avenue, and Sutherland Road as one area with six directed street-walk edges. “Chestnut Hill” means **Chestnut Hill Avenue (`place-chill`)**, because that is the B-branch stop at the requested convergence; `place-chhil` is the separate D-branch Newton stop.
- Added a loader fallback that merges the current three-stop cached complex with `place-sthld` when an older local station feed has not yet been regenerated. This does not write to the feed.
- `levelName()` is now the single source for floor names and labels a platform level from its actual line(s), using `Street`, `Mezzanine`, and `Line platform(s)` forms.

## Level-name table

The compact table below covers the mapped round-4 examples whose level labels changed under the new rule. Duplicate `Street` rows are collapsed.

| Station | Old level names | New level names |
|---|---|---|
| State | Lobby; Upper platforms; Oak Grove platform; On street; Landing | Orange & Blue Line platforms; Orange Line platform; Street; Landing |
| Park Street | Orange Line platforms; Concourse; Red Line platforms; Landing; On street; Green Line platforms; Passageway; Street | Orange & Green Line platforms; Red Line platform; Landing; Street |
| Downtown Crossing | Orange Line platforms; Concourse; Red Line platforms; Landing; On street; Green Line platforms; Passageway; Street | Orange & Green Line platforms; Red Line platform; Landing; Street |
| South Station | On street; Red Line, Silver Line lobby; Red Line platforms; Silver Line platforms; Commuter Rail platform; Mezzanine; Bus Terminal | Street; Red Line, Silver Line lobby; Red Line platform; Silver Line platform; Mezzanine; Shuttle platform |
| North Station | On street; Lechmere platform; Lower platforms; Commuter Rail platform; Street | Street; Green Line platform; Orange & Green Line platforms |
| Government Center | Green Line platforms; Blue Line platforms; On street; Street | Green Line platform; Blue Line platform; Street |
| Chinatown | On street; Landing; Platform; Street | Street; Landing; Orange Line platform |
| Tufts Medical Center | Lobby; On street; Platform; Street | Lobby; Street; Orange Line platform |
| Haymarket | On street; Passageway; Orange Line platforms; Passageway; Green Line platforms; Street | Street; Passageway; Orange & Green Line platforms; Passageway |
| Maverick | Street; Platform; On street | Street; Blue Line platform |
| Aquarium | Lobby; On street; Platform; Landing; Street | Lobby; Street; Blue Line platform; Landing |

## Verification

Commands run:

```text
cd transit/web && nice -n 15 npx vite build
✓ tsc --noEmit
✓ vite build (78 modules transformed)

cd transit/web && nice -n 15 npm test
✓ 86 tests, 86 passed

nice -n 15 python3 transit/tools/test_build_stations.py
builder fixture: complex merge and street edges ok
```

The focused round-5 tests cover pin-tip geometry, wrapping, wall/floor contrast, walk contrast, and level naming. The existing test suite also covers State's rainbow walk, collision bounds, station geometry, and South/North pseudo-platform filtering.

## Browser capture status

I started Vite on `http://127.0.0.1:5173/transit/` and attempted the required WebKit captures for `?inside=place-state`, `place-pktrm`, `place-sstat`, `place-north`, `place-aqucl`, and `place-clmnl` at 1280×900 and 390×844. The browser was downloaded into a fresh temporary Playwright cache, but the host cannot launch WebKit: the managed image is missing GTK/GStreamer/WebKit runtime libraries (`libgtk-4.so.1`, `libgdk_pixbuf-2.0.so.0`, `libgstvideo-1.0.so.0`, and related libraries). No screenshot files are claimed or fabricated in `transit/docs/stations-r5/`; the capture is blocked by the host runtime and cannot be repaired without system package installation.

