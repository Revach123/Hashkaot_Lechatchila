#!/usr/bin/env python3
"""ממיר עמוד מ-PDF לתמונת PNG באיכות גבוהה וחותך את השוליים הלבנים - למכתבים סרוקים וכד' שנכנסים לחוברת.
   python3 booklet/agent/pdf2png.py <in.pdf> <out.png> [עמוד=1] [dpi=300]
דורש pdftoppm (poppler-utils) ו-Pillow."""
import os, subprocess, sys, tempfile
from PIL import Image, ImageChops

src, out = sys.argv[1], sys.argv[2]
page = sys.argv[3] if len(sys.argv) > 3 else "1"
dpi = sys.argv[4] if len(sys.argv) > 4 else "300"
with tempfile.TemporaryDirectory() as tmp:
    base = os.path.join(tmp, "p")
    subprocess.run(["pdftoppm", "-r", dpi, "-f", page, "-l", page, "-png", "-singlefile", src, base], check=True)
    im = Image.open(base + ".png").convert("RGB")
diff = ImageChops.difference(im, Image.new("RGB", im.size, (255, 255, 255))).convert("L").point(lambda v: 255 if v > 18 else 0)
box = diff.getbbox()
if box:
    pad = 40
    im = im.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(im.width, box[2] + pad), min(im.height, box[3] + pad)))
im.save(out, optimize=True)
print(f"נוצר {out}: {im.width}x{im.height} פיקסלים ({os.path.getsize(out) // 1024}KB)")
