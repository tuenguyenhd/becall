#!/usr/bin/env python3
"""BeCall degen mark: two candlesticks crossed like swords on a comic starburst, thick black ink,
offset sticker shadow. Writes icon variants as SVG; render with rsvg-convert.

Usage: python3 make_logo.py   (writes logo-*.svg next to this file)
"""
import math, os

HERE = os.path.dirname(os.path.abspath(__file__))
INK, BG, LIME, PINK, BLUE, GOLD, WHITE = '#0b0b0f', '#0d0f14', '#c3f53c', '#ff3d7f', '#36c2f2', '#ffd23f', '#ffffff'


def burst(cx, cy, r_out, r_in, n, rot=0.0, wobble=0.0):
    pts = []
    for i in range(n * 2):
        a = rot + math.pi * i / n
        r = r_out if i % 2 == 0 else r_in
        if wobble and i % 2 == 0:
            r *= 1 + wobble * math.sin(i * 2.3)
        pts.append(f'{cx + r * math.cos(a):.1f},{cy + r * math.sin(a):.1f}')
    return ' '.join(pts)


def candle(x, y, w, h, wick_top, wick_bot, fill, angle, stroke=24):
    """A candlestick centred at (x, y), rotated by angle degrees: a thin inked wick and a squat body."""
    top, bot = y - h / 2 - wick_top, y + h / 2 + wick_bot
    return f'''<g transform="rotate({angle} {x} {y})">
    <rect x="{x - 22}" y="{top}" width="44" height="{bot - top}" rx="22" fill="{fill}" stroke="{INK}" stroke-width="{stroke}"/>
    <rect x="{x - w / 2}" y="{y - h / 2}" width="{w}" height="{h}" rx="18" fill="{fill}" stroke="{INK}" stroke-width="{stroke}"/>
    <rect x="{x - w / 2 + 24}" y="{y - h / 2 + 26}" width="24" height="{h * 0.5}" rx="12" fill="{WHITE}" opacity="0.6"/>
  </g>'''


def bolt(cx, cy, k, fill):
    """A comic lightning bolt, about 2k tall, centred on (cx, cy)."""
    pts = [(0.25, -1), (-0.45, 0.12), (0.02, 0.12), (-0.25, 1), (0.48, -0.2), (0.02, -0.2), (0.25, -1)]
    return ' '.join(f'{cx + x * k:.1f},{cy + y * k:.1f}' for x, y in pts)


def mark(c1, c2, shadow=True):
    """Two candles facing off, pump (left, higher) and dump (right, lower), a bolt between them."""
    def group(a, b, g):
        return (candle(330, 430, 170, 400, 90, 60, a, -6) + candle(694, 590, 170, 400, 60, 90, b, 6)
                + f'<polygon points="{bolt(512, 512, 250, g)}" fill="{g}" stroke="{INK}" stroke-width="24" stroke-linejoin="round"/>')
    sh = f'<g transform="translate(22 26)">{group(INK, INK, INK)}</g>' if shadow else ''
    return sh + group(c1, c2, GOLD if c1 != GOLD and c2 != GOLD else WHITE)


def spark(x, y, s, fill):
    return f'<polygon points="{burst(x, y, s, s * 0.28, 4, -math.pi / 2)}" fill="{fill}" stroke="{INK}" stroke-width="14" stroke-linejoin="round"/>'


def svg(inner, bg=BG):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="{bg}"/>{inner}</svg>'


variants = {
    # A: pink burst, lime pump candle vs gold dump candle.
    'a': svg(f'''<polygon points="{burst(522, 530, 470, 360, 14, 0.1, 0.06)}" fill="{INK}"/>
  <polygon points="{burst(512, 512, 460, 350, 14, 0.1, 0.06)}" fill="{PINK}" stroke="{INK}" stroke-width="24" stroke-linejoin="round"/>
  {mark(LIME, GOLD)}{spark(800, 230, 70, WHITE)}{spark(230, 800, 46, LIME)}'''),
    # B: lime burst, blue up candle vs pink down candle (the in-app duel colours: you vs them).
    'b': svg(f'''<polygon points="{burst(522, 530, 470, 360, 14, 0.1, 0.06)}" fill="{INK}"/>
  <polygon points="{burst(512, 512, 460, 350, 14, 0.1, 0.06)}" fill="{LIME}" stroke="{INK}" stroke-width="24" stroke-linejoin="round"/>
  {mark(BLUE, PINK)}{spark(800, 230, 70, WHITE)}{spark(230, 800, 46, PINK)}'''),
    # C: no burst, full-bleed hot pink with halftone dots, lime vs white candles.
    'c': svg(''.join(f'<circle cx="{x}" cy="{y}" r="{5 + 9 * ((x + y) / 2048)}" fill="{INK}" opacity="0.18"/>'
                     for x in range(32, 1024, 64) for y in range(32, 1024, 64))
             + f'{mark(LIME, WHITE)}{spark(810, 220, 72, GOLD)}{spark(220, 820, 48, LIME)}', bg=PINK),
}

for k, s in variants.items():
    open(os.path.join(HERE, f'logo-{k}.svg'), 'w').write(s)
print('ok', ', '.join(variants))


# ---------- the chosen mark (B: lime burst, blue pump vs pink dump, gold bolt) -> every brand file ----------

def art(scale, with_bg, mono=None):
    """The burst + candles + sparks, scaled about the centre. mono: one colour for everything (Android themed icons)."""
    b = f'''<polygon points="{burst(522, 530, 470, 360, 14, 0.1, 0.06)}" fill="{INK}"/>
  <polygon points="{burst(512, 512, 460, 350, 14, 0.1, 0.06)}" fill="{LIME}" stroke="{INK}" stroke-width="24" stroke-linejoin="round"/>
  {mark(BLUE, PINK)}{spark(800, 230, 70, WHITE)}{spark(230, 800, 46, PINK)}'''
    if mono:
        b = f'<polygon points="{burst(512, 512, 460, 350, 14, 0.1, 0.06)}" fill="{mono}"/>'
    t = 512 * (1 - scale)
    inner = f'<g transform="translate({t:.2f} {t:.2f}) scale({scale})">{b}</g>'
    bg = f'<rect width="1024" height="1024" fill="{BG}"/>' if with_bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">{bg}{inner}</svg>'


FILES = {
    'icon.svg': art(0.92, True),            # store / legacy icon
    'adaptive-fg.svg': art(0.64, False),    # Android adaptive foreground: keep inside the 66% safe zone
    'adaptive-mono.svg': art(0.64, False, WHITE),
    'splash.svg': art(1.0, False),
    'mark.svg': art(1.0, False),
    'mark-white.svg': art(1.0, False, WHITE),
    'notif.svg': f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><polygon points="{bolt(512, 512, 400, WHITE)}" fill="{WHITE}"/></svg>',
    'bg.svg': f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="{BG}"/></svg>',
}
for name, s in FILES.items():
    open(os.path.join(HERE, name), 'w').write(s)
print('brand files:', ', '.join(FILES))
