import test from "node:test";
import assert from "node:assert/strict";
import { checkItem, idOf, canonicalUrl, carryPending } from "../../scripts/press-merge.mjs";
import { parseFeed, matchFiles } from "../../scripts/press-feeds.mjs";
import { resolve, checkPressSource, checkCitation, checkRegistry } from "../../scripts/sources.mjs";

const ctx = { fileIds: new Set(["iaa"]), mepIds: new Set(["97399"]) };
const ok = { file: "iaa", date: "2026-10-15", source: "Agence Europe", inst: "press", kind: "press", url: "https://agenceurope.eu/en/bulletin/article/13961/6/x", text: "More than 5,000 amendments were tabled to the joint draft report.", people: ["ep:97399"] };

test("a good item passes", () => assert.deepEqual(checkItem(ok, ctx), []));
test("quotes, unknown people and bad kinds are refused", () => {
  assert.ok(checkItem({ ...ok, text: 'He said "scrap it" in committee today, loudly.' }, ctx).some((p) => /quotes/.test(p)));
  assert.ok(checkItem({ ...ok, people: ["ep:1"] }, ctx).some((p) => /not an MEP/.test(p)));
  assert.ok(checkItem({ ...ok, kind: "blog" }, ctx).some((p) => /kind/.test(p)));
  assert.ok(checkItem({ ...ok, url: "http://example.org" }, ctx).some((p) => /https/.test(p)));
  assert.ok(checkItem({ ...ok, date: "2099-01-01" }, ctx).some((p) => /future/.test(p)));
});
test("ids are stable per file and url", () => assert.equal(idOf(ok), idOf({ ...ok, text: "changed" })));

test("RSS and Atom entries parse", () => {
  const rss = `<rss><channel><item><title><![CDATA[IAA: MEPs table 5,000 amendments]]></title><link>https://x.eu/a</link><pubDate>Thu, 15 Oct 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Gotink leads&lt;/p&gt;</description></item></channel></rss>`;
  const atom = `<feed><entry><title>Digital Omnibus mandate</title><link href="https://x.eu/b"/><updated>2026-10-21T09:00:00Z</updated><summary>Council</summary></entry></feed>`;
  assert.deepEqual(parseFeed(rss)[0], { title: "IAA: MEPs table 5,000 amendments", url: "https://x.eu/a", date: "2026-10-15", summary: "Gotink leads" });
  assert.equal(parseFeed(atom)[0].url, "https://x.eu/b");
});
test("matching respects case for acronyms and exclusions", () => {
  const packs = [{ id: "iaa", terms: ["IAA", "Industrial Accelerator Act"], exclude: ["IAA Mobility"], people: [{ key: "ep:97399", family: "Gotink" }] }];
  assert.deepEqual(matchFiles({ title: "IAA: Gotink tables amendments", summary: "" }, packs), [{ file: "iaa", people: ["ep:97399"] }]);
  assert.deepEqual(matchFiles({ title: "Shiaa wins", summary: "the iaa" }, packs), []);
  assert.deepEqual(matchFiles({ title: "IAA Mobility opens in Munich", summary: "" }, packs), []);
  assert.equal(matchFiles({ title: "the industrial accelerator act stalls", summary: "" }, packs).length, 1);
});

const reg = {
  media: [
    { id: "ae", name: "Agence Europe", tier: 1, domains: ["agenceurope.eu"], paywall: true },
    { id: "ml", name: "MediaLaws", tier: 3, domains: ["medialaws.eu"], paywall: false, files: ["dna"] }
  ],
  institutions: [{ id: "council", name: "Council of the EU", inst: "council", domains: ["consilium.europa.eu"] }, { id: "eu", name: "EU bodies", inst: null, domains: ["europa.eu"] }],
  analysis: [{ id: "mat", name: "Matheson", type: "law-firm", domains: ["matheson.com"] }],
  excluded: [{ domain: "ppc.land", why: "ad-tech site" }]
};
test("the source list resolves subdomains, longest match first", () => {
  assert.equal(resolve("https://www.agenceurope.eu/a", reg).entry.id, "ae");
  assert.equal(resolve("https://data.consilium.europa.eu/doc", reg).entry.id, "council");
  assert.equal(resolve("https://ppc.land/x", reg).excluded, "ad-tech site");
  assert.equal(resolve("https://notagenceurope.eu/a", reg), null);
});
test("press items must come from the source list", () => {
  const item = { ...ok, file: "iaa" };
  assert.deepEqual(checkPressSource(item, "iaa", reg), []);
  assert.ok(checkPressSource({ ...item, url: "https://ppc.land/a", source: "PPC Land" }, "iaa", reg).some((p) => /excluded/.test(p)));
  assert.ok(checkPressSource({ ...item, url: "https://example.org/a" }, "iaa", reg).some((p) => /not on nodo's source list/.test(p)));
  assert.ok(checkPressSource({ ...item, url: "https://matheson.com/a", source: "Matheson" }, "iaa", reg).some((p) => /not media/.test(p)));
  assert.ok(checkPressSource({ ...item, source: "AgenceEurope" }, "iaa", reg).some((p) => /should be "Agence Europe"/.test(p)));
  assert.ok(checkPressSource({ ...item, url: "https://medialaws.eu/a", source: "MediaLaws" }, "iaa", reg).some((p) => /tier 3/.test(p)));
  assert.deepEqual(checkPressSource({ ...item, url: "https://medialaws.eu/a", source: "MediaLaws" }, "dna", reg), []);
  assert.ok(checkPressSource({ ...item, kind: "institutional", inst: "ep", url: "https://www.consilium.europa.eu/x", source: "Council press release" }, "iaa", reg).some((p) => /inst should be "council"/.test(p)));
});
test("citations may be analysis but not excluded or unmapped tier 3", () => {
  assert.deepEqual(checkCitation("https://www.matheson.com/x", "iaa", reg), []);
  assert.equal(checkCitation("https://xyz.pl/a", "iaa", reg).length, 1);
  assert.equal(checkCitation("https://medialaws.eu/a", "iaa", reg).length, 1);
  assert.deepEqual(checkRegistry(reg, new Set(["dna", "iaa"])), []);
  assert.ok(checkRegistry(reg, new Set(["iaa"])).some((p) => /unknown file dna/.test(p)));
});

/* Autonomy: which Latest developments items go live without review (scripts/autonomy.mjs) */
import { classifyPress } from "../../scripts/autonomy.mjs";
const inst = { file: "iaa", date: "2026-11-05", source: "Council press release", inst: "council", kind: "institutional", url: "https://www.consilium.europa.eu/en/press/x", text: "x", stage: false };
test("an institution's own page publishes, also when it changes a stage; press reporting waits for the double check", () => {
  const v = classifyPress([inst, { ...inst, stage: true }, { ...ok, file: "iaa" }, { ...inst, inst: "press" }], undefined, { today: "2026-11-12" });
  assert.equal(v.auto.length, 2);
  assert.equal(v.review.length, 2);
  assert.equal(v.pending.length, 2);
  assert.ok(v.reasons.some((r) => /press reporting/.test(r)));
});
test("a second source, or a later run, publishes a press item or a stage change", () => {
  const press = { ...ok, file: "iaa" }, stage = { ...ok, file: "iaa", url: ok.url + "2", stage: true };
  const id = (x) => x.file + "|" + x.url;
  assert.equal(classifyPress([{ ...press, confirm: "https://www.consilium.europa.eu/en/press/y" }], undefined, { today: "2026-11-12" }).auto.length, 1);
  const first = classifyPress([press, stage], undefined, { today: "2026-11-12", idOf: id });
  assert.equal(first.auto.length, 0);
  assert.equal(classifyPress([press, stage], undefined, { today: "2026-11-12", idOf: id, pending: first.pending }).auto.length, 0);
  assert.equal(classifyPress([press, stage], undefined, { today: "2026-11-16", idOf: id, pending: first.pending }).auto.length, 2);
});
test("analysis is never published and an unnamed institution needs the double check", () => {
  const v = classifyPress([{ ...inst, kind: "analysis" }, inst], undefined, { today: "2026-11-12", sure: () => false });
  assert.equal(v.auto.length, 0);
  assert.equal(v.pending.length, 1);
});
test("too many items in one run: none is published", () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ ...inst, url: inst.url + i }));
  const v = classifyPress(many);
  assert.equal(v.auto.length, 0);
  assert.equal(v.review.length, 13);
  assert.equal(v.overLimit, true);
});
test("confirm must be a listed source on another site", () => {
  assert.deepEqual(checkItem({ ...ok, confirm: "https://www.consilium.europa.eu/en/press/y" }, ctx).filter((p) => /confirm/.test(p)), []);
  assert.ok(checkItem({ ...ok, confirm: "https://example.org/a" }, ctx).some((p) => /confirm/.test(p)));
  assert.ok(checkItem({ ...ok, confirm: ok.url + "/again" }, ctx).some((p) => /different site/.test(p)));
});

test("MLex section links become the working article link; other urls are untouched", () => {
  assert.equal(canonicalUrl("https://www.mlex.com/mlex/data-privacy-security/articles/2548297"), "https://www.mlex.com/mlex/articles/2548297");
  assert.equal(canonicalUrl("https://mlex.com/mlex/a/b/articles/12?x=1"), "https://www.mlex.com/mlex/articles/12");
  assert.equal(canonicalUrl("https://www.mlex.com/mlex/articles/2548983"), "https://www.mlex.com/mlex/articles/2548983");
  const ae = "https://agenceurope.eu/en/bulletin/article/13978/4/x";
  assert.equal(canonicalUrl(ae), ae);
});

/* Waiting items never sit in silence: a failed second look drops them at once, pendingDays without one drops them too. A missed look does not (1 Jan 2027). */
test("waiting items: failed, missed, resubmitted, same day", () => {
  const w = (id, firstSeen, extra = {}) => ({ id, firstSeen, item: { file: "iaa", source: "Agence Europe", url: "https://agenceurope.eu/" + id }, ...extra });
  const before = [w("a", "2026-11-12"), w("b", "2026-11-12"), w("c", "2026-11-12"), w("d", "2026-11-26"), w("e", "2026-11-12", { missed: 1, lastMissed: "2026-11-23" }), w("f", "2026-11-01")];
  const base = { today: "2026-11-26", resubmitted: new Set(["c"]), published: new Set(), keepFrom: "2026-11-12" };
  const r = carryPending(before, { ...base, failed: new Set(["a"]) });
  assert.deepEqual(r.dropped.map((d) => d.id).sort(), ["a", "f"]);
  assert.deepEqual(r.carried.map((p) => p.id), ["b", "d", "e"]);
  assert.equal(r.carried[0].missed, 1);
  assert.equal(r.carried[1].missed, undefined);
  assert.equal(r.carried[2].missed, 2);
  /* a second run on the same day does not count the look twice */
  const again = carryPending(r.carried, { ...base, resubmitted: new Set() });
  assert.deepEqual(again.carried.map((p) => [p.id, p.missed]), [["b", 1], ["d", undefined], ["e", 2]]);
  /* only the age limit drops it, unless the config sets maxMissed */
  assert.deepEqual(carryPending(again.carried, { ...base, today: "2026-11-30", resubmitted: new Set(), keepFrom: "2026-11-01" }).dropped, []);
  assert.deepEqual(carryPending(again.carried, { ...base, today: "2026-11-30", resubmitted: new Set(), keepFrom: "2026-11-01", maxMissed: 2 }).dropped.map((d) => d.id), ["b", "e"]);
});
