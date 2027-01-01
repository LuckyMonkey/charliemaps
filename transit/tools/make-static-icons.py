#!/usr/bin/env python3
"""Icons of the static build: the app's own mark (web/src/Brand.tsx, two ribbons crossing in a ring), nothing of the
MBTA's. Needs pycairo. Writes web/static/public/icons/."""
import math
from pathlib import Path

import cairo

OUT = Path(__file__).resolve().parents[1] / "web" / "static" / "public" / "icons"


def rgb(h):
    return [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]


def ribbon(c, box, ends, path):
    g = cairo.LinearGradient(*box)
    g.add_color_stop_rgb(0, *rgb(ends[0])); g.add_color_stop_rgb(1, *rgb(ends[1]))
    path(); c.set_source(g); c.set_line_width(5); c.stroke()


def icon(name, size, inset):
    s = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    c = cairo.Context(s)
    if inset:
        c.set_source_rgb(1, 1, 1); c.paint()
    k = size * (1 - 2 * inset) / 32
    c.translate(size * inset, size * inset); c.scale(k, k)
    c.arc(16, 16, 14.5, 0, 2 * math.pi)
    c.set_source_rgb(1, 1, 1); c.fill_preserve()
    c.save(); c.new_path(); c.arc(16, 16, 13, 0, 2 * math.pi); c.clip()

    def a():
        c.move_to(2, 11); c.line_to(15, 11); c.arc(15, 16, 5, -math.pi / 2, 0); c.line_to(20, 32)

    def b():
        c.move_to(30, 21); c.line_to(17, 21); c.arc(17, 16, 5, math.pi / 2, math.pi); c.line_to(12, 0)
    ribbon(c, (2, 11, 20, 32), ("#ED8B00", "#80276C"), a)
    ribbon(c, (30, 0, 12, 21), ("#00843D", "#00A3E0"), b)
    c.restore()
    c.new_path(); c.arc(16, 16, 14.5, 0, 2 * math.pi); c.set_source_rgb(*rgb("#3b3a36")); c.set_line_width(2); c.stroke()
    s.write_to_png(str(OUT / name))


OUT.mkdir(parents=True, exist_ok=True)
icon("icon-32.png", 32, 0)
icon("icon-180.png", 180, 0.08)
icon("icon-192.png", 192, 0)
icon("icon-512.png", 512, 0)
icon("icon-maskable-512.png", 512, 0.16)
