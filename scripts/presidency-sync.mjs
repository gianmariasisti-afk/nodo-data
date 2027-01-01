/* The Council Presidency hands over on 1 January and 1 July. Until 1 Jan 2027 no job owned that change: on the first day of
   the Lithuanian Presidency every file still said IE. This script, run by the daily file stream, reads the rotation in
   v1/council.json and sets
     - council.presidency on every file of v1/files.json,
     - presidency.current in v1/council.json, from the profile prepared under presidency.next (then empty until the
       reference refresh adds the one after). Without a prepared profile the old one stays and status.json says so.
   Both manifest entries follow. Usage: node scripts/presidency-sync.mjs [YYYY-MM-DD] */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const V1 = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "v1");

export function holder(rotation, day) {
  const ym = day.slice(0, 7), r = (rotation || []).find((x) => ym >= x[1] && ym <= x[2]);
  return r ? r[0] : null;
}
/* Changes both documents in place; returns what changed. */
export function sync(council, files, day) {
  const P = (council && council.presidency) || {}, cc = holder(P.rotation, day), out = { country: cc, files: 0, profile: false };
  if (!cc) return out;
  for (const f of files.files || []) if (f.council && f.council.presidency !== cc) { f.council.presidency = cc; out.files++; }
  if (P.next && P.next.country === cc && (!P.current || P.current.country !== cc)) { P.current = P.next; delete P.next; out.profile = true; }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const day = process.argv[2] || new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  const rd = (n) => JSON.parse(fs.readFileSync(path.join(V1, n), "utf8"));
  const council = rd("council.json"), files = rd("files.json"), man = rd("manifest.json"), r = sync(council, files, day);
  const put = (n, body) => {
    fs.writeFileSync(path.join(V1, n), body);
    for (const e of Object.values(man.files)) if (e && e.path === n) { e.bytes = Buffer.byteLength(body); e.sha256 = crypto.createHash("sha256").update(body).digest("hex"); }
  };
  if (r.files) put("files.json", JSON.stringify(files, null, 1) + "\n");
  if (r.profile) put("council.json", JSON.stringify(council));
  if (r.files || r.profile) { man.generated = new Date().toISOString(); fs.writeFileSync(path.join(V1, "manifest.json"), JSON.stringify(man, null, 1) + "\n"); }
  console.log(`Presidency ${r.country || "unknown"}: ${r.files} files corrected, profile ${r.profile ? "moved to current" : "unchanged"}`);
}
