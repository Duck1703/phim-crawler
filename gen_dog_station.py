"""Draw a cartoon dog at a train station using only Pillow primitives.

Everything is drawn with shapes (ellipses, rectangles, polygons, arcs)
on a 3x canvas and downscaled for smooth edges. No AI image model involved.
"""
from PIL import Image, ImageDraw, ImageFont
import math

S = 3  # supersampling scale
W, H = 1200, 800

img = Image.new("RGB", (W * S, H * S), (135, 206, 235))
d = ImageDraw.Draw(img, "RGBA")

def C(hex_color):
    h = hex_color.lstrip("#")
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def box(x0, y0, x1, y1):
    return [x0*S, y0*S, x1*S, y1*S]

LW = 5 * S          # main outline width (logical px -> device px)
THIN = 3 * S
OUT = C("#4a2f23")  # warm dark-brown outline used cartoon-wide

def ell(b, fill=None, outline=None, width=LW):
    d.ellipse(box(*b), fill=fill, outline=outline, width=width if outline else 1)

def rrect(b, r, fill=None, outline=None, width=LW):
    d.rounded_rectangle(box(*b), radius=r*S, fill=fill, outline=outline,
                        width=width if outline else 1)

def rect(b, fill=None, outline=None, width=LW):
    d.rectangle(box(*b), fill=fill, outline=outline, width=width if outline else 1)

def poly(pts, fill=None, outline=None, width=LW):
    p = [(x*S, y*S) for x, y in pts]
    d.polygon(p, fill=fill)
    if outline:
        d.line(p + [p[0]], fill=outline, width=width, joint="curve")

def line(pts, fill, width=THIN):
    d.line([(x*S, y*S) for x, y in pts], fill=fill, width=width, joint="curve")

def arc(b, a0, a1, fill, width=THIN):
    d.arc(box(*b), a0, a1, fill=fill, width=width)

def circ(cx, cy, r, fill=None, outline=None, width=LW):
    ell((cx-r, cy-r, cx+r, cy+r), fill, outline, width)

def font(size):
    for path in (r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\arial.ttf"):
        try:
            return ImageFont.truetype(path, size*S)
        except Exception:
            pass
    return ImageFont.load_default()

# ---------------- sky gradient ----------------
top = C("#5db3ec"); mid = C("#a5ddf7"); hor = C("#fff3cf")
for y in range(H*S):
    t = y / (H*S)
    if t < 0.62:
        a, b, u = top, mid, t/0.62
    else:
        a, b, u = mid, hor, (t-0.62)/0.38
    col = tuple(int(a[i] + (b[i]-a[i])*u) for i in range(3))
    d.line([(0, y), (W*S, y)], fill=col)

# sun with rays (top right)
sx, sy = 1045, 105
for ang in range(0, 360, 30):
    r0, r1 = 78, 108
    line([(sx+math.cos(math.radians(ang))*r0, sy+math.sin(math.radians(ang))*r0),
          (sx+math.cos(math.radians(ang))*r1, sy+math.sin(math.radians(ang))*r1)],
         C("#f9a826"), width=6*S)
circ(sx, sy, 62, C("#ffd23f"), C("#f9a826"))
circ(sx-18, sy-14, 10, C("#ffe9a3"))
circ(sx+20, sy+16, 7, C("#ffe9a3"))

# clouds
def cloud(cx, cy, s=1.0):
    for (dx, dy, r) in [(-55, 8, 34), (-15, -8, 48), (35, -4, 40), (70, 10, 28)]:
        circ(cx+dx*s, cy+dy*s, r*s, (255, 255, 255))
    ell((cx-85*s, cy+2*s, cx+95*s, cy+26*s), (255, 255, 255))
cloud(210, 95, 1.0)
cloud(560, 65, 0.75)
cloud(880, 150, 0.55)

# birds
for (bx, by, s) in [(330, 120, 16), (390, 95, 12), (700, 130, 13)]:
    arc((bx-s, by-s//2, bx, by+s//2), 200, 340, OUT, width=2*S)
    arc((bx, by-s//2, bx+s, by+s//2), 200, 340, OUT, width=2*S)

# distant hills
ell((-150, 430, 500, 640), C("#8fd18a"))
ell((500, 450, 1150, 650), C("#7cc476"))
ell((820, 470, 1350, 640), C("#8fd18a"))

# ---------------- station building (left) ----------------
# roof
poly([(35, 315), (285, 185), (535, 315)], fill=C("#d64933"), outline=OUT)
poly([(120, 262), (285, 200), (450, 262)], fill=C("#e86a4e"))
# wall
rect((70, 315, 500, 585), fill=C("#ffe8c2"), outline=OUT)
# sign board
rrect((165, 282, 405, 332), 12, fill=C("#fffaf0"), outline=OUT)
f = font(34)
txt = "GA TÀU"
tb = d.textbbox((0, 0), txt, font=f)
d.text(((285*S-(tb[2]-tb[0])/2), (307*S-(tb[3]-tb[1])/2-tb[1])), txt, font=f, fill=C("#c0392b"))
# windows
for wx in (105, 395):
    rrect((wx, 365, wx+75, 460), 30, fill=C("#7ec8e3"), outline=OUT)
    line([(wx+37, 368), (wx+37, 457)], OUT)
    line([(wx+3, 412), (wx+72, 412)], OUT)
# clock
circ(285, 395, 40, C("#ffffff"), OUT)
line([(285, 395), (285, 368)], OUT)
line([(285, 395), (305, 405)], OUT)
circ(285, 395, 5, OUT)
# door
rrect((242, 455, 328, 585), 40, fill=C("#9c5a24"), outline=OUT)
rrect((258, 472, 312, 565), 28, fill=C("#b56f30"))
circ(312, 525, 6, C("#ffd23f"), OUT, width=THIN)
# striped awning over the front
ax0, ay = 55, 470
seg = 37
for i in range(12):
    x0 = ax0 + i*seg
    col = C("#e63946") if i % 2 == 0 else C("#fff6ea")
    rect((x0, ay, x0+seg, ay+30), fill=col, outline=OUT, width=THIN)
    ell((x0, ay+14, x0+seg, ay+44), col, OUT, THIN)
line([(55, ay), (499, ay)], OUT)

# tree between station and train
rect((548, 470, 566, 575), fill=C("#8b5a2b"), outline=OUT, width=THIN)
for (tx, ty, tr) in [(520, 430, 42), (575, 405, 55), (620, 440, 40), (555, 460, 38)]:
    circ(tx, ty+30, tr, C("#5da65d"), OUT, width=THIN)
for (fx, fy) in [(535, 425), (585, 395), (605, 450), (565, 460)]:
    circ(fx, fy+30, 6, C("#ff6b81"))

# ---------------- train (right, behind dog) ----------------
# smoke puffs
for (px, py, pr, shade) in [(1022, 262, 34, "#eef3f6"), (968, 212, 48, "#e2ebf1"),
                            (895, 178, 60, "#eef3f6"), (815, 195, 42, "#e2ebf1")]:
    circ(px, py, pr, C(shade))
# cabin
rrect((645, 335, 805, 545), 14, fill=C("#e63946"), outline=OUT)
rrect((625, 312, 825, 352), 16, fill=C("#7a2a33"), outline=OUT)
rrect((672, 368, 762, 450), 12, fill=C("#bde8f5"), outline=OUT)
line([(717, 368), (717, 450)], OUT, width=THIN)
# boiler
rrect((775, 385, 1095, 525), 60, fill=C("#2a9d8f"), outline=OUT)
ell((1045, 385, 1135, 525), C("#1f7a6e"), OUT)
ell((1092, 432, 1125, 478), C("#ffd23f"), OUT, THIN)  # headlight
for gx in (790, 840, 890, 940):
    line([(gx, 395), (gx, 515)], C("#1f7a6e"), width=THIN)
line([(790, 468), (1085, 468)], C("#ffd23f"), width=7*S)
# chimney + dome
rect((998, 305, 1048, 392), fill=C("#3d405b"), outline=OUT)
rrect((988, 288, 1058, 318), 10, fill=C("#3d405b"), outline=OUT)
ell((885, 340, 965, 400), C("#ffd23f"), OUT, THIN)
# cowcatcher
poly([(1085, 520), (1168, 585), (1085, 585)], fill=C("#e63946"), outline=OUT)
# wheels
for wx, wr in [(725, 44), (855, 56), (1030, 56)]:
    circ(wx, 572, wr, C("#2b2b2b"), OUT)
    circ(wx, 572, wr*0.45, C("#8d99ae"), OUT, width=THIN)
    circ(wx, 572, 9, C("#ffd23f"))
    for ang in (0, 60, 120):
        line([(wx-math.cos(math.radians(ang))*wr*0.8, 572-math.sin(math.radians(ang))*wr*0.8),
              (wx+math.cos(math.radians(ang))*wr*0.8, 572+math.sin(math.radians(ang))*wr*0.8)],
             C("#8d99ae"), width=THIN)
line([(725, 572), (1030, 572)], C("#8d99ae"), width=THIN)

# ---------------- ground: grass, track bed, platform ----------------
rect((0, 585, 1200, 635), fill=C("#69b45e"))
rect((0, 618, 1200, 678), fill=C("#9a8a7a"), outline=OUT, width=THIN)
# sleepers
for tx in range(-10, 1210, 62):
    rect((tx, 622, tx+34, 674), fill=C("#6f4a2f"))
line([(0, 632), (1200, 632)], C("#5a5a5a"), width=4*S)
line([(0, 660), (1200, 660)], C("#5a5a5a"), width=4*S)
# platform foreground
rect((0, 678, 1200, 800), fill=C("#e8dcc8"))
line([(0, 678), (1200, 678)], OUT, width=THIN)
for py in (678, 715, 752, 785):
    line([(0, py), (1200, py)], C("#cbb894"), width=THIN)
for px in range(0, 1200, 150):
    line([(px, 678), (px-40, 800)], C("#cbb894"), width=THIN)
# yellow safety line at platform edge
rect((0, 678, 1200, 692), fill=C("#f4c542"))

# soft shadows (translucent)
def shadow(cx, cy, rx, ry):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.ellipse(box(cx-rx, cy-ry, cx+rx, cy+ry), fill=(0, 0, 0, 70))
    img.paste(Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB"), (0, 0))
shadow(880, 632, 300, 26)
shadow(525, 772, 210, 26)
shadow(310, 772, 110, 18)

# ---------------- suitcase (left of dog) ----------------
rrect((222, 642, 398, 768), 18, fill=C("#b5651d"), outline=OUT)
for sxp in (262, 340):
    rect((sxp, 642, sxp+18, 768), fill=C("#7a4210"))
rect((266, 642, 340, 662), fill=C("#7a4210"))
line([(278, 642), (278, 618), (328, 618), (328, 642)], OUT, width=5*S)
circ(258, 700, 13, C("#5db3ec"), OUT, width=THIN)
circ(362, 718, 11, C("#ffd23f"), OUT, width=THIN)
rrect((292, 688, 332, 720), 8, fill=C("#fff6ea"), outline=OUT, width=THIN)

# ---------------- dog ----------------
GOLD = C("#f9b233"); GOLD_D = C("#e8892b"); CREAM = C("#ffe9bd")

def rotated_sprite(w, h, draw_fn, angle):
    layer = Image.new("RGBA", (w*S, h*S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    draw_fn(ld)
    return layer.rotate(angle, expand=True, resample=Image.BICUBIC)

def paste_rot(sprite, cx, cy):
    img.paste(sprite, (int(cx*S - sprite.width/2), int(cy*S - sprite.height/2)), sprite)

# backpack peeking behind the right side of the body
rrect((635, 518, 752, 688), 26, fill=C("#4361ee"), outline=OUT)
rrect((635, 518, 752, 572), 24, fill=C("#3a0ca3"), outline=OUT, width=THIN)
rrect((662, 600, 726, 662), 14, fill=C("#7ea2ff"), outline=OUT, width=THIN)

# tail (behind body but in front of backpack, wagging up to the right)
def draw_tail(ld):
    ld.ellipse([15*S, 45*S, 215*S, 135*S], fill=GOLD, outline=OUT, width=LW)
    ld.ellipse([150*S, 55*S, 212*S, 128*S], fill=CREAM)
paste_rot(rotated_sprite(230, 180, draw_tail, 28), 715, 695)

# sitting body
ell((385, 505, 675, 785), GOLD, OUT)
ell((345, 625, 505, 792), GOLD, OUT)
ell((565, 625, 720, 792), GOLD, OUT)
ell((452, 575, 608, 772), CREAM)

# head
ell((392, 295, 658, 565), GOLD, OUT)
# ears (long floppy dog ears, darker orange) - drawn AFTER head so they
# droop down alongside the cheeks instead of hiding behind the head
def make_ear():
    def draw_e(ld):
        ld.ellipse([35*S, 10*S, 115*S, 242*S], fill=GOLD_D, outline=OUT, width=LW)
        ld.ellipse([55*S, 52*S, 95*S, 212*S], fill=C("#f4a950"))
    return draw_e
# tops tilt inward (attached at the head), tips hang outward along the cheeks
ear_l = rotated_sprite(150, 252, make_ear(), -20)
ear_r = rotated_sprite(150, 252, make_ear(), 20)
paste_rot(ear_l, 372, 452)
paste_rot(ear_r, 678, 452)
# cheeks / blush
ell((432, 465, 488, 495), C("#ffb08a"))
ell((562, 465, 618, 495), C("#ffb08a"))
# eyes (big, shiny) + brows
for ex in (465, 588):
    ell((ex-19, 398, ex+19, 450), C("#33231a"))
    circ(ex-6, 415, 7, (255, 255, 255))
    circ(ex+7, 434, 4, (255, 255, 255))
    arc((ex-28, 372, ex+28, 402), 200, 340, OUT, width=THIN)
# snout
ell((458, 462, 602, 562), CREAM, OUT)
ell((502, 462, 560, 506), C("#33231a"))
ell((516, 470, 534, 484), (255, 255, 255))
line([(531, 506), (531, 526)], OUT, width=THIN)
arc((498, 502, 564, 556), 15, 165, OUT, width=THIN)
# red scarf around the neck (band sits low so it does not cover the mouth)
poly([(420, 570), (642, 570), (630, 620), (434, 620)], fill=C("#e63946"), outline=OUT)
line([(470, 575), (460, 615)], C("#c81f30"), width=THIN)
line([(545, 575), (538, 615)], C("#c81f30"), width=THIN)
circ(630, 600, 24, C("#c81f30"), OUT, width=THIN)
poly([(610, 615), (666, 620), (680, 714), (628, 708)], fill=C("#e63946"), outline=OUT)
for fx in (638, 654, 670):
    line([(fx, 708), (fx-4, 728)], C("#c81f30"), width=THIN)

# tongue out, smiling (drawn after the scarf so it stays visible)
rrect((512, 522, 574, 594), 28, fill=C("#ff8fab"), outline=OUT, width=THIN)
line([(543, 542), (543, 586)], C("#e56b8c"), width=THIN)

# front legs + paws
for lx in (452, 552):
    rrect((lx, 615, lx+52, 770), 24, fill=GOLD, outline=OUT)
    ell((lx-12, 742, lx+66, 792), GOLD, OUT)
    for toe in (lx+14, lx+32, lx+50):
        line([(toe, 756), (toe, 778)], OUT, width=THIN)

# wag motion marks near tail
for (mx, my, mr) in [(822, 612, 16), (848, 632, 22)]:
    arc((mx-mr, my-mr, mx+mr, my+mr), 300, 80, OUT, width=THIN)

# flowers + grass tufts on platform edges
for (fx, fy, fc) in [(90, 720, "#ff6b81"), (150, 745, "#ffd23f"), (960, 725, "#ff6b81"),
                     (1030, 750, "#b388ff"), (1080, 715, "#ffd23f"), (60, 678, "#ff6b81")]:
    line([(fx, fy+16), (fx, fy)], C("#5da65d"), width=THIN)
    for dx, dy in [(0, -8), (-9, 0), (9, 0), (0, 0)]:
        circ(fx+dx, fy+dy, 6, C(fc))
    circ(fx, fy, 4, C("#fff2b2"))
for gx in (210, 880, 1105):
    for dx in (-10, 0, 10):
        line([(gx+dx, 692), (gx+dx*2, 668)], C("#5da65d"), width=THIN)

img = img.resize((W, H), Image.LANCZOS)
img.save("cho-ga-tau-code.png")
print("saved cho-ga-tau-code.png", img.size)
