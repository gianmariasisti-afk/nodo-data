/* Data checks for status.json (read by the weekday check).
   Prints one JSON object:
   - freshness: when each data file was last built, from the file itself
   - files: per priority file, the last date in `next` and how many dates are still ahead
   - summaries: files whose lede/status is older than their newest step, event or news item (scripts/freshness.mjs)
   - manifest: entries in v1/manifest.json whose size or checksum no longer matches the file, or that are not entries at all
   Usage: node scripts/status-data.mjs [today YYYY-MM-DD] */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { readHeartbeats } from "./task-heartbeat.mjs";
import { staleSummaries } from "./freshness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V1 = path.join(ROOT, "v1");
const today = process.argv[2] || new Date().toISOString().slice(0, 10);
const read = (rel) => { try { return JSON.parse(fs.readFileSync(path.join(V1, rel), "utf8")); } catch { return null; } };
const day = (v) => (v ? String(v).slice(0, 10) : null);

const meps = read("meps.json"), council = read("council.json"), cal = read("calendar.json"), ec = read("commission.json");
const ag = read("agenda.json"), act = read("activity/index.json"), upd = read("updates/updates.json"), files = read("files.json");

/* The MEP directory is checked every weekday but only rewritten when something changes: its report holds the check date. */
let mepsReport = null; try { mepsReport = JSON.parse(fs.readFileSync(path.join(ROOT, "data-cache", "meps-report.json"), "utf8")); } catch { /* not yet */ }
/* Same for the Commission cabinets: commission.json keeps the date of the last change, its report the date of the last check. */
let ecReport = null; try { ecReport = JSON.parse(fs.readFileSync(path.join(ROOT, "data-cache", "commission-report.json"), "utf8")); } catch { /* not yet */ }
const freshness = {
  meps: day(meps && meps.generated),
  mepsChecked: day(mepsReport && mepsReport.checked),
  commission: day(ec && ec.fetched),
  commissionChecked: day((ecReport && ecReport.run) || (ec && ec.fetched)),
  council: day(council && council.fetched),
  /* The calendar is rebuilt rarely (a new year's PDF); `checked` holds the last check or reload, `fetched` the first build. */
  calendar: day(cal && (cal.checked || cal.fetched)),
  agendaChecked: day(ag && ag.checked),
  activity: day(act && act.generated),
  updates: day(upd && upd.generatedAt),
  filesAsOf: day(files && files.asOf),
};

const fileDates = ((files && files.files) || []).map((f) => {
  const dates = (f.next || []).map((n) => n.date).filter(Boolean).sort();
  const past = dates.filter((d) => d < today).length;
  const checkedDays = f.checked ? Math.round((Date.parse(today) - Date.parse(f.checked)) / 864e5) : null;
  return { id: f.id, short: f.short, checked: f.checked || null, checkedDays, lastNext: dates[dates.length - 1] || null, upcoming: dates.filter((d) => d >= today).length, past };
});

/* Checks without a data feed: Parliament calendar, the Presidency handover, hand-added permanent representatives */
const ageDays = (iso) => (iso ? Math.round((Date.parse(today) - Date.parse(String(iso).slice(0, 10))) / 864e5) : null);
const rot = (council && council.presidency && council.presidency.rotation) || [];
const ym = today.slice(0, 7), ci = rot.findIndex((r) => ym >= r[1] && ym <= r[2]), nxt = ci >= 0 ? rot[ci + 1] : null;
const prof = (cc) => ["current", "next"].some((k) => council && council.presidency && council.presidency[k] && council.presidency[k].country === cc);
let extra = {};
try { extra = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/council/permreps-extra.json"), "utf8")); } catch { extra = {}; }
const extraDates = Object.values(extra).flatMap((s) => Object.values(s).map((v) => v[1])).filter(Boolean).sort();
const reference = {
  calendar: { checked: (cal && (cal.checked || cal.fetched)) || null, checkedDays: ageDays(cal && (cal.checked || cal.fetched)), lastSession: (cal && cal.sessions && cal.sessions.length && cal.sessions[cal.sessions.length - 1].start) || null },
  presidency: { current: ci >= 0 ? rot[ci][0] : null, currentProfile: ci >= 0 ? prof(rot[ci][0]) : false, next: nxt ? nxt[0] : null, nextStarts: nxt ? nxt[1] + "-01" : null,
    daysToHandover: nxt ? Math.round((Date.parse(nxt[1] + "-01") - Date.parse(today)) / 864e5) : null, nextProfile: nxt ? prof(nxt[0]) : false,
    /* files whose council.presidency is not today's holder (scripts/presidency-sync.mjs corrects them each day) */
    filesBehind: ci >= 0 ? ((files && files.files) || []).filter((f) => f.council && f.council.presidency !== rot[ci][0]).length : null },
  permrepsExtra: { entries: extraDates.length, oldestCheck: extraDates[0] || null, oldestDays: ageDays(extraDates[0]) },
  /* Scheduled Claude tasks: last run, result and whether it is late (scripts/task-heartbeat.mjs). late null = no heartbeat yet. */
  tasks: readHeartbeats(today),
  /* College members whose team page the last Commission run could not read: their cabinet is not being checked. */
  commission: { unchecked: Object.entries((ecReport && ecReport.teams) || {}).filter(([, t]) => t.error || t.skipped).map(([k, t]) => ({ slug: k, why: t.error || t.skipped })) },
  /* Latest developments: files with an item in the app's window, and the newest item. */
  press: (() => { const pr = read("press.json"); const xs = Object.values((pr && pr.files) || {}); const dates = xs.flat().map((x) => x.date).sort();
    return { files: xs.filter((l) => l.length).length, of: ((files && files.files) || []).length, newest: dates[dates.length - 1] || null, newestDays: ageDays(dates[dates.length - 1]) }; })(),
};

/* Sources that closed or stopped answering (scripts/source-open.mjs). While one is closed its builds end green without new data. */
let sources = {}; try { sources = JSON.parse(fs.readFileSync(path.join(ROOT, "data-cache", "source-status.json"), "utf8")); } catch { /* none recorded */ }

/* Files whose summary (lede, status) is older than their newest step, event or news item (scripts/freshness.mjs). */
let pendingPress = []; try { pendingPress = JSON.parse(fs.readFileSync(path.join(ROOT, "data-cache", "press", "pending.json"), "utf8")); } catch { /* none */ }
const summaries = staleSummaries({ files: (files && files.files) || [], updates: upd, press: read("press.json"), pending: pendingPress, today });

const manifest = [];
const man = read("manifest.json");
if (!man || !man.files) manifest.push({ entry: "*", problem: "manifest.json missing or has no files map" });
else for (const [k, e] of Object.entries(man.files)) {
  if (!e || typeof e !== "object" || !e.path) { manifest.push({ entry: k, problem: "not a file entry" }); continue; }
  let buf;
  try { buf = fs.readFileSync(path.join(V1, e.path)); } catch { manifest.push({ entry: k, problem: `file ${e.path} missing` }); continue; }
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  if (buf.length !== e.bytes || sha !== e.sha256) manifest.push({ entry: k, problem: `size or checksum differs (manifest ${e.bytes} bytes, file ${buf.length} bytes)` });
}

/* What the autonomy policy applied without review in the last 7 days (data-cache/autonomy-log.json). */
let autonomy = [];
try {
  const since = new Date(Date.parse(today) - 7 * 864e5).toISOString();
  autonomy = JSON.parse(fs.readFileSync(path.join(ROOT, "data-cache", "autonomy-log.json"), "utf8"))
    .filter((e) => e.at >= since)
    .map((e) => ({ at: day(e.at), source: e.source, changes: (e.changes || []).map((c) => `${c.type}: ${c.name || c.slug}${c.commissioner ? " (" + c.commissioner + ")" : ""}`) }));
} catch { /* nothing applied yet */ }

console.log(JSON.stringify({ today, freshness, files: fileDates, reference, sources, summaries, manifest, autonomy }));
