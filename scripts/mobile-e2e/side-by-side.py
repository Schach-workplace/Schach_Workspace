# Puts pictures of the app next to the drawings: python scripts/mobile-e2e/side-by-side.py out.png app1.png design1.png app2.png design2.png ...
# Left the app, right the drawing. Needs Pillow. For a first look; the exact check is visual-match.mjs.
import sys
from PIL import Image
out, files = sys.argv[1], sys.argv[2:]
images = [Image.open(f).convert("RGB") for f in files]
images = [i if i.width <= 400 else i.resize((390, round(i.height * 390 / i.width))) for i in images]
sheet = Image.new("RGB", (sum(i.width + 12 for i in images), max(i.height for i in images)), "#7a2cff")
x = 0
for i in images:
    sheet.paste(i, (x, 0)); x += i.width + 12
sheet.save(out)
