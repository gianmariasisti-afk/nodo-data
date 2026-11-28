/* Summary freshness (28 Nov 2026). A file's summary (`lede`, `status`) is stale when something about the file is newer
   than the day it was last checked (`ledeChecked`):
   - a step in `next` whose date has passed (the summary may still describe it as ahead),
   - a milestone or procedural event in the update stream dated after the check,
   - a Latest developments item, published or still waiting for its second look, dated after the check,
   - no check for 7 days on a moving file (trilogue, Council negotiating box, or a step in the next 14 days), 10 days otherwise.
   Found after the Industrial Accelerator Act brief of 28 Nov still described the third Council compromise five days after
   the fourth was tabled. The reference refresh rewrites the summaries this flags; the status check shows them.
   Usage: node scripts/freshness.mjs [today YYYY-MM-DD] [--strict]   prints JSON; --strict exits 1 when any file is stale. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (rel, fallback) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8")); } catch { return fallback; } };
const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export function staleSummaries({ files, updates, press, pending, today }) {
  const out = [];
  const evs = (updates && updates.events) || [];
  const pub = (press && press.files) || {};
  const wait = (pending || []).map((p) => p.item || p).filter(Boolean);
  for (const f of files || []) {
    const seen = f.ledeChecked || f.checked;
    if (!seen) { out.push({ id: f.id, short: f.short, ledeChecked: null, reasons: ["never checked"] }); continue; }
    const reasons = [];
    const passed = (f.next || []).filter((n) => n.date && n.date < today);
    if (passed.length) reasons.push(`${passed.length} step${passed.length > 1 ? "s" : ""} in next now past (${passed.map((n) => n.date).join(", ")})`);
    const ev = evs.filter((e) => e.fileId === f.id && (e.kind === "milestone" || e.kind === "procedural") && e.date && e.date > seen && e.date <= today);
    if (ev.length) reasons.push(`${ev.length} event${ev.length > 1 ? "s" : ""} after the check (newest ${ev.map((e) => e.date).sort().pop()}: ${ev.sort((a, b) => a.date.localeCompare(b.date)).pop().title})`);
    const pr = [...(pub[f.id] || []), ...wait.filter((x) => x.file === f.id)].filter((x) => x.date && x.date > seen && x.date <= today);
    if (pr.length) reasons.push(`${pr.length} news item${pr.length > 1 ? "s" : ""} after the check (newest ${pr.map((x) => x.date).sort().pop()}, ${pr.sort((a, b) => a.date.localeCompare(b.date)).pop().source})`);
    const moving = f.stage === "trilogue" || f.stage === "council-negotiating-box" || (f.next || []).some((n) => n.date && n.date >= today && n.date <= addDays(today, 14));
    const limit = moving ? 7 : 10, age = days(seen, today);
    if (age > limit) reasons.push(`summary checked ${age} days ago (limit ${limit}${moving ? ", moving file" : ""})`);
    if (reasons.length) out.push({ id: f.id, short: f.short, ledeChecked: seen, moving, reasons });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), strict = args.includes("--strict");
  const today = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  const files = (readJson("v1/files.json", {}).files) || [];
  const stale = staleSummaries({ files, updates: readJson("v1/updates/updates.json", {}), press: readJson("v1/press.json", {}), pending: readJson("data-cache/press/pending.json", []), today });
  console.log(JSON.stringify({ today, files: files.length, stale }, null, 1));
  if (strict && stale.length) process.exit(1);
}
