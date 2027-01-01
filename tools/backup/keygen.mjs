/* Makes the key pair for nodo's outside backup. Run once, on Gianmaria's Mac. Never overwrites a key.
   Private key: ~/nodo-keys/nodo-backup-private.asc (only his user can read it). Public key: beside it, safe to share. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as openpgp from "openpgp";

const dir = path.join(os.homedir(), "nodo-keys"), priv = path.join(dir, "nodo-backup-private.asc"), pub = path.join(dir, "nodo-backup-public.asc");
if (fs.existsSync(priv)) { console.error("A backup key exists already; nothing written."); process.exit(1); }
const k = await openpgp.generateKey({ type: "rsa", rsaBits: 4096, userIDs: [{ name: "nodo backup", email: "hello@getnodo.eu" }], format: "armored" });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(priv, k.privateKey, { mode: 0o600, flag: "wx" });
fs.writeFileSync(pub, k.publicKey, { mode: 0o644 });
console.log(k.publicKey);
