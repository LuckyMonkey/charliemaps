"""Charlie Maps home-screen icons from the Brand.tsx mark (32-unit box): white disc, dark ring, two crossing lines.
Run: python3 tools/make-icons.py OUT   (needs pycairo). They ship from go, public/assets/touch/transit*.png
(icon-180 -> transit.png, icon-192/512/maskable-512 -> transit-192/512/maskable-512.png): the app is behind sign-in and
phones fetch home-screen icons without the session."""
import cairo, math, sys
OUT = sys.argv[1]
BG = (0x1d/255, 0x21/255, 0x2e/255)
def hexc(h): return tuple(int(h[i:i+2], 16) / 255 for i in (1, 3, 5))
def mark(cr, cx, cy, d):
    cr.save(); s = d / 29.0 * 1.0; cr.translate(cx - 16 * s, cy - 16 * s); cr.scale(s, s)
    cr.arc(16, 16, 14.5, 0, 2 * math.pi); cr.set_source_rgb(1, 1, 1); cr.fill_preserve()
    cr.set_source_rgb(*hexc('#3b3a36')); cr.set_line_width(2); cr.stroke()
    cr.arc(16, 16, 13, 0, 2 * math.pi); cr.clip()
    cr.set_line_width(5)
    # orange -> purple: M2 11 H15 a5 5 0 0 1 5 5 V32
    g = cairo.LinearGradient(0, 0, 32, 32); g.add_color_stop_rgba(0, *hexc('#ED8B00'), .92); g.add_color_stop_rgba(1, *hexc('#80276C'), .92)
    cr.move_to(2, 11); cr.line_to(15, 11); cr.arc(15, 16, 5, -math.pi / 2, 0); cr.line_to(20, 32); cr.set_source(g); cr.stroke()
    # green -> blue: M30 21 H17 a5 5 0 0 1 -5 -5 V0
    g = cairo.LinearGradient(32, 0, 0, 32); g.add_color_stop_rgba(0, *hexc('#00843D'), .92); g.add_color_stop_rgba(1, *hexc('#00A3E0'), .92)
    cr.move_to(30, 21); cr.line_to(17, 21); cr.arc(17, 16, 5, math.pi / 2, math.pi); cr.line_to(12, 0); cr.set_source(g); cr.stroke()
    cr.restore()
def tile(name, size, frac, bg=True):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size); cr = cairo.Context(surf); cr.set_antialias(cairo.ANTIALIAS_BEST)
    if bg: cr.set_source_rgb(*BG); cr.paint()
    mark(cr, size / 2, size / 2, size * frac); surf.write_to_png(f'{OUT}/{name}')
tile('icon-180.png', 180, 0.78)            # iPhone/iPad home screen (iOS rounds the corners itself)
tile('icon-192.png', 192, 0.97, bg=False)  # Android "any": the circle itself
tile('icon-512.png', 512, 0.97, bg=False)
tile('icon-maskable-512.png', 512, 0.70)   # Android adaptive: the whole circle stays inside the 80% safe zone
