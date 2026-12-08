import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECKLISTS_RETIRED, Folio, MemoryFs, ValidationError, checklistCounts, checklistItemStatus, parseChecklist, removeChecklistItems } from '../src/index.js';

const now = () => '2026-11-11T12:00:00.000Z';
const make = async (readme, fields = {}) => {
  const fs = new MemoryFs();
  const folio = await Folio.init(fs, { title: 'Launch', now, ...(readme ? { readme } : {}), ...fields });
  return { fs, folio };
};

const README = `# Launch

Why this exists.

## Checklist

- [x] Confirm launch date with Tim
- [ ] Send DNS change request
* [ ] Check redirects after cutover

## Notes

- [ ] not an item: another section
\`\`\`
## Checklist
- [ ] inside a code fence
\`\`\`
`;

test('an old checklist is still read: the Markdown checkboxes under a Checklist heading, nothing else', () => {
  const { items } = parseChecklist(README);
  assert.deepEqual(items.map((i) => [i.n, i.done, i.text]), [[1, true, 'Confirm launch date with Tim'], [2, false, 'Send DNS change request'], [3, false, 'Check redirects after cutover']]);
  assert.deepEqual(checklistCounts(README), { done: 1, total: 3 });
  assert.equal(checklistCounts('# x\n\n- [ ] no heading\n'), null);
});

test('a ticked box is Completed, an unticked one Backlog', () => {
  assert.equal(checklistItemStatus(true), 'completed');
  assert.equal(checklistItemStatus(false), 'backlog');
});

test('removing the items takes the section with them, and leaves the rest of the README alone', () => {
  const all = removeChecklistItems(README).text;
  assert.equal(all, README.replace(/## Checklist\n\n- \[x\][^]*?cutover\n\n/, ''));
  assert.match(all, /Why this exists\.\n\n## Notes/);
  assert.match(all, /```\n## Checklist\n- \[ \] inside a code fence\n```\n$/);
  // Some items: the heading stays.
  assert.deepEqual(parseChecklist(removeChecklistItems(README, [1, 3]).text).items.map((i) => i.text), ['Send DNS change request']);
  // Other lines in the section: the heading stays for them.
  const withNote = README.replace('* [ ] Check', 'A note that stays.\n* [ ] Check');
  const kept = removeChecklistItems(withNote).text;
  assert.match(kept, /## Checklist\n\nA note that stays\.\n\n## Notes/);
  // A checklist at the very end.
  assert.equal(removeChecklistItems('# T\n\nBody.\n\n## Checklist\n\n- [ ] a\n').text, '# T\n\nBody.\n');
  assert.equal(removeChecklistItems('# T\n').text, '# T\n');
});

test('adding to a checklist is refused, pointing at sub-folios', async () => {
  const { folio } = await make();
  await assert.rejects(folio.editChecklist({ add: ['Send DNS change'] }), (e) => e instanceof ValidationError && e.message === CHECKLISTS_RETIRED);
  assert.match(CHECKLISTS_RETIRED, /sub-folio/);
});

test('an old checklist becomes sub-folios, in order, with their ticks as statuses', async () => {
  const { folio, fs } = await make(README, { status: 'active' });
  // One item someone already made a folio of is not made twice.
  await folio.createChild({ title: 'Send DNS change request', status: 'active' });
  const r = await folio.checklistToFolios({ type: 'action' });
  assert.deepEqual(r.created.map((c) => [c.title, c.status]), [['Confirm launch date with Tim', 'completed'], ['Check redirects after cutover', 'backlog']]);
  assert.deepEqual(r.existing, ['Send DNS change request']);
  const kids = Object.fromEntries((await folio.children()).map((c) => [c.title, c]));
  assert.equal(kids['Confirm launch date with Tim'].resolution, 'completed');
  assert.equal(kids['Confirm launch date with Tim'].type, 'action');
  assert.equal(kids['Check redirects after cutover'].status, 'backlog');
  assert.equal(kids['Send DNS change request'].status, 'active');
  // The checklist has left the README; the rest of it is as it was.
  const readme = (await fs.read('README.md')).text;
  assert.equal(parseChecklist(readme).found, false);
  assert.match(readme, /^# Launch\n\nWhy this exists\.\n\n## Notes/);
  assert.equal((await folio.checklist()).total, 0);
  // Again: nothing to do.
  assert.deepEqual(await folio.checklistToFolios(), { created: [], existing: [] });
  const o = await folio.overview();
  assert.equal(o.folios.total, 3);
  assert.equal(o.legacy_checklist, undefined);
});

test('an unticked item in a folio with no status still becomes Backlog: its tick is its status', async () => {
  const { folio } = await make('# Docs\n\n## Checklist\n- [ ] Write the intro\n', { status: null });
  const r = await folio.checklistToFolios();
  assert.deepEqual(r.created.map((c) => c.status), ['backlog']);
});

test('one item can become a sub-folio on its own', async () => {
  const { folio } = await make(README);
  assert.equal((await folio.overview()).legacy_checklist.total, 3);
  const child = await folio.checklistItemToFolio('Send DNS change request', { owner: 'robin@example.com' });
  assert.equal(child.manifest.owner, 'robin@example.com');
  assert.equal(child.manifest.status, 'backlog');
  assert.deepEqual((await folio.checklist()).items.map((i) => i.text), ['Confirm launch date with Tim', 'Check redirects after cutover']);
});
