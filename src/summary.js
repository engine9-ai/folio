import { ConflictError, ValidationError } from './errors.js';
import { scrubText } from './privacy.js';
import { COMMS_DIR, commsKindOf } from './comms.js';
import { createUnique } from './intake.js';

/**
 * The folio's summary (SPEC 5.10): where the work stands now, whose move it is, and whether README.md is still
 * right, kept in `summary.json` at the folio's root. It is a working view for the team, not a record: the
 * conversation, README.md and folio.json stay the evidence. Agents rewrite it whenever they post; a host's model may
 * refresh it after people's updates. Clients never see it: like every file, it is outside the client view.
 *
 *   {
 *     "state": "All four updates are built and merged to main. Nothing is deployed yet.",
 *     "moves": [
 *       { "who": "chris@frakture.com", "items": [ { "text": "Approve the 4 plan changes", "source": "comms/…agent.json" } ] },
 *       { "who": "client", "items": [ { "text": "Confirm the launch date" } ] }
 *     ],
 *     "readme": { "current": false, "note": "Says only phase 1 is built.", "answered": ["Is the order right?"] },
 *     "through": "comms/…agent.json",   the newest message it takes into account
 *     "seen": 6,                        how many messages there were then
 *     "by": { "type": "agent", "id": "…", "on_behalf_of": "…" } | { "type": "model", "id": "@cf/…" },
 *     "at": "2026-12-14T23:07:00.000Z"
 *   }
 *
 * Each write replaces the whole summary; the one it replaces is kept in history/summary/.
 */

export const SUMMARY_FILE = 'summary.json';
export const SUMMARY_HISTORY_DIR = 'history/summary';
export const SUMMARY_LIMITS = Object.freeze({ state: 800, moves: 10, items: 10, text: 300, note: 400, answered: 20 });
/** `who` for an item that waits on the client rather than on someone on the team. */
export const SUMMARY_CLIENT = 'client';

const json = (o) => JSON.stringify(o, null, 2) + '\n';
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Messages and emails in comms/ (not older-message summaries, drafts or hidden.json), oldest first by name. */
export async function commsPaths(fs) {
  return (await fs.list(COMMS_DIR)).filter((p) => !p.slice(COMMS_DIR.length + 1).includes('/') && commsKindOf(p) && commsKindOf(p) !== 'summary').sort();
}

const clip = (s, max) => {
  const t = scrubText(String(s ?? '').replace(/\s+/g, ' ').trim()).text;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/**
 * Check and tidy a summary someone wrote. Throws a ValidationError naming every problem. `sources` (a Set of paths)
 * checks that each item's source exists; README.md is always allowed. `people` (a function from an address to true
 * or false) checks `who`, beside the forms always allowed: an email address or "client".
 */
export function normalizeSummary(input, { sources = null, people = null } = {}) {
  const problems = [];
  const s = input && typeof input === 'object' ? input : {};
  const state = clip(s.state, SUMMARY_LIMITS.state);
  if (!state) problems.push('`state` is required: one to three sentences on where the work stands now');
  const moves = [];
  const rawMoves = Array.isArray(s.moves) ? s.moves : s.moves == null ? [] : (problems.push('`moves` is a list of { who, items }'), []);
  if (rawMoves.length > SUMMARY_LIMITS.moves) problems.push(`At most ${SUMMARY_LIMITS.moves} people in \`moves\``);
  for (const [i, m] of rawMoves.slice(0, SUMMARY_LIMITS.moves).entries()) {
    const who = String(m?.who ?? '').trim().toLowerCase();
    if (who !== SUMMARY_CLIENT && !EMAIL.test(who)) {
      problems.push(`moves[${i}].who must be an email address or "client" (got “${m?.who ?? ''}”)`);
      continue;
    }
    if (who !== SUMMARY_CLIENT && people && !people(who)) problems.push(`moves[${i}].who: ${who} is not on this folio`);
    const items = [];
    const rawItems = Array.isArray(m.items) ? m.items : [];
    if (rawItems.length > SUMMARY_LIMITS.items) problems.push(`moves[${i}]: at most ${SUMMARY_LIMITS.items} items`);
    for (const [j, it] of rawItems.slice(0, SUMMARY_LIMITS.items).entries()) {
      const text = clip(typeof it === 'string' ? it : it?.text, SUMMARY_LIMITS.text);
      if (!text) {
        problems.push(`moves[${i}].items[${j}] has no text`);
        continue;
      }
      const source = typeof it === 'object' && it?.source ? String(it.source).replace(/^\/+/, '').trim() : '';
      if (source && source !== 'README.md' && sources && !sources.has(source)) problems.push(`moves[${i}].items[${j}].source: ${source} is not a message in this folio`);
      items.push({ text, ...(source ? { source } : {}) });
    }
    if (!items.length) continue;
    const name = m.name ? clip(m.name, 80) : '';
    const at = moves.find((x) => x.who === who);
    if (at) at.items.push(...items);
    else moves.push({ who, ...(name ? { name } : {}), items });
  }
  let readme;
  if (s.readme && typeof s.readme === 'object') {
    const answered = (Array.isArray(s.readme.answered) ? s.readme.answered : []).map((q) => clip(q, SUMMARY_LIMITS.text)).filter(Boolean).slice(0, SUMMARY_LIMITS.answered);
    const note = clip(s.readme.note, SUMMARY_LIMITS.note);
    readme = { current: s.readme.current !== false, ...(note ? { note } : {}), ...(answered.length ? { answered } : {}) };
  }
  if (problems.length) throw new ValidationError(problems.map((message) => ({ level: 'error', code: 'summary', path: SUMMARY_FILE, message })));
  return { state, moves, ...(readme ? { readme } : {}) };
}

/** An actor as a summary records it. */
function byOf(actor) {
  if (!actor) return { type: 'unknown' };
  return { type: actor.type || 'unknown', id: actor.id ?? null, ...(actor.name ? { name: actor.name } : {}), ...(actor.on_behalf_of ? { on_behalf_of: actor.on_behalf_of } : {}) };
}

/**
 * The summary, or null when the folio has none: { summary, etag, stale, newer, newest }. `newer` is how many
 * messages came after the newest one it takes into account, `stale` whether there are any.
 */
export async function readSummary(folio) {
  const [cur, paths] = await Promise.all([folio.fs.read(SUMMARY_FILE), commsPaths(folio.fs)]);
  if (!cur) return null;
  let summary;
  try {
    summary = JSON.parse(cur.text);
  } catch {
    return null;
  }
  if (!summary || typeof summary !== 'object' || !summary.state) return null;
  const after = summary.through ? paths.filter((p) => p > summary.through).length : paths.length;
  // An email filed later with an older Date sorts earlier: the count catches it.
  const newer = Math.max(after, paths.length - (Number(summary.seen) || 0));
  return { summary, etag: cur.etag, stale: newer > 0, newer, newest: paths.at(-1) || null };
}

/**
 * Write the folio's summary (normalizeSummary checks it). `actor` wrote it, or `by` ({ type: 'model', id }).
 * `through`: the newest message it takes into account (default: the newest there is; a model passes the newest it
 * read, so messages that arrive meanwhile still count as newer). `ifMatch`: the etag of the summary it replaces
 * (null: only if there is none); a ConflictError says someone else wrote one first. `people` and `sources` as in
 * normalizeSummary (sources default to the folio's messages). Returns { summary, etag }.
 */
export async function writeSummary(folio, input, { actor = null, by = null, through, ifMatch, people = null } = {}) {
  const paths = await commsPaths(folio.fs);
  const clean = normalizeSummary(input, { sources: new Set(paths), people });
  const last = through === undefined ? paths.at(-1) || null : through;
  if (last && !paths.includes(last)) throw new ValidationError(`through: ${last} is not a message in this folio`);
  const seen = last ? paths.filter((p) => p <= last).length : 0;
  const summary = { ...clean, ...(last ? { through: last } : {}), seen, by: by || byOf(actor), at: folio.now() };
  const cur = await folio.fs.read(SUMMARY_FILE);
  if (ifMatch !== undefined && (ifMatch === null ? cur : !cur || cur.etag !== ifMatch)) throw new ConflictError(SUMMARY_FILE, 'Someone else changed the summary first; read it again and rewrite it');
  if (cur) await keepOld(folio, cur.text);
  const r = await folio.fs.write(SUMMARY_FILE, json(summary), { ifMatch: cur ? cur.etag : null, contentType: 'application/json' });
  return { summary, etag: r?.etag ?? null };
}

/** The summary being replaced, kept in history/summary/ under the time it was replaced. */
function keepOld(folio, text) {
  const stamp = folio.now().replace(/[-:]/g, '').replace(/\.(\d+)Z$/, '$1Z');
  return createUnique(folio.fs, SUMMARY_HISTORY_DIR, `${stamp}.json`, text, 'application/json');
}

/** Remove the summary (kept in history/summary/). Returns true when there was one. */
export async function removeSummary(folio) {
  const cur = await folio.fs.read(SUMMARY_FILE);
  if (!cur) return false;
  await keepOld(folio, cur.text);
  await folio.fs.remove(SUMMARY_FILE);
  return true;
}

// ---- reading messages written to the writing rule (GUIDE.md "Writing in a folio") -------------------------------

const ASK = /^\s*(?:[-*]\s+)?(?:\*\*)?for\s+([^:*\n]{1,60}?)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/i;

/**
 * A one-line summary of what a folio is, from its description (README text): the first sentence of its first
 * paragraph of prose, headings skipped, Markdown emphasis and links reduced to their text. Undefined when the
 * description starts with no prose (a list, a table, code). At most `max` characters.
 */
export function summaryFromDescription(description, { max = 200 } = {}) {
  const blocks = String(description ?? '').replace(/\r\n?/g, '\n').split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter((l) => l && !/^#{1,6}\s/.test(l));
    if (!lines.length) continue;
    if (/^(?:[-*+]\s|\d+[.)]\s|```|~~~|\||>|<)/.test(lines[0])) return undefined;
    const prose = lines
      .join(' ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!prose) continue;
    const sentence = /^(.+?[.!?])(?:\s|$)/.exec(prose);
    const one = sentence ? sentence[1] : prose;
    return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
  }
  return undefined;
}

/**
 * A message's headline: its first line when that is a sentence on its own (the writing rule asks for one, then a
 * blank line), else its first sentence. Markdown emphasis and a leading heading mark are dropped. At most `max`
 * characters.
 */
export function messageHeadline(text, { max = 200 } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const first = lines.find((l) => l.trim()) || '';
  let head = first.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '').replace(/\*\*|__/g, '').trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(head);
  if (head.length > max && sentence) head = sentence[1];
  return head.length > max ? `${head.slice(0, max - 1).trimEnd()}…` : head;
}

/** Whether `text` has more to it than its headline. */
export function hasMoreThanHeadline(text) {
  const t = String(text ?? '').trim();
  return t.replace(/\s+/g, ' ').length > messageHeadline(t, { max: 100000 }).length + 2;
}

/**
 * The asks in a message: lines written "For <name>: …" (writing rule). Returns [{ who, text }], `who` as written
 * ("Chris", "the client").
 */
export function asksIn(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = ASK.exec(line);
    if (m && m[2].trim()) out.push({ who: m[1].trim(), text: m[2].replace(/\*\*/g, '').trim() });
  }
  return out;
}
