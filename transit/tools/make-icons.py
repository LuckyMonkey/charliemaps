"""Charlie Maps home-screen icons, in the style of the Charlie tap reader (owner's reference photo, 2026-12-23): a white
disc in a grey ring on the dark reader face, the name in warm grey, and translucent line-coloured pairs bending around
the corners where they overlap. Our own drawing and wording ("Charlie Maps"), not the MBTA's artwork.
Run: python3 tools/make-icons.py OUT   (needs pycairo and the Lato font). They ship from go, public/assets/touch/transit*.png
(icon-180 -> transit.png, icon-192/512/maskable-512 -> transit-192/512/maskable-512.png): the app is behind sign-in and
phones fetch home-screen icons without the session."""
import cairo, math, sys
OUT = sys.argv[1]
def hexc(h): return tuple(int(h[i:i+2], 16) / 255 for i in (1, 3, 5))
GREEN, BLUE, TEAL, PURPLE, MAGENTA, ORANGE, YELLOW, RED = (hexc(c) for c in
    ('#2fa36b', '#3a8fd8', '#2bb3c0', '#7a3aa0', '#b03a8a', '#f08a1c', '#f2c12e', '#e8452c'))

def bend(cr, pts, r):
    """A polyline with rounded corners (radius r), like a transit line turning."""
    cr.move_to(*pts[0])
    for i in range(1, len(pts) - 1):
        p0, p1, p2 = pts[i - 1], pts[i], pts[i + 1]
        cr.line_to(*_toward(p1, p0, r))
        cr.curve_to(*p1, *p1, *_toward(p1, p2, r))
    cr.line_to(*pts[-1])
def _toward(a, b, r):
    dx, dy = b[0] - a[0], b[1] - a[1]; d = math.hypot(dx, dy) or 1
    return (a[0] + dx / d * r, a[1] + dy / d * r)

def line(cr, pts, c0, c1, w, alpha=0.7):
    g = cairo.LinearGradient(*pts[0], *pts[-1])
    g.add_color_stop_rgba(0, *c0, alpha); g.add_color_stop_rgba(1, *c1, alpha)
    cr.set_source(g); cr.set_line_width(w); cr.set_line_cap(cairo.LINE_CAP_BUTT); cr.set_line_join(cairo.LINE_JOIN_ROUND)
    bend(cr, pts, w * 1.4); cr.stroke()

def face(cr, cx, cy, R, ring=True):
    """The reader face: grey ring, white disc, corner lines, the name."""
    if ring:
        g = cairo.LinearGradient(cx, cy - R * 1.12, cx, cy + R * 1.12)
        g.add_color_stop_rgb(0, .62, .62, .64); g.add_color_stop_rgb(1, .40, .40, .42)
        cr.arc(cx, cy, R * 1.12, 0, 2 * math.pi); cr.set_source(g); cr.fill()
    cr.arc(cx, cy, R, 0, 2 * math.pi); cr.set_source_rgb(.975, .975, .97); cr.fill_preserve()
    cr.save(); cr.clip()
    s = 2 * R; x0, y0 = cx - R, cy - R
    P = lambda u, v: (x0 + u * s, y0 + v * s)
    w = s * 0.062
    cr.set_operator(cairo.OPERATOR_MULTIPLY)
    line(cr, [P(-.1, .30), P(.28, .30), P(.28, -.1)], BLUE, GREEN, w)           # top left: blue in, green up
    line(cr, [P(.12, -.1), P(.12, .62)], PURPLE, MAGENTA, w)                      # the long purple on the left
    line(cr, [P(.50, -.1), P(.50, .25), P(1.1, .25)], TEAL, BLUE, w)              # top right pair
    line(cr, [P(.66, -.1), P(.66, .34), P(1.1, .34)], ORANGE, YELLOW, w)
    line(cr, [P(-.1, .78), P(.28, .78), P(.28, 1.1)], ORANGE, YELLOW, w)          # bottom left
    line(cr, [P(.62, 1.1), P(.62, .80), P(1.1, .80)], PURPLE, MAGENTA, w)         # bottom right pair
    line(cr, [P(.77, 1.1), P(.77, .67), P(1.1, .67)], RED, ORANGE, w)
    cr.restore()
    cr.set_source_rgb(*hexc('#5d5852'))
    cr.select_font_face('Lato', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    cr.set_font_size(R * 0.38); e = cr.text_extents('Charlie')
    cr.move_to(cx - e.width / 2 - e.x_bearing, cy + R * 0.06); cr.show_text('Charlie')
    cr.set_font_size(R * 0.17); f = cr.text_extents('MAPS')
    cr.move_to(cx - f.width / 2 - f.x_bearing, cy + R * 0.34); cr.show_text('MAPS')

def tile(name, size, frac, bg=True):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size); cr = cairo.Context(surf)
    if bg:   # the dark matte reader housing
        g = cairo.LinearGradient(0, 0, 0, size); g.add_color_stop_rgb(0, .19, .19, .2); g.add_color_stop_rgb(1, .11, .11, .12)
        cr.set_source(g); cr.paint()
    face(cr, size / 2, size / 2, size * frac / 2 / 1.12, ring=True)
    surf.write_to_png(f'{OUT}/{name}')

tile('icon-180.png', 180, 0.86)             # iPhone/iPad home screen (iOS rounds the corners)
tile('icon-192.png', 192, 0.98, bg=False)   # Android "any": the round reader face itself
tile('icon-512.png', 512, 0.98, bg=False)
tile('icon-maskable-512.png', 512, 0.78)    # Android adaptive: the whole ring stays inside the 80% safe zone
