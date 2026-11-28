/* nodo simulator tour (test copy only, never shipped). Logs "TOUR:<n>:<label>" when a screen is ready for a
   screenshot and "CHECK:<name>:<value>" for facts. The host script takes a simctl screenshot on each TOUR line. */
(function () {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (s) => console.log(s);
  const byText = (t, sel = "button, a, [role=button], li, label, span, h2, h3, b") =>
    [...document.querySelectorAll(sel)].find((el) => el.offsetParent !== null && (el.textContent || "").trim().includes(t));
  const click = async (el, ms = 900) => { if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); await wait(ms); return true; };
  /* The value is set without focus: a focused field brings up the keyboard in the Simulator and hides the screen. */
  const fill = (el, v) => { if (!el) return; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
  let n = 0;
  const shot = async (label) => { n++; log(`TOUR:${String(n).padStart(2, "0")}:${label}`); await wait(1800); };
  const check = (k, v) => log(`CHECK:${k}:${typeof v === "string" ? v.replace(/\s+/g, " ").slice(0, 300) : JSON.stringify(v)}`);
  const wide = () => check("no-sideways-" + n, document.documentElement.scrollWidth <= innerWidth + 1);
  const search = async (q, pick) => {
    const hq = document.getElementById("hq");
    if (!hq) { check("search-missing", q); return false; }
    window.scrollTo(0, 0); fill(hq, q); await wait(1200);
    const hit = byText(pick, "a, button, li, [role=option], [data-open], [data-file], [data-mep]");
    check("search-" + q, !!hit);
    return click(hit, 2200);
  };

  /* Share sheet stand-in: logs what would be shared; the real call needs a finger tap. */
  const realShare = navigator.share ? navigator.share.bind(navigator) : null;
  check("share-api", { share: !!navigator.share, canShare: !!navigator.canShare });
  try { check("canShare-pdf", !!(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array([37, 80, 68, 70])], "t.pdf", { type: "application/pdf" })] }))); } catch (e) { check("canShare-pdf", "error " + e.name); }
  navigator.share = async (d) => {
    const f = d && d.files && d.files[0];
    if (f) { const b = new Uint8Array(await f.arrayBuffer()); const txt = new TextDecoder("latin1").decode(b); check("shared-file", { name: f.name, type: f.type, bytes: b.length, pages: (txt.match(/\/Type\s*\/Page[^s]/g) || []).length }); }
    if (realShare) { try { await realShare(d); check("real-share", "opened"); } catch (e) { check("real-share", e.name); throw e; } }
  };

  async function run() {
    await wait(3500);
    check("dark", matchMedia("(prefers-color-scheme: dark)").matches);
    await shot("signin");
    await click(byText("Continue with Google"));
    fill(document.querySelector("input[placeholder='First and last name']"), "Test User");
    fill(document.querySelector("input[type=email]"), "test@example.eu");
    await click([...document.querySelectorAll("button")].find((b) => b.offsetParent && /^Continue/.test(b.textContent.trim())), 1500);
    check("signed-in", !document.querySelector("input[type=email]") || !document.querySelector("input[type=email]").offsetParent);
    await click(byText("Open Today"), 1800);
    await click(byText("Skip tour"), 900);
    await shot("today-top"); wide();
    const n7 = byText("Next 7 days", "h2, h3, b, span");
    if (n7) { n7.scrollIntoView({ block: "start" }); await wait(600); }
    check("today-next7", (n7 && n7.closest("section") ? n7.closest("section").textContent : "missing"));
    await shot("today-next7");

    if (await search("grids", "Grids")) {
      check("file-next", (document.querySelector(".fp-next") || {}).textContent || "missing");
      await shot("file-grids"); wide();
      const nx = document.querySelector(".fp-next"); if (nx) { nx.scrollIntoView({ block: "center" }); await wait(500); await shot("file-next-card"); }
      await click(document.querySelector("[data-xpmore]"), 700); await shot("file-menu");
      await click(document.querySelector("[data-bropen]"), 900); await shot("brief-sheet");
      const go = document.querySelector("[data-brgo]"); check("brief-go", !!go);
      await click(go, 6000); check("brief-button-after-tap", (document.getElementById("brGoT") || {}).textContent || "sheet closed");
      await shot("after-brief");
      await click(document.querySelector("[data-brgo]"), 1500); check("brief-second-tap", (document.getElementById("brGoT") || {}).textContent || "sheet closed");
      document.querySelector("[data-sheet-close]") && document.querySelector("[data-sheet-close]").click(); await wait(600);
      const add = byText("Add a person"); check("add-person-entry", !!add);
      if (await click(add, 900)) { await shot("add-person-sheet"); await wait(2500); await shot("add-person-settled");
        const inp = document.querySelector("#sheet input"); if (inp) { const r = inp.getBoundingClientRect(); check("add-person-field", { top: Math.round(r.top), bottom: Math.round(r.bottom), vv: Math.round(visualViewport.height), ih: innerHeight }); } document.querySelector("[data-sheet-close]") && document.querySelector("[data-sheet-close]").click(); await wait(500); }
    }
    if (await search("mff", "MFF")) {
      await click(document.querySelector("[data-xpmore]"), 700); await click(document.querySelector("[data-bropen]"), 900);
      await click(document.querySelector("[data-brgo]"), 8000); check("mff-brief", "done");
      document.querySelector("[data-sheet-close]") && document.querySelector("[data-sheet-close]").click(); await wait(500);
    }
    if (await search("metsola", "Metsola")) {
      const call = document.querySelector(".mo-call"), team = document.querySelector(".mo-names");
      check("mep-office", { call: call ? call.getAttribute("href") : "missing", team: team ? team.children.length : 0 });
      await shot("mep-top"); wide();
      if (call) { call.scrollIntoView({ block: "center" }); await wait(500); }
      await shot("mep-office");
    }
    if (await click(document.getElementById("nxOpen"), 900)) {
      const ad = document.querySelector(".ad-entry"); check("admin-row-hidden", !ad || ad.hidden);
      await shot("menu");
      await click(document.querySelector('#nxMenu [data-nx="co"]'), 2000);
    } else check("menu-button", "not found");
    check("council-view", !!document.querySelector("#coDock") && !document.getElementById("coq"));
    await shot("council"); wide();
    const qmv = document.querySelector("#coDock button"); check("qmv-button", !!qmv);
    if (await click(qmv, 1200)) { await shot("qmv"); document.querySelector("[data-sheet-close]") && document.querySelector("[data-sheet-close]").click(); await wait(500); }
    log("TOUR:END");
  }
  if (document.readyState === "complete") run(); else addEventListener("load", run);
})();
