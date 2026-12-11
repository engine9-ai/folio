import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, ValidationError, isDraftPath } from '../src/index.js';

let clock = 0;
const now = () => new Date(Date.UTC(2026, 10, 12, 15, 0, clock++)).toISOString();
const staff = { type: 'user', id: 'chris@engine9.ai' };
const agent = { type: 'agent', id: 'agent:cursor', on_behalf_of: 'chris@engine9.ai' };
const team = (channel, address) => channel === 'email' && /@engine9\.ai$/.test(address);

const make = async () => {
  const folio = await Folio.init(new MemoryFs(), { title: 'Pipeline', now, actor: staff });
  await folio.addCc('Tim Thornburg <tim@acme.org>', { actor: staff });
  return folio;
};

const email = (lines) => lines.join('\r\n');

test('an agent drafts a client message; nothing is sent until a person sends the draft', async () => {
  const folio = await make();
  await folio.receive({ channel: 'email', address: 'tim@acme.org' }, 'Where are we?');
  const d = await folio.draftClientMessage('Hi Tim, six questions: ...', { actor: agent });
  assert.ok(isDraftPath(d.path));
  assert.equal(d.draft.to, 'client');
  // Not in the conversation, not seen by the client, the client still waits.
  assert.equal((await folio.comms({ team })).some((m) => m.path === d.path), false);
  assert.equal((await folio.clientComms({ team })).length, 1);
  assert.equal((await folio.clientThread({ team })).waiting, 'us');
  const drafts = await folio.drafts();
  assert.equal(drafts.length, 1);
  await folio.editDraft(d.path, { text: 'Hi Tim, five questions: ...', actor: staff });
  const sent = await folio.sendDraft(d.path, { actor: staff });
  assert.deepEqual(sent.message.to, ['email:tim@acme.org']);
  assert.equal(sent.message.text, 'Hi Tim, five questions: ...');
  assert.equal(sent.message.drafted.by.id, 'agent:cursor');
  assert.equal(sent.message.author.id, 'chris@engine9.ai');
  assert.deepEqual(await folio.drafts(), []);
  assert.equal((await folio.clientThread({ team })).waiting, 'client');
  const item = (await folio.comms({ team })).find((m) => m.path === sent.path);
  assert.equal(item.drafted.by.id, 'agent:cursor');
});

test('a draft can be discarded, and sending needs someone on the client list', async () => {
  const folio = await Folio.init(new MemoryFs(), { title: 'No CCs', now, actor: staff });
  const d = await folio.draftClientMessage('Hello', { actor: agent });
  await assert.rejects(folio.sendDraft(d.path, { actor: staff }), ValidationError);
  assert.equal((await folio.drafts()).length, 1);
  await folio.discardDraft(d.path);
  assert.deepEqual(await folio.drafts(), []);
  await assert.rejects(folio.draftClientMessage('  ', { actor: agent }), ValidationError);
});

test('replied outside Folio: a required note stops the wait and stays with the team', async () => {
  const folio = await make();
  await folio.receive({ channel: 'email', address: 'tim@acme.org' }, 'Can you call me?');
  await assert.rejects(folio.markRepliedOutside('', { actor: staff }), ValidationError);
  await assert.rejects(folio.markRepliedOutside('called', { actor: staff }), ValidationError);
  await assert.rejects(folio.markRepliedOutside('Called Tim, agreed on Friday.', { actor: staff, at: '2030-01-01' }), ValidationError);
  const r = await folio.markRepliedOutside('Called Tim on his cell; agreed to test Friday with the October file.', { actor: staff });
  assert.equal(r.message.replied_outside, true);
  const t = await folio.clientThread({ team });
  assert.equal(t.waiting, 'client');
  assert.equal(t.sent, 0);
  assert.equal(t.answered_outside, 1);
  assert.match(t.last_outside.note, /Friday/);
  // The client never sees the note.
  assert.equal((await folio.clientComms({ team })).some((m) => /Friday/.test(m.text)), false);
});

test('an email from the team to the client, copied to the folio, counts as a reply; a forward still opens the thread', async () => {
  const folio = await make();
  await folio.add({ text: email(['From: Chris Lundberg <chris@engine9.ai>', 'To: folio+fol-x@engine9.ai', 'Subject: Fwd: Pipeline docs', 'Date: Wed, 11 Nov 2026 01:53:30 +0000', 'Message-ID: <a@x>', '', 'Begin forwarded message:', '', 'From: Tim Thornburg <tim@acme.org>', 'Subject: Pipeline docs', 'Date: October 29, 2026', '', 'Attached are the docs.', '']), as: 'auto' }, { actor: staff });
  assert.equal((await folio.clientThread({ team })).waiting, 'us');
  await folio.add({ text: email(['From: Chris Lundberg <chris@engine9.ai>', 'To: Tim Thornburg <tim@acme.org>', 'Cc: folio+fol-x@engine9.ai', 'Subject: Re: Pipeline docs', 'Date: Thu, 12 Nov 2026 10:00:00 +0000', 'Message-ID: <b@x>', '', 'Thanks Tim, testing this week.', '', '-----Original Message-----', 'From: Tim Thornburg <tim@acme.org>', 'Subject: Pipeline docs', '', 'Attached are the docs.', '']), as: 'auto' }, { actor: staff });
  const items = await folio.comms({ team });
  const reply = items.find((m) => /Re: Pipeline/.test(m.subject || ''));
  assert.equal(reply.thread, 'client');
  assert.equal(reply.direction, 'out');
  const t = await folio.clientThread({ team });
  assert.equal(t.waiting, 'client');
  assert.equal(t.first_reply, '2026-11-12T10:00:00.000Z');
  const seen = (await folio.clientComms({ team })).find((m) => m.direction === 'out');
  assert.equal(seen.from, 'Chris Lundberg');
});

test('a client draft is an email: its subject is a line of its own, lifted from a "Subject:" first line', async () => {
  const folio = await make();
  const d = await folio.draftClientMessage('Subject: SFTP: login works, listing does not\n\nHi Tim,\n\nThe bot can log in.', { actor: agent });
  assert.equal(d.draft.subject, 'SFTP: login works, listing does not');
  assert.equal(d.draft.text, 'Hi Tim,\n\nThe bot can log in.');
  // Text without a subject line keeps the subject; an explicit subject replaces it.
  await folio.editDraft(d.path, { text: 'Hi Tim,\n\nThe bot can log in, but not list.', actor: staff });
  assert.equal((await folio.drafts())[0].subject, 'SFTP: login works, listing does not');
  await folio.editDraft(d.path, { subject: '  SFTP\n listing  ', actor: staff });
  const [listed] = await folio.drafts();
  assert.equal(listed.subject, 'SFTP listing');
  assert.equal(listed.text, 'Hi Tim,\n\nThe bot can log in, but not list.');
  const sent = await folio.sendDraft(d.path, { actor: staff });
  assert.equal(sent.message.subject, 'SFTP listing');
  assert.equal(sent.message.text, 'Hi Tim,\n\nThe bot can log in, but not list.');
  const item = (await folio.comms({ team })).find((m) => m.path === sent.path);
  assert.equal(item.subject, 'SFTP listing');
  await assert.rejects(folio.draftClientMessage('Hi', { subject: 'x'.repeat(301), actor: agent }), ValidationError);
});

test('drafts written before subjects show the "Subject:" line as the subject, and send it that way', async () => {
  const folio = await make();
  const d = await folio.draftClientMessage('Hello Tim', { actor: agent });
  // As an older library wrote it: the subject inside the text.
  const raw = JSON.parse((await folio.fs.read(d.path)).text);
  await folio.fs.write(d.path, JSON.stringify({ ...raw, text: 'Subject: Old style\n\nHello Tim' }), {});
  const [listed] = await folio.drafts();
  assert.equal(listed.subject, 'Old style');
  assert.equal(listed.text, 'Hello Tim');
  const sent = await folio.sendDraft(d.path, { text: 'Hello Tim, edited', actor: staff });
  assert.equal(sent.message.subject, 'Old style');
  assert.equal(sent.message.text, 'Hello Tim, edited');
});

test('sending a draft with deliver: delivered before it is recorded, and a failed delivery keeps the draft', async () => {
  const folio = await make();
  await folio.addEmail({ from: 'Tim Thornburg <tim@acme.org>', to: 'chris@engine9.ai', subject: 'Missing gifts', message_id: '<tim-1@acme.org>', references: '<older@acme.org>', text: 'Where are the gifts?' }, { actor: staff });
  const ctx = await folio.replyContext({});
  assert.equal(ctx.message_id, '<tim-1@acme.org>');
  assert.deepEqual(ctx.references, ['<older@acme.org>', '<tim-1@acme.org>']);
  assert.equal(ctx.subject, 'Missing gifts');

  const d = await folio.draftClientMessage('Hi Tim, found them.', { subject: 'Re: Missing gifts', actor: agent });
  await assert.rejects(
    folio.sendDraft(d.path, { actor: staff, deliver: async () => { throw new Error('Gmail said no'); } }),
    /Gmail said no/
  );
  assert.equal((await folio.drafts()).length, 1, 'the draft stays when delivery fails');
  assert.equal((await folio.comms({ team })).filter((m) => m.kind === 'comment').length, 0, 'nothing is recorded as sent');

  let seen = null;
  const sent = await folio.sendDraft(d.path, { actor: staff, deliver: async (m) => { seen = m; return { channel: 'email', state: 'sent', message_id: '<fm.x.1@engine9.ai>', references: ctx.references }; } });
  assert.deepEqual(seen.to, ['email:tim@acme.org']);
  assert.equal(seen.subject, 'Re: Missing gifts');
  assert.equal(seen.text, 'Hi Tim, found them.');
  assert.equal(sent.message.delivery.message_id, '<fm.x.1@engine9.ai>');
  assert.deepEqual(await folio.drafts(), []);
  const item = (await folio.comms({ team })).find((m) => m.path === sent.path);
  assert.equal(item.delivery.state, 'sent');
  // The next email to the client replies to the one Folio sent.
  assert.equal((await folio.replyContext({})).message_id, '<fm.x.1@engine9.ai>');
});

test('replyContext is null when the client thread has no email', async () => {
  const folio = await make();
  await folio.receive({ channel: 'email', address: 'tim@acme.org' }, 'Where are we?');
  assert.equal(await folio.replyContext({}), null);
});

test('a draft sent from someone’s own mail is marked sent: no longer awaiting approval, on the client thread', async () => {
  const folio = await make();
  await folio.receive({ channel: 'email', address: 'tim@acme.org' }, 'The SFTP login works but listing fails.', { at: '2026-11-12T13:00:00Z' });
  const d = await folio.draftClientMessage('Subject: SFTP access\n\nHi Tim, can you check the root permissions?', { actor: agent });
  await assert.rejects(folio.markDraftSent(d.path, { actor: staff, at: '2030-01-01' }), ValidationError);
  const r = await folio.markDraftSent(d.path, { actor: staff, at: '2026-11-12T14:00:00Z', how: 'Email from marisa@engine9.ai', awaitReply: true });
  assert.deepEqual(await folio.drafts(), []);
  assert.equal(r.message.subject, 'SFTP access');
  assert.equal(r.message.at, '2026-11-12T14:00:00.000Z');
  assert.deepEqual(r.message.to, ['email:tim@acme.org']);
  assert.equal(r.message.delivery.channel, 'email');
  assert.equal(r.message.delivery.mode, 'manual');
  assert.equal(r.message.delivery.how, 'Email from marisa@engine9.ai');
  assert.equal(r.message.drafted.by.id, 'agent:cursor');
  assert.equal(r.waiting_on, 'client');
  const item = (await folio.comms({ team })).find((m) => m.path === r.path);
  assert.equal(item.thread, 'client');
  assert.equal(item.direction, 'out');
  assert.equal((await folio.clientThread({ team })).waiting, 'client');
  const { manifest } = await folio.manifest();
  assert.equal(manifest.waiting_on, 'client');
  assert.equal(manifest.status, 'waiting');
});

test('waiting on the client: set when a question is sent, cleared (and reopened) when they answer', async () => {
  const folio = await make();
  await folio.setStatus('active');
  const d = await folio.draftClientMessage('Can you send the October file?', { actor: agent });
  const sent = await folio.sendDraft(d.path, { actor: staff, awaitReply: true });
  assert.equal(sent.waiting_on, 'client');
  let { manifest } = await folio.manifest();
  assert.equal(manifest.status, 'waiting');
  assert.equal(manifest.waiting_on, 'client');
  // Closed before they answered: stays Completed, still waiting on them.
  await folio.setStatus('completed');
  assert.equal(await folio.awaitClient({ actor: staff }), null);
  // Their answer needs us again, even though it was closed.
  const m = await folio.clientAnswered();
  assert.equal(m.status, 'active');
  assert.equal(m.waiting_on, undefined);
  assert.equal(await folio.clientAnswered(), null);
  // A message sent without waiting leaves the status alone.
  const d2 = await folio.draftClientMessage('Fixed, thanks!', { actor: agent });
  const s2 = await folio.sendDraft(d2.path, { actor: staff });
  assert.equal(s2.waiting_on, undefined);
  ({ manifest } = await folio.manifest());
  assert.equal(manifest.status, 'active');
});

test('a draft with a Cc line: To and Cc split, team CCs may be Cc’d, and the message records both', async () => {
  const folio = await make();
  await folio.addCc('Ann Lee <ann@acme.org>', { actor: staff });
  await folio.addCc('Bo Park <bo@acme.org>', { actor: staff });
  await folio.addCc({ channel: 'email', address: 'marisa@engine9.ai', name: 'Marisa', audience: 'team' }, { actor: staff });
  // "client" with a Cc list: everyone on the client list who is not Cc'd is on To.
  const d = await folio.draftClientMessage('Hi Tim', { cc: ['email:ann@acme.org', 'bo@acme.org', 'marisa@engine9.ai'], actor: agent });
  assert.deepEqual(d.draft.cc, ['email:ann@acme.org', 'bo@acme.org', 'marisa@engine9.ai']);
  assert.deepEqual((await folio.drafts())[0].cc, d.draft.cc);
  let delivered = null;
  const sent = await folio.sendDraft(d.path, { actor: staff, deliver: async (m) => ((delivered = m), { channel: 'email', state: 'sent' }) });
  assert.deepEqual(delivered.to, ['email:tim@acme.org']);
  assert.deepEqual(delivered.cc, ['email:ann@acme.org', 'email:bo@acme.org', 'email:marisa@engine9.ai']);
  // Recorded: every client contact it reached in `to`, and who was on Cc.
  assert.deepEqual(sent.message.to, ['email:tim@acme.org', 'email:ann@acme.org', 'email:bo@acme.org']);
  assert.deepEqual(sent.message.cc, delivered.cc);
  const item = (await folio.comms({ team })).find((m) => m.path === sent.path);
  assert.deepEqual(item.cc, delivered.cc);
});

test('Cc: explicit To wins over Cc, unknown or non-email Ccs are refused, and Cc can be edited away', async () => {
  const folio = await make();
  await folio.addCc('Ann Lee <ann@acme.org>', { actor: staff });
  const d = await folio.draftClientMessage('Hi', { to: ['email:tim@acme.org'], cc: ['tim@acme.org', 'ann@acme.org'], actor: agent });
  let delivered = null;
  const deliver = async (m) => ((delivered = m), { channel: 'email', state: 'sent' });
  // Everyone on Cc and nobody on To is refused.
  const all = await folio.draftClientMessage('Hi', { cc: ['tim@acme.org', 'ann@acme.org'], actor: agent });
  await assert.rejects(folio.sendDraft(all.path, { actor: staff, deliver }), /put at least one on To/);
  await folio.addCc('#acme', { actor: staff });
  await assert.rejects(folio.sendDraft(d.path, { cc: ['nobody@else.org'], actor: staff, deliver }), /not CC’d on this folio by email/);
  await assert.rejects(folio.sendDraft(d.path, { cc: ['slack:#acme'], actor: staff, deliver }), /not CC’d on this folio by email/);
  const sent = await folio.sendDraft(d.path, { actor: staff, deliver });
  assert.deepEqual(delivered.to, ['email:tim@acme.org']);
  assert.deepEqual(delivered.cc, ['email:ann@acme.org']);
  assert.deepEqual(sent.message.to, ['email:tim@acme.org', 'email:ann@acme.org']);
  const e = await folio.editDraft(all.path, { cc: [], actor: staff });
  assert.equal(e.draft.cc, undefined);
  const plain = await folio.sendDraft(all.path, { to: ['tim@acme.org', 'ann@acme.org'], actor: staff });
  assert.equal(plain.message.cc, undefined);
  assert.deepEqual(plain.message.to, ['email:tim@acme.org', 'email:ann@acme.org']);
});

test('Cc is email only, and marking a draft sent records its Cc line', async () => {
  const folio = await make();
  await folio.addCc('Ann Lee <ann@acme.org>', { actor: staff });
  await assert.rejects(folio.draftClientMessage('Hi', { channel: 'asana', cc: ['ann@acme.org'], actor: agent }), /Only an email has a Cc line/);
  const d = await folio.draftClientMessage('Hi Tim', { to: ['tim@acme.org'], cc: ['ann@acme.org'], actor: agent });
  const r = await folio.markDraftSent(d.path, { how: 'from my own mail', actor: staff });
  assert.deepEqual(r.message.to, ['email:tim@acme.org', 'email:ann@acme.org']);
  assert.deepEqual(r.message.cc, ['email:ann@acme.org']);
});
