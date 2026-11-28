import test from "node:test";
import assert from "node:assert/strict";
import { staleSummaries } from "../../scripts/freshness.mjs";

const today = "2026-11-28";
const base = { id: "iaa", short: "IAA", stage: "positions-in-preparation", checked: "2026-11-23", ledeChecked: "2026-11-23", next: [] };

test("a fresh file is not flagged", () => {
  assert.deepEqual(staleSummaries({ files: [{ ...base, ledeChecked: "2026-11-27", checked: "2026-11-27" }], today }), []);
});

test("a past step in next flags the summary", () => {
  const [x] = staleSummaries({ files: [{ ...base, next: [{ date: "2026-11-27", what: "Working party" }] }], today });
  assert.match(x.reasons[0], /now past \(2026-11-27\)/);
});

test("a milestone after the check flags it; a people event does not", () => {
  const updates = { events: [
    { fileId: "iaa", kind: "milestone", date: "2026-11-26", title: "Committee vote" },
    { fileId: "iaa", kind: "people", date: "2026-11-26", title: "Shadow named" },
  ] };
  const [x] = staleSummaries({ files: [base], updates, today });
  assert.equal(x.reasons.length, 1);
  assert.match(x.reasons[0], /Committee vote/);
});

test("news waiting for its second look counts as newer than the summary", () => {
  const pending = [{ id: "a", firstSeen: "2026-11-26", item: { file: "iaa", date: "2026-11-24", source: "Agence Europe" } }];
  const [x] = staleSummaries({ files: [base], pending, today });
  assert.match(x.reasons[0], /Agence Europe/);
});

test("age limit: 7 days for a moving file, 10 otherwise", () => {
  const old = { ...base, checked: "2026-11-20", ledeChecked: "2026-11-20" };
  assert.equal(staleSummaries({ files: [old], today }).length, 0);
  const moving = { ...old, next: [{ date: "2026-12-03", what: "Council" }] };
  assert.match(staleSummaries({ files: [moving], today })[0].reasons[0], /8 days ago \(limit 7, moving file\)/);
});
