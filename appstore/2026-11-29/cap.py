import asyncio, sys, os, mimetypes, json
from playwright.async_api import async_playwright

BASE = "http://localhost:8766/"
GH = "https://gianmariasisti-afk.github.io/nodo-data/"
FOLLOW = ["grids-package", "digital-networks-act", "ai-act-implementation", "digital-euro", "co2-cars", "mff-2028-2034", "cap-2028-2034"]
SCHEME = os.environ.get("SCHEME", "light")
OUT = "/tmp/cap/shots/" + SCHEME + "/"
os.makedirs(OUT, exist_ok=True)

HELP = r"""
window.__w = (ms) => new Promise((r) => setTimeout(r, ms));
window.__byText = (t, sel = "button, a, [role=button], li, label, span, h2, h3, b") =>
  [...document.querySelectorAll(sel)].find((el) => el.offsetParent !== null && (el.textContent || "").trim().includes(t));
window.__fill = (el, v) => { if (!el) return; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
window.__click = async (el, ms = 900) => { if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); await __w(ms); return true; };
window.__search = async (q, pick) => { const hq = document.getElementById("hq"); if (!hq) return "nohq"; window.scrollTo(0,0); __fill(hq, q); await __w(1200);
  const hit = __byText(pick, "a, button, li, [role=option], [data-open], [data-file], [data-mep]"); return __click(hit, 2200); };
"""

async def route(r):
    path = "/tmp/cap/site/" + r.request.url[len(GH):].split("?")[0]
    if os.path.isfile(path):
        await r.fulfill(path=path, content_type=mimetypes.guess_type(path)[0] or "application/octet-stream")
    else:
        await r.fulfill(status=404, body="")

async def main(steps):
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 402, "height": 874}, device_scale_factor=3, is_mobile=True, has_touch=True,
                                  color_scheme=SCHEME, locale="en-GB", timezone_id="Europe/Brussels")
        await ctx.route(GH + "**", route)
        await ctx.add_init_script(HELP)
        pg = await ctx.new_page()
        await pg.goto(BASE + "index.html"); await pg.wait_for_timeout(2500)
        # simulated sign-up as the persona
        await pg.evaluate("""async () => { await __click(__byText("Continue with Google"));
          __fill(document.querySelector("input[placeholder='First and last name']"), "Claire Martin");
          __fill(document.querySelector("input[type=email]"), "claire.martin@example.eu");
          await __click([...document.querySelectorAll("button")].find((b) => b.offsetParent && /^Continue/.test(b.textContent.trim())), 1500); }""")
        await pg.wait_for_timeout(800)
        txt = await pg.evaluate("document.body.innerText.slice(0,500)")
        print("AFTER SIGNIN:", txt.replace("\n", " | ")[:400])
        await pg.evaluate("""async () => { for (const t of ["Open Today","Skip","Skip tour","Not now"]) { const e = __byText(t, "button, a"); if (e) await __click(e, 1200); } }""")
        await pg.evaluate(f"""() => {{ localStorage.setItem("nodo.follow", JSON.stringify({json.dumps(FOLLOW)}));
          localStorage.setItem("nodo.today.seen", "2026-11-20T09:00:00.000Z"); }}""")
        await pg.reload(); await pg.wait_for_timeout(3500)
        await pg.evaluate("""async () => { for (const t of ["Skip tour","Not now"]) { const e = __byText(t, "button, a"); if (e) await __click(e, 900); } }""")
        for name, js in steps:
            if js: r = await pg.evaluate(js); print(name, "->", r)
            await pg.wait_for_timeout(1500)
            await pg.screenshot(path=OUT + name + ".png")
        await b.close()

if __name__ == "__main__":
    steps = json.load(open(sys.argv[1]))
    asyncio.run(main(steps))
