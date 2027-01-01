/* nodo-backup: takes the encrypted nightly backup from Supabase and keeps it in D1 (EU jurisdiction). It cannot read it:
   the file is encrypted in the database with a public key whose private half is only on Gianmaria's Mac.
   POST /  Authorization: Bearer <token>  body: PGP message (armored)   headers X-Taken-On, X-Sha256
   Only adding is possible from outside: no reading, changing or deleting. Copies older than 14 days go when a new one
   arrives, so the last ones stay if Supabase goes silent. TOKEN_SHA256 is the hash of the token; the token itself is only
   in Supabase's vault. */
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

export default {
  async fetch(req, env) {
    if (req.method !== "POST") return json({ error: "not found" }, 404);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!token || !same(await sha(token), env.TOKEN_SHA256)) return json({ error: "not found" }, 404);
    const body = await req.text(), day = req.headers.get("X-Taken-On") || "", sum = req.headers.get("X-Sha256") || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ error: "bad date" }, 400);
    if (!body.startsWith("-----BEGIN PGP MESSAGE-----") || body.length < 1000) return json({ error: "not an encrypted backup" }, 400);
    if (body.length > 1900000) return json({ error: "too large for one row" }, 413);
    if ((await sha(body)) !== sum) return json({ error: "checksum differs" }, 400);
    await env.DB.prepare("insert into copies (taken_on, sha256, bytes, body) values (?1, ?2, ?3, ?4)").bind(day, sum, body.length, body).run();
    await env.DB.prepare("delete from copies where taken_on < date('now', '-14 days')").run();
    const { results } = await env.DB.prepare("select count(*) as copies, min(taken_on) as oldest, max(taken_on) as newest from copies").all();
    return json({ ok: true, sha256: sum, ...results[0] });
  },
};
