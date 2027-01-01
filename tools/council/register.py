#!/usr/bin/env python3
"""Council meeting dates and indicative agendas from the public document register (1 Jan 2027).

www.consilium.europa.eu shows a human check that automated browsers do not pass; the register (data.consilium.europa.eu)
does not. Each incoming Presidency publishes one Council document there with the date and the indicative agenda of every
Council meeting of its semester ("Draft agendas for Council meetings during the ... semester", ST 17440/26 for Lithuania).
This script reads the documents named in tools/council/register.json, newest revision first, and
  - stores their meetings under "register" in data-cache/council-raw.json. tools/build-council.py adds the ones the website
    calendar does not have, so the Council section keeps its dates when the website cannot be read;
  - writes the agenda of every meeting to data-cache/council-agendas.json, for the reference refresh.
`extra` in register.json holds meetings no register document lists (a special European Council), each with an https source.

Usage: python3 tools/council/register.py [--dry-run] [--pdf FILE]   needs pdftotext (poppler-utils)
Exit codes: 0 done (prints {"changed": ...}), 2 nothing could be read or a check failed (nothing written).
"""
import importlib.util, json, os, re, subprocess, sys, time, urllib.error, urllib.request
from datetime import date, datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CONFIG = os.path.join(ROOT, "tools", "council", "register.json")
CACHE = os.path.join(ROOT, "data-cache", "council-raw.json")
AGENDAS = os.path.join(ROOT, "data-cache", "council-agendas.json")
COUNCIL = os.path.join(ROOT, "v1", "council.json")
EXTRA = os.path.join(ROOT, "tools", "council", "permreps-extra.json")
URL = "https://data.consilium.europa.eu/doc/document/{doc}/en/pdf"
UA = "Mozilla/5.0 (compatible; nodo-data/1.0; +https://github.com/gianmariasisti-afk/nodo-data)"
MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"]
COUNCILS = [("GENERAL AFFAIRS", "gac", "General Affairs Council"), ("FOREIGN AFFAIRS", "fac", "Foreign Affairs Council"),
            ("ECONOMIC AND FINANCIAL", "ecofin", "ECOFIN"), ("JUSTICE AND HOME", "jha", "JHA Council"),
            ("EMPLOYMENT, SOCIAL", "epsco", "EPSCO"), ("COMPETITIVENESS", "compet", "Competitiveness Council"),
            ("TRANSPORT, TELECOMMUNICATIONS", "tte", "TTE Council"), ("AGRICULTURE AND FISHERIES", "agrifish", "AGRIFISH Council"),
            ("ENVIRONMENT COUNCIL", "env", "Environment Council"), ("EDUCATION, YOUTH", "eycs", "EYCS Council")]
PLACE = re.compile(r"^(BRUSSELS|LUXEMBOURG)\s*[-–]\s*(.+)$")
SESSION = re.compile(r"^MEETING ON [A-Z]+,? (\d{1,2}) ([A-Z]+) (\d{4})$")
# the part of a configuration a session belongs to, from its own heading or, for a one-day meeting, its agenda
PARTS = {"fac": [("Defence", r"DEFENCE"), ("Development", r"DEVELOPMENT"), ("Trade", r"TRADE")], "gac": [("Cohesion", r"COHESION")]}
HEADS = {"RESEARCH": "Research and space", "SPACE": "Research and space", "INTERNAL MARKET AND INDUSTRY": "Internal market and industry",
         "TRANSPORT": "Transport", "TELECOMMUNICATIONS": "Telecommunications", "CULTURE, AUDIOVISUAL AND MEDIA": "Culture and Youth",
         "YOUTH": "Culture and Youth", "EDUCATION": "Education and Sport", "SPORT": "Education and Sport", "HOME AFFAIRS": "Home affairs", "JUSTICE": "Justice"}
WORDS = {"epsco": [("Health", r"health|medic|biotech|tobacco|pandemic"), ("Social policy", r"employment|traineeship|pension|labour|social")],
         "tte": [("Energy", r"energy|REPowerEU"), ("Telecommunications", r"telecom|networks act"), ("Transport", r"rail|aviation|shipping")],
         "compet": [("Internal market and industry", r"industr|single market|product act"), ("Research and space", r"research|space")]}
NOISE = re.compile(r"^(ANNEX\b.*|.*GIP\.COORD.*|\d{4,5}/\d\d\b.*|EN|[o ]+|p\.m\.:?|Adoption of the agenda|\(poss\.\) Approval of .A. items|a\) Non-legislative list|"
                   r"b\) Legislative list.*|Article 16\(8\).*|\(Public deliberation.*|Any other business|Public debate \(.*|First reading|Special legislative procedure|"
                   r"Item based on a Commission proposal|.*Procedure\)|SCA ITEMS|COREPER ITEMS|AGRICULTURE|FISHERIES)$")
STEPS = {"general approach": "general approach", "policy debate": "policy debate", "progress report": "progress report", "adoption": "adoption",
         "state of play": "state of play", "approval": "approval", "political agreement": "political agreement"}

_s = importlib.util.spec_from_file_location("build_council", os.path.join(ROOT, "tools", "build-council.py"))
bc = importlib.util.module_from_spec(_s)
_s.loader.exec_module(bc)


class Bad(Exception):
    pass


def dates(text):
    """'26 JANUARY 2027', '4-5 MARCH 2027', '(poss.) 26-27 APRIL 2027', '24 - (poss.) 25 MAY 2027' -> (start, end, possible).
    possible: the whole meeting is only possible. An optional second day does not count: the meeting keeps its first day."""
    t = re.sub(r"\s+", " ", text).strip()
    m = re.match(r"^(\(poss\.\) )?(\d{1,2})(?: ?[-–] ?(\(poss\.\) )?(\d{1,2}))? ([A-Z]+) (\d{4})$", t, re.I)
    if not m or m[5].upper() not in MONTHS:
        return None
    mo, y = MONTHS.index(m[5].upper()) + 1, int(m[6])
    a = date(y, mo, int(m[2])).isoformat()
    b = date(y, mo, int(m[4])).isoformat() if m[4] and not m[3] else a
    return a, b, bool(m[1])


def parse(text):
    """[{code, title, start, end, possible, items: [...]}]: one entry per session day of each meeting."""
    lines = [re.sub(r"\s+", " ", l).strip() for l in text.splitlines()]
    out, head, cur = [], None, None
    for l in lines:
        up = re.sub(r"^\(POSS\.\) ", "", l)
        c = next((c for c in COUNCILS if up.startswith(c[0]) and up == up.upper() and "...." not in up), None)
        if c:
            head = {"code": c[1], "name": c[2], "line": up, "poss": l.startswith("(POSS.)")}
            cur = None
            continue
        p = PLACE.match(l)
        if p and head:
            d = dates(p[2])
            if not d:
                raise Bad(f"unreadable date: {l}")
            sub = next((n for n, rx in PARTS.get(head["code"], []) if re.search(rx, head["line"])), "")
            cur = {"code": head["code"], "name": head["name"], "sub": sub, "start": d[0], "end": d[1], "possible": d[2] or head["poss"], "items": []}
            out.append(cur)
            continue
        s = SESSION.match(l)
        if s and cur and s[2] in MONTHS:
            day = date(int(s[3]), MONTHS.index(s[2]) + 1, int(s[1])).isoformat()
            if not cur["items"] and cur["start"] == day:
                cur["end"] = day
            else:
                cur = {**cur, "sub": "", "start": day, "end": day, "items": []}
                out.append(cur)
            continue
        if not cur or not l or NOISE.match(l):
            continue
        if l in HEADS and cur["code"] in ("compet", "tte", "eycs", "jha"):
            cur["sub"] = cur["sub"] or HEADS[l]
            continue
        if re.match(r"^(In the margins of the Council|THURSDAY,|FRIDAY,)", l):
            cur = None  # meetings beside the Council: not its agenda
            continue
        cur["items"].append(l)
    for m in out:
        if not m["sub"] and m["code"] in WORDS:
            body = " ".join(m["items"])
            score = [(len(re.findall(rx, body, re.I)), n) for n, rx in WORDS[m["code"]]]
            m["sub"] = max(score)[1] if max(score)[0] else ""
        m["title"] = m["name"] + (f" ({m['sub']})" if m["sub"] else "")
    return out


def steps(items):
    """Agenda lines -> [[item, step]]; an item with no stated step has ''."""
    res = []
    for l in items:
        k = l.lower()
        if k in STEPS and res:
            res[-1][1] = res[-1][1] or STEPS[k]
        elif k in ("legislative deliberations", "non-legislative activities") or re.match(r"^(exchange of views|information from|presentation by)", k):
            continue
        elif res and not res[-1][1] and l[:1].islower():
            res[-1][0] += " " + l
        else:
            res.append([l, ""])
    return res


def fetch(doc):
    for a in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL.format(doc=doc), headers={"User-Agent": UA}), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(2 + 3 * a)
        except Exception:
            time.sleep(2 + 3 * a)
    raise Bad(f"{doc}: no answer")


def newest(doc):
    """The document's newest public revision: ST-17440-2026-INIT, then REV-1, REV-2 ..."""
    stem, found = re.sub(r"-INIT$", "", doc), None
    for suffix in ["INIT"] + [f"REV-{i}" for i in range(1, 6)]:
        pdf = fetch(f"{stem}-{suffix}")
        if pdf is None:
            if suffix != "INIT":
                break
            continue
        found = (f"{stem}-{suffix}", pdf)
    return found


def text_of(pdf):
    return subprocess.run(["pdftotext", "-layout", "-", "-"], input=pdf, capture_output=True, timeout=120).stdout.decode("utf-8", "ignore")


def main(argv):
    cfg = json.load(open(CONFIG, encoding="utf-8"))
    today = datetime.now(timezone.utc).date().isoformat()
    meetings, agendas, docs = [], [], []
    for d in cfg["documents"]:
        if d["until"] < today:
            continue
        got = (d["doc"], open(argv[argv.index("--pdf") + 1], "rb").read()) if "--pdf" in argv else newest(d["doc"])
        if not got:
            raise Bad(f"{d['doc']} is not public")
        ms = parse(text_of(got[1]))
        if len(ms) < 20 or any(not d["from"] <= m["start"] <= d["until"] for m in ms):
            raise Bad(f"{got[0]}: {len(ms)} meetings read, or dates outside {d['from']} to {d['until']}")
        url = URL.format(doc=got[0])
        docs.append(got[0])
        for m in ms:
            meetings.append({"start": m["start"], "end": m["end"], "code": m["code"], "title": m["title"] + (", possible" if m["possible"] else ""), "url": url})
            agendas.append({"start": m["start"], "code": m["code"], "title": m["title"], "possible": m["possible"], "doc": got[0], "url": url, "items": steps(m["items"])})
    meetings += [{k: x[k] for k in ("start", "end", "code", "title", "url")} for x in cfg.get("extra", []) if x["end"] >= today]
    if not meetings:
        raise Bad("no document covers today; add the new Presidency's document to tools/council/register.json")
    raw = json.load(open(CACHE, encoding="utf-8"))
    old = json.load(open(COUNCIL, encoding="utf-8"))
    raw["register"] = {"docs": docs, "checked": today, "meetings": meetings}
    new, _ = bc.build(old, raw, json.load(open(EXTRA, encoding="utf-8")))
    if len(new["meetings"]) < len(old["meetings"]):
        raise Bad(f"meetings drop from {len(old['meetings'])} to {len(new['meetings'])}")
    added = [m for m in new["meetings"] if (m["start"], m["title"]) not in {(o["start"], o["title"]) for o in old["meetings"]}]
    if "--dry-run" not in argv:
        open(CACHE, "w", encoding="utf-8").write(json.dumps(raw, ensure_ascii=False, separators=(",", ":")))
        open(AGENDAS, "w", encoding="utf-8").write(json.dumps({"checked": today, "docs": docs, "meetings": agendas}, ensure_ascii=False, indent=1) + "\n")
        bc.write(new, COUNCIL)
    print(json.dumps({"changed": new != old, "docs": docs, "meetings": len(new["meetings"]), "added": [f"{m['start']} {m['title']}" for m in added]}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Bad as e:
        print(f"Rejected: {e}", file=sys.stderr)
        sys.exit(2)
