import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, Folio, MemoryFs, SUMMARY_FILE, ValidationError, asksIn, hasMoreThanHeadline, messageHeadline, normalizeSummary, summaryFromDescription } from '../src/index.js';

let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 14, 20, 0, clock++)).toISOString();
const agent = { type: 'agent', id: 'claude', on_behalf_of: 'michael.rader@frakture.com' };
const chris = { type: 'user', id: 'chris@frakture.com' };

async function setup() {
  const f = await Folio.init(new MemoryFs(), { title: 'Political Reports: client feedback', now });
  const a = await f.comment('Set up this folio so Chris can review the updates.\n\nDetails…', { actor: agent, kind: 'agent' });
  const b = await f.comment('All four updates are built.\n\nFor Chris: per-account chart choices OK?', { actor: agent, kind: 'agent' });
  return { f, a: a.path, b: b.path };
}

const SAMPLE = (source) => ({
  state: 'All four updates are built. Chris has a plan change to confirm.',
  moves: [{ who: 'Chris@Frakture.com', items: [{ text: 'Confirm per-account chart choices', source }, 'Who keeps the page list?'] }],
  readme: { current: false, note: 'Says only phase 1 is built.', answered: ['Is the order right?'] },
});

test('a folio has no summary until someone writes one', async () => {
  const { f } = await setup();
  assert.equal(await f.summary(), null);
  assert.equal((await f.overview()).summary, null);
});

test('setSummary writes summary.json, covering every message so far', async () => {
  const { f, b } = await setup();
  const { summary } = await f.setSummary(SAMPLE(b), { actor: agent });
  assert.equal(summary.state, 'All four updates are built. Chris has a plan change to confirm.');
  assert.deepEqual(summary.moves, [{ who: 'chris@frakture.com', items: [{ text: 'Confirm per-account chart choices', source: b }, { text: 'Who keeps the page list?' }] }]);
  assert.deepEqual(summary.readme, { current: false, note: 'Says only phase 1 is built.', answered: ['Is the order right?'] });
  assert.equal(summary.through, b);
  assert.equal(summary.seen, 2);
  assert.deepEqual(summary.by, { type: 'agent', id: 'claude', on_behalf_of: 'michael.rader@frakture.com' });
  const read = await f.summary();
  assert.equal(read.stale, false);
  assert.equal(read.newer, 0);
  assert.ok(await f.fs.exists(SUMMARY_FILE));
  assert.equal((await f.overview()).summary.state, summary.state);
});

test('a message after the summary makes it stale, and a rewrite catches up', async () => {
  const { f, b } = await setup();
  await f.setSummary(SAMPLE(b), { actor: agent });
  await f.comment('Per-account is fine for now.', { actor: chris });
  let read = await f.summary();
  assert.equal(read.stale, true);
  assert.equal(read.newer, 1);
  await f.setSummary({ state: 'Chris agreed to per-account chart choices.' }, { actor: agent, ifMatch: read.etag });
  read = await f.summary();
  assert.equal(read.stale, false);
  assert.deepEqual(read.summary.moves, []);
});

test('a model passes the newest message it read, so later ones still count as newer', async () => {
  const { f, a } = await setup();
  await f.setSummary({ state: 'Set up.' }, { by: { type: 'model', id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' }, through: a });
  const read = await f.summary();
  assert.equal(read.newer, 1);
  assert.deepEqual(read.summary.by, { type: 'model', id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' });
});

test('an email filed later with an older date still counts as newer', async () => {
  const { f, b } = await setup();
  await f.setSummary({ state: 'Built.' }, { actor: agent });
  // Named by its own (earlier) Date, so it sorts before the summary's `through`.
  await f.fs.write('comms/2026-01-01-000000-old-thread-abcd1234.email.json', JSON.stringify({ at: '2026-01-01T00:00:00Z', headers: { from: 'tim@acme.org' }, text: 'Hello' }));
  const read = await f.summary();
  assert.ok(b > 'comms/2026-01-01');
  assert.equal(read.newer, 1);
});

test('ifMatch refuses to overwrite a summary someone else wrote meanwhile', async () => {
  const { f } = await setup();
  const first = await f.setSummary({ state: 'One.' }, { actor: agent, ifMatch: null });
  await assert.rejects(f.setSummary({ state: 'Two.' }, { actor: agent, ifMatch: null }), ConflictError);
  await f.setSummary({ state: 'Two.' }, { actor: agent, ifMatch: first.etag });
  await assert.rejects(f.setSummary({ state: 'Three.' }, { actor: agent, ifMatch: first.etag }), ConflictError);
});

test('the summary it replaces is kept in history/summary/', async () => {
  const { f } = await setup();
  await f.setSummary({ state: 'One.' }, { actor: agent });
  await f.setSummary({ state: 'Two.' }, { actor: agent });
  await f.setSummary({ state: 'Three.' }, { actor: agent });
  const kept = await f.fs.list('history/summary');
  assert.equal(kept.length, 2);
  assert.deepEqual((await Promise.all(kept.map((p) => f.fs.read(p)))).map((c) => JSON.parse(c.text).state).sort(), ['One.', 'Two.']);
  assert.equal(await f.removeSummary(), true);
  assert.equal(await f.summary(), null);
  assert.equal((await f.fs.list('history/summary')).length, 3);
});

test('validation names every problem', async () => {
  const { f } = await setup();
  await assert.rejects(
    f.setSummary({ state: '', moves: [{ who: 'Chris', items: ['x'] }, { who: 'pat@acme.org', items: [{ text: 'y', source: 'comms/nope.agent.json' }] }] }, { actor: agent }),
    (e) => {
      assert.ok(e instanceof ValidationError);
      const text = e.message + JSON.stringify(e.problems || e.details || '');
      assert.match(text, /state/);
      return true;
    },
  );
  assert.throws(() => normalizeSummary({ state: 'x', moves: [{ who: 'Chris', items: ['x'] }] }), /email address or "client"/);
  assert.throws(() => normalizeSummary({ state: 'x', moves: [{ who: 'pat@acme.org', items: [{ text: 'y', source: 'comms/nope.agent.json' }] }] }, { sources: new Set() }), /not a message/);
  assert.throws(() => normalizeSummary({ state: 'x', moves: [{ who: 'pat@acme.org', items: ['y'] }] }, { people: () => false }), /not on this folio/);
  // README.md is always a source; "client" is always a who; items with no text and people with no items are dropped.
  assert.deepEqual(normalizeSummary({ state: 'x', moves: [{ who: 'client', items: [{ text: 'Confirm the date', source: 'README.md' }] }, { who: 'pat@acme.org', items: [] }] }, { sources: new Set() }).moves, [{ who: 'client', items: [{ text: 'Confirm the date', source: 'README.md' }] }]);
});

test('text is scrubbed and clipped', () => {
  const s = normalizeSummary({ state: `Login failed with password: hunter2secret ${'x'.repeat(2000)}` });
  assert.ok(!s.state.includes('hunter2secret'));
  assert.ok(s.state.length <= 800);
});

test('a client never sees the summary', async () => {
  const { f, b } = await setup();
  await f.setSummary(SAMPLE(b), { actor: agent });
  const seen = JSON.stringify(await f.clientComms({}));
  assert.ok(!seen.includes('plan change to confirm'));
});

test('messageHeadline takes the first line, or the first sentence of a long one', () => {
  assert.equal(messageHeadline('Merged to main (0ceabb8). Tests pass.\n\nDetails here.'), 'Merged to main (0ceabb8). Tests pass.');
  assert.equal(messageHeadline('## **Built** and tested\n\nmore'), 'Built and tested');
  assert.equal(messageHeadline(`All four are built. ${'More words. '.repeat(40)}`), 'All four are built.');
  assert.equal(hasMoreThanHeadline('One line.'), false);
  assert.equal(hasMoreThanHeadline('One line.\n\nMore.'), true);
});

test('asksIn finds "For <name>:" lines', () => {
  assert.deepEqual(asksIn('Built.\n\nFor Chris: per-account OK?\n- **For the client:** confirm the date\nFormat: none'), [
    { who: 'Chris', text: 'per-account OK?' },
    { who: 'the client', text: 'confirm the date' },
  ]);
});

test('summaryFromDescription: the first sentence of the first paragraph of prose', () => {
  assert.equal(summaryFromDescription('# Agent Coding\n\nFigure out how to have an agent work through a folio. Then more.'), 'Figure out how to have an agent work through a folio.');
  assert.equal(summaryFromDescription('Goal: when scanning by **audio**, see [what is going on](https://x.y) in each\nfolio.\n\n## 1. Last modified'), 'Goal: when scanning by audio, see what is going on in each folio.');
  assert.equal(summaryFromDescription('- one\n- two'), undefined);
  assert.equal(summaryFromDescription(''), undefined);
  assert.equal(summaryFromDescription('x'.repeat(300)).length, 200);
});
