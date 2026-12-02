"""Construct the desktop icon from its isometric folded-section geometry."""

from pathlib import Path
from PIL import Image, ImageDraw

dst = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
dst.mkdir(parents=True, exist_ok=True)
im = Image.new("RGBA", (256, 256))
d = ImageDraw.Draw(im)
d.rounded_rectangle((5, 5, 251, 251), radius=49, fill="#17232c")
for points, fill in [
    ([(33, 83), (126, 31), (221, 84), (127, 137)], "#ffbd68"),
    ([(33, 96), (76, 120), (76, 181), (33, 156)], "#d77e37"),
    ([(86, 125), (126, 147), (126, 221), (86, 198)], "#f5a953"),
    (
        [(137, 148), (221, 101), (221, 143), (176, 169), (176, 195), (137, 218)],
        "#ffa94e",
    ),
]:
    d.polygon(points, fill=fill)
im.save(
    dst / "icon.ico",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
im.save(dst / "icon.png")
