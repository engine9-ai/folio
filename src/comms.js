import { ValidationError } from './errors.js';
import { utcTimestamp } from './time.js';
import { cleanEmailText, forwardedHeaders, helpdeskNotice, parseEmail } from './email.js';
import { scrubText } from './privacy.js';
import { addressee, authorChannel, ccAudience, ccKey, findCc } from './cc.js';

/**
 * Communications: every piece of back-and-forth about the work lives in ONE folder, `comms/`, whatever it is.
 * The extension says what kind of message a file is; the name starts with its date and time, so the folder lists
 * in order and a conversation reads top to bottom without visiting several folders:
 *
 *   comms/2026-11-02-091500-donate-button-broken-1a2b3c4d.email.json   an email: who, when, what they wrote, a
 *                                                              summary, its attachments; the email itself is in
 *                                                              sources/email/ (intake.js fileEmail)
 *   comms/2026-11-09-153012-pat-confirm-the-split.comment.json   a comment
 *   comms/2026-11-09-160000-weekly-status.update.json         a status update
 *   comms/2026-11-09-161500-ran-the-pii-scan.agent.json        something an agent reports
 *   comms/2026-11-09-170000-slack-thread.chat.json             a captured chat
 *   comms/2026-11-30-000000-through-november.summary.md        a summary that stands in for older messages
 *
 * Files people add (screenshots, documents, an email's attachments) are assets, kept apart in `attachments/`, so the conversation folder stays small enough to read, summarise and
 * compress. A message refers to assets by path.
 *
 * A message file (.comment/.update/.agent/.chat .json):
 *   { "at", "kind", "author": { type, id, name?, on_behalf_of?, channel?, workspace? }, "via", "text",
 *     "attachments"?: [paths], "imported"?: { source, author, at }, "ref"?: { channel, id }, "task"?: "tasks/<dir>" }
 * `task` says the message is about one of the folio's tasks (tasks.js): its start, or how it ended.
 * `from_client` ({ channel, recorded_by, recorded_at }) marks what the client wrote on a channel Folio does not read
 * itself (an Asana comment, a Slack message), copied in by a person or agent (folio.recordClientReply): it is on the
 * client thread, direction in, credited to the client (`author`), with who copied it in.
 *
 * Two audiences (cc.js). A message with no `to` is for the team: everyone who can open the folio, and the CCs on
 * its team list. `to: [cc keys]` makes it a message to the client: sent to exactly those client CCs (and seen by
 * the team as always). `author.channel` says the message came in over a channel (a Slack reply, an SMS) from one
 * of the folio's CCs; `ref` is that channel's own id for the message, so a second delivery is not stored twice.
 * `cc: [cc keys]` (an email to the client only) lists who was on its Cc line rather than To: client contacts there
 * are in `to` too (they were sent it), and team CCs may be (they hear everything anyway).
 *
 * The client thread: what was sent to the client (`to`), and what came from them (a message or email from a
 * client CC, or an email from anyone not on the team). readComms tags each item `thread: "team" | "client"` and
 * client items `direction: "in" | "out"`, so a page can show one interleaved conversation and still pick out what
 * the client has seen; clientThread() reads the timing from it (who is waiting on whom, and since when).
 */

export const COMMS_DIR = 'comms';
export const MESSAGE_KINDS = Object.freeze(['comment', 'update', 'agent', 'chat', 'test']);
export const COMMS_KINDS = Object.freeze([...MESSAGE_KINDS, 'email', 'summary']);

const MESSAGE_FILE = /\.(comment|update|agent|chat|test)\.json$/i;
// Emails filed before 1.9 are the .eml (or .msg) itself in comms/; they are still read.
const EMAIL_FILE = /\.(eml|msg|email\.json)$/i;
const EMAIL_RECORD = /\.email\.json$/i;
const SUMMARY_FILE = /\.summary\.md$/i;

/**
 * Messages kept from the client (SPEC 5.7.2): the paths, in comms/, of messages and emails that a client must never
 * see even though the thread rule would show them (a third party's email, a message sent by mistake). Kept beside
 * the messages, because an email is stored as received and cannot carry a flag of its own.
 */
export const HIDDEN_FILE = `${COMMS_DIR}/hidden.json`;

/** What kind of message a comms file is, from its name; null for anything else. */
export function commsKindOf(path) {
  const name = String(path || '');
  const m = MESSAGE_FILE.exec(name);
  if (m) return m[1].toLowerCase();
  if (EMAIL_FILE.test(name)) return 'email';
  if (SUMMARY_FILE.test(name)) return 'summary';
  return null;
}

const json = (o) => JSON.stringify(o, null, 2) + '\n';

function slug(s, max = 40) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

/** "2026-11-09-153012-<slug>.<kind>.json", unique in comms/. */
export function messageName(at, text, kind) {
  const stamp = String(at).replace(/\.\d+Z?$/, '').replace(/Z$/, '').replace('T', '-').replace(/:/g, '');
  return `${stamp.slice(0, 17)}-${slug(String(text).split('\n').find((l) => l.trim()) || kind) || kind}.${kind}.json`;
}

/** The outcomes of a test attempt (SPEC 3.1.2). */
export const TEST_RESULTS = Object.freeze(['pass', 'fail', 'partial', 'blocked']);
const TEST_FIELDS = Object.freeze({ tried: 2000, url: 2000, environment: 300, expected: 2000, actual: 4000 });
const MAX_REFS = 20;
const REF_FIELDS = Object.freeze({ system: 80, type: 80, id: 300, url: 2000, label: 200 });

/**
 * A test attempt's fields, cleaned (SPEC 3.1.2): { result, tried?, url?, environment?, expected?, actual? }.
 * Text is scrubbed like a message's, links included. Returns { test, removed, total, links }.
 */
export function cleanTest(test) {
  if (!test || typeof test !== 'object' || Array.isArray(test)) throw new ValidationError('A test message carries `test`: { result, tried, url, environment, expected, actual }');
  const result = String(test.result || '').trim().toLowerCase();
  if (!TEST_RESULTS.includes(result)) throw new ValidationError(`A test's result is one of ${TEST_RESULTS.join(', ')}`);
  const out = { result };
  const removed = {};
  const links = [];
  let total = 0;
  for (const [k, max] of Object.entries(TEST_FIELDS)) {
    if (test[k] === undefined || test[k] === null) continue;
    if (typeof test[k] !== 'string') throw new ValidationError(`A test's ${k} is text`);
    const r = scrubText(test[k].trim(), { links: true });
    if (!r.text) continue;
    if (r.text.length > max) throw new ValidationError(`A test's ${k} is at most ${max} characters`);
    out[k] = r.text;
    for (const [t, n] of Object.entries(r.removed)) removed[t] = (removed[t] || 0) + n;
    if (r.links) links.push(...r.links);
    total += r.total;
  }
  if (out.url && !/^https?:\/\//i.test(out.url)) throw new ValidationError("A test's url is a web address (http or https)");
  return { test: out, removed, total, links };
}

/**
 * References to records in other systems that a message rests on (SPEC 3.1.2): a queue message, a hit, a platform
 * run, a log line. [{ system, id?, type?, url?, label? }], each with a system and an id or a url. Returns
 * { refs, removed, total, links }.
 */
export function cleanRefs(refs) {
  if (!Array.isArray(refs)) throw new ValidationError('`refs` is a list of { system, id, type?, url?, label? }');
  if (refs.length > MAX_REFS) throw new ValidationError(`A message has at most ${MAX_REFS} refs`);
  const removed = {};
  const links = [];
  let total = 0;
  const out = refs.map((ref) => {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) throw new ValidationError('Each ref is { system, id, type?, url?, label? }');
    const r = {};
    for (const [k, max] of Object.entries(REF_FIELDS)) {
      if (ref[k] === undefined || ref[k] === null || ref[k] === '') continue;
      if (typeof ref[k] !== 'string' && typeof ref[k] !== 'number') throw new ValidationError(`A ref's ${k} is text`);
      const s = scrubText(String(ref[k]).trim(), { links: true });
      if (s.text.length > max) throw new ValidationError(`A ref's ${k} is at most ${max} characters`);
      if (s.text) r[k] = s.text;
      for (const [t, n] of Object.entries(s.removed)) removed[t] = (removed[t] || 0) + n;
      if (s.links) links.push(...s.links);
      total += s.total;
    }
    if (!r.system) throw new ValidationError('Each ref names its system (engine9, cloudflare-queue, luminate...)');
    if (!r.id && !r.url) throw new ValidationError(`A ref to ${r.system} gives its id, its url or both`);
    if (r.url && !/^https?:\/\//i.test(r.url)) throw new ValidationError("A ref's url is a web address (http or https)");
    return r;
  });
  return { refs: out, removed, total, links };
}

/**
 * Write a message to comms/. Text is scrubbed of card numbers, credentials and session parameters in links
 * (spec 3.7). A test attempt is kind "test" with `test` (cleanTest); any message may carry `refs` (cleanRefs).
 * Returns { path, message, removed?, links? } (`links`: the links that lost a session parameter).
 */
export async function postMessage(folio, { kind = 'comment', subject = null, text, attachments = [], actor, via = 'folio-lib', at = null, imported = null, ref = null, to = null, cc = null, task = null, drafted = null, repliedOutside = false, clientContact = false, delivery = null, fromClient = null, test = null, refs = null }) {
  if (!MESSAGE_KINDS.includes(kind)) throw new ValidationError(`A message is one of ${MESSAGE_KINDS.join(', ')}`);
  if ((kind === 'test') !== Boolean(test)) throw new ValidationError(kind === 'test' ? 'A test message carries `test`: { result, tried, url, environment, expected, actual }' : 'Only a message of kind "test" carries `test`');
  if (kind === 'test' && (to || fromClient)) throw new ValidationError('A test attempt is for the team; tell the client in a message of its own');
  const tested = test ? cleanTest(test) : null;
  const cited = refs && refs.length ? cleanRefs(refs) : null;
  if ((!text || !String(text).trim()) && tested) text = testHeadline(tested.test);
  if (!text || !String(text).trim()) throw new ValidationError('A message cannot be empty');
  if (to !== null && (!Array.isArray(to) || !to.length || to.some((k) => typeof k !== 'string' || !k))) throw new ValidationError('`to` lists the keys of the client CCs (or the channel thread) a message goes to');
  if (to && fromClient) throw new ValidationError('A message is either to the client or from them');
  if (cc !== null && (!to || !Array.isArray(cc) || cc.some((k) => typeof k !== 'string' || !k))) throw new ValidationError('`cc` lists the keys of the CCs a message to the client was copied to');
  const scrubbed = scrubText(String(text), { links: true });
  const { text: clean } = scrubbed;
  const removed = { ...scrubbed.removed };
  const links = [...(scrubbed.links || [])];
  let total = scrubbed.total;
  for (const extra of [tested, cited]) {
    if (!extra) continue;
    for (const [t, n] of Object.entries(extra.removed)) removed[t] = (removed[t] || 0) + n;
    links.push(...extra.links);
    total += extra.total;
  }
  // Stored in UTC (time.js): a host passing another system's time (an email's date) gets it in canonical form.
  const when = at ? utcTimestamp(at) : folio.now();
  if (!when) throw new ValidationError('`at` is not a time: give an ISO 8601 timestamp, such as 2026-12-15T14:00:00Z');
  const message = {
    at: when,
    kind,
    author: actor || { type: 'unknown' },
    via,
    ...(subject && String(subject).trim() ? { subject: String(subject).replace(/\s+/g, ' ').trim().slice(0, 300) } : {}),
    text: clean,
    ...(tested ? { test: tested.test } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(cited ? { refs: cited.refs } : {}),
    ...(imported ? { imported } : {}),
    ...(ref ? { ref } : {}),
    ...(to ? { to: [...new Set(to)] } : {}),
    ...(cc?.length ? { cc: [...new Set(cc)] } : {}),
    ...(task ? { task } : {}),
    ...(drafted ? { drafted } : {}),
    ...(repliedOutside ? { replied_outside: true } : {}),
    ...(clientContact && !repliedOutside && !to && !fromClient ? { client_contact: true } : {}),
    ...(delivery && typeof delivery === 'object' ? { delivery } : {}),
    ...(fromClient && typeof fromClient === 'object' ? { from_client: fromClient } : {}),
  };
  let name = messageName(when, clean, kind);
  if (ref) {
    // A message from a channel carries the channel's id for it: the same message delivered again is not stored twice.
    const h = await refHash(`${ref.channel || ''}:${ref.id}`);
    const existing = (await folio.fs.list(COMMS_DIR)).find((p) => p.includes(`-${h}.`) && MESSAGE_FILE.test(p));
    if (existing) return { path: existing, message: null, duplicate: true };
    name = name.replace(`.${kind}.json`, `-${h}.${kind}.json`);
  }
  const stem = name.slice(0, -`.${kind}.json`.length);
  for (let n = 1; n <= 200; n++) {
    const path = `${COMMS_DIR}/${n === 1 ? name : `${stem}-${n}.${kind}.json`}`;
    try {
      await folio.fs.write(path, json(message), { ifMatch: null, contentType: 'application/json' });
      // Hosts are told about new messages (to pass them on to the folio's CCs); imported history is not news.
      if (folio.onMessage && !imported) await folio.onMessage({ path, ...message });
      return { path, message, ...(total ? { removed } : {}), ...(links.length ? { links } : {}) };
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  throw new ValidationError('Could not find a free name in comms/');
}

/** "Fail: Donation on form 15221 in preview" — a test message's headline when none was written. */
export function testHeadline(test) {
  const word = { pass: 'Pass', fail: 'Fail', partial: 'Partial pass', blocked: 'Blocked' }[test.result] || test.result;
  const what = String(test.tried || test.url || '').split('\n')[0].trim();
  return what ? `${word}: ${what.length > 200 ? `${what.slice(0, 199)}…` : what}` : `Test: ${word.toLowerCase()}`;
}

async function refHash(s) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))));
  return [...d.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * An email's record (comms/*.email.json) as a conversation item, shaped like an email read from an .eml so the
 * thread rules treat both alike. `text` is what the sender wrote; `summary` a summary, when there is one;
 * `original` the email itself.
 */
function emailItem(path, m, maxChars) {
  const h = m.headers || {};
  const text = String(m.text || '');
  return {
    kind: 'email',
    path,
    at: utcTimestamp(m.at) || isoOf(h.date) || dateFromName(path),
    author: m.author || { type: 'email', id: h.from || null },
    from: h.from || null,
    to_header: h.to || null,
    ...(h.cc ? { cc_header: h.cc } : {}),
    subject: h.subject || null,
    ...forwardedFields(m.forwarded?.from, text),
    text: text.slice(0, maxChars),
    ...(text.length > maxChars ? { truncated: true } : {}),
    ...(m.trimmed ? { cleaned: true } : {}),
    ...(m.summary?.text ? { summary: m.summary.text, summary_by: m.summary.by || null } : {}),
    ...(m.reply && typeof m.reply.expected === 'boolean' ? { reply: m.reply } : {}),
    ...(Array.isArray(m.attachments) && m.attachments.length ? { attachments: m.attachments.map((a) => a.path).filter(Boolean) } : {}),
    ...(m.original?.path ? { original: m.original.path } : {}),
    ...(m.full_chars ? { full_chars: m.full_chars } : {}),
    ...(m.unknown_sender ? { unknown_sender: m.unknown_sender, ...(m.unknown_sender.pending ? { pending: true } : {}) } : {}),
  };
}

function parseRecord(cur) {
  if (!cur) return null;
  try {
    const m = JSON.parse(cur.text);
    return m && typeof m === 'object' ? m : null;
  } catch {
    return null;
  }
}

/** Is this an email's record in comms/ (as filed from 1.9), rather than an .eml kept there? */
export const isEmailRecordPath = (p) => EMAIL_RECORD.test(p) && String(p).startsWith(`${COMMS_DIR}/`) && !String(p).slice(COMMS_DIR.length + 1).includes('/');

/**
 * Give an email in comms/ a summary, or replace it: what someone who read it (an agent, a person, the host's model)
 * says it is about. The email and what its sender wrote are unchanged; the summary says who wrote it. `text` empty
 * removes it. `onlyIfMissing` keeps a summary already there (a host's model never replaces an agent's or a
 * person's). Returns { path, summary } (summary null when removed), or null when one was kept.
 */
export async function setEmailSummary(folio, path, text, { actor = null, by = null, onlyIfMissing = false } = {}) {
  const p = String(path || '').replace(/^\/+/, '');
  if (!isEmailRecordPath(p)) throw new ValidationError('Give the path of an email in comms/ (comms/*.email.json); emails filed before Folio 1.9 have no record to summarise');
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await folio.fs.read(p);
    const m = parseRecord(cur);
    if (!m) throw new ValidationError(`${p} is not an email in this folio`);
    if (onlyIfMissing && m.summary?.text) return null;
    const { text: clean } = scrubText(String(text || '').trim());
    const actorRef = actor ? { type: actor.type || 'unknown', id: actor.id ?? null, ...(actor.name ? { name: actor.name } : {}), ...(actor.on_behalf_of ? { on_behalf_of: actor.on_behalf_of } : {}) } : { type: 'unknown' };
    if (clean) m.summary = { text: clean.slice(0, 4000), by: by || actorRef, at: folio.now() };
    else delete m.summary;
    try {
      await folio.fs.write(p, json(m), { ifMatch: cur.etag, contentType: 'application/json' });
      return { path: p, summary: m.summary || null };
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  throw new ValidationError('Someone else changed that email’s summary at the same time; try again');
}

/** Emails are in comms/, beside the other messages. */
export const isEmailPath = (p) => EMAIL_FILE.test(p) && p.startsWith(`${COMMS_DIR}/`) && !p.slice(COMMS_DIR.length + 1).includes('/');

/**
 * The conversation, newest last: every message and email in comms/. Each item:
 *   { kind, path, at, author, text, thread: "team" | "client", direction?: "in" | "out", to?, subject?, from?, truncated? }
 * For a message, `to` is the client CCs it was sent to (keys); for an email, the To header (`to_header`).
 * `cc` (the folio's CC list) marks messages that came from a CC with `cc: <its key>`. `team(channel, address)`, if
 * given, says whether a sender not on the CC list is on the team (staff email domains, say); otherwise only team
 * CCs and members posting in the folio count as the team. `limit` keeps the newest.
 */
export async function readComms(folio, { limit = 200, maxChars = 4000, read, cc = [], team = null, clean = false } = {}) {
  const fs = folio.fs;
  const all = await fs.list(COMMS_DIR);
  const paths = all.filter((p) => commsKindOf(p) && !p.slice(COMMS_DIR.length + 1).includes('/'));
  const [files, hidden] = await Promise.all([read(paths, (p) => (/\.msg$/i.test(p) ? null : fs.read(p))), all.includes(HIDDEN_FILE) ? readHidden(fs) : new Set()]);
  const items = [];
  for (const [i, path] of paths.entries()) {
    const kind = commsKindOf(path);
    const cur = files[i];
    if (kind === 'email' && EMAIL_RECORD.test(path)) {
      const m = parseRecord(cur);
      if (m) items.push(emailItem(path, m, maxChars));
      continue;
    }
    if (kind === 'email') {
      const parsed = cur ? parseEmail(cur.text) : null;
      const full = parsed?.text || '';
      const h = parsed?.headers || {};
      const fwd = forwardedHeaders(full);
      const cleaned = clean ? cleanEmailText(full) : null;
      const text = cleaned ? cleaned.text : full;
      items.push({ kind, path, at: isoOf(h.date) || dateFromName(path), author: { type: 'email', id: h.from || null }, from: h.from || null, to_header: h.to || null, ...(h.cc ? { cc_header: h.cc } : {}), subject: h.subject || null, ...forwardedFields(fwd?.from, full), text: text.slice(0, maxChars), ...(text.length > maxChars ? { truncated: true } : {}), ...(cleaned?.trimmed ? { cleaned: true } : {}) });
      continue;
    }
    if (!cur) continue;
    if (kind === 'summary') {
      items.push({ kind, path, at: dateFromName(path), author: { type: 'summary' }, text: cur.text.slice(0, maxChars) });
      continue;
    }
    let m;
    try {
      m = JSON.parse(cur.text);
    } catch {
      continue;
    }
    const text = String(m.text || '');
    items.push({ kind, path, at: utcTimestamp(m.at) || dateFromName(path), author: m.author || { type: 'unknown' }, via: m.via, ...(m.subject ? { subject: String(m.subject) } : {}), text: text.slice(0, maxChars), ...(text.length > maxChars ? { truncated: true } : {}), ...(m.test ? { test: m.test } : {}), ...(m.attachments ? { attachments: m.attachments } : {}), ...(Array.isArray(m.refs) && m.refs.length ? { refs: m.refs } : {}), ...(Array.isArray(m.to) && m.to.length ? { to: m.to.map(String) } : {}), ...(Array.isArray(m.cc) && m.cc.length ? { cc: m.cc.map(String) } : {}), ...(m.imported ? { imported: m.imported } : {}), ...(m.task ? { task: m.task } : {}), ...(m.drafted ? { drafted: m.drafted } : {}), ...(m.replied_outside ? { replied_outside: true } : {}), ...(m.client_contact ? { client_contact: true } : {}), ...(m.reply && typeof m.reply.expected === 'boolean' ? { reply: m.reply } : {}), ...(m.delivery ? { delivery: m.delivery } : {}), ...(m.from_client ? { from_client: m.from_client } : {}) });
  }
  // Credit messages from the folio's CCs: an email from a CC'd address, a reply from a CC'd Slack channel.
  if (cc.length)
    for (const it of items) {
      const from = authorChannel(it.kind === 'email' ? { type: 'email', id: it.from } : it.author);
      const hit = from && findCc(cc, from);
      if (hit) {
        // A message's own Cc line (an array) is kept: its author being a CC says nothing new.
        if (!Array.isArray(it.cc)) it.cc = ccKey(hit);
        if (hit.name && !it.author.name) it.author = { ...it.author, name: hit.name };
      }
    }
  for (const it of items) Object.assign(it, threadOf(it, cc, team));
  for (const it of items) if (hidden.has(it.path)) it.hidden_from_client = true;
  items.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')) || a.path.localeCompare(b.path));
  return limit && items.length > limit ? items.slice(-limit) : items;
}

/**
 * Who a forwarded email came from: the From of the forwarded message, except for a helpdesk's ticket notification
 * (Zendesk), which comes from the helpdesk's own address with the client's name on it: there it is the ticket's
 * requester, so the client's message is theirs and not the team's. `helpdesk` says which ticket it was.
 */
function forwardedFields(from, text) {
  if (!from) return {};
  const desk = helpdeskNotice(text);
  return { forwarded_from: desk?.requester || from, ...(desk ? { helpdesk: desk } : {}) };
}

/**
 * Which thread an item is in. Sent to client CCs: client, out. From a client CC: client, in. An email from anyone
 * not on the team: client, in (the ticket that started it, a forwarded complaint). An email from the team to someone
 * outside it, with the folio CC'd (a reply sent from someone's own mail): client, out. A note that the client was
 * answered outside Folio (replied_outside), or a team update that records talking with the client (client_contact: a
 * meeting, a call), stays with the team but counts as a reply for the timing. What the
 * client wrote on a manual channel, copied in (from_client): client, in. Everything else: team.
 */
function threadOf(it, cc, team) {
  if (Array.isArray(it.to) && it.to.length) return { thread: 'client', direction: 'out' };
  if (it.from_client) return { thread: 'client', direction: 'in' };
  if (it.kind === 'summary') return { thread: 'team' };
  if (it.replied_outside || it.client_contact) return { thread: 'team', counts_as_reply: true };
  const hit = it.cc ? cc.find((c) => ccKey(c) === it.cc) : null;
  // An email from a team CC still goes through the email rules below: it may forward the client's message in.
  if (hit && !(it.kind === 'email' && ccAudience(hit) === 'team')) return ccAudience(hit) === 'team' ? { thread: 'team' } : { thread: 'client', direction: 'in' };
  if (it.kind === 'email') {
    const from = authorChannel({ type: 'email', id: it.from });
    const ours = (who) => Boolean(who && (team?.(who.channel, who.address) || cc.some((c) => ccAudience(c) === 'team' && c.channel === who.channel && String(c.address).toLowerCase() === who.address)));
    if (!ours(from)) return { thread: 'client', direction: 'in' };
    // Someone on the team forwarded it in: when the message they forwarded came from outside the team, it is the
    // client's (the ticket that started it), and the client is waiting from then.
    const original = it.forwarded_from ? authorChannel({ type: 'email', id: it.forwarded_from }) : null;
    const forwardOfClient = Boolean(original && !ours(original));
    if (forwardOfClient && FORWARD_SUBJECT.test(it.subject || '')) return { thread: 'client', direction: 'in', forwarded: true };
    // Someone on the team wrote to people outside it and copied the folio: that is an answer to the client (a reply
    // quoting the client's message looks like a forward, so the recipients decide).
    const outside = recipientsOf(it).filter((who) => !ours(who));
    if (outside.length) return { thread: 'client', direction: 'out', by_email: true, to_outside: outside.map((w) => w.address) };
    if (forwardOfClient) return { thread: 'client', direction: 'in', forwarded: true };
    return { thread: 'team' };
  }
  return { thread: 'team' };
}

/**
 * Reply-all: who a new email to the client goes to when nobody says. The people on the newest email of the client
 * thread, either way: its sender and To on To, its Cc on Cc. `items`: folio.comms(); `cc`: the folio's CC list.
 * Clients count only while they are on that list (someone taken off it is not written to again), except whoever
 * wrote the email: a reply always goes to them (a colleague the client brought in). Teammates on the email stay copied. `skip(address)`: addresses that are not people to write to (the folio's own, the sender). Returns
 * { to, cc, added } (keys, and the entry of a writer not on the list yet), or null when there is no such email or it does not say (one forwarded in): then it is the client list.
 */
export function replyAllOf(items, { cc = [], team = null, skip = null } = {}) {
  for (const it of items.slice().reverse()) {
    if (it.thread !== 'client' || it.hidden_from_client || it.pending) continue;
    let to;
    let copies;
    if (it.kind === 'email') {
      if (it.forwarded) return null;
      to = [...(it.direction === 'in' ? [it.from] : []), ...splitHeader(it.to_header)];
      copies = splitHeader(it.cc_header);
    } else if (it.direction === 'out') {
      copies = Array.isArray(it.cc) ? it.cc : [];
      to = [...it.to.filter((k) => !copies.includes(k)), ...[].concat(it.delivery?.to || [])];
    } else continue;
    const line = (list) => list.map((w) => addressee(cc, w, team)).filter((a) => a && a.entry.channel === 'email' && !skip?.(a.entry.address));
    const isTeam = (a) => ccAudience(a.entry) === 'team';
    const keep = (list) => [...new Set(list.map((a) => ccKey(a.entry)))];
    const [onTo, onCc] = [line(to), line(copies)];
    const writer = it.kind === 'email' && it.direction === 'in' ? line([it.from])[0] : null;
    const isWriter = (a) => Boolean(writer) && ccKey(a.entry) === ccKey(writer.entry);
    const clients = (list) => keep(list.filter((a) => (a.listed || isWriter(a)) && !isTeam(a)));
    let main = clients(onTo);
    let copied = clients(onCc).filter((k) => !main.includes(k));
    if (!main.length) [main, copied] = [copied, []];
    if (!main.length) {
      if (it.kind === 'email' || onTo.length) return null;
      continue;
    }
    const added = writer && !writer.listed && !isTeam(writer) ? [writer.entry] : [];
    return { to: main, cc: [...copied, ...keep([...onTo, ...onCc].filter(isTeam))], added };
  }
  return null;
}

const splitHeader = (field) => String(field || '').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => x.trim()).filter(Boolean);

const FORWARD_SUBJECT = /^\s*(?:\[[^\]]*\]\s*)?(?:fwd?|fw)\s*:/i;

/** The people an email was sent to (To and Cc), as { channel: "email", address }. */
function recipientsOf(it) {
  const out = [];
  for (const field of [it.to_header, it.cc_header]) {
    for (const part of splitHeader(field)) {
      const who = authorChannel({ type: 'email', id: part });
      if (who?.address && who.address.includes('@')) out.push(who);
    }
  }
  return out;
}

async function readHidden(fs) {
  try {
    const cur = await fs.read(HIDDEN_FILE);
    const list = JSON.parse(cur?.text || '{}').paths;
    return new Set(Array.isArray(list) ? list.map(String) : []);
  } catch {
    return new Set();
  }
}

/**
 * Keep a message or email from the client, or stop keeping it (SPEC 5.7.2). `path` is its path in comms/.
 * Returns { path, hidden }.
 */
/**
 * Accept an email from someone the host could not place (SPEC 8.1.4): it stops being pending and joins the
 * conversation like any other. Also acknowledges one that was filed but flagged (a new sender on the team's domain).
 * Returns { path, unknown_sender, headers } (the record's headers, for the host to pass the email on).
 */
export async function acceptEmail(folio, path, { actor = null } = {}) {
  const p = String(path || '').replace(/^\/+/, '');
  if (!isEmailRecordPath(p)) throw new ValidationError('Give the path of an email in comms/ (comms/*.email.json)');
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await folio.fs.read(p).catch(() => null);
    const m = parseRecord(cur);
    if (!m) throw new ValidationError(`${p} is not an email in this folio`);
    if (!m.unknown_sender) throw new ValidationError(`${p} is not waiting to be accepted`);
    if (m.unknown_sender.accepted) return { path: p, unknown_sender: m.unknown_sender, headers: m.headers || {}, already: true };
    const by = actor ? { type: actor.type || 'unknown', id: actor.id ?? null, ...(actor.name ? { name: actor.name } : {}), ...(actor.on_behalf_of ? { on_behalf_of: actor.on_behalf_of } : {}) } : { type: 'unknown' };
    m.unknown_sender = { ...m.unknown_sender, pending: false, accepted: { by, at: folio.now() } };
    try {
      await folio.fs.write(p, json(m), { ifMatch: cur.etag, contentType: 'application/json' });
      return { path: p, unknown_sender: m.unknown_sender, headers: m.headers || {}, text: String(m.text || '') };
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  throw new ValidationError('Someone else changed this email at the same time; try again');
}

export async function setHiddenFromClient(folio, path, hidden = true, { actor = null } = {}) {
  const p = String(path || '').replace(/^\/+/, '');
  if (!commsKindOf(p) || !p.startsWith(`${COMMS_DIR}/`) || p.slice(COMMS_DIR.length + 1).includes('/')) throw new ValidationError('Give the path of a message or email in comms/');
  const fs = folio.fs;
  if (!(await fs.list(COMMS_DIR)).includes(p)) throw new ValidationError(`${p} is not in this folio's conversation`);
  for (let attempt = 0; attempt < 5; attempt++) {
    let cur = null;
    try {
      cur = await fs.read(HIDDEN_FILE);
    } catch {
      cur = null;
    }
    let data = { paths: [], changes: [] };
    try {
      data = { paths: [], changes: [], ...JSON.parse(cur?.text || '{}') };
    } catch {
      /* start again */
    }
    const set = new Set(data.paths);
    if (hidden ? set.has(p) : !set.has(p)) return { path: p, hidden: Boolean(hidden) };
    if (hidden) set.add(p);
    else set.delete(p);
    const next = { paths: [...set].sort(), changes: [...(data.changes || []), { at: folio.now(), path: p, hidden: Boolean(hidden), actor }].slice(-200) };
    try {
      await fs.write(HIDDEN_FILE, json(next), { ifMatch: cur ? cur.etag : null, contentType: 'application/json' });
      return { path: p, hidden: Boolean(hidden) };
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  throw new ValidationError('Someone else changed what the client sees at the same time; try again');
}

/**
 * Does this message from the client ask something of the team? `reply.expected` when someone (a person, an agent, the
 * host's model) said so (setReply); otherwise the message's own words: a question (a question mark outside links) or
 * a request ("can you", "could you"...). The message that opens the client thread counts unless said otherwise: a
 * new request is waiting for an answer whatever its words.
 */
export function expectsReply(m, { opening = false } = {}) {
  if (m?.reply && typeof m.reply.expected === 'boolean') return m.reply.expected;
  if (opening) return true;
  return asksSomething(m?.text);
}

/** Whether text (what someone wrote, not the history it quotes) asks a question or makes a request. */
export function asksSomething(text) {
  let t = String(text || '');
  // The sender's own words: quoted history and what follows "On … wrote:" / an Outlook header block are not theirs.
  const cut = /^(?:On .{4,200}wrote:\s*$|-{2,}\s*Original Message\s*-{2,}|From: .+\r?\n(?:Sent|Date): )/im.exec(t);
  if (cut) t = t.slice(0, cut.index);
  t = t.replace(/^>.*$/gm, '').replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ').replace(/\S+\?\S*=\S*/g, ' ');
  if (/\?(?=\s|$|["'”’)\]])/.test(t)) return true;
  return /\b(?:can|could|would|will) (?:you|someone|we get)\b/i.test(t);
}

/**
 * The client thread's timing (SPEC 5.7.1), from the conversation (comms(), oldest first): who is waiting on whom
 * and since when. The client waits on us from the first message after our last answer that asks something of us
 * (expectsReply); a message that only answers, informs or delivers does not start the clock. We wait on the client
 * when our message (or a recorded contact: a meeting, a call) is the last word. `waiting`: "us", "client" or "none"
 * (they wrote last and asked nothing). `ask` ({ path, at, who, name, text }) is the message the client waits on.
 * null when there is no client conversation.
 */
export function clientThread(items) {
  const client = (items || []).filter((m) => m.at && !m.hidden_from_client && !m.pending && (m.thread === 'client' || m.counts_as_reply));
  if (!client.some((m) => m.thread === 'client')) return null;
  let first_in = null;
  let first_reply = null;
  let last_in = null;
  let last_out = null;
  let pending = null;
  let ask = null;
  let unanswered = 0;
  let sent = 0;
  let received = 0;
  let answered_outside = 0;
  let last_outside = null;
  let contacted = false;
  for (const m of client) {
    if (m.direction === 'out' || m.counts_as_reply) {
      if (m.counts_as_reply) {
        answered_outside++;
        last_outside = { at: m.at, path: m.path, note: String(m.text || '').slice(0, 500), by: m.author?.on_behalf_of || m.author?.id || null };
      } else sent++;
      last_out = m.at;
      contacted = true;
      if (first_in && !first_reply) first_reply = m.at;
      pending = null;
      ask = null;
      unanswered = 0;
    } else {
      received++;
      last_in = m.at;
      if (!first_in) first_in = m.at;
      if (!expectsReply(m, { opening: !contacted && received === 1 })) continue;
      if (!pending) {
        pending = m.at;
        const raw = m.kind === 'email' ? m.forwarded_from || m.from : m.author?.id;
        const who = (/<([^>]+)>/.exec(String(raw || ''))?.[1] || String(raw || '')).trim().toLowerCase() || null;
        const name = m.author?.name || /^\s*"?([^"<]+?)"?\s*</.exec(String(raw || ''))?.[1]?.trim() || null;
        const said = m.reply?.ask || m.summary || null;
        ask = { path: m.path, at: m.at, who, ...(name ? { name } : {}), ...(said ? { text: String(said).slice(0, 300) } : {}), ...(m.subject ? { subject: String(m.subject).slice(0, 200) } : {}) };
      }
      unanswered++;
    }
  }
  const waiting = pending ? 'us' : last_out && (!last_in || last_out >= last_in) ? 'client' : 'none';
  return { v: 2, waiting, since: pending || (waiting === 'client' ? last_out : last_in), ...(ask ? { ask } : {}), first_in, first_reply, last_in, last_out, unanswered, sent, received, ...(answered_outside ? { answered_outside, last_outside } : {}) };
}

/**
 * Say whether a message from the client (an email in comms/, or a client reply copied in) asks something of the
 * team: `expected` true or false, `ask` the question in a line. `onlyIfMissing` keeps what is there (a host's model
 * never overrides a person or an agent). Returns { path, reply }, or null when one was kept.
 */
export async function setReply(folio, path, { expected, ask = null } = {}, { actor = null, by = null, onlyIfMissing = false } = {}) {
  const p = String(path || '').replace(/^\/+/, '');
  if (!p.startsWith(`${COMMS_DIR}/`) || p.slice(COMMS_DIR.length + 1).includes('/') || !(EMAIL_RECORD.test(p) || MESSAGE_FILE.test(p))) throw new ValidationError('Give the path of a message in comms/ (comms/*.email.json, or a client reply copied in)');
  if (typeof expected !== 'boolean') throw new ValidationError('`expected`: true when the message asks something of the team, false when it does not');
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await folio.fs.read(p);
    const m = parseRecord(cur);
    if (!m) throw new ValidationError(`${p} is not a message in this folio`);
    if (onlyIfMissing && m.reply && typeof m.reply.expected === 'boolean') return null;
    const actorRef = actor ? { type: actor.type || 'unknown', id: actor.id ?? null, ...(actor.name ? { name: actor.name } : {}), ...(actor.on_behalf_of ? { on_behalf_of: actor.on_behalf_of } : {}) } : { type: 'unknown' };
    const line = expected && ask ? scrubText(String(ask).replace(/\s+/g, ' ').trim()).text.slice(0, 300) : '';
    m.reply = { expected, ...(line ? { ask: line } : {}), by: by || actorRef, at: folio.now() };
    try {
      await folio.fs.write(p, json(m), { ifMatch: cur.etag, contentType: 'application/json' });
      return { path: p, reply: m.reply };
    } catch (e) {
      if (e?.code !== 'conflict') throw e;
    }
  }
  throw new ValidationError('Someone else changed that message at the same time; try again');
}

const isoOf = (d) => utcTimestamp(d);

function dateFromName(path) {
  const m = /(\d{4}-\d{2}-\d{2})(?:-(\d{2})(\d{2})(\d{2}))?/.exec(path.split('/').pop());
  return m ? `${m[1]}T${m[2] || '00'}:${m[3] || '00'}:${m[4] || '00'}.000Z` : null;
}
