/* Is Parliament's open data portal answering? (1 Jan 2027)
   The portal closes over the holidays ("Planned holiday closure", 503 on every page from 28 December 2026). Until then the
   activity build kept asking for four hours, the file stream ran into its time limit and three failure issues opened for
   something nobody at nodo can fix. Every build that reads the portal now asks here first.
   Prints and writes to $GITHUB_OUTPUT: state=open | closed | down
     open    the portal answers: build
     closed  it says so itself (a closure or maintenance notice): skip the build, no failure, keep the data as it is
     down    three tries over a minute failed with no notice: exit 1, so the failure issue opens with this reason
   A change of state is written to data-cache/source-status.json (read by status.json), with the day it began.
   Usage: node scripts/source-open.mjs [--soft]   --soft: exit 0 also when down (the file stream still has Council dates to do) */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "data-cache", "source-status.json");
const URL_ = (process.env.EP_API || "https://data.europarl.europa.eu/api/v2") + "/meps/show-current?format=application%2Fld%2Bjson&offset=0&limit=1";
const NOTICE = /planned[^.<]{0,40}(closure|maintenance|interruption)|holiday closure|(closed|unavailable) (for|during|due to)[^.<]{0,40}(holiday|maintenance)|scheduled maintenance/i;

/* One answer -> open | closed | retry */
export function verdict(status, body) {
  if (status >= 200 && status < 300) return { state: "open", why: "" };
  const m = NOTICE.exec(String(body || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
  if (m) return { state: "closed", why: m[0].trim().slice(0, 120) };
  return { state: "retry", why: status ? `HTTP ${status}` : "no answer" };
}

export async function probe({ fetchImpl = fetch, waits = [0, 15000, 45000] } = {}) {
  let v;
  for (const w of waits) {
    if (w) await new Promise((r) => setTimeout(r, w));
    try {
      const r = await fetchImpl(URL_, { headers: { "User-Agent": "nodo-data (github.com/gianmariasisti-afk/nodo-data)", Accept: "application/ld+json" }, signal: AbortSignal.timeout(30000) });
      v = verdict(r.status, await r.text());
    } catch (e) { v = { state: "retry", why: String(e.message || e).slice(0, 120) }; }
    if (v.state !== "retry") return v;
  }
  return { state: "down", why: v.why };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const v = await probe(), today = new Date().toISOString().slice(0, 10);
  let doc = {}; try { doc = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { /* first run */ }
  const old = doc.ep || {};
  if (old.state !== v.state) {
    fs.writeFileSync(FILE, JSON.stringify({ ...doc, ep: { name: "European Parliament open data portal", state: v.state, since: today, why: v.why } }, null, 1) + "\n");
  }
  console.log(`Parliament's open data portal: ${v.state}${v.why ? ` (${v.why})` : ""}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `state=${v.state}\n`);
  if (v.state === "closed") console.log(`::notice::The portal is closed (${v.why}). Nothing was built; the published data stays.`);
  process.exit(v.state === "down" && !process.argv.includes("--soft") ? 1 : 0);
}
