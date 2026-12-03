"""Android launcher, notification and Play icons from the iOS app icon (navy #0E1B4D, "n." with the gold #F5B800 dot).
Run from anywhere: python3 app/scripts/android-icons.py  (needs Pillow). Writes into app/android/app/src/main/res
and app/android/store/play-icon-512.png."""
from PIL import Image, ImageDraw
import math, os
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
RES = os.path.join(APP, "android/app/src/main/res")
src = Image.open(os.path.join(APP, "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png")).convert("RGB")
px = src.load(); W, H = src.size
bg, white, gold = px[5, 5], px[280, 550], px[805, 670]
dist = lambda a, b: math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))
# Glyph on transparent ground: alpha from the distance to the navy, colour snapped to white or gold.
glyph = Image.new("RGBA", (W, H), (0, 0, 0, 0)); gp = glyph.load()
for y in range(H):
    for x in range(W):
        p = px[x, y]; ref = white if dist(p, white) <= dist(p, gold) else gold
        a = max(0.0, min(1.0, dist(p, bg) / dist(ref, bg)))
        if a > 0.01: gp[x, y] = ref + (int(a * 255 + .5),)
dens = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
# Adaptive foreground (108 dp): the 1024 artwork centred in a 1340 canvas keeps "n." inside the 66 dp safe circle.
fg = Image.new("RGBA", (1340, 1340), (0, 0, 0, 0)); fg.paste(glyph, (158, 158), glyph)
mono = Image.new("RGBA", fg.size, (0, 0, 0, 0)); mono.paste((255, 255, 255, 255), (0, 0), fg.split()[3])
bb = glyph.getbbox(); sil = Image.new("RGBA", (bb[2] - bb[0], bb[3] - bb[1]), (0, 0, 0, 0))
sil.paste((255, 255, 255, 255), (0, 0), glyph.crop(bb).split()[3])
for k, s in dens.items():
    d = os.path.join(RES, "mipmap-" + k); os.makedirs(d, exist_ok=True)
    n = int(108 * s)
    fg.resize((n, n), Image.LANCZOS).save(f"{d}/ic_launcher_foreground.png")
    mono.resize((n, n), Image.LANCZOS).save(f"{d}/ic_launcher_monochrome.png")
    n = int(48 * s); N = n * 4
    m = Image.new("L", (N, N), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, N - 1, N - 1), radius=int(N * .18), fill=255)
    sq = Image.new("RGBA", (N, N)); sq.paste(src.resize((N, N), Image.LANCZOS), (0, 0), m)
    sq.resize((n, n), Image.LANCZOS).save(f"{d}/ic_launcher.png")
    rc = Image.new("RGBA", (N, N), bg + (255,)); g = fg.resize((int(N * 108 / 72),) * 2, Image.LANCZOS)
    o = (N - g.size[0]) // 2; rc.paste(g, (o, o), g)
    m = Image.new("L", (N, N), 0); ImageDraw.Draw(m).ellipse((0, 0, N - 1, N - 1), fill=255)
    r = Image.new("RGBA", (N, N)); r.paste(rc, (0, 0), m); r.resize((n, n), Image.LANCZOS).save(f"{d}/ic_launcher_round.png")
    # Status-bar icon (24 dp, white silhouette): Android tints it; the gold accent comes from the notification colour.
    n = int(24 * s); inner = 22 * s; r_ = inner / max(sil.size)
    sz = (max(1, int(sil.size[0] * r_)), max(1, int(sil.size[1] * r_)))
    ic = Image.new("RGBA", (n, n), (0, 0, 0, 0)); t = sil.resize(sz, Image.LANCZOS)
    ic.paste(t, ((n - sz[0]) // 2, (n - sz[1]) // 2), t)
    dd = os.path.join(RES, "drawable-" + k); os.makedirs(dd, exist_ok=True); ic.save(f"{dd}/ic_stat_nodo.png")
os.makedirs(os.path.join(APP, "android/store"), exist_ok=True)
src.resize((512, 512), Image.LANCZOS).save(os.path.join(APP, "android/store/play-icon-512.png"))
print("icons written")
