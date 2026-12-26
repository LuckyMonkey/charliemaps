# Charlie Maps stations — round 9

Round 9 builds on the uncommitted rounds 5–8 changes on `inside-3d`. No commits, browser screenshots, or `/srv` writes were made.

## Changes and rendered-output tests

1. **Camera fits the route.** `frameForModel()` now accepts a route focus and the explorer refits whenever the requested route changes. Direct review routes focus the From node, To node, and every graph step, with the existing 40-unit margin and the largest scale that fits. The real `scratch-feed` test projects all three review routes and requires one route dimension to fill at least 45% of the 560-unit viewport while all route points stay inside the margin.

2. **From and To plates.** Route plates are rank-zero output and have four fallback placement slots around their own marker. If all ordinary collision slots are occupied, a clamped route slot is still emitted instead of dropping the required From or To plate. The review routes continue to resolve their exact platform endpoints from the real station data.

3. **Readable walk.** The rendered walk is a 10 px dark-green dotted stroke over a 16 px white casing; the white marching marks remain on top. This keeps the ribbon at least 10 px at the fitted zoom while preserving the white-cased treatment.

4. **Park Street calm peek.** The leaking features were the Park Street graph's stair and escalator faces: their long projected ramps read as thin diagonals and posts. They remain available to route geometry but are excluded from Park's resting painter. A real `place-pktrm` model test asserts that neither face family enters the calm output.

5. **Aquarium art.** The Aquarium wall pattern now uses a substantially larger filled fish/wave motif with a visible contrasting eye and wave stroke. Its wall/floor and art contrast contracts remain intact; the rendered-art test checks the filled `#244b63` sea-life shape is present in the local pattern source.

## Verification

```text
cd transit/web && npx tsc --noEmit
✓ passed

cd transit/web && npx vite build
✓ built successfully

cd transit/web && npm test
✓ 103 tests, 103 passed

python3 transit/tools/test_build_stations.py
✓ passed
```

The round-9 tests use the real station JSON in `scratch-feed/` and inspect the same model projection and calm-face filter used by the explorer.
