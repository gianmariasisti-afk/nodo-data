/* Opens one encrypted backup of nodo. Run on the Mac that holds the key.
     node restore.mjs <file.asc>                 counts only: shows that the backup opens and what it holds
     node restore.mjs <file.asc> --out <folder>  also writes one JSON file per table (personal data: delete the folder afterwards)
   Getting a file: Cloudflare dashboard > Storage & databases > D1 > nodo-backups > table copies, column body (README, "Backup outside Supabase"). */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as openpgp from "openpgp";

const [file, flag, out] = process.argv.slice(2);
if (!file) { console.error("usage: node restore.mjs <file.asc> [--out <folder>]"); process.exit(2); }
const key = await openpgp.readPrivateKey({ armoredKey: fs.readFileSync(path.join(os.homedir(), "nodo-keys", "nodo-backup-private.asc"), "utf8") });
const message = await openpgp.readMessage({ armoredMessage: fs.readFileSync(file, "utf8") });
const { data } = await openpgp.decrypt({ message, decryptionKeys: key });
const b = JSON.parse(data), bad = [];
console.log(`Backup of ${b.taken_on}`);
for (const [t, x] of Object.entries(b.tables)) { if (x.rows.length !== x.n) bad.push(t); console.log(`  ${t}: ${x.rows.length} records`); }
console.log(`  database structure: ${b.migrations.length} steps`);
if (bad.length) { console.error("Count differs in: " + bad.join(", ")); process.exit(1); }
if (flag === "--out" && out) {
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  for (const [t, x] of Object.entries(b.tables)) fs.writeFileSync(path.join(out, t + ".json"), JSON.stringify(x.rows, null, 1), { mode: 0o600 });
  fs.writeFileSync(path.join(out, "migrations.json"), JSON.stringify(b.migrations, null, 1), { mode: 0o600 });
  console.log("Written to " + out);
}
console.log("OK");
