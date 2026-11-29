import asyncio, urllib.parse, os
from playwright.async_api import async_playwright

SLIDES = [
    ("01-file", "grids.png", "Who is on your EU file.", 250, 0, None),
    ("02-today", "today.png", "What changed since you last looked.", 250, 0, None),
    ("03-mep", "mep.png", "Every MEP, office included.", 318, 0, None),
    ("04-add", "add2.png", "Add anyone to your file.", 250, 0, None),
    ("05-calendar", "cal.png", "Your files, week by week.", 250, 0, None),
    ("06-brief", "brief.png", "A one-page brief to send up.", 560, 520, "54,200,294,-3"),
    ("07-council", "council.png", "The Council, on your files.", 250, 0, None),
]

async def main():
    os.makedirs("/tmp/cap/out", exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={"width": 402, "height": 874}, device_scale_factor=3)
        for name, img, cap, top, y0, paper in SLIDES:
            q = {"img": img, "cap": cap, "top": top, "y0": y0}
            if paper: q["paper"] = paper
            await pg.goto("file:///tmp/cap/comp/slide.html?" + urllib.parse.urlencode(q))
            await pg.wait_for_timeout(700)
            await pg.screenshot(path=f"/tmp/cap/out/{name}.png")
        await b.close()

asyncio.run(main())
