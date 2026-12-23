import { NotFoundError, ValidationError } from './errors.js';
import { COMMS_DIR, messageName } from './comms.js';
import { scrubText } from './privacy.js';
import { DEFAULT_CHANNEL, channelDef } from './channels.js';

/**
 * Drafts of client messages (SPEC 5.7.3). A message to the client is written as a draft first, and a person sends
 * it: agents draft, people approve. A draft is a file in comms/drafts/ (`<date>-<time>-<slug>.draft.json`):
 *
 *   { "kind": "draft", "at", "author", "via", "channel"?, "subject"?, "text", "to": "client" | [people], "cc"?: [people],
 *     "attachments"?, "updated_at"?, "updated_by"? }
 *
 * An email draft is addressed like any email: `to` and `cc` hold CC keys, addresses or "Name <address>", of people on
 * the folio's CC list or not. Clients who were not on it join it when the email is sent (Folio.sendDraft); a draft
 * that is only written, or thrown away, adds nobody. With `to` "client", everyone on the client list who is not Cc'd
 * is on To.
 *
 * A draft is written for one client channel (SPEC 5.7.5, channels.js): `channel` is its id, absent for email (drafts
 * written before channels are email). An email has a subject line of its own; a draft written with a "Subject: ..."
 * first line (as agents tend to) has it lifted out into `subject`. A channel without subjects (an Asana comment, a
 * Slack message) refuses one, so an email does not get posted there by mistake.
 *
 * Drafts are seen by the team (pages show them as "Draft awaiting approval"), never by the client, and are not part
 * of the conversation: readComms lists only comms/ itself. Sending one posts it to comms/ as a message to the
 * client, recording who drafted it (`drafted: { by, at }`) and who sent it (the author), and removes the draft.
 */

export const DRAFTS_DIR = `${COMMS_DIR}/drafts`;
const DRAFT_FILE = /^comms\/drafts\/[^/]+\.draft\.json$/;
export const MAX_DRAFT = 20_000;
export const MAX_SUBJECT = 300;

export const isDraftPath = (p) => DRAFT_FILE.test(String(p || ''));

const json = (o) => JSON.stringify(o, null, 2) + '\n';

function cleanTo(to) {
  if (to === undefined || to === null || to === true || to === 'client' || to === 'all') return 'client';
  const list = [].concat(to).map((x) => String(x || '').trim()).filter(Boolean);
  if (list.length === 1 && list[0] === 'client') return 'client';
  return [...new Set(list)];
}

/** A draft's Cc list: undefined when not given, else unique non-empty strings (possibly none). */
function cleanCc(cc) {
  if (cc === undefined) return undefined;
  if (cc === null || cc === false) return [];
  return [...new Set([].concat(cc).map((x) => String(x || '').trim()).filter(Boolean))];
}

function checkCcFor(channel, cc) {
  if (cc?.length && channel !== DEFAULT_CHANNEL) throw new ValidationError(`Only an email has a Cc line; a ${channelDef(channel).label} ${channelDef(channel).noun} goes to its ${channelDef(channel).place || 'thread'}.`);
}

function checkText(text) {
  const t = String(text ?? '');
  if (!t.trim()) throw new ValidationError('A draft cannot be empty');
  if (t.length > MAX_DRAFT) throw new ValidationError(`A draft is at most ${MAX_DRAFT} characters`);
  return scrubText(t, { links: true });
}

const SUBJECT_LINE = /^\s*subject:[ \t]*([^\r\n]*)\r?\n(?:[ \t]*\r?\n)?/i;

/** One line, trimmed, at most MAX_SUBJECT characters; '' for none. */
export function cleanSubject(subject) {
  const s = String(subject ?? '').replace(/\s+/g, ' ').trim();
  if (s.length > MAX_SUBJECT) throw new ValidationError(`A subject is at most ${MAX_SUBJECT} characters`);
  return scrubText(s).text;
}

/**
 * The subject and body of a draft: `subject` when given, else a "Subject: ..." first line of the text, taken out of
 * the body. { subject, text }.
 */
export function splitSubject(text, subject) {
  const t = String(text ?? '');
  if (subject !== undefined && subject !== null) return { subject: cleanSubject(subject), text: t };
  const m = t.match(SUBJECT_LINE);
  return m ? { subject: cleanSubject(m[1]), text: t.slice(m[0].length) } : { subject: '', text: t };
}

/** A draft's channel id: its own, else email. */
export const draftChannel = (draft) => String(draft?.channel || DEFAULT_CHANNEL);

function checkSubjectFor(channel, subject) {
  const def = channelDef(channel);
  if (subject && !def.subject) throw new ValidationError(`${def.label} ${def.noun}s have no subject line. Leave out the subject (and any "Subject:" line); write the ${def.noun} as it will be posted.`);
}

/**
 * Write a new draft. `to`: "client" (every client CC, or the channel's thread, when it is sent) or CC keys/addresses.
 * `channel`: the channel it is written for (default email). Returns { path, draft, removed? }.
 */
export async function writeDraft(folio, { subject, text, to = 'client', cc, attachments = [], actor, via = 'folio-lib', channel = DEFAULT_CHANNEL }) {
  const ch = String(channel || DEFAULT_CHANNEL).toLowerCase();
  const parts = splitSubject(text, subject);
  checkSubjectFor(ch, parts.subject);
  const copies = cleanCc(cc);
  checkCcFor(ch, copies);
  const { text: clean, removed, total } = checkText(parts.text);
  const at = folio.now();
  const draft = { kind: 'draft', at, author: actor || { type: 'unknown' }, via, ...(ch !== DEFAULT_CHANNEL ? { channel: ch } : {}), ...(parts.subject ? { subject: parts.subject } : {}), text: clean, to: cleanTo(to), ...(copies?.length ? { cc: copies } : {}), ...(attachments.length ? { attachments: attachments.map(String) } : {}) };
  const name = messageName(at, clean, 'draft');
  const stem = name.slice(0, -'.draft.json'.length);
  for (let n = 1; n <= 200; n++) {
    const path = `${DRAFTS_DIR}/${n === 1 ? name : `${stem}-${n}.draft.json`}`;
    try {
      await folio.fs.write(path, json(draft), { ifMatch: null, contentType: 'application/json' });
      return { path, draft, ...(total ? { removed } : {}) };
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  throw new ValidationError('Could not find a free name in comms/drafts/');
}

/** One draft: { path, etag, draft }. */
export async function readDraft(folio, path) {
  const p = String(path || '').replace(/^\/+/, '');
  if (!isDraftPath(p)) throw new ValidationError('Give the path of a draft in comms/drafts/');
  const cur = await folio.fs.read(p);
  if (!cur) throw new NotFoundError(p);
  let draft;
  try {
    draft = JSON.parse(cur.text);
  } catch {
    throw new ValidationError(`${p} is not a readable draft`);
  }
  return { path: p, etag: cur.etag, draft };
}

/** Every draft, oldest first: [{ path, at, author, channel, subject, text, to, cc?, attachments?, updated_at? }]. */
export async function listDrafts(folio) {
  const paths = (await folio.fs.list(DRAFTS_DIR)).filter(isDraftPath);
  const out = [];
  for (const path of paths) {
    try {
      const { draft } = await readDraft(folio, path);
      const parts = splitSubject(draft.text, draft.subject);
      out.push({ path, at: draft.at, author: draft.author, channel: draftChannel(draft), subject: parts.subject, text: parts.text, to: draft.to, ...(Array.isArray(draft.cc) && draft.cc.length ? { cc: draft.cc } : {}), ...(draft.attachments ? { attachments: draft.attachments } : {}), ...(draft.updated_at ? { updated_at: draft.updated_at, updated_by: draft.updated_by } : {}) });
    } catch {
      /* skip unreadable drafts */
    }
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** Change a draft's subject, text or recipients (`to`, and `cc`: [] removes its Cc list). Returns { path, draft }. */
export async function editDraft(folio, path, { subject, text, to, cc, actor }) {
  const cur = await readDraft(folio, path);
  const next = { ...cur.draft };
  if (text !== undefined || subject !== undefined) {
    const parts = splitSubject(text !== undefined ? text : cur.draft.text, subject);
    // New text without a subject line keeps the subject it had; an explicit '' clears it.
    const subj = parts.subject || (subject === undefined ? cur.draft.subject || '' : '');
    checkSubjectFor(draftChannel(cur.draft), parts.subject);
    next.text = checkText(parts.text).text;
    if (subj) next.subject = subj;
    else delete next.subject;
  }
  if (to !== undefined) next.to = cleanTo(to);
  const copies = cleanCc(cc);
  if (copies !== undefined) {
    checkCcFor(draftChannel(cur.draft), copies);
    if (copies.length) next.cc = copies;
    else delete next.cc;
  }
  next.updated_at = folio.now();
  next.updated_by = actor || { type: 'unknown' };
  await folio.fs.write(cur.path, json(next), { ifMatch: cur.etag, contentType: 'application/json' });
  return { path: cur.path, draft: next };
}

/** Throw a draft away. */
export async function discardDraft(folio, path) {
  const cur = await readDraft(folio, path);
  await folio.fs.remove(cur.path);
  return { path: cur.path, discarded: true };
}
