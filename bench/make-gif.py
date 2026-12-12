"""PRD-13 FR-4: assemble the README GIF from scripts/media-shots.mjs frames.

Usage: bench/.venv/bin/python bench/make-gif.py <framesDir> <out.gif> [width]

Frames are named NNN-<hold ms>.png; each is shown for its hold time. Uses Pillow, pinned in
bench/requirements.txt. One shared palette keeps the colours steady between frames.
"""

import re
import sys
from pathlib import Path

from PIL import Image


def main() -> None:
    frames_dir, out = Path(sys.argv[1]), Path(sys.argv[2])
    width = int(sys.argv[3]) if len(sys.argv) > 3 else 960
    files = sorted(p for p in frames_dir.glob("*.png") if re.match(r"^\d{3}-\d+\.png$", p.name))
    if not files:
        sys.exit(f"no frames in {frames_dir}")
    images, holds = [], []
    for f in files:
        img = Image.open(f).convert("RGB")
        img = img.resize((width, round(img.height * width / img.width)), Image.Resampling.LANCZOS)
        images.append(img)
        holds.append(int(f.stem.split("-")[1]))
    palette = images[len(images) // 2].quantize(colors=128, method=Image.Quantize.MEDIANCUT)
    frames = [img.quantize(palette=palette, dither=Image.Dither.NONE) for img in images]
    frames[0].save(
        out, save_all=True, append_images=frames[1:], duration=holds, loop=0, optimize=True
    )
    total = sum(holds) / 1000
    print(f"{out}: {len(frames)} frames, {total:.1f} s, {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
