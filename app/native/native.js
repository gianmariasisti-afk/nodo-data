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

  /* The provider sends people back to eu.getnodo.app://auth with a code (PKCE) or tokens in the fragment (implicit). */
  App.addListener("appUrlOpen", async ({ url }) => {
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

  /* Push notifications (16 Nov 2026): NodoPushPlugin in SceneDelegate.swift on iOS; on Android (3 Dec 2026) the
     Capacitor push plugin with Firebase Cloud Messaging, wrapped to the same five calls.
     status() → "prompt" | "granted" | "denied"; request() shows the system prompt and returns the new status;
     register() → { token, env } from Apple or Google; onTap(fn) receives { kind, files } when a notification is
     opened, including the one that started the app. */
  const PushPlugin = platform === "ios" ? Cap.registerPlugin("NodoPush") : null;
  const push = platform === "android" ? androidPush() : PushPlugin && {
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

  /* ---------- Android (3 Dec 2026) ---------- */
  function androidPush() {
    const PN = Cap.registerPlugin("PushNotifications");
    const Settings = Cap.registerPlugin("NodoSettings");
    const map = (r) => (r && r.receive === "granted" ? "granted" : r && r.receive === "denied" ? "denied" : "prompt");
    /* One channel for everything nodo sends: people can switch it off in Android Settings without losing the app. */
    PN.createChannel({ id: "files", name: "Your files", description: "File moves, the daily roundup and your week ahead", importance: 3, visibility: 0 }).catch(() => {});
    let waiting = [];
    PN.addListener("registration", ({ value }) => { const w = waiting; waiting = []; w.forEach((x) => x.ok({ token: value, env: "production" })); });
    PN.addListener("registrationError", (e) => { const w = waiting; waiting = []; w.forEach((x) => x.no(new Error((e && e.error) || "Google refused the registration"))); });
    /* FCM data values are strings: push-send puts the file ids in "files" as JSON. */
    const tapData = (n) => {
      const d = (n && n.data) || {}; let files = [];
      try { files = Array.isArray(d.files) ? d.files : JSON.parse(d.files || "[]"); } catch { files = []; }
      return { kind: d.kind || "", files };
    };
    return {
      async status() { try { return map(await PN.checkPermissions()); } catch { return "unknown"; } },
      async request() { return map(await PN.requestPermissions()); },
      register() {
        return Promise.race([
          new Promise((ok, no) => { waiting.push({ ok, no }); PN.register().catch(no); }),
          new Promise((_, no) => setTimeout(() => no(new Error("No answer from Google")), 15000)),
        ]);
      },
      openSettings() { return Settings.openNotifications(); },
      onTap(fn) { PN.addListener("pushNotificationActionPerformed", (a) => { try { fn(tapData(a && a.notification)); } catch (e) { console.error(e); } }); },
    };
  }

  if (platform === "android") {
    const Share = Cap.registerPlugin("Share");
    const Filesystem = Cap.registerPlugin("Filesystem");
    const toB64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
    const safeName = (n) => String(n || "nodo").replace(/[\\/:*?"<>|]+/g, " ").trim() || "nodo";
    /* Android's WebView has no Web Share. nodo's exports (Excel, CSV, the one-page brief, "Download my data") and
       its share buttons call navigator.share: the file goes to the app's cache and the Android share sheet opens. */
    async function shareFiles(files, title) {
      const uris = [];
      for (const f of files) {
        const { uri } = await Filesystem.writeFile({ path: "share/" + safeName(f.name), data: await toB64(f), directory: "CACHE", recursive: true });
        uris.push(uri);
      }
      await Share.share({ title: title || files[0].name, files: uris, dialogTitle: "Share" });
    }
    const cancelled = (e) => /cancel/i.test(String((e && (e.message || e.code)) || ""));
    navigator.canShare = (d) => !!d && (!!(d.files && d.files.length) || !!d.text || !!d.url || !!d.title);
    navigator.share = async (d) => {
      try {
        if (d && d.files && d.files.length) return await shareFiles(d.files, d.title);
        await Share.share({ title: d && d.title, text: d && d.text, url: d && d.url, dialogTitle: "Share" });
      } catch (e) {
        if (cancelled(e)) throw new DOMException("Share cancelled", "AbortError");
        throw e;
      }
    };
    /* A web download (<a download href="blob:…">) does nothing in the WebView: share the file instead. */
    document.addEventListener("click", async (e) => {
      const a = e.target && e.target.closest ? e.target.closest("a[download][href^='blob:']") : null;
      if (!a) return;
      e.preventDefault();
      try { const blob = await (await fetch(a.href)).blob(); await shareFiles([new File([blob], a.getAttribute("download") || "nodo", { type: blob.type })]); }
      catch (err) { if (!cancelled(err)) console.warn("nodo: download", err); }
    }, true);

    /* The system Back button and gesture: close the menu first, then step back through nodo's screens (each screen is
       a history entry), and on the first screen leave nodo the Android way, to the background. */
    App.addListener("backButton", ({ canGoBack }) => {
      const menu = document.getElementById("nxMenu");
      if (menu && !menu.hidden) { menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return; }
      const sheet = document.getElementById("sheet");
      if (sheet && !sheet.hidden) { const c = sheet.querySelector("[data-sheet-close]"); if (c) { c.click(); return; } }
      if (canGoBack) { history.back(); return; }
      /* Fallback: if the app is still in front a moment later (seen on the Android 15 emulator), close it as Android
         did before version 12. The session stays: the next start opens signed in. */
      App.minimizeApp().catch(() => {});
      setTimeout(() => { if (document.visibilityState === "visible") App.exitApp(); }, 600);
    });
  }

  window.nodoNative = {
    platform,
    webUrl: WEB_URL,
    beforeDelete,
    push,
    async oauth(provider, client) {
      if (provider === "apple" && platform === "ios") return apple(client);
      return browserFlow(provider, client);
    },
  };
})();
