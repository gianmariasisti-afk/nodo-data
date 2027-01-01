#!/usr/bin/env node
/* nodo: build the per-MEP activity feed from the European Parliament Open Data Portal.

   Output (all under v1/activity/):
     <mep id>.json      one file per MEP: speeches, written questions, rapporteur and shadow roles, newest first
     q/<question>.json  full question and answer text for one written question (loaded when a card is opened)
     index.json         counts and generation time
   Cache (committed, not served to the app): data-cache/questions.json (question metadata), data-cache/qtext/ (the text
   extracted from each question's PDFs, one file per question, written once), data-cache/docs.json

   The job is resumable. Details of questions and committee documents are fetched newest first, up to MAX_DETAILS per run,
   so the first runs backfill the term and later runs only add what is new.

   Environment: MAX_DETAILS (default 3000), MAX_PDFS (default 800), ONLY (comma list of MEP ids), YEARS (default 2024..now),
   EP_API (override the API base, used by tests), DRY (1 = write nothing).
   Data: European Parliament Open Data Portal, CC BY 4.0. No personal data goes into the User-Agent. */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API = process.env.EP_API || "https://data.europarl.europa.eu/api/v2";
const FILES = process.env.EP_FILES || "https://data.europarl.europa.eu/";
const UA = "nodo-prd-1.0";
const MAX_DETAILS = Number(process.env.MAX_DETAILS || 3000);
const MAX_PDFS = Number(process.env.MAX_PDFS || 800);
const SKIP = new Set((process.env.SKIP || "").split(",").filter(Boolean)); /* e.g. SKIP=speech,question,role to run only the PDF text stage from the caches */
const PDF_GAP_MS = Number(process.env.PDF_GAP_MS || 1500);
const GAP_MS = Number(process.env.GAP_MS || 650); /* 500 requests per 5 minutes per endpoint is the limit; this stays under it */
const DRY = process.env.DRY === "1";
const NOW = new Date();
const YEARS = (process.env.YEARS ? process.env.YEARS.split(",").map(Number) : Array.from({ length: NOW.getFullYear() - 2024 + 1 }, (_, i) => 2024 + i));
const OUT = path.join(ROOT, "v1", "activity");
const CACHE = path.join(ROOT, "data-cache");

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = async (p, d) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return d; } };
const writeJson = async (p, v) => { if (DRY) return; await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, JSON.stringify(v) + "\n"); };

/* ---------- API client: one request at a time, spaced, with retries ---------- */
let last = 0;
const stats = { calls: 0, retries: 0, failed: 0 };
async function getJson(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    stats.calls++;
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/ld+json, application/json" } });
      /* 204 No Content is how the API answers an offset at or past the end of a list. It happens when a list's
         total is an exact multiple of the page size (2024 committee documents reached 3,200 in late October 2026).
         Before this, the empty body failed JSON parsing, was retried as an error and stopped the stage. */
      if (r.status === 204) return { data: [] };
      if (r.ok) {
        const body = await r.text();
        if (!body.trim()) return { data: [] };
        try { return JSON.parse(body); } catch { stats.retries++; await sleep(2000 * (attempt + 1)); continue; }
      }
      if (r.status === 404) return null;
      if (r.status === 429 || r.status >= 500) {
        stats.retries++;
        const ra = Number(r.headers.get("retry-after"));
        await sleep((ra > 0 ? ra * 1000 : 5000 * 2 ** attempt));
        continue;
      }
      throw new Error(`HTTP ${r.status} ${url}`);
    } catch (e) {
      if (attempt === 4 || /HTTP 4\d\d/.test(String(e.message))) { stats.failed++; throw e; }
      stats.retries++;
      await sleep(3000 * 2 ** attempt);
    }
  }
  stats.failed++;
  throw new Error("gave up " + url);
}
const qs = (o) => new URLSearchParams({ format: "application/ld+json", ...o }).toString();
/* tolerant: for listings that only discover ids (questions, committee documents). A page that still fails after a
   second, slower round of retries is skipped and logged, so one flaky page no longer throws away the whole stage.
   Safe because the per-MEP output is built from the full cache, not from this run's listing: ids on a skipped page
   are found on the next run. Five consecutive skipped pages (the API is down) still throw. Speeches stay strict:
   a skipped speech page would publish a truncated list. */
const skippedPages = [];
async function pageAll(p, params, { limit = 100, maxPages = 50, tolerant = false } = {}) {
  const all = [];
  let streak = 0;
  if (!okStage.speech) tolerant = false; // the portal was down a moment ago: fail on the first page, not the fifth
  for (let page = 0; page < maxPages; page++) {
    const url = `${API}${p}?${qs({ ...params, limit, offset: page * limit })}`;
    let j;
    try { j = await getJson(url); }
    catch (e) {
      if (!tolerant) throw e;
      log("listing page failed, second try in 60s", p, JSON.stringify(params), "offset", page * limit);
      await sleep(60000);
      try { j = await getJson(url); }
      catch (e2) {
        skippedPages.push({ path: p, ...params, offset: page * limit });
        log("listing page skipped", p, JSON.stringify(params), "offset", page * limit, e2.message);
        if (++streak >= 5) throw new Error(`5 listing pages in a row failed at ${url}`);
        continue;
      }
    }
    streak = 0;
    const rows = (j && j.data) || [];
    all.push(...rows);
    if (rows.length < limit) break;
  }
  return all;
}

/* ---------- parsing helpers ---------- */
const pick = (m) => (!m ? "" : typeof m === "string" ? m : m.en || m[Object.keys(m)[0]] || "");
const personId = (s) => String(s || "").replace(/^person\//, "");
const lastSeg = (id) => String(id || "").split("/").pop();
const roleOf = (p) => String(p.participation_role || "").split("/").pop();
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
function expressionOf(work) {
  const ex = arr(work.is_realized_by);
  return ex.find((e) => /\/en$/.test(e.id || "")) || ex.find((e) => /ENG$/.test(e.language || "")) || ex[0] || null;
}
function pdfOf(work) {
  const ex = expressionOf(work); if (!ex) return "";
  const m = arr(ex.is_embodied_by).find((x) => /pdf/i.test(x.format || x.media_type || x.id || ""));
  return m && m.is_exemplified_by ? FILES + m.is_exemplified_by.replace(/^\//, "") : "";
}
function titleOf(work) {
  const ex = expressionOf(work);
  return pick(work.title_dcterms) || pick(ex && ex.title) || "";
}
const ADDRESSEE = [[/COM|COMMISSION/i, "Commission"], [/COUNCIL|CONSIL/i, "Council"], [/ECB/i, "European Central Bank"], [/EEAS|HR|VP/i, "High Representative"]];
const addresseeName = (code) => { const c = String(code || ""); const h = ADDRESSEE.find(([re]) => re.test(c)); return h ? h[1] : c.replace(/^org\//, ""); };

/* ---------- inputs ---------- */
const mepsFile = await readJson(path.join(ROOT, "v1", "meps.json"), null);
if (!mepsFile || !Array.isArray(mepsFile.meps)) throw new Error("v1/meps.json missing");
let MEPS = mepsFile.meps.filter((m) => /^\d+$/.test(String(m.id)));
if (process.env.ONLY) { const only = new Set(process.env.ONLY.split(",")); MEPS = MEPS.filter((m) => only.has(String(m.id))); }
const ids = new Set(MEPS.map((m) => String(m.id)));
const nameById = new Map(mepsFile.meps.map((m) => [String(m.id), m.name && m.given && m.family ? `${m.given} ${m.family}` : m.name]));
const cmteName = {};
mepsFile.meps.forEach((m) => (m.committees || []).forEach((c) => { if (c.abbr) cmteName[c.abbr] = c.name; }));

const items = new Map(MEPS.map((m) => [String(m.id), { speech: [], question: [], role: [] }]));
const okStage = { speech: true, question: true, role: true };
const stageErr = {};

/* The speech in the verbatim report (CRE): its debate page, at the speech's own anchor. The API gives both in
   recorded_in_a_realization_of: is_part_of names the debate item (CRE-10-2026-10-22-ITM-002) and notation_speechId
   the anchor (<a name="2017100464734"> on that page). Checked on 31 Oct 2026. Without them, no url: the app then
   links the full-day report at the same anchor, built from the speech id. */
function speechUrl(r) {
  const recs = Array.isArray(r.recorded_in_a_realization_of) ? r.recorded_in_a_realization_of : r.recorded_in_a_realization_of ? [r.recorded_in_a_realization_of] : [];
  for (const x of recs) {
    if (!x || typeof x !== "object") continue;
    const part = lastSeg(Array.isArray(x.is_part_of) ? x.is_part_of[0] : x.is_part_of);
    const sid = String(x.notation_speechId || "");
    if (/^CRE-\d+-\d{4}-\d{2}-\d{2}-ITM-\d+$/.test(part) && /^\d+$/.test(sid)) return `https://www.europarl.europa.eu/doceo/document/${part}_EN.html#${sid}`;
  }
  return "";
}

/* ---------- stage 1: plenary speeches, one request series per MEP ---------- */
/* Term 10 is selected by sitting date, not by parliamentary-term. From 1 Dec 2026 the API's parliamentary-term=10
   filter returns only a fraction of each MEP's speeches (Lukas Sieper: 47 of 608; checked 2 Dec 2026), while the
   sitting-date range returns them all. The date is also checked here, so a looser API answer cannot add term-9 rows.
   The page cap was 6 (600 speeches), which cut the busiest speakers (Roberta Metsola has about 1,400 in term 10). */
const TERM_START = "2024-07-16";
const SPEECH_MAX_PAGES = 40;
const speechFailed = new Set();
async function speeches() {
  let n = 0, streak = 0;
  const until = NOW.toISOString().slice(0, 10);
  for (const m of MEPS) {
    const id = String(m.id);
    try {
      const rows = await pageAll("/speeches", { "person-id": id, "sitting-date": TERM_START, "sitting-date-end": until }, { limit: 100, maxPages: SPEECH_MAX_PAGES });
      if (rows.length >= SPEECH_MAX_PAGES * 100) log("speeches: page cap reached for", id, "list may be cut");
      const seen = new Set();
      for (const r of rows) {
        const key = r.activity_id || r.id;
        const title = pick(r.activity_label) || pick(r.label);
        const date = String(r.activity_date || "").slice(0, 10);
        if (!key || !title || !date || date < TERM_START || seen.has(key)) continue;
        seen.add(key);
        const url = speechUrl(r);
        items.get(id).speech.push({ type: "speech", id: String(key), date, title: title.replace(/\s*\((debate|debates)\)\s*$/i, "").trim(), meta: "Plenary debate", role: "Speaker", ...(url ? { url } : {}) });
      }
      n += items.get(id).speech.length; streak = 0;
    } catch (e) {
      speechFailed.add(id); stageErr.speech = e.message;
      log("speeches failed for", id, e.message);
      if (++streak >= 5 || speechFailed.size > MEPS.length * 0.1 + 5) { okStage.speech = false; break; }
    }
  }
  log("speeches:", n, "failed MEPs:", speechFailed.size);
}

/* ---------- stage 2: written questions ---------- */
/* The question cache is split: metadata in questions.json (rewritten every run, ~4 MB) and the extracted text in
   qtext/<term-year>/<id>.json, written only when it changes. Kept in one 44 MB file, the text made the repository grow
   by the whole file on every run. In memory the records look as before (qt and at on the record). */
const QTEXT = path.join(CACHE, "qtext");
const qtextPath = (id) => path.join(QTEXT, id.replace(/-\d+$/, ""), id + ".json");
const qSaved = new Map();
async function readQuestions() {
  const q = await readJson(path.join(CACHE, "questions.json"), {});
  for (const [id, r] of Object.entries(q)) {
    if (!r.tx) continue;
    delete r.tx;
    const t = await readJson(qtextPath(id), null);
    if (t) { r.qt = t.qt; r.at = t.at; qSaved.set(id, JSON.stringify(t)); }
  }
  return q;
}
async function writeQuestions(q) {
  if (DRY) return;
  const meta = {};
  for (const [id, r] of Object.entries(q)) {
    const { qt, at, ...m } = r;
    if (qt || at) {
      const t = { qt, at }, s = JSON.stringify(t);
      if (qSaved.get(id) !== s) { await writeJson(qtextPath(id), t); qSaved.set(id, s); }
      m.tx = 1;
    }
    meta[id] = m;
  }
  await writeJson(path.join(CACHE, "questions.json"), meta);
}
const qCache = await readQuestions();
/* E-10-2026-000123 -> sortable number (term, year, sequence), so the newest questions come first */
const qKey = (id) => { const m = /^[A-Z]-(\d+)-(\d{4})-(\d+)$/.exec(id); return m ? Number(m[1]) * 1e12 + Number(m[2]) * 1e8 + Number(m[3]) : 0; };
async function questions() {
  const listed = new Set();
  for (const y of YEARS) {
    const rows = await pageAll("/parliamentary-questions", { year: y, "work-type": "QUESTION_WRITTEN" }, { limit: 100, maxPages: 400, tolerant: true });
    rows.forEach((r) => { const id = r.identifier || lastSeg(r.id); if (/^[A-Z]-\d+-\d{4}-\d+$/.test(id)) listed.add(id); });
    log("questions listed", y, rows.length);
  }
  const today = NOW.toISOString().slice(0, 10);
  const todo = [...listed].filter((id) => !qCache[id] || (!qCache[id].ad && qCache[id].c !== today)).sort((a, b) => (qCache[a] ? 1 : 0) - (qCache[b] ? 1 : 0) || qKey(b) - qKey(a));
  log("question details to fetch:", todo.length, "cap", MAX_DETAILS);
  let done = 0;
  for (const id of todo.slice(0, MAX_DETAILS)) {
    try {
      const j = await getJson(`${API}/parliamentary-questions/${id}?${qs({})}`);
      const w = j && j.data && j.data[0]; if (!w) continue;
      const parts = arr(w.workHadParticipation);
      const authors = parts.filter((p) => roleOf(p) === "AUTHOR").flatMap((p) => arr(p.had_participant_person)).map(personId);
      const to = parts.filter((p) => roleOf(p) === "ADDRESSEE").flatMap((p) => arr(p.had_participant_organization))[0] || "";
      const ans = arr(w.inverse_answers_to)[0];
      qCache[id] = { a: authors, to: addresseeName(to), d: String(w.document_date || "").slice(0, 10), t: titleOf(w), p: pdfOf(w), ad: ans ? String(ans.document_date || "").slice(0, 10) : "", ap: ans ? pdfOf(ans) : "", c: today, qt: qCache[id]?.qt, at: qCache[id]?.at };
      done++;
    } catch (e) { log("question failed", id, e.message); if (stats.failed > 60) { okStage.question = false; stageErr.question = e.message; break; } }
    if (done % 200 === 0 && done) await writeQuestions(qCache);
  }
  log("question details fetched:", done);
  await writeQuestions(qCache);
}

/* ---------- stage 3: rapporteur and shadow roles from committee documents ---------- */
const dCache = await readJson(path.join(CACHE, "docs.json"), {});
const DOC_RE = /^([A-Z]{3,5})-(AD|PR)-(\d+)$/;
async function roles() {
  const listed = new Set();
  for (const y of YEARS) {
    const rows = await pageAll("/committee-documents", { year: y }, { limit: 100, maxPages: 400, tolerant: true });
    rows.forEach((r) => { const id = r.identifier || lastSeg(r.id); if (DOC_RE.test(id)) listed.add(id); });
    log("committee documents listed", y, rows.length);
  }
  const today = NOW.toISOString().slice(0, 10);
  const age = (id) => (NOW - new Date(dCache[id].d || 0)) / 864e5;
  const todo = [...listed].filter((id) => !dCache[id] || (age(id) < 60 && dCache[id].c !== today)).sort((a, b) => (dCache[a] ? 1 : 0) - (dCache[b] ? 1 : 0) || Number(b.split("-").pop()) - Number(a.split("-").pop()));
  log("committee document details to fetch:", todo.length, "cap", MAX_DETAILS);
  let done = 0;
  for (const id of todo.slice(0, MAX_DETAILS)) {
    try {
      const j = await getJson(`${API}/committee-documents/${id}?${qs({})}`);
      const w = j && j.data && j.data[0]; if (!w) continue;
      const rl = arr(w.workHadParticipation).map((p) => [arr(p.had_participant_person).map(personId)[0], roleOf(p)]).filter(([p, r]) => p && /^RAPPORTEUR/.test(r));
      dCache[id] = { d: String(w.document_date || "").slice(0, 10), t: titleOf(w), p: pdfOf(w), r: rl, c: today };
      done++;
    } catch (e) { log("document failed", id, e.message); if (stats.failed > 60) { okStage.role = false; stageErr.role = e.message; break; } }
    if (done % 200 === 0 && done) await writeJson(path.join(CACHE, "docs.json"), dCache);
  }
  log("committee document details fetched:", done);
  await writeJson(path.join(CACHE, "docs.json"), dCache);
}

/* ---------- stage 4: question and answer text from the published PDFs ---------- */
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "nodo-"));
function pdfText(file) {
  return new Promise((res) => execFile("pdftotext", ["-enc", "UTF-8", file, "-"], { maxBuffer: 8e6 }, (err, out) => res(err ? "" : out)));
}
/* The file server answers 500 to requests that do not look like a browser (checked with the PROBE mode), so PDFs are fetched with browser headers. */
const PDF_HEADERS = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", Accept: "text/html,application/pdf,*/*;q=0.8", "Accept-Language": "en" };
let lastPdf = 0, pdfStreak = 0;
const pdfDiag = [];
async function download(url) {
  let r;
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastPdf + PDF_GAP_MS - Date.now(); if (wait > 0) await sleep(wait); lastPdf = Date.now();
    r = await fetch(url, { headers: PDF_HEADERS });
    if (r.ok) break;
    if (r.status === 429 || r.status >= 500) { if (attempt >= 2) break; const ra = Number(r.headers.get("retry-after")); await sleep(ra > 0 ? Math.min(ra, 120) * 1000 : 10000 * 2 ** attempt); continue; }
    break;
  }
  if (!r.ok) {
    if (pdfDiag.length < 8) pdfDiag.push({ url, status: r.status, retryAfter: r.headers.get("retry-after"), server: r.headers.get("server"), type: r.headers.get("content-type"), body: (await r.text().catch(() => "")).slice(0, 300) });
    throw new Error("HTTP " + r.status);
  }
  const f = path.join(tmp, crypto.randomBytes(6).toString("hex") + ".pdf");
  await fs.writeFile(f, Buffer.from(await r.arrayBuffer()));
  return f;
}
const DROP = /^(Question for written answer|Answer given by|Submitted:|Original language|Last updated|Rule \d+|E-\d{6}\/\d{4}|PE\d|Official Journal|\d+\s*\/\s*\d+$)/i;
function paragraphs(raw, title) {
  const out = []; let cur = [];
  const flush = () => { if (cur.length) out.push(cur.join(" ").replace(/\s+/g, " ").trim()); cur = []; };
  for (const line of raw.replace(/\r/g, "").replace(/\f/g, "\n").split("\n").map((s) => s.trim())) {
    if (!line) { flush(); continue; }
    if (DROP.test(line)) continue;
    cur.push(line);
  }
  flush();
  const t = String(title || "").toLowerCase();
  return out.filter((p) => p.length > 1 && p.toLowerCase() !== t);
}
const clip = (ps, max) => { const o = []; let n = 0; for (const p of ps) { if (n + p.length > max) break; o.push(p); n += p.length; } return o; };
async function texts() {
  const cand = Object.entries(qCache).filter(([, r]) => r.p && !r.qt || (r.ap && !r.at)).sort((a, b) => qKey(b[0]) - qKey(a[0])).slice(0, MAX_PDFS);
  log("pdf texts to extract:", cand.length);
  let done = 0;
  for (const [id, r] of cand) {
    try {
      if (r.p && !r.qt) { const f = await download(r.p); r.qt = clip(paragraphs(await pdfText(f), r.t), 4000); await fs.rm(f, { force: true }); }
      if (r.ap && !r.at) {
        const f = await download(r.ap); const raw = await pdfText(f);
        const by = raw.match(/Answer given by\s+([\s\S]{3,160}?)\s+on behalf of/i);
        r.ab = by ? by[1].replace(/\s+/g, " ").trim() : "";
        r.at = clip(paragraphs(raw, ""), 9000); await fs.rm(f, { force: true });
      }
      done++; pdfStreak = 0;
    } catch (e) { log("pdf failed", id, e.message); if (++pdfStreak >= 8) { log("pdf stage stopped: 8 failures in a row, will resume next run"); break; } }
    if (done % 100 === 0 && done) await writeQuestions(qCache);
  }
  await writeQuestions(qCache);
  await writeJson(path.join(CACHE, "pdf-diag.json"), { at: new Date().toISOString(), extracted: done, tried: cand.length, errors: pdfDiag });
  log("pdf texts extracted:", done);
}

/* PROBE=1: try a few PDF URLs with different request headers and record what the file server answers (data-cache/pdf-probe.json) */
async function probe() {
  const ents = Object.entries(qCache).filter(([, r]) => r.p);
  const pick5 = (arr) => [0, 0.25, 0.5, 0.75, 0.99].map((f) => arr[Math.floor(arr.length * f)]).filter(Boolean);
  const urls = [...pick5(ents).map(([id, r]) => [id + " question", r.p]), ...pick5(ents.filter(([, r]) => r.ap)).map(([id, r]) => [id + " answer", r.ap])];
  const variants = {
    nodo: { "User-Agent": UA },
    pdf: { "User-Agent": UA, Accept: "application/pdf" },
    browser: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", Accept: "text/html,application/pdf,*/*;q=0.8", "Accept-Language": "en" },
  };
  const out = [];
  for (const [label, url] of urls) {
    const row = { label, url, results: {} };
    for (const [vn, h] of Object.entries(variants)) {
      try {
        const r = await fetch(url, { headers: h, redirect: "follow" });
        const buf = Buffer.from(await r.arrayBuffer());
        row.results[vn] = { status: r.status, type: r.headers.get("content-type"), bytes: buf.length, head: /pdf/i.test(r.headers.get("content-type") || "") ? buf.subarray(0, 8).toString("latin1") : buf.subarray(0, 160).toString("utf8") };
      } catch (e) { row.results[vn] = { error: String(e.message) }; }
      await sleep(1500);
    }
    out.push(row);
  }
  await writeJson(path.join(CACHE, "pdf-probe.json"), { at: new Date().toISOString(), rows: out });
  log("probe done", out.length);
}

/* ---------- run ---------- */
const t0 = Date.now();
if (SKIP.has("speech")) okStage.speech = false; /* keeps the previous speeches */
if (SKIP.has("role")) okStage.role = false;
try { if (!SKIP.has("speech")) await speeches(); } catch (e) { okStage.speech = false; stageErr.speech = e.message; log("speeches stage failed", e.message); }
try { if (!SKIP.has("question")) await questions(); } catch (e) { okStage.question = false; stageErr.question = e.message; log("questions stage failed", e.message); }
try { if (!SKIP.has("role")) await roles(); } catch (e) { okStage.role = false; stageErr.role = e.message; log("roles stage failed", e.message); }
try { if (process.env.PROBE === "1") await probe(); else await texts(); } catch (e) { log("texts stage failed", e.message); }

/* assemble questions and roles per MEP from the caches */
for (const [id, r] of Object.entries(qCache)) {
  for (const a of r.a || []) {
    if (!ids.has(a) || !r.t) continue;
    const answered = !!r.ad;
    items.get(a).question.push({ type: "question", id, date: r.d, title: r.t, meta: id, addressee: r.to, status: answered ? "answered" : "pending", ...(answered ? { answerDate: r.ad } : {}), ...(r.p ? { pdf: r.p } : {}), ...(r.ap ? { answerPdf: r.ap } : {}), ...(r.qt || r.at ? { detail: `q/${id}.json` } : {}) });
  }
}
for (const [id, r] of Object.entries(dCache)) {
  const mm = id.match(DOC_RE); if (!mm) continue;
  const [, cm, kind, num] = mm;
  const rapp = (r.r || []).filter(([, ro]) => !/SHADOW/.test(ro)).map(([p]) => p);
  for (const [p, ro] of r.r || []) {
    if (!ids.has(p) || !r.t) continue;
    const shadow = /SHADOW/.test(ro);
    const other = rapp.filter((x) => x !== p).map((x) => nameById.get(x)).filter(Boolean);
    const cn = cmteName[cm] ? `${cm} · ${cmteName[cm]}` : cm;
    items.get(p).role.push({ type: kind === "AD" ? "opinion" : "report", id, date: r.d || undefined, title: r.t, meta: shadow && other.length ? `${cm} · Rapporteur: ${other.join(", ")}` : cn, role: shadow ? "Shadow" : "Rapporteur", ref: `${cm}_${kind}(${(r.d || "").slice(0, 4) || NOW.getFullYear()})${num}`, ...(r.p ? { pdf: r.p } : {}) });
  }
}

/* Guard the speeches before anything is written. On 1 Dec 2026 the API answered without errors but returned
   2,207 speeches instead of 34,399, and the collapsed lists were published. Speeches only accumulate during a term, so:
   - an MEP whose fresh list is empty while the previous file had speeches keeps the previous ones;
   - if the fresh total still falls below 80% of the previous run, the whole stage counts as failed: every MEP keeps
     the previous speeches and the run fails, which opens the issue. */
const prevFiles = new Map();
for (const m of MEPS) prevFiles.set(String(m.id), await readJson(path.join(OUT, String(m.id) + ".json"), null));
const prevSpeeches = (id) => ((prevFiles.get(id) && prevFiles.get(id).items) || []).filter((x) => x.type === "speech").length;
if (okStage.speech) {
  let emptied = 0, fresh = 0, before = 0;
  for (const m of MEPS) {
    const id = String(m.id), p = prevSpeeches(id);
    before += p;
    if (speechFailed.has(id)) { fresh += p; continue; }
    if (items.get(id).speech.length === 0 && p > 0) { speechFailed.add(id); emptied++; fresh += p; continue; }
    fresh += items.get(id).speech.length;
  }
  if (emptied) log(`speeches: ${emptied} MEPs came back empty, previous speeches kept`);
  if (ids.size > 100 && before > 0 && fresh < before * 0.8) {
    okStage.speech = false;
    stageErr.speech = `speeches fell from ${before} to ${fresh}; previous speeches kept for every MEP`;
    log("speeches stage rejected:", stageErr.speech);
  }
}

/* write per-MEP files, keeping the previous items of a stage that failed */
let changed = 0, total = { speech: 0, question: 0, role: 0 };
const cmp = (a, b) => (a.date && b.date ? (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) : a.date ? -1 : b.date ? 1 : 0);
for (const m of MEPS) {
  const id = String(m.id), f = path.join(OUT, id + ".json");
  const prev = prevFiles.get(id), it = items.get(id);
  const keep = (stage, type) => (okStage[stage] && !(stage === "speech" && speechFailed.has(id)) ? it[stage] : ((prev && prev.items) || []).filter((x) => (stage === "role" ? x.type === "opinion" || x.type === "report" : x.type === type)));
  const all = [...keep("speech", "speech"), ...keep("question", "question"), ...keep("role")].sort(cmp);
  total.speech += all.filter((x) => x.type === "speech").length; total.question += all.filter((x) => x.type === "question").length; total.role += all.filter((x) => x.role && x.type !== "speech").length;
  if (prev && JSON.stringify(prev.items) === JSON.stringify(all)) continue;
  changed++;
  await writeJson(f, { id: Number(id), updated: NOW.toISOString(), source: "European Parliament Open Data Portal, CC BY 4.0", items: all });
}

/* ---------- clean the extracted PDF text (applied when the files are written, so the cache keeps the raw text) ---------- */
const DATE_MARK = /\((\d{1,2} [A-Z][a-z]+ \d{4})\)/g;
const isJunk = (p) => {
  const t = p.replace(/\|\(⸱?\d+\|\)∙?/g, "").trim();
  if (!t || /^[\d\s.|()⸱∙-]+$/.test(t) || /^https?:\/\//.test(t)) return true; /* footnote references */
  const w = t.split(/\s+/); return w.length && w.filter((x) => /^https?:\/\//.test(x)).length / w.length > 0.5;
};
/* a numbered point such as "2." arrives as its own line; join it to the next paragraph */
function joinNumbers(ps) { const o = []; for (let i = 0; i < ps.length; i++) { if (/^\d{1,2}\.$/.test(ps[i]) && ps[i + 1]) { o.push(ps[i] + " " + ps[i + 1]); i++; } else o.push(ps[i]); } return o; }
/* the file is one long block of text: break it into readable paragraphs of a few sentences */
function breakUp(ps) {
  const o = [];
  for (const p of ps) {
    if (p.length <= 520) { o.push(p); continue; }
    const sents = p.match(/[^.!?]+(?:[.!?]+["”')\]]*|$)\s*/g) || [p]; let cur = "";
    for (const x of sents) { if (cur && (cur + x).length > 420) { o.push(cur.trim()); cur = ""; } cur += x; }
    if (cur.trim()) o.push(cur.trim());
  }
  return o;
}
const stripTitle = (txt, title) => { const t = String(title || "").trim(); return t && txt.toLowerCase().startsWith(t.toLowerCase()) ? txt.slice(t.length).trim() : txt; };
/* the answer PDF repeats the question under "(English version) to the Commission Name (Group) (date) Subject: Title ..." and the answer follows the second date */
function splitAnswerPdf(ps) {
  const all = ps.join("\n"); const marks = [...all.matchAll(DATE_MARK)];
  if (marks.length >= 2) {
    const q0 = all.indexOf(marks[0][0]) + marks[0][0].length, a0 = marks[1].index;
    let q = all.slice(q0, a0).replace(/^\s*Subject:\s*/i, "").trim();
    return { question: q, answer: all.slice(a0 + marks[1][0].length).trim() };
  }
  return { question: "", answer: all.replace(/^\(English version\)[^\n]*?Subject:[^\n]*?\n/i, "").trim() };
}
function cleanQuestion(r) {
  let ps = (r.qt || []).filter((p) => !/^(to the |to )?(Commission|Council|High Representative)?.*\bSubject:\s*$/i.test(p) && !/^Subject:?$/i.test(p) && !isJunk(p));
  if (!ps.length && r.at) { const q = stripTitle(splitAnswerPdf(r.at).question, r.t); if (q) ps = [q]; }
  return breakUp(joinNumbers(ps)).filter((p) => p.length > 1);
}
function cleanAnswer(r) {
  if (!r.at) return null;
  const a = splitAnswerPdf(r.at).answer.split(/\n+/).map((x) => x.trim()).filter((x) => x && !isJunk(x));
  return breakUp(joinNumbers(a));
}

/* text files for questions that have them */
let qfiles = 0;
for (const [id, r] of Object.entries(qCache)) {
  if (!r.qt && !r.at) continue;
  const f = path.join(OUT, "q", id + ".json");
  const cq = cleanQuestion(r), ca = cleanAnswer(r);
  const body = { id, ...(cq.length ? { question: cq } : {}), ...(ca && ca.length ? { answer: ca } : {}), ...(r.ab ? { answeredBy: r.ab } : {}) };
  const prev = await readJson(f, null);
  if (prev && JSON.stringify(prev) === JSON.stringify(body)) continue;
  await writeJson(f, body); qfiles++;
}

/* sanity checks: refuse to publish an empty or collapsed result */
const prevIndex = await readJson(path.join(OUT, "index.json"), null);
const problems = [];
if (ids.size > 100) {
  if (okStage.speech && total.speech === 0) problems.push("no speeches for any MEP");
  if (prevIndex && prevIndex.totals && okStage.speech && total.speech < prevIndex.totals.speech * 0.8) problems.push(`speeches fell from ${prevIndex.totals.speech} to ${total.speech}`);
}
Object.entries(okStage).forEach(([k, ok]) => { if (!ok && !SKIP.has(k)) problems.push(`${k} stage failed: ${stageErr[k]}`); });
await writeJson(path.join(OUT, "index.json"), { generated: changed || qfiles ? NOW.toISOString() : (prevIndex && prevIndex.generated) || NOW.toISOString(), meps: MEPS.length, totals: total, source: "European Parliament Open Data Portal, CC BY 4.0" });

/* register in the manifest */
if (!DRY && !process.env.ONLY) {
  const mp = path.join(ROOT, "v1", "manifest.json"), man = await readJson(mp, null);
  if (man) {
    const buf = await fs.readFile(path.join(OUT, "index.json"));
    man.files.activity = { path: "activity/index.json", description: "MEP activity: speeches, written questions, rapporteur and shadow roles (one file per MEP in activity/)", bytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
    if (changed || qfiles) man.generated = NOW.toISOString();
    await fs.writeFile(mp, JSON.stringify(man, null, 1) + "\n");
  }
}
await fs.rm(tmp, { recursive: true, force: true });
if (skippedPages.length) log(`listing pages skipped (picked up next run): ${skippedPages.length}`, JSON.stringify(skippedPages));
log(`done in ${Math.round((Date.now() - t0) / 1000)}s · api calls ${stats.calls}, retries ${stats.retries}, failed ${stats.failed} · MEP files changed ${changed}, question texts ${qfiles} · totals ${JSON.stringify(total)}`);
if (problems.length) { console.error("PROBLEMS:\n- " + problems.join("\n- ")); process.exitCode = 1; }
