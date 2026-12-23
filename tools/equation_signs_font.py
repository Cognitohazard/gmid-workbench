"""Make web/src/fonts/equation-signs.woff2: the brackets, bars, root and parallel sign of STIX Two
Math, which the web app draws equations with. Names and digits use the fonts of the interface.

    uv run --with fonttools --with brotli python3 tools/equation_signs_font.py STIXTwoMath-Regular.ttf

STIX Two Math is under the SIL Open Font License. The subset is under the same licence, which is in
web/src/fonts/OFL.txt, and it has a name of its own.
"""

import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

SIGNS = "(){|√∥"
NAME = "Equation Signs"
OUT = Path(__file__).resolve().parent.parent / "web/src/fonts/equation-signs.woff2"

font = TTFont(sys.argv[1])
options = subset.Options(layout_features=[], hinting=False, name_IDs=[0, 1, 2, 3, 4, 5, 6, 14])
subsetter = subset.Subsetter(options)
subsetter.populate(text=SIGNS)
subsetter.subset(font)
names = {1: NAME, 3: f"{NAME}, from STIX Two Math", 4: NAME, 6: NAME.replace(" ", "")}
for record in font["name"].names:
    if record.nameID in names:
        record.string = names[record.nameID]
font.flavor = "woff2"
font.save(OUT)
print(f"{OUT.name}: {OUT.stat().st_size} bytes, {len(font.getGlyphOrder())} glyphs")
