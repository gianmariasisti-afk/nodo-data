/* nodo native bridge. Loaded only in the iOS/Android app (app/scripts/build-www.mjs adds it after config.js);
   the web app never loads it. index.html calls window.nodoNative when it exists:
   - oauth(provider, client): Apple uses the native Sign in with Apple sheet and Supabase signInWithIdToken;
     other providers open in the system browser and come back through the eu.getnodo.app://auth link.
   - webUrl: where email links (magic link, confirm, reset) send people. The app cannot receive https links yet,
     so they land on the web app; people can also type the code from the email in the app. */
(function () {
  "use strict";
  const Cap = window.Capacitor;
  if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform()) return;
  if (typeof Cap.registerPlugin !== "function") { console.error("nodo: capacitor.js is not loaded; native sign-in is off"); return; }

  const CALLBACK = "eu.getnodo.app://auth";
  const WEB_URL = "https://gianmariasisti-afk.github.io/nodo-data/";
  const platform = Cap.getPlatform();

  const App = Cap.registerPlugin("App");
  const Browser = Cap.registerPlugin("Browser");
  const AppleSignIn = Cap.registerPlugin("NodoAppleSignIn");

  /* Sign in with Apple is offered on iOS, first in the list (App Store guideline 4.8). */
  const cfg = window.NODO_CONFIG || {};
  if (platform === "ios") cfg.providers = ["apple", ...(cfg.providers || []).filter((p) => p !== "apple")];

  const randomNonce = () => {
    const b = new Uint8Array(32); crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  };

  async function apple(client) {
    const nonce = randomNonce();
    /* The plugin sends the SHA-256 of the nonce to Apple; Supabase checks the raw nonce against the token. */
    let res;
    try { res = await AppleSignIn.authorize({ nonce }); }
    catch (e) { if (e && e.code === "CANCELED") return; throw e; }
    const { error } = await client.auth.signInWithIdToken({ provider: "apple", token: res.identityToken, nonce });
    if (error) throw error;
    /* Apple sends the name only the first time someone signs in to nodo. Keep it on the account. */
    const full = [res.givenName, res.familyName].filter(Boolean).join(" ").trim();
    if (full) { try { await client.auth.updateUser({ data: { full_name: full, name: full } }); } catch { /* the name can be set in the profile */ } }
  }

  let pending = null;
  async function browserFlow(provider, client) {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: provider === "linkedin" ? "linkedin_oidc" : provider,
      options: { redirectTo: CALLBACK, skipBrowserRedirect: true },
    });
    if (error) throw error;
    pending = client;
    await Browser.open({ url: data.url, presentationStyle: "popover" });
  }

  /* Home Screen widget (21 Dec 2026), iOS only: NodoWidgetPlugin in SceneDelegate.swift.
     The followed files' ids go to the widget at start, after taps and when the app leaves the screen; the plugin
     ignores a list that has not changed. A tap on the widget comes back as eu.getnodo.app://file/<id> or
     eu.getnodo.app://calendar and waits here until index.html listens (onWidgetTap). */
  const WidgetPlugin = platform === "ios" ? Cap.registerPlugin("NodoWidget") : null;
  if (WidgetPlugin) {
    let sent = null;
    const send = () => {
      let raw = "[]"; try { raw = localStorage.getItem("nodo.follow") || "[]"; } catch { return; }
      if (raw === sent) return;
      let files; try { files = JSON.parse(raw); } catch { return; }
      if (!Array.isArray(files)) return;
      sent = raw;
      WidgetPlugin.setFollow({ files: files.map(String) }).catch((e) => { sent = null; console.warn("nodo: widget not updated", e); });
    };
    send();
    let t = 0;
    document.addEventListener("click", () => { clearTimeout(t); t = setTimeout(send, 600); }, true);
    document.addEventListener("visibilitychange", send);
  }
  let widgetTap = null, widgetFn = null;
  function widgetLink(url) {
    const m = /^eu\.getnodo\.app:\/\/(?:file\/([\w%.~-]+)|calendar)\/?$/.exec(url || "");
    if (!m) return false;
    let files = []; try { if (m[1]) files = [decodeURIComponent(m[1])]; } catch { /* the calendar */ }
    const d = { kind: "widget", files };
    if (widgetFn) widgetFn(d); else widgetTap = d;
    return true;
  }

  /* The provider sends people back to eu.getnodo.app://auth with a code (PKCE) or tokens in the fragment (implicit). */
  App.addListener("appUrlOpen", async ({ url }) => {
    if (widgetLink(url)) return;
    if (!url || !url.startsWith(CALLBACK)) return;
    const client = pending; pending = null;
    try { await Browser.close(); } catch { /* already closed */ }
    if (!client) return;
    const u = new URL(url.replace(CALLBACK, "https://callback.invalid/auth"));
    const frag = new URLSearchParams(u.hash.slice(1));
    const code = u.searchParams.get("code");
    if (code) await client.auth.exchangeCodeForSession(code);
    else if (frag.get("access_token")) await client.auth.setSession({ access_token: frag.get("access_token"), refresh_token: frag.get("refresh_token") });
  });

  /* Account deletion: Apple requires apps with Sign in with Apple to revoke their Apple tokens when an account is
     deleted (guideline 5.1.1(v)). A fresh Apple sheet gives a one-time code; the apple-revoke function exchanges it
     at Apple and revokes the token. Cancelling the sheet cancels the deletion. A failure at Apple does not block the
     deletion: people must always be able to leave. */
  async function beforeDelete(client) {
    if (platform !== "ios") return;
    let user = null;
    try { ({ data: { user } } = await client.auth.getUser()); } catch { /* checked below */ }
    if (!user || !(user.identities || []).some((i) => i.provider === "apple")) return;
    const res = await AppleSignIn.authorize({ nonce: randomNonce() }); /* throws CANCELED if the person closes the sheet */
    if (!res.authorizationCode) { console.warn("nodo: Apple returned no authorization code"); return; }
    try {
      const { data, error } = await client.functions.invoke("apple-revoke", { body: { code: res.authorizationCode } });
      if (error || !data || !data.revoked) console.warn("nodo: Apple token not revoked", error || data);
    } catch (e) { console.warn("nodo: Apple token not revoked", e); }
  }

  /* Push notifications (16 Nov 2026), iOS only for now: NodoPushPlugin in SceneDelegate.swift.
     status() → "prompt" | "granted" | "denied"; request() shows the iOS prompt and returns the new status;
     register() → { token, env } from Apple; onTap(fn) receives { kind, files } when a notification is opened,
     including the one that started the app. */
  const PushPlugin = platform === "ios" ? Cap.registerPlugin("NodoPush") : null;
  const push = PushPlugin && {
    async status() { try { return (await PushPlugin.status()).status; } catch { return "unknown"; } },
    async request() { return (await PushPlugin.request()).status; },
    register() {
      return Promise.race([PushPlugin.register(), new Promise((_, no) => setTimeout(() => no(new Error("No answer from Apple")), 15000))]);
    },
    openSettings() { return PushPlugin.openSettings(); },
    onTap(fn) { PushPlugin.addListener("tap", (d) => { try { fn(d || {}); } catch (e) { console.error(e); } }); },
  };

  /* Document links open in an in-app Safari sheet (18 Nov 2026), so people stay in nodo: speech verbatims,
     question and report PDFs and every other https link the app opens in a new tab. mailto: and tel: are left alone. */
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[target="_blank"][href]') : null;
    if (!a || e.defaultPrevented) return;
    let url;
    try { url = new URL(a.href, location.href); } catch { return; }
    if (url.protocol !== "https:" || url.origin === location.origin) return;
    e.preventDefault();
    Browser.open({ url: url.href, presentationStyle: "popover" }).catch(() => { window.open(url.href, "_blank"); });
  }, true);

  window.nodoNative = {
    platform,
    webUrl: WEB_URL,
    beforeDelete,
    push,
    onWidgetTap(fn) { widgetFn = fn; if (widgetTap) { const d = widgetTap; widgetTap = null; fn(d); } },
    async oauth(provider, client) {
      if (provider === "apple" && platform === "ios") return apple(client);
      return browserFlow(provider, client);
    },
  };
})();
