#!/usr/bin/env python3
"""המרת תמונה (PNG/JPG) לציור וקטורי (SVG) - לקובץ הווקטורי של החוברת (booklet/vector.js).
   python3 booklet/trace.py <in.png> <out.svg> [colors=8]
השיטה: הצבעים מצומצמים לפלטה קטנה, וכל צבע עובר מעקב קווים (potrace) לשכבה של צורות. השכבות מצוירות
מהבהירה לכהה, וכל שכבה כוללת גם את הכהות ממנה - כך אין רווחים בין הצבעים. פיקסלים שקופים נשארים שקופים.
דורש potrace (apt-get install -y potrace) ו-Pillow."""
import os, re, subprocess, sys, tempfile
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
ncolors = int(sys.argv[3]) if len(sys.argv) > 3 else 12

im = Image.open(src)
W, H = im.size
im = im.convert("RGBA")
# תמונה קטנה מוגדלת לפני המעקב - קווים חלקים יותר
k = 1
while max(im.size) * k < 4000 and k < 6:
    k += 1
if k > 1:
    im = im.resize((W * k, H * k), Image.LANCZOS)
w, h = im.size
alpha = im.getchannel("A")
opaque = alpha.point(lambda a: 255 if a >= 128 else 0)
has_transparency = opaque.getextrema()[0] == 0

# צמצום צבעים (על רקע לבן), ומיון הפלטה מבהיר לכהה
rgb = Image.new("RGB", im.size, (255, 255, 255))
rgb.paste(im, mask=alpha)
# octree שומר גם על צבעים בשטח קטן (למשל אדום בלוגו); אחר כך כל צבע בפלטה נקבע לפי החציון של הפיקסלים שלו,
# בלי הפיקסלים שבשולי הצורות (שמעורבבים עם הרקע) - כך הצבעים נשארים חיים ולא דהויים
q = rgb.quantize(colors=ncolors, method=Image.FASTOCTREE, dither=Image.NONE)
pal = q.getpalette()[: 256 * 3]
from PIL import ImageFilter
qi = q.load(); rp_ = rgb.load()
qL = Image.frombytes("L", q.size, q.tobytes())  # אינדקס הפלטה כערך אפור, כדי שאפשר יהיה לסנן
core = qL.filter(ImageFilter.MinFilter(3)).load(), qL.filter(ImageFilter.MaxFilter(3)).load()
buckets = {}
for y in range(0, q.height, 2):
    for x in range(0, q.width, 2):
        c = qi[x, y]
        if core[0][x, y] == c == core[1][x, y]:
            buckets.setdefault(c, []).append(rp_[x, y])
for c, px in buckets.items():
    if len(px) >= 4:
        for ch in range(3):
            vals = sorted(p[ch] for p in px)
            pal[c * 3 + ch] = vals[len(vals) // 2]
used = sorted(c for _, c in q.getcolors(maxcolors=256))
lum = lambda i: 0.299 * pal[i * 3] + 0.587 * pal[i * 3 + 1] + 0.114 * pal[i * 3 + 2]
order = sorted(used, key=lum, reverse=True)          # בהיר -> כהה
rank = {c: r for r, c in enumerate(order)}
idx = q.load()
op = opaque.load()

layers = []
with tempfile.TemporaryDirectory() as tmp:
    # שכבה r: כל הפיקסלים האטומים שצבעם בדרגה r או כהה ממנה
    rankimg = Image.new("L", (w, h))
    rp = rankimg.load()
    for y in range(h):
        for x in range(w):
            rp[x, y] = rank[idx[x, y]] if op[x, y] else 255
    # צבעי שוליים בהירים (פיקסלים מעורבים בין הדיו לרקע) לא מקבלים שכבה משלהם - אחרת האותיות מתעבות
    bg_l, dark_l = (255 if has_transparency else lum(order[0])), lum(order[-1])
    for r, c in enumerate(order):
        chroma = max(pal[c * 3: c * 3 + 3]) - min(pal[c * 3: c * 3 + 3])
        gray_edge = lum(c) > bg_l - 0.55 * (bg_l - dark_l) and chroma < 40   # אפור של שולי דיו שחור
        if r > 0 and len(order) > 2 and (gray_edge or lum(c) > bg_l - 0.3 * (bg_l - dark_l)):
            continue
        if r == 0 and not has_transparency:
            # תמונה אטומה: הצבע הבהיר ביותר הוא רקע מלא
            hexc = "#%02x%02x%02x" % tuple(pal[c * 3: c * 3 + 3])
            layers.append(f'<rect width="{W}" height="{H}" fill="{hexc}"/>')
            continue
        bm = rankimg.point(lambda v, r=r: 0 if v != 255 and v >= r else 255).convert("1")
        if bm.getextrema()[0] == 255:
            continue                                  # שכבה ריקה
        pbm = os.path.join(tmp, f"l{r}.pbm")
        svg = os.path.join(tmp, f"l{r}.svg")
        bm.save(pbm)
        subprocess.run(["potrace", "-b", "svg", "-t", "3", "-a", "1", "-O", "0.3", "-u", "10", "-o", svg, pbm], check=True)
        s = open(svg).read()
        tr = re.search(r'<g transform="([^"]+)"', s).group(1)
        paths = "".join(re.findall(r"<path[^>]*/>", s, re.S))
        hexc = "#%02x%02x%02x" % tuple(pal[c * 3: c * 3 + 3])
        # potrace עובד בנקודות של 72dpi לפי גודל הביטמפ; מחזירים לפיקסלים של התמונה המקורית
        layers.append(f'<g transform="scale({1 / k}) {tr}" fill="{hexc}" stroke="none">{paths}</g>')

with open(out, "w") as f:
    f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">' + "".join(layers) + "</svg>")
print(f"{os.path.basename(src)} -> {os.path.basename(out)}: {len(layers)} שכבות, {os.path.getsize(out) // 1024}KB")
