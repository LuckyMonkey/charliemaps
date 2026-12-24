"""Charlie Maps home-screen icons, in the style of the Charlie tap reader (owner's reference photo, 2026-12-23): the white
reader face filling the square (a full app icon, not a circle), "Charlie" in warm grey, and translucent line-coloured
pairs bending in from the corners. Our own drawing and wording ("Charlie Maps"), not the MBTA's artwork.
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

def face(cr, size):
    """A full app icon (owner 2026-12-23: not a circle, just "Charlie"): the reader's white face fills the square,
    the line-coloured pairs bend in from the corners, the name in warm grey across the middle."""
    g = cairo.LinearGradient(0, 0, 0, size); g.add_color_stop_rgb(0, .99, .99, .985); g.add_color_stop_rgb(1, .94, .94, .93)
    cr.rectangle(0, 0, size, size); cr.set_source(g); cr.fill()
    s = size; P = lambda u, v: (u * s, v * s)
    w = s * 0.058
    cr.save(); cr.set_operator(cairo.OPERATOR_MULTIPLY)
    line(cr, [P(-.1, .22), P(.20, .22), P(.20, -.1)], BLUE, GREEN, w)           # top left: blue in, green up
    line(cr, [P(.08, -.1), P(.08, .40)], PURPLE, MAGENTA, w)                      # a short purple down the left
    line(cr, [P(.56, -.1), P(.56, .17), P(1.1, .17)], TEAL, BLUE, w)              # top right pair
    line(cr, [P(.71, -.1), P(.71, .27), P(1.1, .27)], ORANGE, YELLOW, w)
    line(cr, [P(-.1, .80), P(.24, .80), P(.24, 1.1)], ORANGE, YELLOW, w)          # bottom left
    line(cr, [P(.60, 1.1), P(.60, .84), P(1.1, .84)], PURPLE, MAGENTA, w)         # bottom right pair
    line(cr, [P(.76, 1.1), P(.76, .73), P(1.1, .73)], RED, ORANGE, w)
    cr.restore()
    cr.set_source_rgb(*hexc('#4f4a45'))
    cr.select_font_face('Lato', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    cr.set_font_size(s * 0.215); e = cr.text_extents('Charlie')
    cr.move_to(s / 2 - e.width / 2 - e.x_bearing, s / 2 - e.height / 2 - e.y_bearing); cr.show_text('Charlie')

def tile(name, size):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size); cr = cairo.Context(surf)
    face(cr, size)
    surf.write_to_png(f'{OUT}/{name}')

tile('icon-180.png', 180)            # iPhone/iPad home screen (iOS rounds the corners)
tile('icon-192.png', 192)            # Android "any" and the browser tab
tile('icon-512.png', 512)
tile('icon-maskable-512.png', 512)   # Android adaptive: the name sits well inside the 80% safe zone
tile('icon-32.png', 32)              # the bookmark / tab icon
