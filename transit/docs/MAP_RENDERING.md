# Map rendering

The map canvas: the MBTA network on its real geometry (GTFS shapes), styled after the official
MBTA map, with panning and zooming. Two layers:
 - static (land, water, every route): painted off the main thread by a Web Worker on an
   OffscreenCanvas (staticWorker.ts), handed back as a bitmap a bit larger than the screen.
   Panning slides that bitmap and zooming scales it, so a drag is one drawImage; a sharp copy
   is requested when the camera rests or leaves the bitmap. Old browsers paint it here instead.
 - overlay, every frame: selection veil + highlighted line, the itinerary, A/B pins, stations,
   labels (placement reused while moving), vehicles, hover.
