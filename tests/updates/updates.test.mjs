import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, procedureId, procedureIds, normaliseProcedure } from '../../scripts/build-updates.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, 'fixtures');
const OMNI = 'digital-omnibus-data';
const MFF = 'mff-2028-2034';

async function workspace() {
  const dir = await mkdtemp(path.join(here, '.work-'));
  await cp(FIX, path.join(dir, 'fixtures'), { recursive: true });
  return {
    dir,
    files: path.join(dir, 'fixtures', 'nodo-files.json'),
    fixtures: path.join(dir, 'fixtures'),
    out: path.join(dir, 'out'),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

const opts = (w, today) => ({ filesPath: w.files, outDir: w.out, fixturesDir: w.fixtures, today });
const readOut = async (w, name) => JSON.parse(await readFile(path.join(w.out, name), 'utf8'));

test('procedureId maps procedure labels and skips other references', () => {
  assert.equal(procedureId('2025/0360(COD)'), '2025-0360');
  assert.equal(procedureId('2025/0571(APP)'), '2025-0571');
  assert.equal(procedureId('COM(2026)100'), null);
  assert.equal(procedureId(null), null);
});

test('first run seeds history without push candidates and groups amendments', async () => {
  const w = await workspace();
  try {
    const r = await run(opts(w, '2026-10-06'));
    assert.equal(r.failures.length, 0);
    assert.equal(r.pushQueue.length, 0);

    const omni = r.timelines[OMNI];
    const amendments = omni.filter((e) => e.title === 'Amendments tabled in committee');
    assert.equal(amendments.length, 1);
    assert.equal(amendments[0].count, 9);
    assert.equal(amendments[0].date, '2026-07-27');
    assert.ok(omni.some((e) => e.title === 'Draft report tabled' && e.date === '2026-06-22'));
    assert.ok(omni.some((e) => e.title === 'Referred to committee'));
    assert.equal(omni.filter((e) => e.kind === 'people').length, 7);
    assert.ok(omni.every((e) => e.kind !== 'people' || e.push === false));

    const greens = omni.find((e) => e.personId === '197503' && e.date === '2026-07-13');
    assert.equal(greens.group, 'Greens/EFA');
    assert.equal(greens.title, 'Opinion shadow rapporteur recorded');

    const mff = r.timelines[MFF].filter((e) => e.source === 'ep');
    assert.equal(mff.length, 4);
    assert.ok(r.timelines['industrial-accelerator-act'].length === 0);
    assert.ok(r.timelines['digital-fairness-act'].length === 0);
  } finally { await w.cleanup(); }
});

test('updates.json keeps 90 days and upcoming dates; timelines keep full history', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    const updates = await readOut(w, 'updates.json');
    const timelines = await readOut(w, 'timelines.json');
    assert.ok(!updates.events.some((e) => e.date === '2026-06-22'), '22 Jun is 106 days old');
    assert.ok(updates.events.some((e) => e.date === '2026-07-27'));
    assert.ok(updates.events.some((e) => e.kind === 'scheduled' && e.date === '2026-10-13'));
    assert.ok(timelines[OMNI].some((e) => e.date === '2026-06-22'));
  } finally { await w.cleanup(); }
});

test('second run with no changes produces nothing new', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    const r = await run(opts(w, '2026-10-07'));
    assert.equal(r.newEvents, 0);
    assert.equal(r.pushQueue.length, 0);
  } finally { await w.cleanup(); }
});

test('a new milestone pushes; a late amendment on a known day updates the count without a push', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    const p = path.join(w.fixtures, '2025-0360.json');
    const body = JSON.parse(await readFile(p, 'utf8'));
    const mk = (id, date) => ({ id: `eli/dl/event/${id}`, activity_date: date, activity_id: id, based_on_a_realization_of: [`eli/dl/doc/${id}`], had_activity_type: 'def/ep-activities/COMMITTEE_TABLING_AMENDMENT' });
    body.data[0].consists_of.push(mk('CJ72-AM-900001-DEPOT-2026-07-27', '2026-07-27'));
    body.data[0].consists_of.push(mk('CJ72-AM-900002-DEPOT-2026-10-08', '2026-10-08'));
    body.data[0].consists_of.push({ id: 'eli/dl/event/X-VOTE-2026-10-08', activity_date: '2026-10-08', activity_id: 'X-VOTE-2026-10-08', had_activity_type: 'def/ep-activities/SOMETHING_NEW' });
    await writeFile(p, JSON.stringify(body));

    const r = await run(opts(w, '2026-10-08'));
    assert.equal(r.pushQueue.length, 1);
    assert.equal(r.pushQueue[0].date, '2026-10-08');
    assert.equal(r.pushQueue[0].count, 1);
    const old = r.timelines[OMNI].find((e) => e.date === '2026-07-27' && e.count);
    assert.equal(old.count, 10);
    const unknown = r.timelines[OMNI].find((e) => e.id.endsWith('X-VOTE-2026-10-08'));
    assert.equal(unknown.push, false);
    assert.equal(unknown.title, 'Something new');
  } finally { await w.cleanup(); }
});

test('scheduled Council dates enter the push queue on the day only, once', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    const day = await run(opts(w, '2026-10-13'));
    const titles = day.pushQueue.map((e) => e.title).sort();
    assert.equal(day.pushQueue.length, 2);
    assert.ok(titles.some((t) => t.startsWith('General Affairs Council: MFF')));
    assert.ok(titles.some((t) => t.startsWith('GAC: omnibus')));
    assert.ok(!titles.some((t) => t.startsWith('European Council')));
    const again = await run(opts(w, '2026-10-13'));
    assert.equal(again.pushQueue.length, 0);
  } finally { await w.cleanup(); }
});

test('a stage change produces one push candidate', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    const body = JSON.parse(await readFile(w.files, 'utf8'));
    body.files.find((f) => f.id === MFF).stage = 'trilogue';
    await writeFile(w.files, JSON.stringify(body));
    const r = await run(opts(w, '2026-10-07'));
    assert.equal(r.pushQueue.length, 1);
    assert.equal(r.pushQueue[0].title, 'Stage change: council negotiating box to trilogue');
    const later = await run(opts(w, '2026-10-08'));
    assert.equal(later.pushQueue.length, 0);
    assert.ok(later.timelines[MFF].some((e) => e.id.includes(':stage:trilogue')));
  } finally { await w.cleanup(); }
});

test('a failed fetch keeps the previous timeline, reports the failure and sends no pushes', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    await rm(path.join(w.fixtures, '2025-0360.json'));
    const r = await run(opts(w, '2026-10-07'));
    assert.equal(r.failures.length, 1);
    assert.equal(r.failures[0].fileId, OMNI);
    assert.equal(r.pushQueue.length, 0);
    assert.ok(r.timelines[OMNI].some((e) => e.title === 'Draft report tabled'));
  } finally { await w.cleanup(); }
});

test('a file whose first fetch fails stays unseeded, so its history never pushes later', async () => {
  const w = await workspace();
  try {
    await rm(path.join(w.fixtures, '2025-0360.json'));
    const first = await run(opts(w, '2026-10-06'));
    assert.equal(first.failures.length, 1);
    await cp(path.join(FIX, '2025-0360.json'), path.join(w.fixtures, '2025-0360.json'));
    const second = await run(opts(w, '2026-10-07'));
    assert.equal(second.failures.length, 0);
    assert.equal(second.pushQueue.length, 0);
    assert.ok(second.timelines[OMNI].length > 10);
  } finally { await w.cleanup(); }
});

test('procedureIds reads procedure, related procedures and parts; interim reports keep their R', () => {
  assert.equal(procedureId('2025/0571R(APP)'), '2025-0571R');
  assert.deepEqual(procedureIds({ procedure: '2025/0571(APP)', procedures: ['2025/0571R(APP)', '2025/0571(APP)'] }), ['2025-0571', '2025-0571R']);
  assert.deepEqual(procedureIds({ procedure: null, parts: [{ procedure: '2026/0139(COD)' }, { procedure: '2026/0138(COD)' }] }), ['2026-0139', '2026-0138']);
});

test('a related procedure added later seeds its history without pushes, then pushes new milestones', async () => {
  const w = await workspace();
  try {
    await run(opts(w, '2026-10-06'));
    const body = JSON.parse(await readFile(w.files, 'utf8'));
    body.files.find((f) => f.id === MFF).procedures = ['2025/0571R(APP)'];
    await writeFile(w.files, JSON.stringify(body));

    const r = await run(opts(w, '2026-10-07'));
    assert.equal(r.failures.length, 0);
    assert.equal(r.pushQueue.length, 0);
    const mff = r.timelines[MFF];
    const ops = mff.filter((e) => e.title === 'Committee opinions adopted');
    assert.deepEqual(ops.map((e) => [e.date, e.count]).sort(), [['2026-02-25', 3], ['2026-03-05', 1]]);
    assert.ok(ops.every((e) => e.id.includes(':2025-0571R:opinions:')));
    assert.ok(mff.some((e) => e.title === 'Report adopted in committee' && e.date === '2026-04-15'));
    assert.equal(mff.filter((e) => e.date === '2026-04-28' && e.title === 'Plenary vote').length, 1);
    assert.ok(!mff.some((e) => /vote results/i.test(e.title)));
    assert.ok(!mff.some((e) => e.title === 'Plenary decision'), 'a decision on the day of a vote is the vote');
    assert.deepEqual(mff.filter((e) => e.title === 'Report tabled for plenary').map((e) => e.count), [2]);

    const p = path.join(w.fixtures, '2025-0571R.json');
    const proc = JSON.parse(await readFile(p, 'utf8'));
    proc.data[0].consists_of.push({ id: 'eli/dl/event/R-9', activity_id: 'R-9', activity_date: '2026-10-07', had_activity_type: 'def/ep-activities/PLENARY_VOTE' });
    await writeFile(p, JSON.stringify(proc));
    const later = await run(opts(w, '2026-10-08'));
    assert.equal(later.pushQueue.length, 1);
    assert.equal(later.pushQueue[0].title, 'Plenary vote');
  } finally { await w.cleanup(); }
});

test('a one-off server error is retried; a persistent one fails the file', async () => {
  const w = await workspace();
  try {
    const body = JSON.parse(await readFile(path.join(FIX, '2025-0360.json'), 'utf8'));
    const files = JSON.parse(await readFile(w.files, 'utf8'));
    files.files = files.files.filter((f) => f.id === OMNI);
    await writeFile(w.files, JSON.stringify(files));
    let calls = 0;
    const flaky = async () => (++calls === 1 ? { ok: false, status: 500 } : { ok: true, status: 200, json: async () => body });
    const r = await run({ filesPath: w.files, outDir: w.out, today: '2026-10-06', fetchImpl: flaky, retryDelay: 1 });
    assert.equal(r.failures.length, 0);
    assert.equal(calls, 2);
    let n = 0;
    const down = async () => { n++; return { ok: false, status: 500 }; };
    const r2 = await run({ filesPath: w.files, outDir: w.out, today: '2026-10-07', fetchImpl: down, retryDelay: 1 });
    assert.equal(r2.failures.length, 1);
    assert.equal(n, 4);
    let m = 0;
    const missing = async () => { m++; return { ok: false, status: 404 }; };
    const r3 = await run({ filesPath: w.files, outDir: w.out, today: '2026-10-07', fetchImpl: missing, retryDelay: 1 });
    assert.equal(r3.failures.length, 1);
    assert.equal(m, 1, 'a 404 is not retried');
  } finally { await w.cleanup(); }
});

test('a trilogue mandate confirmed in plenary is one plain card that names the part', () => {
  const file = { id: 'mff-2028-2034', procedure: '2025/0571(APP)', parts: [{ id: 'global-europe', short: 'Global Europe', procedure: '2025/0227(COD)' }] };
  const act = (id, type, date = '2026-11-25') => ({ activity_id: id, activity_date: date, had_activity_type: `def/ep-activities/${type}` });
  const proc = {
    process_id: '2025-0227',
    consists_of: [
      act('2025-0227-DEC-PLEIN1-2026-11-25', 'PLENARY_ENDORSE_COMMITTEE_INTERINSTITUTIONAL_NEGOTIATIONS'),
      act('MTG-PL-2026-11-25-PVCRE-ITM-8-3', 'PLENARY_VOTE'),
      act('MTG-PL-2026-11-25-VOT-ITM-1', 'PLENARY_VOTE_RESULTS'),
      act('2025-0227-DEC-ADCP-2026-10-19', 'COMMITTEE_ADOPTING_REPORT', '2026-10-19'),
      act('X-2026-09-01', 'SOMETHING_NEW_FROM_THE_EP', '2026-09-01'),
    ],
  };
  const ev = normaliseProcedure(file, proc, { pid: '2025-0227', main: false });
  const on25 = ev.filter((e) => e.date === '2026-11-25');
  assert.equal(on25.length, 1);
  assert.equal(on25[0].title, 'Global Europe: trilogue mandate confirmed in plenary');
  assert.equal(on25[0].kind, 'milestone');
  assert.equal(on25[0].part, 'global-europe');
  assert.ok(ev.some((e) => e.title === 'Global Europe: report adopted in committee'));
  assert.ok(ev.some((e) => e.title === 'Global Europe: something new from the ep'));
  // the main procedure of a file without parts keeps plain titles
  const plain = normaliseProcedure({ id: 'x' }, { process_id: '2025-0001', consists_of: [act('a', 'PLENARY_VOTE')] }, { pid: '2025-0001' });
  assert.equal(plain[0].title, 'Plenary vote');
  assert.equal(plain[0].part, undefined);
});
