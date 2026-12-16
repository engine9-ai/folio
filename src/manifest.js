import { validateRepositories } from './repositories.js';
import { isCanonicalTimestamp, isoDay, utcTimestamp } from './time.js';
import { validateCc } from './cc.js';
import { validateChannel } from './channels.js';
import { validateFlows } from './flows.js';
import { FOLIO_TYPES, RELATIONSHIP_TYPES, RESERVED_TYPES, RESERVED_TYPE_MESSAGE, isFolioId } from './relations.js';

export const FORMAT = 'folio';
export const FORMAT_REVISION = 1;
/**
 * A folio's status is the most important thing about it after its title: it is the column a folio sits in on its
 * folder's board. The standard statuses, in board order. A folio may use another lowercase status of its own
 * ("blocked-on-legal"); boards show it as an extra column.
 */
export const FOLIO_STATUSES = ['draft', 'backlog', 'planned', 'active', 'waiting', 'review', 'completed', 'archived'];
/** A status reads as its own word, capitalized: the same for the team and for clients. */
export const FOLIO_STATUS_LABELS = Object.freeze(Object.fromEntries(FOLIO_STATUSES.map((s) => [s, s[0].toUpperCase() + s.slice(1)])));
export const FOLIO_STATUS_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
/**
 * A folio may have no status at all: then it is not on a board and is not counted as work; it is shown much like a
 * folder. `status` is simply absent from its folio.json. "none" (or null, or "") is how callers ask for that.
 */
export const NO_STATUS = 'none';
/** A requested status, lowercased; undefined for no status ("none", "", null). */
export const statusOrNone = (v) => {
  const s = v === null || v === undefined ? '' : String(v).trim().toLowerCase();
  return !s || s === NO_STATUS ? undefined : s;
};
/** "Active" for active; a custom status reads as its words ("blocked-on-legal" -> "Blocked on legal"). */
export const folioStatusLabel = (s) => FOLIO_STATUS_LABELS[s] || String(s || '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

const ID_ALPHABET = 'abcdefghjkmnpqrstvwxyz23456789';

export function newFolioId(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = random(6);
  let s = '';
  for (const b of bytes) s += ID_ALPHABET[b % ID_ALPHABET.length];
  return `fol-${s}`;
}

export function createManifest({ title, id, summary, status = 'draft', now = new Date().toISOString(), ...rest }) {
  status = statusOrNone(status);
  return {
    format: FORMAT,
    format_revision: FORMAT_REVISION,
    id: id || newFolioId(),
    title,
    ...(summary ? { summary } : {}),
    ...(status ? { status } : {}),
    created_at: now,
    updated_at: now,
    ...rest,
  };
}

export function validateManifest(m) {
  const problems = [];
  const err = (code, message, path = 'folio.json') => problems.push({ level: 'error', code, path, message });
  const warn = (code, message, path = 'folio.json') => problems.push({ level: 'warning', code, path, message });
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    err('manifest_not_object', 'folio.json must be a JSON object');
    return problems;
  }
  if (m.format !== FORMAT) err('manifest_format', `format must be "${FORMAT}"`);
  if (!Number.isInteger(m.format_revision) || m.format_revision < 1) err('manifest_revision', 'format_revision must be a positive integer');
  else if (m.format_revision > FORMAT_REVISION)
    problems.push({ level: 'warning', code: 'manifest_newer_revision', path: 'folio.json', message: `Written by a newer format revision (${m.format_revision}); unknown fields will be preserved` });
  if (typeof m.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(m.id)) err('manifest_id', 'id must be a stable lowercase identifier');
  if (typeof m.title !== 'string' || !m.title.trim()) err('manifest_title', 'title is required');
  if (m.status !== undefined) {
    if (typeof m.status !== 'string' || !FOLIO_STATUS_PATTERN.test(m.status) || m.status === NO_STATUS) err('manifest_status', `status must be a lowercase word such as ${FOLIO_STATUSES.join(', ')}`);
    else if (!FOLIO_STATUSES.includes(m.status))
      problems.push({ level: 'warning', code: 'manifest_custom_status', path: 'folio.json', message: `"${m.status}" is not a standard status (${FOLIO_STATUSES.join(', ')}); boards show it as its own column` });
  }
  for (const k of ['created_at', 'updated_at']) {
    if (m[k] !== undefined && !utcTimestamp(m[k])) err('manifest_date', `${k} must be an ISO 8601 timestamp`);
    else if (m[k] !== undefined && !isCanonicalTimestamp(m[k])) warn('manifest_date_utc', `${k} should be an ISO 8601 timestamp in UTC, like 2026-12-15T14:32:17.513Z`);
  }
  if (m.tags !== undefined && (!Array.isArray(m.tags) || m.tags.some((t) => typeof t !== 'string'))) err('manifest_tags', 'tags must be an array of strings');
  if (m.type !== undefined) {
    if (typeof m.type !== 'string' || !FOLIO_STATUS_PATTERN.test(m.type)) err('manifest_type', `type must be a lowercase word such as ${FOLIO_TYPES.join(', ')}`);
    else if (RESERVED_TYPES.includes(m.type)) problems.push({ level: 'warning', code: 'manifest_reserved_type', path: 'folio.json', message: RESERVED_TYPE_MESSAGE });
    else if (!FOLIO_TYPES.includes(m.type)) problems.push({ level: 'warning', code: 'manifest_custom_type', path: 'folio.json', message: `"${m.type}" is not a standard type (${FOLIO_TYPES.join(', ')})` });
  }
  if (m.target_date !== undefined && !isoDay(m.target_date)) err('manifest_target_date', 'target_date must be a calendar date, YYYY-MM-DD (ISO 8601)');
  if (m.aliases !== undefined && (!Array.isArray(m.aliases) || m.aliases.some((t) => typeof t !== 'string'))) err('manifest_aliases', 'aliases must be an array of strings');
  // One { source, id }, or several after two imported folios were merged.
  const badExternal = (e) => !e || typeof e !== 'object' || Array.isArray(e) || typeof e.source !== 'string' || typeof e.id !== 'string';
  if (m.external !== undefined && (Array.isArray(m.external) ? !m.external.length || m.external.some(badExternal) : badExternal(m.external)))
    err('manifest_external', 'external must be { source, id } naming where the folio was imported from, or a list of them');
  if (m.links !== undefined && (!Array.isArray(m.links) || m.links.some((l) => !l || typeof l !== 'object' || (typeof l.url !== 'string' && typeof l.path !== 'string')))) err('manifest_links', 'links must be an array of { url } or { path }');
  if (m.relationships !== undefined) {
    if (!Array.isArray(m.relationships)) err('manifest_relationships', 'relationships must be an array');
    else
      m.relationships.forEach((r) => {
        if (!r || !RELATIONSHIP_TYPES.includes(r.type) || !isFolioId(r.target)) err('manifest_relationship', `invalid relationship ${JSON.stringify(r)}; types: ${RELATIONSHIP_TYPES.join(', ')}; targets are folio ids`);
        else if (r.target === m.id) err('manifest_self_reference', 'a folio cannot relate to itself');
      });
  }
  if (m.connections !== undefined) {
    if (!Array.isArray(m.connections)) err('connections_not_array', 'connections must be an array');
    else
      m.connections.forEach((c, i) => {
        if (!c || typeof c.alias !== 'string' || typeof c.type !== 'string') err('connection_shape', 'connection needs type and alias', `folio.json#connections[${i}]`);
      });
  }
  if (m.contacts !== undefined) {
    if (!Array.isArray(m.contacts)) err('contacts_not_array', 'contacts must be an array');
    else
      m.contacts.forEach((c, i) => {
        if (!c || typeof c !== 'object' || (typeof c.name !== 'string' && typeof c.email !== 'string')) err('contact_shape', 'contact needs a name or an email', `folio.json#contacts[${i}]`);
      });
  }
  problems.push(...validateRepositories(m.repositories));
  problems.push(...validateFlows(m.flows));
  problems.push(...validateCc(m.cc));
  problems.push(...validateChannel(m.channel));
  return problems;
}
