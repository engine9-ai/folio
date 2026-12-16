import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, SubFs, ValidationError, mergeManifests, mergedStatus, validateManifest } from '../src/index.js';

const now = () => '2026-12-09T10:00:00.000Z';
const actor = { type: 'user', id: 'chris@engine9.ai' };

async function pair(t = {}, s = {}) {
  const fs = new MemoryFs();
  await Folio.init(new SubFs(fs, 'a'), { title: 'Target', status: 'active', now, actor, ...t });
  await Folio.init(new SubFs(fs, 'b'), { title: 'Source', status: 'backlog', now, actor, ...s });
  const open = (d) => Folio.open(new SubFs(fs, d), { nested: 'detect', now });
  return { fs, target: await open('a'), source: await open('b'), open };
}

test('the merged status is the one that is not complete; of two open ones, the more active', () => {
  assert.equal(mergedStatus('completed', 'waiting'), 'waiting');
  assert.equal(mergedStatus('review', 'archived'), 'review');
  assert.equal(mergedStatus('backlog', 'active'), 'active');
  assert.equal(mergedStatus('waiting', 'active'), 'active');
  assert.equal(mergedStatus('review', 'waiting'), 'review');
  assert.equal(mergedStatus('planned', 'planned'), 'planned');
  assert.equal(mergedStatus('backlog', 'blocked-on-legal'), 'blocked-on-legal');
  assert.equal(mergedStatus('archived', 'completed'), 'completed');
  assert.equal(mergedStatus('archived', 'archived'), 'archived');
  assert.equal(mergedStatus(undefined, 'backlog'), 'backlog');
  assert.equal(mergedStatus('completed', undefined), 'completed');
  assert.equal(mergedStatus(undefined, undefined), undefined);
});

test('folio.json: the target keeps its own values, lists are combined, the source id becomes an alias', () => {
  const t = { format: 'folio', format_revision: 1, id: 'fol-aaa', title: 'T', status: 'completed', resolution: 'completed', target_date: '2026-12-01', tags: ['x'], relationships: [{ type: 'related', target: 'fol-bbb' }, { type: 'blocked_by', target: 'fol-ccc' }], external: { source: 'asana', id: '1' }, contacts: [{ email: 'A@x.com', name: 'A' }], created_at: '2026-11-01T00:00:00Z' };
  const s = { format: 'folio', format_revision: 1, id: 'fol-bbb', title: 'S', status: 'waiting', waiting_on: 'client sign-off', target_date: '2026-11-20', owner: 'dana@x.com', tags: ['X', 'y'], aliases: ['fol-old'], relationships: [{ type: 'related', target: 'fol-aaa' }, { type: 'blocked_by', target: 'fol-ccc' }, { type: 'related', target: 'fol-ddd' }], external: { source: 'asana', id: '2' }, contacts: [{ email: 'a@x.com', name: 'Other' }, { name: 'B' }], created_at: '2026-10-01T00:00:00Z' };
  const { manifest: m, conflicts } = mergeManifests(t, s);
  assert.equal(m.id, 'fol-aaa');
  assert.equal(m.title, 'T');
  assert.equal(m.status, 'waiting');
  assert.equal(m.resolution, undefined, 'an open folio has no resolution');
  assert.equal(m.waiting_on, 'client sign-off');
  assert.equal(m.target_date, '2026-12-01', 'the target date is the target’s');
  assert.equal(m.owner, 'dana@x.com', 'the source fills what the target lacks');
  assert.deepEqual(m.tags, ['x', 'y']);
  assert.deepEqual(m.aliases, ['fol-bbb', 'fol-old']);
  assert.deepEqual(m.relationships, [{ type: 'blocked_by', target: 'fol-ccc' }, { type: 'related', target: 'fol-ddd' }]);
  assert.deepEqual(m.external, [{ source: 'asana', id: '1' }, { source: 'asana', id: '2' }]);
  assert.deepEqual(m.contacts.map((c) => c.name), ['A', 'B']);
  assert.equal(m.created_at, '2026-10-01T00:00:00.000Z');
  assert.ok(conflicts.some((c) => c.field === 'title'));
  assert.ok(conflicts.some((c) => c.field === 'target_date'));
  assert.deepEqual(validateManifest(m).filter((p) => p.level === 'error'), []);
  assert.equal(mergeManifests(t, s, { status: 'review', title: 'Chosen' }).manifest.status, 'review');
  assert.equal(mergeManifests(t, s, { title: 'Chosen' }).manifest.title, 'Chosen');
});

test('relationships between the two folios are dropped even when the target has none', () => {
  const t = { format: 'folio', format_revision: 1, id: 'fol-aaa', title: 'T' };
  const s = { format: 'folio', format_revision: 1, id: 'fol-bbb', title: 'S', relationships: [{ type: 'duplicate_of', target: 'fol-aaa' }], custom_field: 1 };
  const { manifest } = mergeManifests(t, s);
  assert.equal(manifest.relationships, undefined);
  assert.equal(manifest.custom_field, 1, 'fields the merge does not know are kept');
});

test('two engine9 accounts: the target’s is kept with a warning, unless one is chosen', () => {
  const t = { format: 'folio', format_revision: 1, id: 'fol-aaa', title: 'T', connections: [{ type: 'engine9', alias: 'acme', account_id: 'acme' }] };
  const s = { format: 'folio', format_revision: 1, id: 'fol-bbb', title: 'S', connections: [{ type: 'engine9', alias: 'beta', account_id: 'beta' }] };
  const r = mergeManifests(t, s);
  assert.match(r.warnings.join(' '), /different engine9 accounts/);
  assert.equal(r.manifest.connections.find((c) => c.primary).account_id, 'acme');
  const chosen = mergeManifests(t, s, { account_id: 'beta' });
  assert.equal(chosen.warnings.length, 0);
  assert.equal(chosen.manifest.connections.find((c) => c.primary).account_id, 'beta');
});

test('external may be one entry or a list', () => {
  const base = { format: 'folio', format_revision: 1, id: 'fol-aaa', title: 'T' };
  assert.deepEqual(validateManifest({ ...base, external: { source: 'asana', id: '1' } }), []);
  assert.deepEqual(validateManifest({ ...base, external: [{ source: 'asana', id: '1' }, { source: 'trello', id: '2' }] }), []);
  assert.equal(validateManifest({ ...base, external: [] })[0].code, 'manifest_external');
  assert.equal(validateManifest({ ...base, external: [{ source: 'asana' }] })[0].code, 'manifest_external');
});

test('merging brings the conversation, files, history and sub-folios across, renaming what clashes', async () => {
  const { fs, target, source, open } = await pair({ tags: ['web'] }, { tags: ['bug'] });
  await target.comment('From the target', { actor });
  await source.comment('From the source', { actor });
  await source.fs.write('README.md', '# Source\n\nWhy the source exists.\n');
  await source.fs.write('AGENTS.md', 'Use the staging account.\n');
  // The same attachment folder in both, different files: the source's is renamed and its message follows it.
  await target.fs.write('attachments/2026-12-01-report/a.png', new Uint8Array([1]));
  await source.fs.write('attachments/2026-12-01-report/a.png', new Uint8Array([2]));
  await source.fs.write('comms/2026-12-01-120000-see-report.comment.json', JSON.stringify({ at: '2026-12-01T12:00:00Z', kind: 'comment', author: actor, text: 'See the report', attachments: ['attachments/2026-12-01-report/a.png'] }));
  // The same note in both, identical: copied once.
  await target.fs.write('notes/same.md', 'same\n');
  await source.fs.write('notes/same.md', 'same\n');
  const child = await source.createChild({ title: 'Fix login' }, { actor });

  const fresh = await open('b');
  const plan = await target.planMerge(fresh);
  assert.deepEqual(plan.renamed, [{ from: 'attachments/2026-12-01-report', to: 'attachments/2026-12-01-report-2' }]);
  assert.deepEqual(plan.subfolios, [{ dir: child.dir, to: child.dir }]);
  assert.equal(plan.counts.subfolios, 1);
  assert.equal(plan.counts.messages, 2);
  assert.equal(plan.files.find((f) => f.from === 'notes/same.md').skip, true);
  assert.equal(await fs.exists('a/comms/2026-12-01-120000-see-report.comment.json'), false, 'planning changes nothing');

  const r = await target.merge(fresh, { plan, actor, moveSubfolios: true });
  assert.equal(r.manifest.status, 'active');
  assert.deepEqual(r.manifest.tags, ['web', 'bug']);
  assert.deepEqual(r.manifest.aliases, [plan.source_id]);

  const moved = JSON.parse((await fs.read('a/comms/2026-12-01-120000-see-report.comment.json')).text);
  assert.deepEqual(moved.attachments, ['attachments/2026-12-01-report-2/a.png']);
  assert.deepEqual((await fs.readBytes('a/attachments/2026-12-01-report-2/a.png')).bytes, new Uint8Array([2]));
  assert.deepEqual((await fs.readBytes('a/attachments/2026-12-01-report/a.png')).bytes, new Uint8Array([1]));
  assert.equal((await fs.list('a/notes/')).length, 1);

  const readme = (await fs.read('a/README.md')).text;
  assert.match(readme, /^# Target/);
  assert.match(readme, new RegExp(`## Merged from Source \\(${plan.source_id}\\)\\n\\nWhy the source exists\\.`));
  assert.equal((await fs.read('a/AGENTS.md')).text, 'Use the staging account.\n');
  assert.ok(await fs.exists(`a/history/merged/${plan.source_id}/folio.json`));
  assert.ok((await fs.list(`a/history/merged/${plan.source_id}/changes/`)).length >= 1);
  assert.ok(await fs.exists(`a/${child.dir}/folio.json`));
  assert.equal(await fs.exists(`b/${child.dir}/folio.json`), false);

  const merged = await open('a');
  const texts = (await merged.comms()).map((m) => m.text);
  assert.ok(texts.includes('From the target') && texts.includes('From the source'));
  assert.match(texts.at(-1), /Merged “Source”/);
  const history = await merged.history();
  assert.equal(history.at(-1).type, 'merged');
  assert.equal(history.at(-1).merged.id, plan.source_id);
  assert.deepEqual((await merged.children()).map((c) => c.title), ['Fix login']);
  assert.equal((await merged.validate()).ok, true);
});

test('what reaches the source after a merge is copied across', async () => {
  const { fs, target, source } = await pair();
  const r = await target.merge(source, { actor });
  await source.comment('Arrived late', { actor });
  assert.equal(await target.copyLateArrivals(source, r.plan), 1);
  assert.ok((await target.comms()).some((m) => m.text === 'Arrived late'));
  assert.equal(await target.copyLateArrivals(source, r.plan), 0, 'a second pass copies nothing new');
  assert.ok(fs);
});

test('a folio cannot be merged into itself', async () => {
  const { target, open } = await pair();
  await assert.rejects(target.planMerge(await open('a')), ValidationError);
});

test('importing again skips folios whose external is one of several', async () => {
  const fs = new MemoryFs();
  const parent = await Folio.init(fs, { title: 'Imports', now, actor });
  const doc = { folios: [{ id: 'x1', title: 'One' }, { id: 'x2', title: 'Two' }] };
  await parent.import(doc, { actor });
  const [a, b] = await parent.children();
  const fa = await Folio.open(new SubFs(fs, a.dir), { nested: 'detect', now });
  const fb = await Folio.open(new SubFs(fs, b.dir), { nested: 'detect', now });
  await fa.merge(fb, { actor });
  for (const p of await fs.list(`${b.dir}/`)) await fs.remove(p);
  const again = await (await Folio.open(fs, { nested: 'detect', now })).import(doc, { actor });
  assert.equal(again.created.length, 0);
});
