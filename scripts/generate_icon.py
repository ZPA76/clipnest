from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)

size = 256
image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)

draw.rounded_rectangle((28, 36, 228, 236), radius=42, fill="#0F766E")
draw.rounded_rectangle((78, 16, 178, 72), radius=20, fill="#D8EFEC")
draw.rounded_rectangle((95, 30, 161, 47), radius=8, fill="#0F766E")

for y, width in ((102, 112), (139, 112), (176, 78)):
    draw.rounded_rectangle((72, y, 72 + width, y + 15), radius=7, fill="#FFFFFF")

image.save(ASSETS / "icon.png")
image.save(
    ASSETS / "icon.ico",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)

tray = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
tray_draw = ImageDraw.Draw(tray)
tray_draw.rounded_rectangle((1, 2, 30, 31), radius=6, fill="#0F766E")
tray_draw.rounded_rectangle((9, 0, 22, 8), radius=3, fill="#D8EFEC")
for y, width in ((13, 14), (19, 14), (25, 10)):
    tray_draw.rounded_rectangle((8, y, 8 + width, y + 2), radius=1, fill="#FFFFFF")
tray.save(ASSETS / "tray-icon.png")
