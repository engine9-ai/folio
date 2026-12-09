/**
 * Moving secret text out of a folio (GUIDE.md "Secrets that arrive in messages"). A folio never keeps a password,
 * a code or a key (SPEC 3.7). When one arrives in an email or is pasted into a note, the host stores it in a secret
 * store and the folio keeps a reference in its place:
 *
 *   [🔒 Barker test codes](secrets:folio-intake/fol-2brjjv-barker-test-codes-x7k2)
 *
 * a Markdown link whose target is `secrets:<vault>/<name>`, readable as text and recognised by hosts. This module
 * finds and replaces the text; storing the secret is the host's job (it holds the credentials), and it happens
 * before anything here is written, so a failure leaves the folio as it was.
 *
 * For an email it replaces the text everywhere the folio keeps it: the record in comms/ (what the sender wrote, the
 * summary, the subject) and the email itself in sources/email/, which becomes a text copy (attachments stay files,
 * listed in it). A held original is no longer needed: the result names it so the host deletes it.
 */
import { ValidationError } from './errors.js';
import { normalizePath } from './fs.js';
import { parseEmail, parseEmailHeaders, rawHeaderBlock } from './email.js';
import { emailCopy } from './intake.js';
import { COMMS_DIR, isEmailRecordPath } from './comms.js';

/** A reference to a secret, in place of its text. */
export const SECRET_REF = /\[🔒 ([^\]\n]{1,120})\]\(secrets:([a-z0-9][a-z0-9_-]{0,63})\/([A-Za-z0-9][A-Za-z0-9._@:-]{0,199})\)/g;
export const MIN_SECURE_CHARS = 4;
export const MAX_SECURE_TEXTS = 20;
export const MAX_SECURE_CHARS = 10_000;
const VAULT = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._@:-]{0,199}$/;

/** `[🔒 label](secrets:vault/name)`. The label is plain text: no brackets or line breaks, at most 120 characters. */
export function secretRef({ vault, name, label }) {
  if (!VAULT.test(String(vault || '')) || !NAME.test(String(name || ''))) throw new ValidationError('A secret reference needs a vault and a secret name');
  const text = String(label || 'Secret').replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Secret';
  return `[🔒 ${text}](secrets:${vault}/${name})`;
}

/** The secret references in some text: [{ label, vault, name, ref }], in order, each once. */
export function secretRefsIn(text) {
  const out = new Map();
  for (const m of String(text || '').matchAll(SECRET_REF)) {
    const key = `${m[2]}/${m[3]}`;
    if (!out.has(key)) out.set(key, { label: m[1], vault: m[2], name: m[3], ref: m[0] });
  }
  return [...out.values()];
}

/** The texts to take out: strings of 4 to 10,000 characters, at most 20, longest first (so a longer one wins). */
export function secureTexts(texts) {
  const list = (Array.isArray(texts) ? texts : typeof texts === 'string' ? [texts] : []).map((t) => (typeof t === 'string' ? t.trim() : ''));
  if (!list.length) throw new ValidationError('texts: the exact text to move to Secrets, as it appears (one or more)');
  if (list.length > MAX_SECURE_TEXTS) throw new ValidationError(`At most ${MAX_SECURE_TEXTS} texts at a time`);
  for (const t of list) {
    if (t.length < MIN_SECURE_CHARS) throw new ValidationError(`Each text is at least ${MIN_SECURE_CHARS} characters, so nothing else is replaced by mistake`);
    if (t.length > MAX_SECURE_CHARS) throw new ValidationError(`Each text is at most ${MAX_SECURE_CHARS} characters`);
  }
  return [...new Set(list)].sort((a, b) => b.length - a.length);
}

/** Replace every occurrence of each text with `ref`. Returns { text, count }. */
export function replaceTexts(text, texts, ref) {
  let out = String(text ?? '');
  let count = 0;
  for (const t of texts) {
    const parts = out.split(t);
    count += parts.length - 1;
    out = parts.join(ref);
  }
  return { text: out, count };
}

/** Where secureText may change text: email records, other messages in comms/, notes, README.md and CONTEXT.md. */
function kindOf(p) {
  if (isEmailRecordPath(p)) return 'email';
  if (p.startsWith(`${COMMS_DIR}/`) && p.endsWith('.json') && !p.slice(COMMS_DIR.length + 1).includes('/')) return 'message';
  if (/^notes\/[^]+\.(md|txt|html?)$/i.test(p) || p === 'README.md' || p === 'CONTEXT.md') return 'text';
  return null;
}

const FOOTER = /\n-- \nFolio kept this text copy[\s\S]*$/;

/** The email itself, with the texts replaced, as a text copy. Null when it is not an .eml the folio can read. */
async function emailSource(fs, record, texts, ref, note) {
  const path = record.original?.path;
  if (!path || !/\.eml$/i.test(path)) return null;
  const cur = await fs.readBytes(path).catch(() => null);
  if (!cur) return null;
  const utf8 = new TextDecoder().decode(cur.bytes);
  const body = (parseEmail(utf8)?.text || '').replace(FOOTER, '');
  const b = replaceTexts(body, texts, ref);
  // The subject, decoded, in case it was an encoded word the raw header hides.
  const head = rawHeaderBlock(utf8);
  const subject = parseEmailHeaders(utf8)?.subject || '';
  const s = replaceTexts(subject, texts, ref);
  const h = replaceTexts(head, texts, ref);
  let headText = h.text;
  if (s.count && !h.count) headText = headText.replace(/^Subject:.*(?:\r?\n[ \t].*)*/im, `Subject: ${s.text}`);
  const count = b.count + Math.max(s.count, h.count);
  const placed = (record.attachments || []).filter((a) => a?.path).map((a) => ({ name: a.name, path: a.path }));
  const copy = emailCopy(`${headText}\r\n\r\n`, { removed: {}, body: b.text, note }, { where: 'not_kept' }, placed);
  return { path, etag: cur.etag, count, bytes: new TextEncoder().encode(copy), searched: [body, subject, head] };
}

/**
 * Replace `texts` in the file at `path` with `ref` (secretRef). Returns { path, kind, replaced, files, held, attachments }:
 * `replaced` counts every replacement, `files` the files changed, `held` the held original an email had (the host
 * deletes it: the folio no longer needs it), `attachments` how many attachments an email has (not searched: they
 * are files of their own). With `dryRun`, nothing is written: a host calls it first to check the text is there
 * before it stores the secret. Throws when none of the texts is in the file.
 */
export async function secureText(folio, path, { texts, ref, dryRun = false, note = null } = {}) {
  const p = normalizePath(String(path || ''));
  const kind = kindOf(p);
  if (!kind) throw new ValidationError(`${p || 'That path'} is not text Folio can change here: give an email (comms/*.email.json), a message in comms/, a note in notes/, README.md or CONTEXT.md`);
  const list = secureTexts(texts);
  if (!new RegExp(`^${SECRET_REF.source}$`).test(String(ref || ''))) throw new ValidationError('ref must be one secret reference ([🔒 label](secrets:vault/name))');
  const fs = folio.fs;
  const cur = await fs.read(p).catch(() => null);
  if (!cur) throw new ValidationError(`${p} is not in this folio`);
  const writes = [];
  const seen = []; // every text searched, before replacing: each piece given must be in one of them
  let replaced = 0;
  let held = null;
  let attachments = 0;
  if (kind === 'text') {
    seen.push(cur.text);
    const r = replaceTexts(cur.text, list, ref);
    replaced = r.count;
    writes.push({ path: p, text: r.text, etag: cur.etag, type: undefined });
  } else {
    let m;
    try {
      m = JSON.parse(cur.text);
    } catch {
      throw new ValidationError(`${p} is not a message Folio can read`);
    }
    const fields = [];
    const swap = (obj, key) => {
      if (obj && typeof obj[key] === 'string') {
        seen.push(obj[key]);
        const r = replaceTexts(obj[key], list, ref);
        if (r.count) obj[key] = r.text;
        replaced += r.count;
        fields.push(key);
      }
    };
    swap(m, 'text');
    swap(m, 'subject');
    if (kind === 'email') {
      swap(m.summary, 'text');
      swap(m.headers, 'subject');
      swap(m.forwarded, 'subject');
      attachments = (m.attachments || []).length;
      const source = await emailSource(fs, m, list, ref, note);
      if (source) {
        seen.push(...source.searched);
        replaced += source.count;
        if (m.original?.held?.where === 'held') held = m.original.held;
        m.original = { ...m.original, copy: 'text', held: { where: 'not_kept' }, size: source.bytes.byteLength };
        writes.push({ path: source.path, bytes: source.bytes, etag: source.etag, type: 'message/rfc822' });
      }
    }
    writes.unshift({ path: p, text: JSON.stringify(m, null, 2) + '\n', etag: cur.etag, type: 'application/json' });
  }
  if (!replaced) throw new ValidationError(`None of the text was found in ${p}. Give it exactly as it appears there (list_emails or read_email shows it).`);
  // A mistyped piece would leave the real text behind unnoticed: every piece must be there. (Not repeated here.)
  const missing = list.filter((t) => !seen.some((v) => v.includes(t))).length;
  if (missing) throw new ValidationError(`${missing} of the ${list.length} pieces of text ${missing === 1 ? 'was' : 'were'} not found in ${p}; nothing was changed. Give each exactly as it appears there.`);
  if (!dryRun) {
    // Each write checks that nobody changed the file since it was read.
    for (const w of writes) await fs.write(w.path, w.bytes ?? w.text, { ifMatch: w.etag, ...(w.type ? { contentType: w.type } : {}) });
  }
  return { path: p, kind, replaced, files: writes.map((w) => w.path), held, attachments };
}
