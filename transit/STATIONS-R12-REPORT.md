# Charlie Maps stations: round 12

1. **Park route plate.** Added `plateText()` as the shared platform-plate formatter and use it for both peek plates and the fitted route-plate pair. A base `Green Line` platform no longer turns the line name into a branch code, and the real `70200` Park platform from `scratch-feed/place-pktrm.json` now produces `GREEN LINE Government Center & North`.

2. **Aquarium walls.** Kept the motif attached to every Aquarium station-box wall, strengthened the motif stroke to `#123b53` at 3.2 px / 96% opacity, and verified its contrast against `#aeb9c2` is at least 3:1. The round-12 raster test renders the whole scene, selects the three largest visible patterned wall boxes, and requires pixel variation in at least two.

The added round-12 test is in `transit/web/test/station-model.test.ts`. No commit was made and no `/srv` files were written.
