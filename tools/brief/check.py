"""Content checks for the one-page brief, on every priority file (since 28 Nov 2026).

Makes each file's brief in the app (preview mode, simulated sign-in) with the data of a local folder that mirrors
https://gianmariasisti-afk.github.io/nodo-data/ (v1/...), reads the PDF text and checks what a reader acts on:
  - one page; "as of <date>" on Where it stands
  - every date under Next dates is today or later
  - an indicative date in files.json keeps the word "indicative" in the brief
  - no "No date" (undated steps read "Not set yet")
  - with cabinet members of two Commissioners or more, each group is labelled with its Commissioner
  - "<Country> Presidency" never appears as a noun ("Ireland Presidency")
  - a latest-development item older than 30 days is reported (warning, not failure)
Run from the repository root of the app branch, with the app served on http://localhost:8765:
  python3 -m http.server 8765 &   python3 tools/brief/check.py <data folder holding v1/> [file ids...]
Exit 1 when a check fails. Needs playwright (Chromium) and pypdf."""
import asyncio, json, re, sys, datetime, os, tempfile
from playwright.async_api import async_playwright
import pypdf

DATA = sys.argv[1] if len(sys.argv) > 1 else "/tmp/site"
ONLY = set(sys.argv[2:])
TODAY = datetime.date.today()
MONTHS = {m: i + 1 for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])}
COUNTRY_NOUNS = ["Ireland", "Lithuania", "Greece", "Italy", "Latvia", "Cyprus", "Denmark", "Poland", "Belgium", "Hungary", "Netherlands"]


def check(f, text, commission):
    fails, warns = [], []
    pages = text["pages"]
    t = text["text"]
    if pages != 1: fails.append(f"{pages} pages")
    if not re.search(r"WHERE IT STANDS · AS OF \d{1,2} [A-Z]+", t): fails.append("no 'as of' date on Where it stands")
    if "No date" in t: fails.append("'No date' instead of 'Not set yet'")
    for c in COUNTRY_NOUNS:
        if f"{c} Presidency" in t: fails.append(f"'{c} Presidency'")
    nd = t.split("NEXT DATES", 1)[1].split("\n") if "NEXT DATES" in t else []
    for line in nd[:12]:
        m = re.match(r"^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) ([A-Z][a-z]{2})", line.strip())
        if m:
            d = datetime.date(TODAY.year, MONTHS[m.group(2)], int(m.group(1)))
            if d < TODAY - datetime.timedelta(days=200): d = d.replace(year=TODAY.year + 1)
            if d < TODAY: fails.append(f"past date under Next dates: {line.strip()}")
    flat = re.sub(r"\s+", " ", t)
    for n in f.get("next") or []:
        if n.get("date") and n["date"] >= TODAY.isoformat() and re.search(r"indicative", n.get("what", ""), re.I):
            core = re.sub(r"\s*\(.*$", "", n["what"])[:30]
            if core in flat and not re.search(r"indicative", core, re.I) and not re.search(re.escape(core) + r"[^.]{0,60}indicative", flat, re.I):
                fails.append(f"indicative date lost: {n['what']}")
    coms = {k.split("~")[0] for k in [c.get("k", "") for c in f.get("cabinet") or []] if "~" in k}
    if len(coms) > 1 and "Cabinets" in flat and not re.search(r"Cabinets [^·]{0,40}: ", flat):
        fails.append("cabinets of several Commissioners without their names")
    for m in re.finditer(r"(\d{1,2}) ([A-Z][a-z]{2}) · ", t.split("LATEST DEVELOPMENTS", 1)[1] if "LATEST DEVELOPMENTS" in t else ""):
        d = datetime.date(TODAY.year, MONTHS.get(m.group(2), 1), int(m.group(1)))
        if d > TODAY: d = d.replace(year=TODAY.year - 1)
        if (TODAY - d).days > 30: warns.append(f"latest development from {m.group(0).strip(' ·')} is over 30 days old")
    return fails, warns


async def main():
    files = json.load(open(os.path.join(DATA, "v1", "files.json"), encoding="utf-8"))["files"]
    if ONLY: files = [f for f in files if f["id"] in ONLY]
    out = tempfile.mkdtemp(prefix="briefs-")
    bad = 0
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 402, "height": 874}, accept_downloads=True)
        async def local(route):
            path = route.request.url.split("/nodo-data/", 1)[1].split("?")[0]
            try: await route.fulfill(path=os.path.join(DATA, path))
            except Exception: await route.fulfill(status=404, body="")
        await ctx.route("https://gianmariasisti-afk.github.io/nodo-data/**", local)
        await ctx.route("http://localhost:8765/config.js", lambda r: r.fulfill(body='window.NODO_CONFIG={supabaseUrl:"",supabaseAnonKey:"",providers:["google"]};', content_type="application/javascript"))
        pg = await ctx.new_page()
        await pg.goto("http://localhost:8765/index.html"); await pg.wait_for_timeout(2500)
        await pg.get_by_text("Continue with Google").first.click(); await pg.wait_for_timeout(600)
        await pg.locator("input[placeholder='First and last name']").fill("Test User"); await pg.locator("input[type=email]").fill("t@example.eu")
        await pg.locator("button:has-text('Continue') >> visible=true").first.click(); await pg.wait_for_timeout(900)
        await pg.get_by_text("Open Today").first.click(); await pg.wait_for_timeout(1200)
        try: await pg.get_by_text("Skip tour").first.click(timeout=2500)
        except Exception: pass
        for f in files:
            try:
                await pg.evaluate("() => { const n = document.getElementById('nxOpen'); }")
                await pg.goto(f"http://localhost:8765/index.html"); await pg.wait_for_timeout(1800)
                await pg.locator("#hq").fill(f["short"]); await pg.wait_for_timeout(900)
                await pg.locator(f"[data-file='{f['id']}'], [data-open='file:{f['id']}']").first.click(timeout=4000)
                await pg.wait_for_timeout(1500)
                await pg.locator("[data-xpmore]").first.click(); await pg.wait_for_timeout(300)
                await pg.locator("[data-bropen]").first.click(); await pg.wait_for_timeout(500)
                async with pg.expect_download(timeout=30000) as dl:
                    await pg.locator("[data-brgo]").first.click()
                d = await dl.value; path = os.path.join(out, f["id"] + ".pdf"); await d.save_as(path)
                r = pypdf.PdfReader(path)
                fails, warns = check(f, {"pages": len(r.pages), "text": "\n".join(pg_.extract_text() for pg_ in r.pages)}, None)
            except Exception as e:
                fails, warns = [f"could not make the brief: {str(e).splitlines()[0][:120]}"], []
            bad += bool(fails)
            print(("FAIL " if fails else "ok   ") + f["id"] + ("" if not (fails or warns) else ": " + "; ".join(fails + [w + " (warning)" for w in warns])))
        await b.close()
    print(f"{len(files) - bad} of {len(files)} briefs pass. PDFs in {out}")
    sys.exit(1 if bad else 0)

asyncio.run(main())
