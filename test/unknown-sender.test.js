import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs } from '../src/index.js';

const now = () => '2026-12-15T15:00:00.000Z';
const sam = { type: 'user', id: 'sam@agency.example' };
const enc = (s) => new TextEncoder().encode(s);
const email = ({ from = 'Lee New <lee@client.example>', id = 'u1', subject = 'Screenshot of the error' } = {}) =>
  enc([`From: ${from}`, 'To: folio+fol-1@engine9.io', `Subject: ${subject}`, 'Date: Tue, 15 Dec 2026 09:15:00 +0000', `Message-ID: <${id}@client.example>`, '', 'The import failed again last night; the error is below.', ''].join('\r\n'));

test('an email from someone the host could not place is pending: in the conversation, not the client thread, until accepted', async () => {
  const seen = [];
  const folio = await Folio.init(new MemoryFs(), { title: 'Unknown sender', now });
  folio.onMessage = (m) => seen.push(m);
  const [r] = await folio.add({ name: 'message.eml', type: 'message/rfc822', data: email(), unknown_sender: { reason: 'client_domain', pending: true } }, { actor: { type: 'person', channel: 'email', id: 'lee@client.example' }, via: 'test' });
  assert.equal(seen[0].pending, true, 'the host is told, so it passes nothing on');

  const [item] = await folio.comms();
  assert.equal(item.pending, true);
  assert.deepEqual(item.unknown_sender, { reason: 'client_domain', pending: true, at: now() });
  assert.equal(item.thread, 'client');
  assert.equal(await folio.clientThread(), null, 'a pending email does not set the client waiting');
  assert.deepEqual(await folio.clientComms(), [], 'nor does the client see it');

  const ok = await folio.acceptEmail(r.path, { actor: sam });
  assert.equal(ok.unknown_sender.pending, false);
  assert.deepEqual(ok.unknown_sender.accepted, { by: { type: 'user', id: 'sam@agency.example' }, at: now() });
  assert.equal(ok.headers.message_id, '<u1@client.example>');
  const [after] = await folio.comms();
  assert.equal(after.pending, undefined);
  assert.equal((await folio.clientThread()).waiting, 'us');
  assert.equal((await folio.acceptEmail(r.path, { actor: sam })).already, true, 'accepting twice changes nothing');
});

test('a flagged email that is not pending (a new sender on the team) is in the conversation as usual; an ordinary email cannot be accepted', async () => {
  const folio = await Folio.init(new MemoryFs(), { title: 'New staff', now });
  const [r] = await folio.add({ name: 'message.eml', type: 'message/rfc822', data: email({ from: 'New Hire <new@agency.example>', id: 'n1' }), unknown_sender: { reason: 'team_domain', pending: false } }, { via: 'test' });
  const [item] = await folio.comms();
  assert.equal(item.pending, undefined);
  assert.equal(item.unknown_sender.reason, 'team_domain');
  const [plain] = await folio.add({ name: 'message.eml', type: 'message/rfc822', data: email({ id: 'p1', subject: 'Plain' }) }, { via: 'test' });
  await assert.rejects(folio.acceptEmail(plain.path), /not waiting to be accepted/);
  await assert.rejects(folio.acceptEmail('notes/x.md'), /comms\/\*\.email\.json/);
  assert.equal((await folio.acceptEmail(r.path)).unknown_sender.pending, false);
});
