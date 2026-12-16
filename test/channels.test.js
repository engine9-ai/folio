import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL_LIST, Folio, MemoryFs, ValidationError, changeFolderContext, channelDef, mergeContext, normalizeChannel, resolveChannel, threadKey, validateManifest } from '../src/index.js';

let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 11, 15, 0, clock++)).toISOString();
const staff = { type: 'user', id: 'chris@engine9.ai' };
const agent = { type: 'agent', id: 'agent:claude', on_behalf_of: 'chris@engine9.ai' };
const team = (channel, address) => channel === 'email' && /@engine9\.ai$/.test(address);
const TASK = 'https://app.asana.com/1/105026489282328/project/1182467143797441/task/1221058679987376';

const asanaFolio = async () => {
  const folio = await Folio.init(new MemoryFs(), { title: 'Gift Letter Code', now, actor: staff });
  await folio.setStatus('active');
  await folio.setChannel({ type: 'asana', ref: TASK }, { actor: staff });
  return folio;
};

test('every channel definition is complete', () => {
  for (const c of CHANNEL_LIST) {
    assert.match(c.id, /^[a-z][a-z0-9_-]*$/);
    for (const k of ['label', 'noun', 'to', 'format']) assert.ok(c[k], `${c.id}.${k}`);
    assert.ok(['contacts', 'thread'].includes(c.to));
    assert.ok(Array.isArray(c.format.rules) && c.format.rules.length);
  }
  assert.equal(channelDef('email').subject, true);
  assert.equal(channelDef('asana').subject, false);
  // A channel no longer defined still reads, as "other" under its own name.
  assert.equal(channelDef('basecamp').label, 'Basecamp');
  assert.equal(channelDef('basecamp').to, 'thread');
});

test('a channel setting is checked: a ref must be that channel’s kind of link', () => {
  assert.deepEqual(normalizeChannel('Asana'), { type: 'asana' });
  assert.deepEqual(normalizeChannel({ type: 'asana', name: ' M+R  Asana ', ref: TASK }), { type: 'asana', name: 'M+R Asana', ref: TASK });
  assert.throws(() => normalizeChannel({ type: 'asana', ref: 'https://example.com/x' }), ValidationError);
  assert.throws(() => normalizeChannel({ type: 'email', ref: 'https://example.com/x' }), ValidationError);
  assert.throws(() => normalizeChannel({ type: 'asana', token: 'x' }), ValidationError);
  assert.throws(() => normalizeChannel({}), ValidationError);
  assert.deepEqual(normalizeChannel({ type: 'basecamp', ref: 'https://3.basecamp.com/1/buckets/2' }).type, 'basecamp');
});

test('an email channel names the address the team writes from; a folder’s is inherited', () => {
  assert.deepEqual(normalizeChannel({ type: 'email', address: ' Support@Example.org ' }), { type: 'email', address: 'support@example.org' });
  assert.throws(() => normalizeChannel({ type: 'email', address: 'not an address' }), ValidationError);
  assert.throws(() => normalizeChannel({ type: 'email', address: 'a@x.org, b@x.org' }), ValidationError);
  assert.throws(() => normalizeChannel({ type: 'asana', address: 'support@example.org' }), ValidationError);
  const layers = [{ path: 'acme', channel: { type: 'email', name: 'Support', address: 'support@example.org' } }];
  const r = resolveChannel(layers, { type: 'email' });
  assert.equal(r.address, 'support@example.org');
  assert.equal(r.from, 'acme');
  assert.equal(resolveChannel(layers, { type: 'email', address: 'sales@example.org' }).address, 'sales@example.org');
  // Another channel on the folio replaces the folder's email, address and all.
  assert.equal(resolveChannel(layers, { type: 'asana', ref: TASK }).address, undefined);
  assert.deepEqual(changeFolderContext({}, { channel: { type: 'email', address: 'support@example.org' } }).channel, { type: 'email', address: 'support@example.org' });
});

test('the channel is inherited from folders, nearest winning; same type adds, another type replaces', () => {
  assert.equal(resolveChannel([], null).type, 'email');
  assert.equal(resolveChannel([], null).default, true);
  const layers = [{ path: 'accounts', channel: { type: 'slack', name: 'Shared Slack' } }, { path: 'accounts/mrss', channel: { type: 'asana', name: 'M+R Asana' } }];
  const r = resolveChannel(layers, { type: 'asana', ref: TASK });
  assert.equal(r.type, 'asana');
  assert.equal(r.name, 'M+R Asana');
  assert.equal(r.ref, TASK);
  assert.equal(r.from, 'accounts/mrss');
  assert.equal(r.label, 'M+R Asana');
  assert.equal(r.def.subject, false);
  assert.equal(resolveChannel(layers, { type: 'email' }).type, 'email');
  assert.equal(resolveChannel(layers, { type: 'email' }).from, 'folio');
  // A folder's context keeps a channel; null clears it.
  const ctx = changeFolderContext({}, { channel: { type: 'asana', name: 'M+R Asana' } });
  assert.deepEqual(ctx.channel, { type: 'asana', name: 'M+R Asana' });
  assert.equal(changeFolderContext(ctx, { channel: null }).channel, undefined);
  assert.deepEqual(changeFolderContext(ctx, { contacts: [{ name: 'Michelle' }] }).channel, ctx.channel);
  const merged = mergeContext([{ path: 'accounts/mrss', context: ctx }], { channel: { type: 'asana', ref: TASK } });
  assert.equal(merged.channel.type, 'asana');
  assert.equal(merged.channel.ref, TASK);
});

test('folio.json channel is validated and recorded in history', async () => {
  const folio = await asanaFolio();
  const { manifest } = await folio.manifest();
  assert.deepEqual(manifest.channel, { type: 'asana', ref: TASK });
  assert.deepEqual(validateManifest({ ...manifest, channel: { type: 'asana', ref: 'nope' } }).map((p) => p.code), ['manifest_channel']);
  assert.equal((await folio.channel()).type, 'asana');
  assert.equal((await folio.overview()).channel.type, 'asana');
  await folio.setChannel(null, { actor: staff });
  assert.equal((await folio.manifest()).manifest.channel, undefined);
  assert.equal((await folio.channel()).type, 'email');
});

test('an Asana draft has no subject, goes to the task, and is marked posted with a link', async () => {
  const folio = await asanaFolio();
  await assert.rejects(folio.draftClientMessage('Subject: Backfill\n\nThe column is live.', { actor: agent }), /no subject line/);
  await assert.rejects(folio.draftClientMessage('The column is live.', { subject: 'Backfill', actor: agent }), ValidationError);
  const d = await folio.draftClientMessage('The column is live. Can someone give our RE user query rights?', { actor: agent });
  assert.equal(d.draft.channel, 'asana');
  assert.equal((await folio.drafts())[0].channel, 'asana');
  await assert.rejects(folio.editDraft(d.path, { subject: 'x', actor: staff }), ValidationError);
  // No CCs: the folio's task is who it goes to, and where it was posted.
  const r = await folio.markDraftSent(d.path, { actor: agent, awaitReply: true });
  assert.deepEqual(r.message.to, [threadKey('asana')]);
  assert.equal(r.message.subject, undefined);
  assert.equal(r.message.delivery.channel, 'asana');
  assert.equal(r.message.delivery.mode, 'manual');
  assert.equal(r.message.delivery.ref, TASK);
  assert.equal(r.message.author.id, 'agent:claude');
  assert.equal(r.waiting_on, 'client');
  const item = (await folio.comms({ team })).find((m) => m.path === r.path);
  assert.equal(item.thread, 'client');
  assert.equal(item.direction, 'out');
  assert.equal((await folio.clientThread({ team })).waiting, 'client');
  assert.equal((await folio.clientComms({ team })).length, 1);
});

test('a reply copied in from Asana is the client’s, reopens the folio, and is not stored twice', async () => {
  const folio = await asanaFolio();
  const d = await folio.draftClientMessage('Can you export the query?', { actor: agent });
  await folio.markDraftSent(d.path, { actor: staff, awaitReply: true });
  assert.equal((await folio.manifest()).manifest.status, 'waiting');
  await assert.rejects(folio.recordClientReply('Sure', { actor: agent }), /who wrote it/);
  await assert.rejects(folio.recordClientReply('Sure', { from: 'Michelle', at: '2030-01-01', actor: agent }), ValidationError);
  const r = await folio.recordClientReply('Sure, attaching it Monday.', { from: 'Michelle Hertel', ref: `${TASK}/comment/2`, actor: agent });
  assert.equal(r.message.author.name, 'Michelle Hertel');
  assert.equal(r.message.author.channel, 'asana');
  assert.equal(r.message.from_client.recorded_by.id, 'agent:claude');
  assert.equal(r.waiting_on, null);
  const { manifest } = await folio.manifest();
  assert.equal(manifest.status, 'active');
  assert.equal(manifest.waiting_on, undefined);
  const item = (await folio.comms({ team })).find((m) => m.path === r.path);
  assert.equal(item.thread, 'client');
  assert.equal(item.direction, 'in');
  assert.equal((await folio.clientThread({ team })).waiting, 'none', 'an answer that asks nothing leaves nobody waiting');
  await folio.recordClientReply('Could you confirm the file format?', { from: 'Michelle Hertel', ref: `${TASK}/comment/3`, actor: agent });
  assert.equal((await folio.clientThread({ team })).waiting, 'us');
  const client = await folio.clientComms({ team });
  assert.equal(client.at(-1).from, 'Michelle Hertel');
  const again = await folio.recordClientReply('Sure, attaching it Monday.', { from: 'Michelle Hertel', ref: `${TASK}/comment/2`, actor: agent });
  assert.equal(again.duplicate, true);
});

test('email stays as it was: a draft with a subject, sent to the client CCs', async () => {
  const folio = await Folio.init(new MemoryFs(), { title: 'Pipeline', now, actor: staff });
  await folio.addCc('Tim <tim@acme.org>', { actor: staff });
  const d = await folio.draftClientMessage('Subject: SFTP\n\nHi Tim, ...', { actor: agent });
  assert.equal(d.draft.channel, undefined);
  assert.equal(d.draft.subject, 'SFTP');
  const r = await folio.markDraftSent(d.path, { actor: staff, how: 'my own mail' });
  assert.deepEqual(r.message.to, ['email:tim@acme.org']);
  assert.equal(r.message.subject, 'SFTP');
  assert.equal(r.message.delivery.channel, 'email');
});

test('one channel and one thread per folio: a task is never inherited, set on a folder, or swapped per message', async () => {
  // A folder names the channel, never a task.
  assert.throws(() => changeFolderContext({}, { channel: { type: 'asana', name: 'M+R Asana', ref: TASK } }), /belongs to one folio/);
  // A folio above (or a folder) passes on the channel, not its task.
  const r = resolveChannel([{ path: 'mrss/parent-folio', channel: { type: 'asana', name: 'M+R Asana', ref: TASK } }], null);
  assert.equal(r.type, 'asana');
  assert.equal(r.name, 'M+R Asana');
  assert.equal(r.ref, undefined);
  // A draft written for another channel than the folio's is refused, whether marked sent or sent.
  const folio = await asanaFolio();
  await folio.setChannel(null, { actor: staff });
  await folio.addCc('Tim <tim@acme.org>', { actor: staff });
  const emailDraft = await folio.draftClientMessage('Hi Tim', { actor: agent });
  await folio.setChannel({ type: 'asana', ref: TASK }, { actor: staff });
  await assert.rejects(folio.markDraftSent(emailDraft.path, { actor: staff }), /written for Email, but this folio talks to its client on Asana/);
  await assert.rejects(folio.sendDraft(emailDraft.path, { actor: staff, channel: { type: 'asana' } }), /one channel/);
  // markDraftSent takes no task of its own: the folio's is recorded.
  const d = await folio.draftClientMessage('Posted', { actor: agent });
  const sent = await folio.markDraftSent(d.path, { actor: staff, channel: { type: 'asana', ref: TASK } });
  assert.equal(sent.message.delivery.ref, TASK);
});
