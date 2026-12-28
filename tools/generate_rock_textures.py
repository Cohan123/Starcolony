#!/usr/bin/env python3
"""Erzeugt die Tilesets rocky.png/lava.png (256x768, deterministisch).

Fels: graubraun marmoriert, dunkle Risse, Krater, Sprenkel.
Lava: dunkles Basalt mit glühenden Magmarissen und -seen.
Blobs werden gespiegelt gezeichnet (Wrap an den Rändern), damit das Sheet
kachelbar bleibt. Ausfuehren: python3 tools/generate_rock_textures.py
"""
import random
from pathlib import Path

from PIL import Image, ImageDraw

W, H = 256, 768
OUT = Path(__file__).resolve().parent.parent / "public" / "tilesets"


def wrapped(draw_fn, x, y):
    for dx in (-W, 0, W):
        for dy in (-H, 0, H):
            draw_fn(x + dx, y + dy)


def blob(draw: ImageDraw.ImageDraw, rng: random.Random, cx, cy, r, color):
    def one(x, y):
        for i in range(7):
            import math
            ang = i / 7 * 2 * math.pi
            rr = r * (0.55 + rng.random() * 0.6)
            draw.ellipse([x + math.cos(ang) * r * 0.4 - rr, y + math.sin(ang) * r * 0.4 - rr,
                          x + math.cos(ang) * r * 0.4 + rr, y + math.sin(ang) * r * 0.4 + rr], fill=color)
    wrapped(one, cx, cy)


def crack(draw: ImageDraw.ImageDraw, rng: random.Random, color, lw):
    x, y = rng.uniform(0, W), rng.uniform(0, H)
    pts = [(x, y)]
    for _ in range(5 + rng.randrange(7)):
        x += rng.uniform(-28, 28)
        y += rng.uniform(-16, 16)
        pts.append((x, y))
    def one(ox, oy):
        draw.line([(px + ox, py + oy) for px, py in pts], fill=color, width=lw)
    wrapped(one, 0, 0)


def speckle(draw: ImageDraw.ImageDraw, rng: random.Random, colors, count, size=2):
    for _ in range(count):
        x, y = rng.uniform(0, W), rng.uniform(0, H)
        c = colors[rng.randrange(len(colors))]
        def one(ox, oy, x=x, y=y, c=c):
            draw.rectangle([x + ox, y + oy, x + ox + size, y + oy + size], fill=c)
        wrapped(one, 0, 0)


def make_rocky(seed=20261223):
    rng = random.Random(seed)
    im = Image.new("RGB", (W, H), (110, 98, 89))
    d = ImageDraw.Draw(im)
    for _ in range(46):
        blob(d, rng, rng.uniform(0, W), rng.uniform(0, H), 12 + rng.uniform(0, 26),
             rng.choice([(125, 113, 102), (93, 82, 75), (138, 125, 111), (82, 72, 64)]))
    for _ in range(14):  # Krater: dunkle Mulde + heller Bogenrand
        x, y, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(3, 9)
        def crater(ox, oy, x=x, y=y, r=r):
            d.ellipse([x + ox - r, y + oy - r, x + ox + r, y + oy + r], fill=(62, 53, 46))
            d.arc([x + ox - r, y + oy - r, x + ox + r, y + oy + r], 180, 320, fill=(168, 154, 138), width=2)
        wrapped(crater, 0, 0)
    for _ in range(26):
        crack(d, rng, (52, 46, 40), 1)
    speckle(d, rng, [(70, 60, 52), (150, 138, 122), (48, 41, 35)], 900)
    return im


def make_lava(seed=20261224):
    rng = random.Random(seed)
    im = Image.new("RGB", (W, H), (30, 17, 12))
    d = ImageDraw.Draw(im)
    for _ in range(40):
        blob(d, rng, rng.uniform(0, W), rng.uniform(0, H), 12 + rng.uniform(0, 26),
             rng.choice([(48, 28, 20), (38, 22, 17), (58, 33, 24)]))
    for _ in range(9):  # Magmaseen: dunkler Rand, glühende Mitte, heißer Kern
        x, y, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(5, 13)
        def pool(ox, oy, x=x, y=y, r=r):
            d.ellipse([x + ox - r, y + oy - r * 0.7, x + ox + r, y + oy + r * 0.7], fill=(180, 70, 20))
            d.ellipse([x + ox - r * 0.6, y + oy - r * 0.4, x + ox + r * 0.6, y + oy + r * 0.4], fill=(245, 158, 11))
            d.ellipse([x + ox - r * 0.3, y + oy - r * 0.2, x + ox + r * 0.3, y + oy + r * 0.2], fill=(255, 214, 120))
        wrapped(pool, 0, 0)
    for _ in range(30):
        crack(d, rng, (224, 106, 44), 3)
    for _ in range(30):
        crack(d, rng, (255, 176, 84), 1)
    speckle(d, rng, [(255, 122, 38), (18, 10, 8), (74, 44, 32)], 500)
    return im


def make_magma(seed=20261225):
    """Flüssige Lava (Biom LAVA): heller Magmasee-Grund, Krusteninseln, Glutadern."""
    rng = random.Random(seed)
    im = Image.new("RGB", (W, H), (190, 72, 16))
    d = ImageDraw.Draw(im)
    for _ in range(60):
        blob(d, rng, rng.uniform(0, W), rng.uniform(0, H), 14 + rng.uniform(0, 30),
             rng.choice([(217, 95, 38), (240, 140, 40), (176, 62, 14)]))
    for _ in range(16):  # heiße Pools (heller Kern)
        x, y, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(6, 18)
        def pool(ox, oy, x=x, y=y, r=r):
            d.ellipse([x + ox - r, y + oy - r * 0.7, x + ox + r, y + oy + r * 0.7], fill=(255, 184, 64))
            d.ellipse([x + ox - r * 0.5, y + oy - r * 0.35, x + ox + r * 0.5, y + oy + r * 0.35], fill=(255, 230, 150))
        wrapped(pool, 0, 0)
    for _ in range(18):  # dunkle Krusteninseln
        blob(d, rng, rng.uniform(0, W), rng.uniform(0, H), 5 + rng.uniform(0, 12), (74, 36, 22))
    for _ in range(22):
        crack(d, rng, (255, 200, 110), 2)
    speckle(d, rng, [(255, 214, 120), (120, 40, 10), (255, 140, 50)], 500)
    return im


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    make_rocky().save(OUT / "rocky.png")
    make_lava().save(OUT / "lava.png")
    make_magma().save(OUT / "magma.png")
    print("written", OUT / "rocky.png", OUT / "lava.png", OUT / "magma.png")
