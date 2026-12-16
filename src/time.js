// Times in Folio (SPEC 3.4.1): every time is stored and returned as an ISO 8601 timestamp in UTC, in one canonical form,
// 2026-12-15T14:32:17.513Z (Date.prototype.toISOString), so times sort and compare as text across time zones. A day
// with no time (target_date) is an ISO 8601 calendar date, YYYY-MM-DD. Times are turned into UTC once, where they
// come in; nothing is ever stored in a local time.
//
//   isoTimestamp(value)   a time a caller gives (an API argument): strict ISO 8601 with its time zone, or a date
//                         alone (midnight UTC). A time with no zone is refused: it would mean different instants
//                         on different machines.
//   utcTimestamp(value)   a time from another system (an email's Date header, an export): ISO 8601, RFC 2822 and
//                         the like, read as UTC when it names no zone. Use it for data, never for what a caller types.
//   isoDay(value)         a calendar date, YYYY-MM-DD, that exists.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)$/;
// The same, with no zone: from other systems it is taken as UTC.
const ISO_LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?$/;
// A zone named anywhere in a free-form time (RFC 2822 "+0000", "GMT", "EST", "(UTC)").
const NAMES_ZONE = /(?:[+-]\d{2}:?\d{2}\b|\b(?:Z|GMT|UTC|UT|[ECMP][SD]T)\b)/i;

/** A real calendar day "YYYY-MM-DD", or null. */
export function isoDay(value) {
  const s = String(value ?? '').trim();
  const m = ISO_DATE.exec(s);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === s ? s : null;
}

const inRange = (h, mi, se) => +h <= 23 && +mi <= 59 && +(se || 0) <= 59;
const canonical = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const withOffset = (z) => (z === 'Z' ? 'Z' : z.length === 3 ? `${z}:00` : z.includes(':') ? z : `${z.slice(0, 3)}:${z.slice(3)}`);

/**
 * A time a caller gives, read strictly as ISO 8601: a timestamp with its time zone (2026-12-15T09:00:00Z,
 * 2026-12-15T09:00-05:00) or a date alone (2026-12-15, the start of that day in UTC). Returns the canonical UTC
 * timestamp, or null for anything else.
 */
export function isoTimestamp(value) {
  if (value instanceof Date) return canonical(value.getTime());
  const s = String(value ?? '').trim();
  const day = isoDay(s);
  if (day) return `${day}T00:00:00.000Z`;
  const m = ISO_DATETIME.exec(s);
  if (!m || !isoDay(`${m[1]}-${m[2]}-${m[3]}`) || !inRange(m[4], m[5], m[6])) return null;
  const frac = m[7] ? `.${m[7].slice(0, 3).padEnd(3, '0')}` : '';
  return canonical(Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${frac}${withOffset(m[8])}`));
}

/**
 * A time from another system, as a canonical UTC timestamp, or null when it is not one. ISO 8601 with or without a
 * zone (none: UTC), RFC 2822 email dates and other forms JavaScript reads; a time in free form that names no zone
 * is taken as UTC, never as the local time of the machine reading it. A number is milliseconds since 1970.
 */
export function utcTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return canonical(value.getTime());
  if (typeof value === 'number') return canonical(value);
  const s = String(value).split('~')[0].trim();
  const strict = isoTimestamp(s);
  if (strict) return strict;
  const local = ISO_LOCAL.exec(s);
  if (local) return isoTimestamp(`${local[1]}-${local[2]}-${local[3]}T${local[4]}:${local[5]}:${local[6] || '00'}${local[7] ? `.${local[7]}` : ''}Z`);
  const ms = Date.parse(NAMES_ZONE.test(s) ? s : `${s} UTC`);
  return canonical(Number.isNaN(ms) ? Date.parse(s) : ms);
}

/** Whether a stored time is already in the canonical form. */
export const isCanonicalTimestamp = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && utcTimestamp(value) === value;
