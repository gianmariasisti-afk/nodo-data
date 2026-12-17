/* Data validator: the gate every automatic change has to pass before it reaches main.

   Checks the published v1 data for shape, references and sudden shrinkage. It does not judge content
   (whether a date is the right one); it stops broken, truncated or inconsistent data from going live.

   Usage:
     node scripts/validate-data.mjs                 check the working tree
     node scripts/validate-data.mjs --base origin/main   also compare sizes against that git ref
   Exit 0 = valid, 1 = problems (printed one per line). */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V1 = path.join(ROOT, "v1");
const args = process.argv.slice(2);
const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : null;
const problems = [];
const bad = (m) => problems.push(m);

const load = (rel) => {
  try { return JSON.parse(fs.readFileSync(path.join(V1, rel), "utf8")); }
  catch (e) { bad(`${rel}: does not parse (${e.message.slice(0, 80)})`); return null; }
};
const loadBase = (rel) => {
  if (!base) return null;
  try { return JSON.parse(execFileSync("git", ["-C", ROOT, "show", `${base}:v1/${rel}`], { encoding: "utf8", maxBuffer: 64 << 20 })); }
  catch { return null; }
};
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/* MEPs */
const meps = load("meps.json");
const mepIds = new Set();
if (meps) {
  const list = meps.meps || [];
  if (list.length < 690 || list.length > 720) bad(`meps.json: ${list.length} MEPs (expected 690–720)`);
  for (const m of list) {
    if (!m.id || !m.name || !m.country || !m.group) bad(`meps.json: incomplete record ${m.id || "?"} ${m.name || ""}`);
    if (mepIds.has(m.id)) bad(`meps.json: duplicate id ${m.id}`);
    mepIds.add(m.id);
  }
  const prev = loadBase("meps.json");
  if (prev && prev.meps && list.length < prev.meps.length - 10) bad(`meps.json: dropped from ${prev.meps.length} to ${list.length} MEPs in one change`);
}

/* MEPs who left (optional file, built by scripts/reconcile-departures.mjs). Records of what happened (minutes, votes, press)
   may name them; lists of who holds a role or an office today (files, auto pages, offices) may not. */
const everIds = new Set(mepIds);
if (fs.existsSync(path.join(V1, "former-meps.json"))) for (const m of (load("former-meps.json") || {}).meps || []) {
  if (!/^\d+$/.test(m.id || "") || !m.name || !m.group || !ISO.test(String(m.removed))) bad(`former-meps.json: incomplete record ${m.id || "?"} ${m.name || ""}`);
  if (mepIds.has(m.id)) bad(`former-meps.json: ${m.id} ${m.name} is also in meps.json`);
  everIds.add(m.id);
}

/* Commission and cabinets */
const ec = load("commission.json");
const cabKeys = new Set(), comSlugs = new Set();
const CLS = new Set(["lead", "policy", "office"]);
if (ec) {
  const college = ec.college || [];
  if (college.length !== 27) bad(`commission.json: ${college.length} College members (expected 27)`);
  let total = 0;
  for (const m of college) {
    comSlugs.add(m.slug);
    const cab = m.cabinet || [];
    total += cab.length;
    if (cab.length < 5) bad(`commission.json: ${m.slug} has only ${cab.length} cabinet members`);
    if (!cab.some((p) => p.role === "Head of Cabinet")) bad(`commission.json: ${m.slug} has no Head of Cabinet`);
    for (const p of cab) {
      if (!p.k || !p.name || !p.role) bad(`commission.json: incomplete cabinet record in ${m.slug}: ${p.name || p.k || "?"}`);
      if (!CLS.has(p.cls)) bad(`commission.json: ${p.k} has class "${p.cls}"`);
      if (p.cls === "lead" && /\bassistant\b/i.test(p.role)) bad(`commission.json: ${p.k} is an assistant classed as lead`);
      if (cabKeys.has(p.k)) bad(`commission.json: duplicate cabinet key ${p.k}`);
      cabKeys.add(p.k);
    }
  }
  const prev = loadBase("commission.json");
  if (prev && prev.college) {
    const was = prev.college.reduce((a, m) => a + (m.cabinet || []).length, 0);
    if (total < was - 10) bad(`commission.json: cabinets dropped from ${was} to ${total} people in one change`);
  }
}

/* Priority files: every reference must resolve, every date must be a date, every source must be https */
const files = load("files.json");
const REL_ROLES = new Set(["rapporteur", "shadow", "chair", "coordinator"]);
const reportDocs = new Map(((load("reports.json") || {}).docs || []).map((r) => [r.id, r]));
if (files) {
  const stages = new Set((files.legend && files.legend.stage) || []);
  const ids = new Set();
  if (!ISO.test(String(files.asOf || ""))) bad(`files.json: asOf "${files.asOf}" is not a date`);
  /* radar: Commission proposals expected next (Files > On the radar, since 26 Nov 2026). An id that becomes a file id
     is hidden by the app and moves people who asked to be notified onto the file, so ids are slugs like file ids. */
  if (files.radar !== undefined) {
    const r = files.radar, areaIds = new Set(((files.legend && files.legend.areas) || []).map((a) => a.id)), rids = new Set();
    if (!Array.isArray(r.items)) bad("files.json: radar.items is not a list");
    if (r.source && !/^https:\/\//.test(r.source.url || "")) bad("files.json: radar.source.url is not https");
    for (const x of r.items || []) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(String(x.id || ""))) bad(`files.json radar: id "${x.id}" is not a slug`);
      if (rids.has(x.id)) bad(`files.json radar: duplicate id ${x.id}`);
      rids.add(x.id);
      if (!x.title) bad(`files.json radar ${x.id}: no title`);
      if (![1, 2, 3, 4].includes(x.quarter)) bad(`files.json radar ${x.id}: quarter must be 1-4`);
      if (x.area !== undefined && !areaIds.has(x.area)) bad(`files.json radar ${x.id}: unknown area "${x.area}"`);
    }
  }
  for (const f of files.files || []) {
    const at = `files.json ${f.id}`;
    if (ids.has(f.id)) bad(`${at}: duplicate id`);
    ids.add(f.id);
    if (!f.title || !f.status) bad(`${at}: missing title or status`);
    /* checked: the day someone last confirmed status and next steps against sources. No date in next may sit before it. */
    if (f.checked !== undefined && !ISO.test(String(f.checked))) bad(`${at}: checked "${f.checked}" is not a date`);
    if (f.checked && f.checked > new Date().toISOString().slice(0, 10)) bad(`${at}: checked ${f.checked} is in the future`);
    if (f.checked) for (const n of f.next || []) if (n.date && n.date < f.checked) bad(`${at}: next item "${n.what}" (${n.date}) is before the checked date ${f.checked}; move it out of next`);
    if (stages.size && !stages.has(f.stage)) bad(`${at}: unknown stage "${f.stage}"`);
    /* area: the policy area the Files screen groups the file under (since 28 Oct 2026). */
    const areas = new Set(((files.legend && files.legend.areas) || []).map((a) => a.id));
    if (areas.size && !areas.has(f.area)) bad(`${at}: unknown or missing area "${f.area}"`);
    /* added: the day the file joined nodo (Files shows "New" for 30 days); a part's added shows "New part". */
    if (f.added !== undefined && !ISO.test(String(f.added))) bad(`${at}: added "${f.added}" is not a date`);
    for (const p of f.parts || []) if (p.added !== undefined && !ISO.test(String(p.added))) bad(`${at}: part ${p.id} added "${p.added}" is not a date`);
    for (const n of f.next || []) {
      if (n.date !== null && !ISO.test(String(n.date))) bad(`${at}: next date "${n.date}" is not YYYY-MM-DD or null`);
      if (!n.what) bad(`${at}: next item without text`);
      /* A dated step must name the source that gives its date (an id from this file's sources). */
      if (n.src !== undefined && !(f.sources || []).some((x) => x.id === n.src && /^https:\/\//.test(x.url || ""))) bad(`${at}: next item "${n.what}" points to unknown or non-https source "${n.src}"`);
      if (n.date && !n.src) bad(`${at}: dated next item "${n.what}" has no source`);
    }
    for (const m of f.meps || []) if (mepIds.size && !mepIds.has(String(m.id))) bad(`${at}: MEP id ${m.id} not in meps.json`);
    /* Editorial guardrails (since 25 Nov 2026, after the content audit). */
    {
      const seen = new Set();
      for (const m of f.meps || []) {
        const k = [m.id, m.role, m.committee || "", m.part || ""].join("|");
        if (seen.has(k)) bad(`${at}: MEP ${m.id} listed twice as ${m.role} ${m.committee || ""}`.trim());
        seen.add(k);
      }
      /* The lede is the line a reader sees first: whoever checks the status rewrites or confirms it the same day. */
      if (f.lede && f.checked && f.ledeChecked !== f.checked) bad(`${at}: lede last reviewed ${f.ledeChecked || "never"}, status checked ${f.checked}; rewrite or confirm the lede and set ledeChecked`);
      /* Working notes stay out of what users read. */
      const shown = [["lede", f.lede], ["status", f.status], ...(f.caveats || []).map((c) => ["caveat", c]), ...(f.next || []).map((n) => ["next", n.what])];
      const NOTE = /could not be read|from the cloud|\bis inferred\b|source list|earlier work|\bTODO\b|\bFIXME\b|\((?:Agence Europe|MLex|Politico|Euractiv)[^)]*:/i;
      for (const [k, t] of shown) { const m = NOTE.exec(String(t || "")); if (m) bad(`${at}: ${k} carries a working note ("${m[0]}"); write it for the reader`); }
      /* A plenary first reading cannot come before the committee vote it depends on. */
      const cv = (f.next || []).filter((n) => n.date && /committee vote/i.test(n.what) && !n.part).map((n) => n.date).sort()[0];
      for (const n of f.next || []) if (cv && n.date && !n.part && /plenary/i.test(n.what) && !/committee/i.test(n.what) && n.date < cv) bad(`${at}: plenary step "${n.what}" (${n.date}) is before the committee vote (${cv})`);
    }
    /* Why they're here (since 29 Oct 2026): every MEP with no role on the file (role relevant) names the related text
       that puts them there and their role in it. Each related text needs nodo's "why" sentence and an https link. */
    const rel = new Map((f.related || []).map((r) => [r.id, r]));
    for (const r of f.related || []) {
      if (!r.id || !r.title || !r.why) bad(`${at}: related text ${r.id || "?"} needs id, title and why`);
      if (!/^https:\/\//.test(r.url || "")) bad(`${at}: related text ${r.id} has no https url`);
      if (r.date !== undefined && !ISO.test(String(r.date))) bad(`${at}: related text ${r.id} date "${r.date}" is not a date`);
      if (r.src !== undefined && !(f.sources || []).some((x) => x.id === r.src)) bad(`${at}: related text ${r.id} points to unknown source "${r.src}"`);
      if (r.doc && reportDocs.size && !reportDocs.has(r.doc)) bad(`${at}: related text ${r.id} doc ${r.doc} not in reports.json`);
    }
    for (const m of (f.meps || []).filter((x) => x.role === "relevant")) {
      const r = rel.get(m.rel);
      if (!r) { bad(`${at}: MEP ${m.id} is relevant but names no related text (rel "${m.rel || ""}")`); continue; }
      if (!REL_ROLES.has(m.relRole)) bad(`${at}: MEP ${m.id} has relRole "${m.relRole}" (expected ${[...REL_ROLES].join(", ")})`);
      const doc = r.doc && reportDocs.get(r.doc);
      if (doc) {
        const was = (doc.rap || []).includes(String(m.id)) ? "rapporteur" : (doc.sh || []).includes(String(m.id)) ? "shadow" : null;
        if (was !== m.relRole) bad(`${at}: MEP ${m.id} is ${m.relRole} on ${r.id} but reports.json ${r.doc} says ${was || "no role"}`);
      }
    }
    for (const c of f.cabinet || []) if (cabKeys.size && !cabKeys.has(c.k)) bad(`${at}: cabinet key ${c.k} not in commission.json`);
    for (const s of [...((f.commission && f.commission.lead) || []), ...((f.commission && f.commission.associated) || [])]) if (comSlugs.size && !comSlugs.has(s)) bad(`${at}: commissioner ${s} not in commission.json`);
    for (const s of f.sources || []) if (!/^https:\/\//.test(s.url || "")) bad(`${at}: source ${s.id} is not an https URL`);
  }
}

/* Council presidency profiles: the app shows motto, priorities and links from presidency.current or presidency.next */
const council = load("council.json");
if (council && council.presidency) {
  const P = council.presidency, rot = P.rotation || [];
  for (const k of ["current", "next"]) {
    const x = P[k]; if (!x) continue;
    const at = `council.json presidency.${k}`;
    if (!rot.some((r) => r[0] === x.country)) bad(`${at}: country ${x.country} not in the rotation`);
    if (!Array.isArray(x.pillars) || !x.pillars.every((y) => Array.isArray(y) && y.length === 2)) bad(`${at}: pillars must be [name, text] pairs`);
    if (!Array.isArray(x.also)) bad(`${at}: also must be a list`);
    for (const u of [x.site, x.trioProgramme]) if (u && !/^https:\/\//.test(u)) bad(`${at}: link ${u} is not https`);
  }
  if (P.current && P.next && P.current.country === P.next.country) bad("council.json: presidency.current and presidency.next are the same country");
}

/* Parliament calendar */
const cal = load("calendar.json");
if (cal) {
  if (!Array.isArray(cal.sessions) || cal.sessions.length < 10) bad(`calendar.json: ${cal.sessions ? cal.sessions.length : 0} plenary sessions`);
  for (const x of cal.sessions || []) if (!ISO.test(x.start) || !ISO.test(x.end) || x.end < x.start || !["SXB", "BRU"].includes(x.place)) bad(`calendar.json: bad session ${JSON.stringify(x)}`);
  if (cal.checked !== undefined && !ISO.test(String(cal.checked))) bad(`calendar.json: checked "${cal.checked}" is not a date`);
}

/* Hand-added permanent representatives: [name, date checked, https source] */
try {
  const extra = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/council/permreps-extra.json"), "utf8"));
  for (const [cc, slots] of Object.entries(extra)) for (const [slot, v] of Object.entries(slots)) {
    if (!["pr", "dpr"].includes(slot) || !Array.isArray(v) || !v[0] || !ISO.test(String(v[1])) || !/^https:\/\//.test(String(v[2]))) bad(`permreps-extra.json: ${cc}.${slot} must be [name, YYYY-MM-DD, https source]`);
  }
} catch (e) { bad(`permreps-extra.json: does not parse (${e.message.slice(0, 80)})`); }

/* Committee minutes: who spoke on nodo's files (optional file, built by tools/minutes/pull.py) */
if (fs.existsSync(path.join(V1, "minutes.json"))) {
  const mn = load("minutes.json");
  const fileIds = new Set(((files && files.files) || []).map((f) => f.id));
  if (mn) {
    if (mn.through && !ISO.test(mn.through)) bad(`minutes.json: through "${mn.through}" is not a date`);
    for (const [fid, o] of Object.entries(mn.files || {})) {
      if (!fileIds.has(fid)) bad(`minutes.json: unknown file ${fid}`);
      for (const m of o.meetings || []) if (!/^[A-Z0-9]{4}-PV-\d{4}-\d\d-\d\d-\d+$/.test(m.pv) || !ISO.test(m.date)) bad(`minutes.json ${fid}: bad meeting ${m.pv}`);
      for (const s of o.speakers || []) {
        if (!everIds.has(s.id)) bad(`minutes.json ${fid}: speaker ${s.id} is not in meps.json or former-meps.json`);
        if (!(s.n >= 1) || !(s.dates || []).length || !(s.dates || []).every((d) => ISO.test(d))) bad(`minutes.json ${fid}: speaker ${s.id} has no valid dates`);
      }
      for (const e of o.officials || []) if (!e.name || ![...(e.spoke || []), ...(e.present || [])].every((d) => ISO.test(d))) bad(`minutes.json ${fid}: bad official ${e.name || "?"}`);
    }
    const prev = loadBase("minutes.json");
    if (prev && prev.minutes && mn.minutes < prev.minutes - 10) bad(`minutes.json: minutes dropped from ${prev.minutes} to ${mn.minutes} in one change`);
  }
}

/* Committee steps: dated steps ahead from the committees' draft agendas (optional file, built by tools/committees/pull.py) */
if (fs.existsSync(path.join(V1, "committee-steps.json"))) {
  const cs = load("committee-steps.json");
  if (cs) {
    const byId = new Map(((files && files.files) || []).map((f) => [f.id, f]));
    const KINDS = new Set(["deal-vote", "mandate-vote", "vote", "opinion-vote", "amendments", "consideration", "deadline", "debate", "other"]);
    for (const [fid, xs] of Object.entries(cs.files || {})) {
      const f = byId.get(fid);
      if (!f) { bad(`committee-steps.json: unknown file ${fid}`); continue; }
      const parts = new Set((f.parts || []).map((p) => p.id));
      for (const s of xs) {
        const at = `committee-steps.json ${fid} ${s.date} "${String(s.what).slice(0, 40)}"`;
        if (!ISO.test(s.date)) bad(`${at}: date is not YYYY-MM-DD`);
        if (s.time && !/^\d\d\.\d\d$/.test(s.time)) bad(`${at}: time "${s.time}" is not HH.MM`);
        if (!KINDS.has(s.kind)) bad(`${at}: unknown kind ${s.kind}`);
        if (!s.what || /\bundefined\b|\bnull\b/.test(s.what)) bad(`${at}: no wording`);
        if (s.part && !parts.has(s.part)) bad(`${at}: unknown part ${s.part}`);
        if (!/^https:\/\/www\.europarl\.europa\.eu\/doceo\/document\/[A-Z0-9-]+_EN\.html$/.test(s.url || "")) bad(`${at}: source is not a Parliament document`);
        if (!/^\d{4}\/\d{4}R?\([A-Z]{3}\)$/.test(s.procedure || "")) bad(`${at}: no procedure number`);
      }
    }
  }
}

/* MEP offices and teams (optional file, built by tools/offices/pull.py) */
if (fs.existsSync(path.join(V1, "offices.json"))) {
  const of = load("offices.json");
  if (of) {
    const n = Object.keys(of.meps || {}).length;
    if (n < 600) bad(`offices.json: only ${n} MEPs (expected about 720)`);
    for (const [id, o] of Object.entries(of.meps || {})) {
      if (!mepIds.has(id)) bad(`offices.json: MEP ${id} is not in meps.json`);
      for (const k of ["bxl", "sxb"]) if (o[k] && (!o[k].building || (o[k].phone && !/^\+\d[\d ]{6,20}$/.test(o[k].phone)))) bad(`offices.json ${id}.${k}: bad office ${JSON.stringify(o[k]).slice(0, 80)}`);
      for (const k of ["team", "pool"]) if (o[k] && (!Array.isArray(o[k]) || o[k].some((x) => typeof x !== "string" || !x.trim() || x.length > 80 || /@/.test(x)))) bad(`offices.json ${id}.${k}: names must be plain strings, no emails`);
    }
    const prev = loadBase("offices.json");
    if (prev && prev.meps && n < Object.keys(prev.meps).length - 30) bad(`offices.json: MEPs dropped from ${Object.keys(prev.meps).length} to ${n} in one change`);
  }
}

/* Latest developments: dated items on nodo's files with nodo's own takeaway (optional file, built by scripts/press-merge.mjs) */
if (fs.existsSync(path.join(V1, "press.json"))) {
  const pr = load("press.json");
  if (pr) {
    const { checkItem } = await import("./press-merge.mjs");
    const ids = new Set();
    const known = new Set(((files && files.files) || []).map((f) => f.id));
    for (const [fid, xs] of Object.entries(pr.files || {})) {
      for (const x of xs) {
        if (!/^[0-9a-f]{10}$/.test(x.id || "") || ids.has(x.id)) bad(`press.json ${fid}: missing or duplicate id ${x.id}`);
        ids.add(x.id);
        for (const p of checkItem({ ...x, file: fid }, { fileIds: known, mepIds: everIds })) bad(`press.json ${fid} ${x.id}: ${p}`);
      }
    }
  }
}

/* Auto pages: files nodo does not follow, read from the Legislative Observatory (optional file, built by tools/files/auto_pages.py) */
if (fs.existsSync(path.join(V1, "auto-files.json"))) {
  const au = load("auto-files.json");
  if (au) {
    const curated = (files && files.files) || [];
    const cIds = new Set(curated.map((f) => f.id));
    const cProcs = new Set(curated.flatMap((f) => [f.procedure, ...(f.procedures || []), ...(f.parts || []).map((x) => x.procedure)]).filter(Boolean));
    const STAGES = new Set(["pre-proposal", "positions-in-preparation", "council-negotiating-box", "trilogue", "in-force"]);
    const ROLES = new Set(["rapporteur", "shadow", "opinion-rapporteur"]);
    const seen = new Set();
    if (!ISO.test(String(au.asOf))) bad(`auto-files.json: asOf "${au.asOf}" is not a date`);
    for (const f of au.files || []) {
      const at = `auto-files.json ${f.id}`;
      if (!/^auto-\d{4}-\d{4}[a-z]?-cod$/.test(f.id || "") || seen.has(f.id)) bad(`${at}: missing, malformed or duplicate id`);
      seen.add(f.id);
      if (f.auto !== true) bad(`${at}: auto is not true`);
      if (cIds.has(f.id) || cProcs.has(f.procedure)) bad(`${at}: ${f.procedure} is a curated file`);
      if (!/^\d{4}\/\d{4}[A-Z]?\(COD\)$/.test(f.procedure || "")) bad(`${at}: bad procedure ${f.procedure}`);
      if (!f.short || !STAGES.has(f.stage)) bad(`${at}: no title or unknown stage ${f.stage}`);
      for (const m of f.meps || []) if (!mepIds.has(m.id) || !ROLES.has(m.role)) bad(`${at}: MEP ${m.id} (${m.role}) not in meps.json or unknown role`);
      for (const x of [...(f.next || []), ...(f.events || [])]) if (!ISO.test(x.date) || !x.what) bad(`${at}: bad date entry ${JSON.stringify(x).slice(0, 80)}`);
      if (!(f.sources || []).some((x) => /^https:\/\/oeil\.europarl\.europa\.eu\//.test(x.url))) bad(`${at}: no Observatory source`);
    }
    const prev = loadBase("auto-files.json");
    if (prev && (prev.files || []).length && (au.files || []).length < prev.files.length * 0.7) bad(`auto-files.json: pages dropped from ${prev.files.length} to ${(au.files || []).length} in one change`);
  }
}

/* Search terms: hand-kept nicknames and topic words (optional file) */
if (fs.existsSync(path.join(V1, "search-terms.json"))) {
  const st = load("search-terms.json");
  if (st) {
    const au = fs.existsSync(path.join(V1, "auto-files.json")) ? (load("auto-files.json") || {}).files || [] : [];
    const known = new Set([...((files && files.files) || []).flatMap((f) => [f.procedure, ...(f.procedures || []), ...(f.parts || []).map((x) => x.procedure)]), ...au.map((f) => f.procedure)].filter(Boolean));
    const aka = new Map();
    for (const n of st.nicknames || []) {
      if (!n.name || !(n.procedures || []).length) bad(`search-terms.json: nickname "${n.name || "?"}" has no name or no procedure`);
      for (const r of n.procedures || []) if (!known.has(r)) bad(`search-terms.json: nickname "${n.name}" points at ${r}, which is neither a priority file nor an auto page`);
      for (const a of n.aka || []) { const k = String(a).toLowerCase(); if (aka.has(k)) bad(`search-terms.json: "${a}" is a name of both "${aka.get(k)}" and "${n.name}"`); aka.set(k, n.name); }
    }
    for (const t of st.topics || []) if (!t.name || !(t.match || []).length || !(t.words || []).length) bad(`search-terms.json: topic "${t.name || "?"}" needs match and words`);
  }
}

/* Source list: every files.json citation and every press feed must be on it (press items are checked above via checkItem) */
{
  const reg = load("sources.json");
  if (reg) {
    const { checkRegistry, checkCitation, resolve } = await import("./sources.mjs");
    const known = new Set(((files && files.files) || []).map((f) => f.id));
    for (const p of checkRegistry(reg, known)) bad(p);
    for (const f of (files && files.files) || []) for (const s of f.sources || []) for (const p of checkCitation(s.url, f.id, reg)) bad(`files.json ${f.id}: source ${s.id}: ${p}`);
    const cfgPath = path.join(ROOT, "tools/press/config.json");
    if (fs.existsSync(cfgPath)) for (const fd of JSON.parse(fs.readFileSync(cfgPath, "utf8")).feeds || []) {
      const r = resolve(fd.url, reg);
      if (!r || r.excluded || r.group === "analysis") bad(`tools/press/config.json: feed ${fd.id} is not a media outlet or institution on the source list`);
      else if (r.group === "media" && fd.name !== r.entry.name) bad(`tools/press/config.json: feed ${fd.id} name "${fd.name}" should be "${r.entry.name}"`);
    }
  }
}

/* Committee votes (optional file, built by scripts/build-committee-votes.mjs; preview only since 25 Nov 2026) */
if (fs.existsSync(path.join(V1, "committee-votes.json"))) {
  const cv = load("committee-votes.json");
  const fileIds = new Set(((files && files.files) || []).map((f) => f.id));
  for (const [fid, xs] of Object.entries((cv && cv.files) || {})) {
    if (!fileIds.has(fid)) bad(`committee-votes.json: unknown file ${fid}`);
    for (const e of xs) {
      if (!/^A-10-\d{4}-\d{4}$/.test(e.id) || !ISO.test(e.date) || !e.committee) bad(`committee-votes.json ${fid}: bad report ${e.id}`);
      const n = { f: 0, a: 0, x: 0 };
      for (const [id, v] of Object.entries(e.votes || {})) { if (!everIds.has(id)) bad(`committee-votes.json ${e.id}: voter ${id} is not in meps.json or former-meps.json`); if (!(v in n)) bad(`committee-votes.json ${e.id}: vote "${v}"`); else n[v]++; }
      const r = e.result || {};
      if (n.f !== r.for || n.a !== r.against || n.x !== r.abstention) bad(`committee-votes.json ${e.id}: names ${n.f}-${n.a}-${n.x} differ from the result ${r.for}-${r.against}-${r.abstention}`);
    }
  }
}

/* Everything else must at least parse */
for (const rel of ["agenda.json", "manifest.json"]) load(rel);

if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
console.log(`valid: ${mepIds.size} MEPs, ${cabKeys.size} cabinet members, ${(files && files.files.length) || 0} files`);
