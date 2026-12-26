"""Static cuts of the app's variable Source Serif 4 at optical size 16.

The Electron editor draws the variable font, and Chromium picks the optical size
from the font size (`font-optical-sizing: auto`): 16 at the default text size.
The surface shapes and draws from the same static files, so it needs those cuts.

    python3 -m venv /tmp/v && /tmp/v/bin/pip install fonttools brotli
    /tmp/v/bin/python instance.py
"""
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parents[2] / "assets" / "fonts"
OPTICAL_SIZE = 16
CUTS = {400: ("Regular", "It"), 600: ("Semibold", "SemiboldIt"), 700: ("Bold", "BoldIt")}

for italic, source in enumerate(("SourceSerif4-Variable.woff2", "SourceSerif4-Italic-Variable.woff2")):
    for weight, names in CUTS.items():
        font = TTFont(ASSETS / source)
        cut = instantiateVariableFont(font, {"opsz": OPTICAL_SIZE, "wght": weight}, updateFontNames=True)
        cut.flavor = None
        cut.save(HERE / f"SourceSerif4-{names[italic]}.ttf")
        print(names[italic], cut["OS/2"].usWeightClass, cut["name"].getDebugName(16) or cut["name"].getDebugName(1))
