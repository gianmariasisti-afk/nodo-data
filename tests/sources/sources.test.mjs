import test from "node:test";
import assert from "node:assert/strict";
import { verdict, probe } from "../../scripts/source-open.mjs";
import { holder, sync } from "../../scripts/presidency-sync.mjs";

test("the portal's own notice means closed, a bare 503 does not", () => {
  assert.equal(verdict(200, "{}").state, "open");
  assert.equal(verdict(503, "<h1>Planned <b>holiday closure</b></h1>").state, "closed");
  assert.equal(verdict(503, "Service Unavailable").state, "retry");
});
test("three failures with no notice mean down", async () => {
  let n = 0;
  const v = await probe({ waits: [0, 1, 1], fetchImpl: async () => { n++; return { status: 503, text: async () => "" }; } });
  assert.deepEqual([v.state, n], ["down", 3]);
});
test("the handover moves files and profile on the day", () => {
  const rot = [["IE", "2026-07", "2026-12"], ["LT", "2027-01", "2027-06"]];
  const c = () => ({ presidency: { rotation: rot, current: { country: "IE" }, next: { country: "LT" } } });
  const f = () => ({ files: [{ council: { presidency: "IE" } }, { council: {} }] });
  assert.equal(holder(rot, "2026-12-31"), "IE");
  const a = c(), b = f();
  assert.deepEqual(sync(a, { files: [b.files[0]] }, "2026-12-31"), { country: "IE", files: 0, profile: false });
  assert.deepEqual(sync(a, b, "2027-01-01"), { country: "LT", files: 2, profile: true });
  assert.deepEqual([a.presidency.current.country, a.presidency.next, b.files[0].council.presidency], ["LT", undefined, "LT"]);
  assert.deepEqual(sync(a, b, "2027-01-02"), { country: "LT", files: 0, profile: false });
});
