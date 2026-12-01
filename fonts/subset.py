#!/usr/bin/env python3
"""Subset Operator Pro and Cardo fonts to WOFF2 for web use."""

import subprocess
import sys
from pathlib import Path

FONT_DIR = Path.home() / "Library" / "Fonts"
OUTPUT_DIR = Path(__file__).resolve().parent.parent / "src" / "fonts"

# Latin + Latin Extended-A + common punctuation/symbols
UNICODES = "U+0000-024F,U+2000-206F,U+2074,U+20AC,U+2122,U+2190-21BB,U+2212,U+2215,U+FEFF,U+FFFD"

FONTS = [
    ("Operator Pro Book Nerd Font Complete.ttf", "OperatorPro-Book.woff2"),
    ("Operator Pro Book Italic Nerd Font Complete.ttf", "OperatorPro-BookItalic.woff2"),
    ("Operator Pro Bold Nerd Font Complete.ttf", "OperatorPro-Bold.woff2"),
    ("Cardo-Regular.ttf", "Cardo-Regular.woff2"),
    ("Cardo-Italic.ttf", "Cardo-Italic.woff2"),
    ("Cardo-Bold.ttf", "Cardo-Bold.woff2"),
]

FEATURES = "kern,liga,calt"


def subset_font(src: Path, dst: Path) -> None:
    cmd = [
        sys.executable, "-m", "fontTools.subset",
        str(src),
        f"--output-file={dst}",
        f"--unicodes={UNICODES}",
        "--flavor=woff2",
        f"--layout-features={FEATURES}",
        "--desubroutinize",
        "--no-hinting",
    ]
    print(f"  {src.name} -> {dst.name}")
    subprocess.run(cmd, check=True, capture_output=True)
    size_kb = dst.stat().st_size / 1024
    print(f"    {size_kb:.1f} KB")


def main():
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    print("Subsetting fonts...\n")
    for src_name, dst_name in FONTS:
        src = FONT_DIR / src_name
        dst = OUTPUT_DIR / dst_name
        if not src.exists():
            print(f"  WARNING: {src} not found, skipping")
            continue
        subset_font(src, dst)
    print("\nDone.")


if __name__ == "__main__":
    main()
