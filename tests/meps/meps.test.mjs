import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seats, compare, mergeSeats, pickOne, kindOf, isCurrent, newRecord, committeeName, GROUP } from '../../scripts/build-meps.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = async () => JSON.parse(await readFile(path.join(here, 'fixtures', 'protas.json'), 'utf8'));
const DAY = '2026-10-12';
const clone = (x) => JSON.parse(JSON.stringify(x));

test('seats from the API match the published record of an unchanged MEP', async () => {
  const f = await load();
  const st = seats(f.detail, f.orgs, f.known, DAY);
  const sig = (l) => l.map((x) => `${x.abbr || x.name} ${x.role}`).sort();
  assert.deepEqual(sig(st.committees), sig(f.prev.committees));
  assert.deepEqual(sig(st.delegations), sig(f.prev.delegations));
  assert.equal(st.party, 'KO');
  const r = compare(f.prev, f.cur, f.detail, st);
  assert.deepEqual(r.auto, {});
  assert.deepEqual(r.structural, []);
  assert.equal(r.next.committees, f.prev.committees, 'unchanged seats keep the same array and order');
  assert.equal(r.next.photo, f.prev.photo);
});

test('a new committee seat is applied directly; a group change waits for review', async () => {
  const f = await load();
  const st = seats(f.detail, f.orgs, f.known, DAY);
  st.committees.push({ name: 'Committee on Industry, Research and Energy', abbr: 'ITRE', role: 'Member' });
  const cur = { ...f.cur, 'api:political-group': 'Renew' };
  const r = compare(f.prev, cur, f.detail, st);
  assert.ok(r.auto.committees);
  assert.equal(r.next.committees.at(-1).abbr, 'ITRE');
  assert.equal(r.next.group, 'EPP');
  assert.deepEqual(r.structural, [{ type: 'group', from: 'EPP', to: 'Renew' }]);
  assert.equal(r.proposed.group, 'Renew');
});

test('losing every committee seat at once is held for review', async () => {
  const f = await load();
  const st = { ...seats(f.detail, f.orgs, f.known, DAY), committees: [] };
  const r = compare(f.prev, f.cur, f.detail, st);
  assert.equal(r.structural[0].type, 'all-committees-gone');
  assert.equal(r.next.committees.length, f.prev.committees.length);
  assert.equal(r.proposed.committees.length, 0);
});

test('ended memberships and "-" parties are ignored; the latest party wins', async () => {
  const f = await load();
  const d = clone(f.detail);
  d.hasMembership.push({ organization: 'org/9001', role: 'def/ep-roles/MEMBER', membershipClassification: 'def/ep-entities/NATIONAL_POLITICAL_GROUP', memberDuring: { startDate: '2026-09-01' } });
  d.hasMembership.push({ organization: 'org/6582', role: 'def/ep-roles/MEMBER', membershipClassification: 'def/ep-entities/COMMITTEE_PARLIAMENTARY_STANDING', memberDuring: { startDate: '2024-07-16', endDate: '2025-01-01' } });
  const orgs = { ...f.orgs, 9001: { label: '-', cls: 'def/ep-entities/NATIONAL_POLITICAL_GROUP' }, 6582: { label: 'AGRI', cls: 'def/ep-entities/COMMITTEE_PARLIAMENTARY_STANDING' } };
  const st = seats(d, orgs, f.known, DAY);
  assert.equal(st.party, 'KO');
  assert.ok(!st.committees.some((c) => c.abbr === 'AGRI'));
});

test('helpers', () => {
  assert.equal(pickOne(['mailto:a@ep.eu', 'mailto:b@ep.eu'], 'b@ep.eu'), 'b@ep.eu');
  assert.equal(pickOne(['mailto:a@ep.eu', 'mailto:b@ep.eu'], 'old@ep.eu'), 'a@ep.eu');
  assert.equal(pickOne(undefined, 'x'), '');
  assert.equal(kindOf('def/ep-entities/COMMITTEE_PARLIAMENTARY_STANDING'), 'committee');
  assert.equal(kindOf('def/ep-entities/DELEGATION_PARLIAMENTARY'), 'delegation');
  assert.equal(kindOf('def/ep-entities/COMMITTEE_PARLIAMENTARY_JOINT'), 'delegation');
  assert.equal(kindOf('def/ep-entities/EU_POLITICAL_GROUP'), '');
  assert.ok(isCurrent({ memberDuring: { startDate: '2024-07-16' } }, DAY));
  assert.ok(!isCurrent({ memberDuring: { startDate: '2024-07-16', endDate: '2025-07-14' } }, DAY));
  assert.equal(committeeName('XYZ', 'def/ep-entities/COMMITTEE_PARLIAMENTARY_TEMPORARY', 'Water', {}), 'Special Committee on Water');
  assert.equal(GROUP.PPE, 'EPP');
  const m = mergeSeats([{ abbr: 'A', role: 'Member' }, { abbr: 'B', role: 'Member' }], [{ abbr: 'B', role: 'Member' }, { abbr: 'A', role: 'Member' }], (x) => x.abbr);
  assert.equal(m.changed, false);
});

test('a new MEP gets a full record without a photo', async () => {
  const f = await load();
  const st = seats(f.detail, f.orgs, f.known, DAY);
  const rec = newRecord({ ...f.cur, identifier: '999999', label: 'Test PERSON' }, f.detail, st);
  assert.equal(rec.id, '999999');
  assert.equal(rec.group, 'EPP');
  assert.equal(rec.photo, '');
  assert.equal(rec.hi, null);
  assert.equal(rec.socials.x, 'https://x.com/jacek_protas');
  assert.equal(rec.profile, 'https://www.europarl.europa.eu/meps/en/999999');
});

test('a departure needs an ended mandate in the MEP\'s own record', async () => {
  const { stillSitting } = await import('../../scripts/build-meps.mjs');
  const seat = (startDate, endDate) => ({ role: 'def/ep-roles/MEMBER_PARLIAMENT', organization: 'org/ep-10', memberDuring: { startDate, ...(endDate ? { endDate } : {}) } });
  const DAYX = '2026-12-03';
  assert.equal(stillSitting({ hasMembership: [seat('2024-07-16')] }, DAYX), true, 'open mandate: still sitting (del Castillo, 3 Dec)');
  assert.equal(stillSitting({ hasMembership: [seat('2024-07-16', '2026-11-30')] }, DAYX), false, 'ended mandate: a real departure');
  const inst = (org, startDate, endDate) => ({ role: 'def/ep-roles/MEMBER', organization: org, membershipClassification: 'def/ep-entities/EU_INSTITUTION', memberDuring: { startDate, ...(endDate ? { endDate } : {}) } });
  const old = { role: 'def/ep-roles/MEMBER_PARLIAMENT', organization: 'org/ep-9', memberDuring: { startDate: '2019-07-02', endDate: '2024-07-15' } };
  assert.equal(stillSitting({ hasMembership: [old, inst('org/ep-10', '2024-07-16')] }, DAYX), true, 'no mandate entry for this term, open institution membership: still sitting (Eroglu, Grudler, Körner, Toom, 8 Dec)');
  assert.equal(stillSitting({ hasMembership: [seat('2024-07-16', '2026-12-03'), inst('org/ep-10', '2024-07-16', '2026-12-03')] }, '2026-12-08'), false, 'mandate and membership ended: a real departure (Ytterell, 3 Dec)');
  assert.equal(stillSitting({ hasMembership: [seat('2024-07-16', '2026-12-03'), inst('org/ep-10', '2024-07-16')] }, '2026-12-08'), false, 'an ended mandate for the term wins over the institution membership');
  assert.equal(stillSitting({ hasMembership: [old] }, DAYX), false, 'only an earlier term: not sitting');
  assert.equal(stillSitting(undefined, DAYX), null, 'unreadable record: no decision');
});

test('two-run rule: a change seen on an earlier day goes live, a new one waits', async () => {
  const { confirmTwice, changeKey } = await import('../../scripts/build-meps.mjs');
  const g = { type: 'group', id: '1', name: 'A', from: 'NI', to: 'ESN' }, l = { type: 'left', id: '2', name: 'B' };
  const day1 = confirmTwice([g, l], null, '2026-12-09');
  assert.equal(day1.confirmed.length, 0);
  assert.equal(day1.waiting.length, 2);
  const day2 = confirmTwice([g, l], day1.ledger, '2026-12-10');
  assert.deepEqual(day2.confirmed.map((c) => c.id), ['1', '2']);
  assert.equal(day2.confirmed[0].firstSeen, '2026-12-09');
  assert.equal(day2.waiting.length, 0);
  assert.deepEqual(day2.ledger.seen, {});
  // a second run the same day confirms nothing
  assert.equal(confirmTwice([g], day1.ledger, '2026-12-09').confirmed.length, 0);
  // a different group the next day is a new change
  const other = confirmTwice([{ ...g, to: 'PfE' }], day1.ledger, '2026-12-10');
  assert.equal(other.confirmed.length, 0);
  assert.ok(other.ledger.seen[changeKey({ ...g, to: 'PfE' })]);
  // a change that disappears drops out of the ledger
  assert.equal(Object.keys(confirmTwice([], day1.ledger, '2026-12-10').ledger.seen).length, 0);
});

test('two-run rule: mass changes and large batches still wait for review', async () => {
  const { confirmTwice } = await import('../../scripts/build-meps.mjs');
  const many = Array.from({ length: 12 }, (_, i) => ({ type: 'left', id: String(i) }));
  const d1 = confirmTwice(many, null, '2026-12-09');
  const d2 = confirmTwice(many, d1.ledger, '2026-12-10', 10);
  assert.equal(d2.confirmed.length, 0);
  assert.equal(d2.waiting.length, 12);
  assert.equal(d2.held, 12);
  assert.equal(Object.keys(d2.ledger.seen).length, 12);
  const mass = [{ type: 'mass-change', count: 200 }, { type: 'left', id: '1' }];
  const m2 = confirmTwice(mass, confirmTwice(mass, null, '2026-12-09').ledger, '2026-12-10');
  assert.equal(m2.confirmed.length, 0);
});
