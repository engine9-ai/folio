import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, ValidationError, scrubText, stripSessionParams, validateFolio } from '../src/index.js';

const now = () => '2026-12-16T16:34:10.000Z';
const actor = { type: 'agent', id: 'agent:test', on_behalf_of: 'chris@engine9.ai' };
const make = async () => {
  const fs = new MemoryFs();
  await Folio.init(fs, { title: 'Testing', now });
  return { fs, folio: await Folio.open(fs, { now }) };
};
const LO = 'https://secure2.convio.net/nparkf/admin/Donation2Preview?mfc_pref=T&idb=2018550800&df_preview=pg&df_id=15201&15201.donation=form1';

test('session parameters come out of links in what people write; the rest of the link is kept', () => {
  const r = stripSessionParams(`Tested on ${LO}. Also (https://x.example/a;jsessionid=AB12?sid=9&page=2) and https://ok.example/?a=1`);
  assert.equal(r.text, 'Tested on https://secure2.convio.net/nparkf/admin/Donation2Preview?mfc_pref=T&df_preview=pg&df_id=15201&15201.donation=form1. Also (https://x.example/a?page=2) and https://ok.example/?a=1');
  assert.equal(r.total, 3);
  assert.deepEqual(r.removed.map((l) => l.params), [['idb'], ['jsessionid', 'sid']]);
  // HTML keeps working, signed URLs lose their signature, a link with nothing else keeps no "?".
  assert.equal(stripSessionParams('<a href="https://h.example/p?sid=9&amp;x=2">').text, '<a href="https://h.example/p?x=2">');
  assert.equal(stripSessionParams('https://b.s3.amazonaws.com/f.png?X-Amz-Signature=ab&X-Amz-Credential=cd').text, 'https://b.s3.amazonaws.com/f.png');
  // Only with links: true; emails and files keep their links as received.
  assert.equal(scrubText(LO).total, 0);
  assert.equal(scrubText(LO, { links: true }).removed.SESSION_PARAM, 1);
});

test('a comment with a session link is posted without it, and says so', async () => {
  const { folio } = await make();
  const r = await folio.post('comment', `Preview: ${LO}`, { actor });
  assert.equal(r.removed.SESSION_PARAM, 1);
  assert.deepEqual(r.links[0].params, ['idb']);
  assert.doesNotMatch(r.message.text, /idb=/);
});

test('a test attempt is a message of kind test: fields, evidence files and references to other systems', async () => {
  const { fs, folio } = await make();
  const r = await folio.post('test', '', {
    actor,
    test: { result: 'FAIL', tried: 'A $25 gift on form 15221 in preview', url: LO, environment: 'Luminate preview', expected: 'Redirect to giftacode.com with a code', actual: 'Redirected without a code' },
    refs: [{ system: 'cloudflare-queue', type: 'message', id: 'printondemand-hits/7f3a' }, { system: 'engine9', type: 'flow_run', id: 'run-123', url: 'https://conductor.engine9.io/runs/run-123' }],
    files: [{ name: 'thank-you.png', type: 'image/png', data: new Uint8Array([137, 80, 78, 71]) }],
  });
  assert.equal(r.path, 'comms/2026-12-16-163410-fail-a-25-gift-on-form-15221-in-preview.test.json');
  assert.equal(r.message.text, 'Fail: A $25 gift on form 15221 in preview');
  assert.equal(r.message.test.result, 'fail');
  assert.doesNotMatch(r.message.test.url, /idb=/);
  assert.equal(r.removed.SESSION_PARAM, 1);
  assert.deepEqual(r.links[0].params, ['idb']); // a link in the test's fields is reported like one in the text
  assert.deepEqual(r.message.attachments, ['attachments/2026-12-16-163410-fail-a-25-gift-on-form-15221-in-preview/thank-you.png']);
  assert.ok(await fs.exists(r.message.attachments[0]));
  assert.equal(r.message.refs.length, 2);

  const [item] = (await folio.comms()).filter((m) => m.kind === 'test');
  assert.equal(item.thread, 'team');
  assert.equal(item.test.actual, 'Redirected without a code');
  assert.equal(item.refs[0].system, 'cloudflare-queue');
  assert.equal((await validateFolio(fs)).problems.filter((p) => p.level !== 'info').length, 0);
});

test('test attempts and refs are checked', async () => {
  const { folio } = await make();
  await assert.rejects(folio.post('test', 'Tried it', { actor }), ValidationError);
  await assert.rejects(folio.post('test', 'Tried it', { actor, test: { result: 'maybe' } }), /pass, fail, partial, blocked/);
  await assert.rejects(folio.post('comment', 'Hi', { actor, test: { result: 'pass' } }), /Only a message of kind "test"/);
  await assert.rejects(folio.post('comment', 'Hi', { actor, refs: [{ id: 'x' }] }), /names its system/);
  await assert.rejects(folio.post('comment', 'Hi', { actor, refs: [{ system: 'engine9' }] }), /id, its url or both/);
  // refs are for any message
  const ok = await folio.post('agent', 'Ran the flow', { actor, refs: [{ system: 'engine9', id: 'run-1' }] });
  assert.deepEqual(ok.message.refs, [{ system: 'engine9', id: 'run-1' }]);
});

test('planAttachments names the paths before the bytes arrive, and refuses what would not be kept as is', async () => {
  const { folio } = await make();
  const plan = folio.planAttachments(['shot.png', 'notes.txt'], { text: 'Form 15221 redirects without a code' });
  assert.equal(plan.folder, 'attachments/2026-12-16-163410-form-15221-redirects-without-a-code');
  assert.deepEqual(plan.files.map((f) => f.path), [`${plan.folder}/shot.png`, `${plan.folder}/notes.txt`]);
  assert.throws(() => folio.planAttachments(['hits.csv'], { text: 'x' }), /data file or log/);
  assert.throws(() => folio.planAttachments(['id_rsa'], { text: 'x' }), /key or credential/);
  assert.throws(() => folio.planAttachments(['a.png', 'A.png'], { text: 'x' }), /named twice/);
  // The test's headline names the folder when the message has no text of its own.
  assert.match(folio.planAttachments(['a.png'], { kind: 'test', test: { result: 'pass', tried: 'Form 15201' } }).folder, /-pass-form-15201$/);
});

test('validate warns when a message names a file that never arrived', async () => {
  const { fs, folio } = await make();
  const plan = folio.planAttachments(['shot.png'], { text: 'Evidence' });
  await folio.post('comment', 'Evidence', { actor, at: plan.at, attachments: plan.files.map((f) => f.path) });
  const issues = (await validateFolio(fs)).problems.filter((p) => p.code === 'message_attachment_missing');
  assert.equal(issues.length, 1);
});
