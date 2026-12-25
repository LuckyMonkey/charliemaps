#!/usr/bin/env python3
"""Charlie Maps station glyphs: a tiny icon font for the in-station explorer (web/src/plugins/station/glyphs.woff2).

One monochrome glyph per thing you meet inside a station, at private-use code points, drawn here as plain polygons on
a 1000-unit square. The explorer puts each inside a round pin (a white disc with a dark ring, the proportions of the
walking scene's T), so the glyphs only need to read at 12-20 px. Our own drawings; no outside icon set.

    python3 -m venv .venv && .venv/bin/pip install fonttools brotli
    .venv/bin/python tools/make-station-glyphs.py            # writes web/src/plugins/station/glyphs.woff2

Code points (keep in step with GLYPH in web/src/plugins/station/explorer.tsx):
  U+E000 elevator  U+E001 escalator  U+E002 stairs  U+E003 fare gate  U+E004 entrance  U+E005 train  U+E006 exit
"""
import os
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "web", "src", "plugins", "station", "glyphs.woff2")


def area(points):
    """Signed area (positive = counter-clockwise with y up)."""
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(points, points[1:] + points[:1])) / 2


def solid(points):
    """An outer contour: TrueType wants it clockwise."""
    return points[::-1] if area(points) > 0 else points


def hole(points):
    """An inner contour (a cut-out): counter-clockwise."""
    return points if area(points) > 0 else points[::-1]


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x0, y1), (x1, y1), (x1, y0)]


def ring(x0, y0, x1, y1, t):
    """A square frame t units thick."""
    return [solid(rect(x0, y0, x1, y1)), hole(rect(x0 + t, y0 + t, x1 - t, y1 - t))]


def elevator():
    # a car door frame with an up and a down arrow
    return ring(140, 0, 860, 780, 80) + [
        solid([(310, 430), (500, 660), (690, 430)]),
        solid([(310, 350), (690, 350), (500, 120)]),
    ]


def escalator():
    # the moving band rising to the right, with a handrail above it
    band = [(60, 40), (300, 40), (700, 560), (940, 560), (940, 720), (620, 720), (220, 200), (60, 200)]
    rail = [(60, 300), (190, 300), (590, 820), (940, 820), (940, 900), (550, 900), (150, 380), (60, 380)]
    return [solid(band), solid(rail)]


def stairs():
    # a staircase seen from the side
    return [solid([(60, 0), (940, 0), (940, 800), (740, 800), (740, 600), (540, 600), (540, 400), (340, 400),
                   (340, 200), (60, 200)])]


def faregate():
    # two cabinets with the paddle between them
    return [solid(rect(110, 0, 300, 700)), solid(rect(700, 0, 890, 700)), solid(rect(300, 380, 640, 470))]


def entrance():
    # a headhouse: roof, walls, and an arrow going down inside the doorway
    return [
        solid([(40, 520), (500, 820), (960, 520)]),
        solid(rect(120, 0, 880, 500)), hole(rect(220, 0, 780, 420)),
        solid(rect(450, 170, 550, 400)), solid([(340, 200), (660, 200), (500, 20)]),
    ]


def train():
    # the front of a train: body, windscreen, two lamps, wheels
    return [
        solid(rect(170, 130, 830, 820)), hole(rect(250, 450, 750, 740)),
        hole(rect(260, 220, 370, 320)), hole(rect(630, 220, 740, 320)),
        solid(rect(230, 0, 370, 130)), solid(rect(630, 0, 770, 130)),
    ]


def exit_up():
    # an arrow up and out, over the ground line
    return [solid(rect(80, 0, 920, 90)), solid(rect(440, 170, 560, 560)),
            solid([(280, 540), (500, 820), (720, 540)])]


GLYPHS = [("elevator", elevator), ("escalator", escalator), ("stairs", stairs), ("faregate", faregate),
          ("entrance", entrance), ("train", train), ("exit", exit_up)]


def draw(contours):
    pen = TTGlyphPen(None)
    for contour in contours:
        pen.moveTo(contour[0])
        for point in contour[1:]:
            pen.lineTo(point)
        pen.closePath()
    return pen.glyph()


def main():
    order = [".notdef", "space"] + [name for name, _ in GLYPHS]
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(order)
    cmap = {0x20: "space"}
    cmap.update({0xE000 + i: name for i, (name, _) in enumerate(GLYPHS)})
    fb.setupCharacterMap(cmap)
    glyphs = {".notdef": draw([solid(rect(100, 0, 900, 800))]), "space": TTGlyphPen(None).glyph()}
    glyphs.update({name: draw(fn()) for name, fn in GLYPHS})
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({name: (1000, 0) for name in order})
    fb.setupHorizontalHeader(ascent=900, descent=-100)
    fb.setupNameTable({"familyName": "Charlie Maps Station", "styleName": "Regular"})
    fb.setupOS2(sTypoAscender=900, sTypoDescender=-100, usWinAscent=900, usWinDescent=100)
    fb.setupPost()
    fb.font.flavor = "woff2"
    out = sys.argv[1] if len(sys.argv) > 1 else OUT
    fb.save(out)
    print(f"{out}: {os.path.getsize(out)} bytes, {len(GLYPHS)} glyphs")


if __name__ == "__main__":
    main()
