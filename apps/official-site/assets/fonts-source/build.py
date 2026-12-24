"""Rebuild the site's Chinese font subset.

Run from the repository root after changing packages/i18n/src/official-site.ts:
    pip install fonttools brotli
    python3 apps/official-site/assets/fonts-source/build.py
Text published by the back office uses the visitor's system font for characters outside the subset.
"""
from pathlib import Path
import subprocess
import sys

here = Path(__file__).resolve().parent
root = here.parents[3]
copy = (root / "packages/i18n/src/official-site.ts").read_text(encoding="utf-8")
ascii_text = "".join(chr(code) for code in range(0x20, 0x7F))
punctuation = "，。、；：？！“”‘’（）《》「」【】—…·｜¥％年月日时起版本第级"
characters = "".join(sorted({c for c in copy if ord(c) > 0x7E} | set(ascii_text + punctuation)))
(here / "site-characters.txt").write_text(characters + "\n", encoding="utf-8")
subprocess.run([
    sys.executable, "-m", "fontTools.subset", str(here / "NotoSansSC-variable.ttf"),
    f"--text-file={here / 'site-characters.txt'}", "--flavor=woff2", "--layout-features=*",
    f"--output-file={here.parents[1] / 'public/fonts/NotoSansSC-site.woff2'}",
], check=True)
