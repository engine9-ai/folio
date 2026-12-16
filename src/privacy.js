import { redactText, scanText } from '@engine9/pii-classifier';

/**
 * What a folio must never hold, and the one scrub applied to everything that comes in (GUIDE.md, SPEC 3.7).
 *
 *  - Payment cards, bank account numbers (IBAN) and US Social Security numbers: never, in any file. Found by
 *    @engine9/pii-classifier; known test values (Stripe's 4242 4242 4242 4242, 555 phone numbers) are left alone.
 *  - Passwords, tokens, keys and other credentials: never. Point to the password manager entry instead.
 *
 * Client and account contact details (the people the team works with: names, emails and phones in
 * correspondence) are expected in a folio and are not scrubbed. Personal data about the client's members,
 * customers or donors arrives in data files and logs, which are summarised instead of stored (data.js).
 */

export const PROHIBITED_TYPES = Object.freeze(['PAYMENT_CARD', 'IBAN', 'US_SSN']);

/** [name, pattern]. A pattern's group 1, when present, is the secret value itself; otherwise the whole match. */
export const CREDENTIAL_PATTERNS = Object.freeze([
  ['github_token', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ['private_key', /(-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----|$))/g],
  ['aws_access_key', /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g],
  ['slack_token', /\b(xox[abprs]-[A-Za-z0-9-]{10,})\b/g],
  ['stripe_secret_key', /\b((?:sk|rk)_live_[A-Za-z0-9]{16,})\b/g],
  ['bearer_token', /\bBearer\s+([A-Za-z0-9._~+/=-]{24,})/g],
  ['url_credentials', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:([^\s/@]+)@/gi],
  ['password', /\b(?:password|passwd|pwd|passcode|app[_ -]?password)\b["']?\s*[:=]\s*["']?([^\s"',;]{4,})/gi],
  ['api_key_assignment', /\b(?:api[_-]?key|secret(?:[_-]?key)?|access[_-]?token|auth[_-]?token|client[_-]?secret|token)\b["']?\s*[:=]\s*["']?([A-Za-z0-9._~+/=-]{16,})["']?/gi],
]);

const CREDENTIAL_MARK = '[removed: credential; keep it in the password manager]';

/**
 * Query parameters that carry someone's login session or a signature rather than say which page: a link with one
 * logs whoever opens it in as that person, or works only until the session ends. Removed from links in what people
 * write (messages, drafts, notes); the rest of the link is kept, so it still opens the page for anyone signed in.
 * `idb` is Blackbaud Luminate Online's (Convio's) admin session.
 */
export const SESSION_PARAMS = Object.freeze([
  'idb', 'sid', 'sessid', 'sessionid', 'session_id', 'session-id', 'session', 'jsessionid', 'phpsessid', 'cfid', 'cftoken',
  'auth', 'authtoken', 'auth_token', 'access_token', 'id_token', 'refresh_token', 'token', 'otp',
  'sig', 'signature', 'x-amz-signature', 'x-amz-credential', 'x-amz-security-token', 'x-goog-signature', 'x-goog-credential',
]);
const SESSION_SET = new Set(SESSION_PARAMS);
const paramName = (name) => {
  let n = String(name);
  try {
    n = decodeURIComponent(n);
  } catch {
    // keep it as written
  }
  return n.trim().toLowerCase();
};
const isSessionParam = (name) => SESSION_SET.has(paramName(name)) || paramName(name).startsWith('aspsessionid');
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/** One link without its session parameters: { url, removed: ["idb"] }. */
export function stripSessionParamsFromUrl(url) {
  const s = String(url);
  const removed = [];
  const hash = s.indexOf('#');
  const head = hash < 0 ? s : s.slice(0, hash);
  const tail = hash < 0 ? '' : s.slice(hash);
  const q = head.indexOf('?');
  let path = q < 0 ? head : head.slice(0, q);
  // ;jsessionid=... in the path (Java servers)
  path = path.replace(/;(jsessionid|phpsessid|sid)=[^;?#/]*/gi, (_, name) => {
    removed.push(name.toLowerCase());
    return '';
  });
  if (q < 0) return { url: removed.length ? path + tail : s, removed };
  const parts = head.slice(q + 1).split(/(&amp;|&)/);
  const kept = [];
  for (let i = 0; i < parts.length; i += 2) {
    const param = parts[i];
    if (!param) continue;
    const name = param.split('=')[0];
    if (isSessionParam(name)) removed.push(paramName(name));
    else kept.push([kept.length ? parts[i - 1] || '&' : '', param]);
  }
  if (!removed.length) return { url: s, removed };
  const query = kept.map(([sep, p]) => sep + p).join('');
  return { url: `${path}${query ? `?${query}` : ''}${tail}`, removed };
}

/** Session parameters taken out of every link in some text: { text, removed: [{ url, params }], total }. */
export function stripSessionParams(text) {
  const source = String(text ?? '');
  if (!/https?:\/\//i.test(source)) return { text: source, removed: [], total: 0 };
  const removed = [];
  const out = source.replace(URL_IN_TEXT, (match) => {
    // A link at the end of a sentence or in brackets: leave the punctuation outside it.
    const trail = /[.,;:!?)\]]+$/.exec(match)?.[0] || '';
    const url = trail ? match.slice(0, -trail.length) : match;
    const r = stripSessionParamsFromUrl(url);
    if (!r.removed.length) return match;
    removed.push({ url: r.url, params: r.removed });
    return r.url + trail;
  });
  const total = removed.reduce((n, r) => n + r.params.length, 0);
  return { text: total ? out : source, removed, total };
}

/** Values that are obviously not secrets: placeholders and references to a password manager. */
const NOT_A_SECRET = /^(?:\*+|x{3,}|\.{3,}|<[^>]*>|\$\{?[A-Z_][A-Z0-9_]*\}?|\{\{[^}]*\}\}|redacted|changeme|example|placeholder|none|null|n\/a|see\b.*|in\b.*|op:\/\/.*|1password.*|bitwarden.*|lastpass.*|vault.*|keychain.*|\[removed.*)$/i;

/** Credentials in text: [{ name, start, end }] covering the secret value. */
export function findCredentials(text) {
  const s = String(text ?? '');
  const out = [];
  for (const [name, source] of CREDENTIAL_PATTERNS) {
    const re = new RegExp(source.source, source.flags);
    let m;
    while ((m = re.exec(s))) {
      const value = m[1] ?? m[0];
      if (m.index === re.lastIndex) re.lastIndex += 1;
      if (!value || NOT_A_SECRET.test(value)) continue;
      const start = m.index + m[0].indexOf(value);
      out.push({ name, start, end: start + value.length });
    }
  }
  out.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const c of out) {
    const last = merged.at(-1);
    if (last && c.start < last.end) last.end = Math.max(last.end, c.end);
    else merged.push({ ...c });
  }
  return merged;
}

/**
 * Remove what a folio must never hold from free text: credentials, and card, bank and SSN numbers. With
 * `links: true` (what people write: messages, drafts, notes), session parameters in links too (SESSION_PARAMS).
 * Returns { text, removed: { PAYMENT_CARD: 1, CREDENTIAL: 2, SESSION_PARAM: 1, ... }, total, links? }, where
 * `links` lists the links that lost a parameter ([{ url, params }]). Unchanged text comes back as is.
 */
export function scrubText(text, { links = false } = {}) {
  const source = String(text ?? '');
  const removed = {};
  let total = 0;
  let out = source;
  let changedLinks = null;
  if (links) {
    const s = stripSessionParams(out);
    if (s.total) {
      out = s.text;
      removed.SESSION_PARAM = s.total;
      total += s.total;
      changedLinks = s.removed;
    }
  }
  const creds = findCredentials(out);
  if (creds.length) {
    let next = '';
    let at = 0;
    for (const c of creds) {
      next += out.slice(at, c.start) + CREDENTIAL_MARK;
      at = c.end;
    }
    out = next + out.slice(at);
    removed.CREDENTIAL = creds.length;
    total += creds.length;
  }
  if (/\d/.test(out)) {
    const r = redactText(out, { types: PROHIBITED_TYPES, maxChars: Math.max(out.length, 1) });
    if (r.total) {
      out = r.text;
      for (const [k, v] of Object.entries(r.redacted)) removed[k] = v;
      total += r.total;
    }
  }
  return { text: total ? out : source, removed, total, ...(changedLinks ? { links: changedLinks } : {}) };
}

/** What scrubText would remove, without changing anything: { PAYMENT_CARD: 1, CREDENTIAL: 1 }. */
export function prohibitedIn(text) {
  const source = String(text ?? '');
  const found = {};
  const creds = findCredentials(source).length;
  if (creds) found.CREDENTIAL = creds;
  if (/\d/.test(source)) {
    const scan = scanText(source, { types: PROHIBITED_TYPES, maxChars: Math.max(source.length, 1) });
    for (const span of scan.spans) if (!span.synthetic) found[span.type] = (found[span.type] || 0) + 1;
  }
  return found;
}

/** "2 card numbers and 1 credential" */
export function describeRemoved(removed = {}) {
  const words = { PAYMENT_CARD: ['card number', 'card numbers'], IBAN: ['bank account number', 'bank account numbers'], US_SSN: ['Social Security number', 'Social Security numbers'], CREDENTIAL: ['credential', 'credentials'], SESSION_PARAM: ['session parameter in a link', 'session parameters in links'] };
  const parts = Object.entries(removed)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${(words[k] || [k.toLowerCase(), k.toLowerCase()])[n === 1 ? 0 : 1]}`);
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
