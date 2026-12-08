import { ValidationError } from './errors.js';

/**
 * Checklists are retired (SPEC 5.9): each thing to tick off is a sub-folio, and ticking it is its status
 * (Completed when done). A sub-folio has room for the details a checklist line never had (a description, an owner,
 * a date, a conversation), and costs nothing more to keep.
 *
 * What is left here reads the checklists older folios still carry, as Markdown checkboxes under a "Checklist"
 * heading in their README.md, so they can be turned into sub-folios (Folio#checklistToFolios):
 *
 *   ## Checklist
 *   - [x] Confirm launch date with Tim     -> sub-folio "Confirm launch date with Tim", Completed
 *   - [ ] Send DNS change request          -> sub-folio "Send DNS change request", Backlog
 *
 * Items are numbered from 1 in the order they appear. Lines in the section that are not items are left alone, and
 * the rest of the README is never touched.
 */

export const CHECKLIST_FILE = 'README.md';
export const CHECKLIST_HEADING = 'Checklist';

/** What a host or agent is told when it tries to add to a checklist. */
export const CHECKLISTS_RETIRED =
  'Checklists are retired: each thing to do is a sub-folio. Create one per item inside this folio (create_folio with `inside`, usually type "action"); ' +
  'ticking it off is setting its status to completed, and unticking it sets it back to active. A sub-folio inherits who can open this folio.';

/** The status a checklist item becomes as a sub-folio: done is Completed, not done is Backlog (where sub-folios start). */
export const checklistItemStatus = (done) => (done ? 'completed' : 'backlog');

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const ITEM = /^([ \t]*)([-*+])[ \t]+\[([ xX])\][ \t]+(.*)$/;
const IS_CHECKLIST = /^checklist$/i;

/**
 * Where the checklist is in a README and what it holds:
 *   { found, heading: line index or -1, end: line index after the section, items: [{ n, done, text, line }] }
 */
export function parseChecklist(text) {
  const lines = String(text ?? '').split('\n');
  let heading = -1;
  let level = 0;
  let end = lines.length;
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^[ \t]*(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence) continue;
    const h = HEADING.exec(lines[i]);
    if (!h) continue;
    if (heading === -1 && IS_CHECKLIST.test(h[2].trim())) {
      heading = i;
      level = h[1].length;
    } else if (heading !== -1 && h[1].length <= level) {
      end = i;
      break;
    }
  }
  const items = [];
  if (heading !== -1)
    for (let i = heading + 1; i < end; i++) {
      const m = ITEM.exec(lines[i]);
      if (m) items.push({ n: items.length + 1, done: m[3] !== ' ', text: m[4].trim(), line: i });
    }
  return { found: heading !== -1, heading, end, items, lines };
}

/** { done, total } for a README's checklist, or null when it has none (or no items). */
export function checklistCounts(text) {
  const { items } = parseChecklist(text);
  return items.length ? { done: items.filter((i) => i.done).length, total: items.length } : null;
}

/** Which item `ref` means: its number (1, "2"), { n, expect }, or its exact text (case and spacing ignored). */
export function findItem(items, ref) {
  if (typeof ref === 'number' || (typeof ref === 'string' && /^\d+$/.test(ref.trim()))) {
    const hit = items[Number(ref) - 1];
    if (!hit) throw new ValidationError(`The checklist has no item ${ref} (it has ${items.length})`);
    return hit;
  }
  if (ref && typeof ref === 'object' && ref.n !== undefined) {
    const hit = findItem(items, ref.n);
    // `expect`: the item's text as the person saw it, so a checklist changed meanwhile is not used in the wrong place.
    if (ref.expect !== undefined && norm(hit.text) !== norm(ref.expect)) throw new ValidationError(`The checklist changed: item ${ref.n} is now “${hit.text}”. Reload and try again.`);
    return hit;
  }
  const want = norm(ref);
  const hit = items.find((i) => norm(i.text) === want);
  if (!hit) throw new ValidationError(`No checklist item “${ref}”`);
  return hit;
}
export const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * A README without some of its checklist items (`refs`, as for findItem; all of them when omitted). When no items
 * are left and the section holds nothing else, the "Checklist" heading goes too. Returns { text, removed }.
 */
export function removeChecklistItems(text, refs) {
  const parsed = parseChecklist(text);
  if (!parsed.found) return { text: String(text ?? ''), removed: 0 };
  const { lines, heading, end } = parsed;
  const drop = new Set((refs === undefined ? parsed.items : refs.map((r) => findItem(parsed.items, r))).map((i) => i.line));
  const rest = lines.slice(heading + 1, end).filter((l, i) => !drop.has(heading + 1 + i) && l.trim());
  if (rest.length) return { text: lines.filter((_, i) => !drop.has(i)).join('\n'), removed: drop.size };
  // Nothing else in the section: the heading goes too, leaving one blank line where it was.
  const before = lines.slice(0, heading);
  const after = lines.slice(end);
  while (before.length && !before.at(-1).trim()) before.pop();
  while (after.length && !after[0].trim()) after.shift();
  const out = after.length ? [...before, '', ...after] : [...before, ''];
  return { text: out.join('\n'), removed: drop.size };
}
