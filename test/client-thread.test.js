import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, ValidationError, asksSomething, clientThread } from '../src/index.js';

const actor = { type: 'user', id: 'chris@frakture.com' };
const team = (channel, address) => String(address).endsWith('@frakture.com');

async function setup() {
  const fs = new MemoryFs();
  const clock = { t: '2026-12-03T17:00:00.000Z' };
  const folio = await Folio.init(fs, { title: 'Premium pilot', now: () => clock.t, actor });
  await folio.addCc('Mark Dondero <mark@barker.example>', { actor });
  let n = 0;
  const email = async (from, at, body, to = 'chris@frakture.com') => {
    n++;
    const data = `From: ${from}\r\nTo: ${to}\r\nCc: folio+fol-x@engine9.io\r\nSubject: RE: Follow-Up\r\nDate: ${new Date(at).toUTCString()}\r\nMessage-ID: <${n}@x.example>\r\n\r\n${body}\r\n`;
    clock.t = at;
    const [r] = await folio.add({ name: `m${n}.eml`, type: 'message/rfc822', data }, { actor });
    return r.path;
  };
  const thread = async () => clientThread(await folio.comms({ team }));
  return { folio, clock, email, thread };
}

test('a question or request asks something; links, quoted history and statements do not', () => {
  assert.equal(asksSomething('Is there an endpoint I can hit?'), true);
  assert.equal(asksSomething('Could you send the gift ID format'), true);
  assert.equal(asksSomething('Here are some more codes.'), false);
  assert.equal(asksSomething('Example: https://giftacode.com/npf/siteaccess.aspx?email=a@b.com&gift_code=1 works now.'), false);
  assert.equal(asksSomething('Thanks, done.\n\nOn Tue, Dec 9, 2026 at 10:45 AM Chris wrote:\n> Is there an endpoint?'), false);
  assert.equal(asksSomething('Done.\n> can you check?'), false);
});

test('an answer or a delivery does not start the clock; a question does, from when it was asked', async () => {
  const { folio, email, thread } = await setup();
  await email('Mark Dondero <mark@barker.example>', '2026-12-03T17:23:59Z', 'Meeting recap: thanks all.');
  let t = await thread();
  assert.equal(t.waiting, 'us', 'the message that opens the thread waits for an answer');
  await email('Chris Lundberg <chris@frakture.com>', '2026-12-09T15:45:21Z', 'Hey Mark -- is there an endpoint?', 'mark@barker.example');
  assert.equal((await thread()).waiting, 'client');
  await email('Mark Dondero <mark@barker.example>', '2026-12-09T18:23:37Z', 'I adjusted the site to read the query string. We would need to build an endpoint.');
  await email('Mark Dondero <mark@barker.example>', '2026-12-16T15:56:21Z', 'Chris – here are some more codes.');
  t = await thread();
  assert.equal(t.waiting, 'none', 'Mark answered and delivered; he asked nothing');
  assert.equal(t.unanswered, 0);
  assert.equal(t.ask, undefined);
  const asked = await email('Mark Dondero <mark@barker.example>', '2026-12-17T10:00:00Z', 'Which day works for the next check-in?');
  t = await thread();
  assert.equal(t.waiting, 'us');
  assert.equal(t.since, '2026-12-17T10:00:00.000Z');
  assert.equal(t.ask.path, asked);
  assert.equal(t.ask.who, 'mark@barker.example');
  assert.equal(t.ask.name, 'Mark Dondero');
  assert.ok(folio);
});

test('someone says whether a message needs a reply: "No reply needed" stops the clock, and a model never overrides a person', async () => {
  const { folio, email, thread } = await setup();
  await email('Chris Lundberg <chris@frakture.com>', '2026-12-09T15:45:21Z', 'Here is the plan.', 'mark@barker.example');
  const p = await email('Mark Dondero <mark@barker.example>', '2026-12-10T09:00:00Z', 'Looks good?');
  assert.equal((await thread()).waiting, 'us');
  await folio.setReply(p, { expected: false }, { actor });
  assert.equal((await thread()).waiting, 'none');
  assert.equal(await folio.setReply(p, { expected: true, ask: 'Approve?' }, { by: { type: 'model', id: 'm' }, onlyIfMissing: true }), null);
  const fyi = await email('Mark Dondero <mark@barker.example>', '2026-12-11T09:00:00Z', 'Attached is the spec.');
  await folio.setReply(fyi, { expected: true, ask: 'Mark wants the spec reviewed by Friday' }, { by: { type: 'model', id: 'm' } });
  const t = await thread();
  assert.equal(t.waiting, 'us');
  assert.equal(t.ask.text, 'Mark wants the spec reviewed by Friday');
  await assert.rejects(folio.setReply('notes/x.md', { expected: false }, { actor }), ValidationError);
  await assert.rejects(folio.setReply(p, { expected: 'no' }, { actor }), ValidationError);
});

test('a team update that records talking with the client (a meeting, a call) answers them', async () => {
  const { folio, clock, email, thread } = await setup();
  await email('Chris Lundberg <chris@frakture.com>', '2026-12-09T15:45:21Z', 'Here is the plan.', 'mark@barker.example');
  await email('Mark Dondero <mark@barker.example>', '2026-12-10T09:00:00Z', 'Can we meet Wednesday?');
  assert.equal((await thread()).waiting, 'us');
  clock.t = '2026-12-16T16:00:00.000Z';
  await folio.post('update', 'Dec 16 check-in held with Mark and Michelle.', { actor, clientContact: true });
  const t = await thread();
  assert.equal(t.waiting, 'client');
  assert.equal(t.last_out, '2026-12-16T16:00:00.000Z');
  const item = (await folio.comms({ team })).at(-1);
  assert.equal(item.thread, 'team', 'it stays with the team');
});
