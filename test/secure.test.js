import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, SECRET_REF, replaceTexts, secretRef, secretRefsIn, secureTexts } from '../src/index.js';

const now = () => '2026-12-09T15:00:00.000Z';
const actor = { type: 'user', id: 'sam@agency.example' };
const REF = secretRef({ vault: 'folio-intake', name: 'fol-abc123-test-codes-x7k2', label: 'Barker test codes' });
// Built at runtime so secret scanners don't flag a made-up key in the source.
const STRIPE_LIKE = ['sk', 'live', '51H8abcdEFGHijklMNOPqrstUV'].join('_');
const CODES = '6QUDS8\nMB3X37\n372737';

const held = () => {
  const got = [];
  return { got, async put(bytes, meta) { got.push(meta); return { store: 'test', key: `k${got.length}`, expires_at: '2026-12-23T00:00:00.000Z' }; } };
};

const make = async ({ hold = null } = {}) => {
  const fs = new MemoryFs();
  await Folio.init(fs, { title: 'Premium pilot', now, actor });
  return { fs, folio: new Folio(fs, { now, hold }) };
};

const EML = (body, subject = 'RE: Follow-Up from Todays Meeting') =>
  [
    'From: Mark Dondero <mark@barker.example>',
    'To: marisa@agency.example',
    `Subject: ${subject}`,
    'Date: Tue, 08 Dec 2026 16:22:37 +0000',
    'Message-ID: <m1@barker.example>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    body,
  ].join('\r\n');

test('references: made safely, found again, and only exact text of four characters or more is taken', () => {
  assert.equal(REF, '[🔒 Barker test codes](secrets:folio-intake/fol-abc123-test-codes-x7k2)');
  assert.equal(secretRef({ vault: 'v1', name: 'n1', label: 'a [b]\nc' }), '[🔒 a b c](secrets:v1/n1)');
  assert.throws(() => secretRef({ vault: 'Bad Vault', name: 'n', label: 'x' }));
  assert.deepEqual(secretRefsIn(`see ${REF} and ${REF}`).map((r) => [r.vault, r.name, r.label]), [['folio-intake', 'fol-abc123-test-codes-x7k2', 'Barker test codes']]);
  assert.throws(() => secureTexts([]), /exact text/);
  assert.throws(() => secureTexts(['abc']), /at least 4/);
  assert.deepEqual(secureTexts(['6QUDS8', '6QUDS8 MB3X37', '6QUDS8']), ['6QUDS8 MB3X37', '6QUDS8'], 'unique, longest first');
  assert.deepEqual(replaceTexts('a 6QUDS8 MB3X37 b 6QUDS8', secureTexts(['6QUDS8', '6QUDS8 MB3X37']), 'R'), { text: 'a R b R', count: 2 });
  assert.ok(SECRET_REF.global);
});

test('an email: the codes leave its record, summary and the email itself, which becomes a text copy', async () => {
  const { fs, folio } = await make();
  const [r] = await folio.add({ name: 'm.eml', data: new TextEncoder().encode(EML(`Marisa -\n\nHere are some test codes:\n${CODES}\n\nThe demo site is https://www.giftacode.example/npf\n`)) }, { actor });
  await folio.setEmailSummary(r.path, `Mark sent test codes ${CODES.replace(/\n/g, ' ')} and the demo site.`, { actor });
  const texts = ['6QUDS8', 'MB3X37', '372737'];

  const dry = await folio.secureText(r.path, { texts, ref: REF, dryRun: true });
  assert.equal(dry.replaced, 9, 'record text, summary and the email itself, three codes each');
  assert.match((await fs.read(r.path)).text, /6QUDS8/, 'a dry run writes nothing');

  const done = await folio.secureText(r.path, { texts, ref: REF, note: 'Text was moved to Secrets.' });
  assert.deepEqual(done.files, [r.path, r.original]);
  assert.equal(done.held, null);
  const rec = JSON.parse((await fs.read(r.path)).text);
  for (const t of texts) {
    assert.ok(!rec.text.includes(t) && !rec.summary.text.includes(t));
    assert.ok(!(await fs.read(r.original)).text.includes(t));
  }
  assert.match(rec.text, /Here are some test codes:\n\[🔒 Barker test codes\]\(secrets:folio-intake\//);
  assert.equal(rec.original.copy, 'text');
  assert.deepEqual(rec.original.held, { where: 'not_kept' });
  const eml = (await fs.read(r.original)).text;
  assert.match(eml, /^Subject: RE: Follow-Up from Todays Meeting/m);
  assert.match(eml, /X-Folio-Copy: text copy/);
  assert.match(eml, /Text was moved to Secrets\./);
  assert.match(eml, /giftacode\.example/, 'the rest is kept');

  // A mistyped piece among right ones: nothing changes.
  await assert.rejects(folio.secureText(r.path, { texts: ['giftacode.example/npf', 'NOPE-1234'], ref: REF }), /1 of the 2 pieces of text was not found/);
  assert.match((await fs.read(r.path)).text, /giftacode\.example\/npf/);

  // Twice: the copy is rebuilt from the copy, with one footer.
  await folio.add({ text: 'Also the backup code BKP-9911.', as: 'comment' }, { actor });
  await assert.rejects(folio.secureText(r.path, { texts: ['BKP-9911'], ref: REF }), /None of the text was found/);
  const again = await folio.secureText(r.path, { texts: ['giftacode.example/npf'], ref: REF });
  assert.equal(again.replaced, 2);
  assert.equal(((await fs.read(r.original)).text.match(/Folio kept this text copy/g) || []).length, 1);
});

test('an email whose original was held gives the held original back for the host to delete; a subject is replaced too', async () => {
  const hold = held();
  const { fs, folio } = await make({ hold });
  const [r] = await folio.add({ name: 'm.eml', data: new TextEncoder().encode(EML(`Key ${STRIPE_LIKE}, gate code 8842#\n`, 'Gate code 8842#')) }, { actor });
  assert.equal(hold.got.length, 1, 'held because of the key');
  const done = await folio.secureText(r.path, { texts: ['8842#'], ref: REF });
  assert.equal(done.held.key, 'k1');
  const rec = JSON.parse((await fs.read(r.path)).text);
  assert.equal(rec.headers.subject, `Gate code ${REF}`);
  assert.ok(!(await fs.read(r.original)).text.includes('8842#'));
  assert.match((await fs.read(r.original)).text, /^Subject: Gate code \[🔒/m);
});

test('notes, README and comments; nothing else, and a changed file is not overwritten', async () => {
  const { fs, folio } = await make();
  await fs.write('notes/access.md', '# Access\n\nWiFi: guest / Tr0ub4dor&3\n');
  const n = await folio.secureText('notes/access.md', { texts: ['Tr0ub4dor&3'], ref: REF });
  assert.equal(n.replaced, 1);
  assert.equal((await fs.read('notes/access.md')).text, `# Access\n\nWiFi: guest / ${REF}\n`);
  const [c] = await folio.add({ text: 'Door code is 4471-22', as: 'comment' }, { actor });
  await folio.secureText(c.path, { texts: ['4471-22'], ref: REF });
  assert.match(JSON.parse((await fs.read(c.path)).text).text, /Door code is \[🔒/);
  await assert.rejects(folio.secureText('folio.json', { texts: ['Premium'], ref: REF }), /not text Folio can change/);
  await assert.rejects(folio.secureText('notes/access.md', { texts: ['guest'], ref: 'secrets:x/y' }), /secret reference/);
  await assert.rejects(folio.secureText('notes/missing.md', { texts: ['guest'], ref: REF }), /not in this folio/);

  // Changed by someone else between the read and the write: refused, not overwritten.
  const real = fs.write.bind(fs);
  let first = true;
  fs.write = async (path, text, opts) => {
    if (first && path === 'notes/access.md') {
      first = false;
      await real(path, '# Access\n\nWiFi: guest / changed\n');
    }
    return real(path, text, opts);
  };
  await assert.rejects(folio.secureText('notes/access.md', { texts: ['guest'], ref: REF }), { name: 'ConflictError' });
});
