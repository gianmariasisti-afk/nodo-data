/* Keeps the data that points at MEPs in step when someone leaves Parliament.
   Compares v1/meps.json in the working tree with the committed one (HEAD). For every id that is gone:
   - records the person in v1/former-meps.json, so history (minutes, committee votes, press) still resolves;
   - removes them from the lists of who holds a role or an office today: files.json, auto-files.json, offices.json.
   minutes.json, committee-votes.json and press.json are never touched. An MEP who comes back leaves the former list.
   Then rewrites the manifest entries. Run it after meps.json is replaced and before validate-data.mjs.
   Usage: node scripts/reconcile-departures.mjs */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V1 = path.join(ROOT, "v1");
const LIMIT = 10; /* same as CONFIRM_LIMIT in build-meps.mjs: more than this at once is not a normal departure */
const read = (f, d) => { const p = path.join(V1, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : d; };

const now = read("meps.json").meps;
const was = JSON.parse(execFileSync("git", ["-C", ROOT, "show", "HEAD:v1/meps.json"], { encoding: "utf8", maxBuffer: 64 << 20 })).meps;
const nowIds = new Set(now.map((m) => String(m.id)));
const gone = was.filter((m) => !nowIds.has(String(m.id)));
if (gone.length > LIMIT) { console.error(`${gone.length} MEPs gone at once (limit ${LIMIT}): nothing reconciled, check by hand`); process.exit(1); }

const day = new Date().toISOString().slice(0, 10);
const former = read("former-meps.json", { source: "MEPs removed from meps.json when they left Parliament; kept so past minutes and votes still name them", meps: [] });
const before = JSON.stringify(former.meps);
former.meps = former.meps.filter((m) => !nowIds.has(String(m.id)));
for (const m of gone) if (!former.meps.some((x) => x.id === String(m.id)))
  former.meps.push({ id: String(m.id), name: m.name, given: m.given, family: m.family, country: m.country, group: m.group, party: m.party, removed: day });
const formerChanged = JSON.stringify(former.meps) !== before;
if (!gone.length && !formerChanged) { console.log("departures: none"); process.exit(0); }

const goneIds = new Set(gone.map((m) => String(m.id))), log = [], written = [];
const write = (key, file, text) => { fs.writeFileSync(path.join(V1, file), text); written.push([key, file]); };
for (const [key, file, dump] of [["files", "files.json", (d) => JSON.stringify(d, null, 1) + "\n"], ["auto", "auto-files.json", (d) => JSON.stringify(d) + "\n"]]) {
  const d = read(file, null); if (!d) continue;
  let n = 0;
  for (const f of d.files || []) {
    const out = (f.meps || []).filter((x) => goneIds.has(String(x.id)));
    if (!out.length) continue;
    f.meps = f.meps.filter((x) => !goneIds.has(String(x.id))); n += out.length;
    for (const x of out) log.push(`${file} ${f.id}: ${x.role} ${x.committee || ""} ${x.id} removed${x.role === "rapporteur" ? " (RAPPORTEUR: check the successor)" : ""}`);
  }
  if (n) write(key, file, dump(d));
}
const of = read("offices.json", null);
if (of) {
  const hit = [...goneIds].filter((id) => of.meps && id in of.meps);
  for (const id of hit) { delete of.meps[id]; log.push(`offices.json: ${id} removed`); }
  if (hit.length) write("offices", "offices.json", JSON.stringify(of));
}
if (formerChanged) write("former-meps", "former-meps.json", JSON.stringify(former, null, 1) + "\n");

const mp = path.join(V1, "manifest.json"), man = read("manifest.json");
for (const [key, file] of written) {
  const b = fs.readFileSync(path.join(V1, file));
  man.files[key] = { ...(man.files[key] || { path: file, description: "MEPs who left Parliament during the term, so past minutes and votes still name them" }), bytes: b.length, sha256: crypto.createHash("sha256").update(b).digest("hex") };
}
man.generated = new Date().toISOString();
fs.writeFileSync(mp, JSON.stringify(man, null, 1) + "\n");
console.log([`departures: ${gone.map((m) => `${m.name} (${m.id})`).join(", ") || "none"}`, ...log].join("\n"));
