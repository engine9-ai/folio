import { ValidationError } from './errors.js';
import { scrubText } from './privacy.js';
import { emailAddress } from './email.js';
import email from './channels/email.js';
import asana from './channels/asana.js';
import slack from './channels/slack.js';

/**
 * Client channels (SPEC 5.7.5): where the conversation with the client happens. Email, an Asana task, a Slack
 * channel... Each channel is defined once, in src/channels/<id>.js: what a message there is called, whether it has a
 * subject, who it goes to (the client contacts, or the one place the ref names), and how a message for it is written.
 * To add a channel, add its file and list it in CHANNEL_LIST; to remove one, take both away. A folio that names a
 * channel no longer listed still works: it reads as that channel with the defaults of `other`.
 *
 * A folio's channel is `channel` in folio.json, and a folder's in its folder.json (inherited by every folio inside,
 * nearest winning, like the rest of the context):
 *
 *   "channel": { "type": "asana", "name": "M+R Asana", "ref": "https://app.asana.com/.../task/123" }
 *
 * `type` is the channel's id, `name` what the team calls this place ("M+R Asana"), `ref` the link to the thread
 * itself (the task, the Slack thread), `workspace` the workspace when it matters. No channel anywhere: email.
 * `address` (email only) is the address the team writes from, "support@example.org": a host that has more than one
 * (a support desk, sales) sends and receives a folio's email at the one its channel names, with that address's
 * rules. Like `name`, a folder's is inherited; which addresses exist, and their rules, are the host's.
 *
 * One channel, and one thread, per folio. A folio talks to its client in exactly one place: its channel, and for a
 * channel with threads (an Asana task, a Slack thread) exactly one, its `ref`. Every draft and message of the folio
 * uses them; nothing names another task per message. Work that needs a second channel or task is a sub-folio with
 * its own. So `ref` is set only on a folio, never on a folder, and is never inherited: a folder (or a folio above)
 * passes on the channel's type and name only.
 *
 * The channel is a reference, like a CC or a repository: nothing in the library sends anything. Whether a host can
 * deliver to a channel itself ("connected") or a person or agent posts there and marks the message sent ("manual")
 * is the host's business, never the folio's.
 */

export const OTHER_CHANNEL = Object.freeze({
  id: 'other',
  label: 'Other',
  noun: 'message',
  to: 'thread',
  subject: false,
  place: null,
  ref: null,
  format: {
    greeting: false,
    signoff: false,
    markup: 'plain',
    rules: ['Write for the place it will be posted: no email greeting, sign-off or subject unless that place uses them.'],
  },
  skill: null,
});

/** Every channel defined, in the order pages offer them. */
export const CHANNEL_LIST = Object.freeze([email, asana, slack]);
export const CHANNELS = Object.freeze(Object.fromEntries(CHANNEL_LIST.map((c) => [c.id, c])));
export const DEFAULT_CHANNEL = 'email';

const TYPE = /^[a-z][a-z0-9_-]{0,23}$/;

/** A channel's definition; an id not defined here reads as `other`, labelled with its own name. */
export function channelDef(type) {
  const id = String(type || DEFAULT_CHANNEL).toLowerCase();
  if (CHANNELS[id]) return CHANNELS[id];
  return { ...OTHER_CHANNEL, id, label: id === 'other' ? 'Other' : id.replace(/^./, (x) => x.toUpperCase()), unknown: id !== 'other' };
}

/** "Asana", "M+R Asana". */
export const channelLabel = (channel) => (channel?.name ? String(channel.name) : channelDef(channel?.type).label);

/**
 * The key a message carries in `to` when it went to a channel's thread rather than to client contacts:
 * "thread:asana". It sits beside CC keys, so the message is on the client thread like any other sent to the client.
 */
export const threadKey = (type) => `thread:${String(type || '').toLowerCase()}`;
export const isThreadKey = (key) => /^thread:[a-z][a-z0-9_-]{0,23}$/.test(String(key || ''));
export const threadKeyChannel = (key) => (isThreadKey(key) ? String(key).slice('thread:'.length) : null);

const clip = (v, n, where) => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new ValidationError(`${where} must be text`);
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  if (s.length > n) throw new ValidationError(`${where} is at most ${n} characters`);
  const { text, total } = scrubText(s);
  if (total) throw new ValidationError(`${where} cannot hold credentials or card numbers`);
  return text;
};

/** An http(s) URL, or a ValidationError. */
export function checkUrl(v, where) {
  const s = clip(v, 1000, where);
  if (s === undefined) return undefined;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new ValidationError(`${where} must be a link (https://...)`);
  }
  if (!/^https?:$/.test(u.protocol)) throw new ValidationError(`${where} must be a link (https://...)`);
  return u.toString();
}

/**
 * A channel setting, checked: { type, name?, ref?, workspace?, address? }. Takes a type ("asana") or an object. A `ref` must
 * be a link, and for a channel that says what its links look like (Asana, Slack), one of those.
 */
export function normalizeChannel(input) {
  const o = typeof input === 'string' ? { type: input } : input;
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new ValidationError('A channel is { type, name?, ref?, workspace? }, e.g. { "type": "asana", "name": "M+R Asana" }');
  const type = String(o.type || '').trim().toLowerCase();
  if (!TYPE.test(type)) throw new ValidationError(`A channel needs a type: ${CHANNEL_LIST.map((c) => c.id).join(', ')}, or another lowercase word`);
  for (const k of Object.keys(o)) if (!['type', 'name', 'ref', 'workspace', 'address'].includes(k)) throw new ValidationError(`A channel takes type, name, ref, workspace and address, not ${k}`);
  const def = channelDef(type);
  const ref = checkUrl(o.ref, 'channel.ref');
  if (ref && def.ref?.pattern && !def.ref.pattern.test(ref)) throw new ValidationError(`channel.ref for ${def.label} is ${def.ref.hint}`);
  if (ref && def.to === 'contacts') throw new ValidationError(`${def.label} goes to the client contacts on the folio; it takes no ref`);
  const name = clip(o.name, 80, 'channel.name');
  const workspace = clip(o.workspace, 80, 'channel.workspace');
  const address = checkAddress(o.address, def);
  return { type, ...(name ? { name } : {}), ...(ref ? { ref } : {}), ...(workspace ? { workspace } : {}), ...(address ? { address } : {}) };
}

/** The address a channel's messages are written from (email only), lowercased; undefined when not given. */
function checkAddress(v, def) {
  if (v === undefined || v === null || v === '') return undefined;
  if (def.id !== 'email') throw new ValidationError(`channel.address is the email address the team writes from; ${def.label} has none`);
  const a = typeof v === 'string' && !/[<>,\s]/.test(v.trim()) ? emailAddress(v.trim()) : null;
  if (!a || a.length > 200) throw new ValidationError('channel.address must be one email address, e.g. support@example.org');
  return a;
}

/** A folder's channel: as normalizeChannel, without `ref` (a task or thread belongs to one folio). */
export function normalizeFolderChannel(input) {
  const c = normalizeChannel(input);
  if (c.ref) throw new ValidationError('A task or thread belongs to one folio: set its link (ref) on the folio. A folder names only the channel (type, name)');
  return c;
}

/**
 * Refuse a draft written for another channel than the folio's: one channel per folio. `draftType` is the draft's
 * channel, `channel` the folio's (resolved, or a type).
 */
export function checkSameChannel(draftType, channel) {
  const want = typeof channel === 'string' ? channel : channel?.type || DEFAULT_CHANNEL;
  const have = String(draftType || DEFAULT_CHANNEL);
  if (have !== want) throw new ValidationError(`This draft was written for ${channelDef(have).label}, but this folio talks to its client on ${channelDef(want).label}. A folio has one channel: discard the draft and write it again for ${channelDef(want).label}, or change the folio's channel back.`);
}

/** Problems with a folio.json `channel`, as validateManifest reports them. */
export function validateChannel(channel) {
  if (channel === undefined) return [];
  try {
    normalizeChannel(channel);
    return [];
  } catch (e) {
    return [{ code: 'manifest_channel', message: e.message, path: 'folio.json#channel' }];
  }
}

/**
 * The channel a folio uses: from `layers` (the folders above it, top first, each { path, channel? }) and the folio's
 * own setting, nearest winning. A nearer setting of the same type adds to what is above (the folder names the
 * workspace, the folio its task); one of another type replaces it. Nothing set: email.
 * Returns { type, name?, ref?, workspace?, from, label, def } where `from` is the folder the type was set on
 * ("folio" for the folio's own, null for the default) and `def` the channel's definition.
 */
export function resolveChannel(layers = [], own = null) {
  let cur = null;
  const apply = (c, from) => {
    if (!c) return;
    let n;
    try {
      n = normalizeChannel(c);
    } catch {
      return;
    }
    cur = cur && cur.type === n.type ? { ...cur, ...n, from: cur.from } : { ...n, from };
  };
  // A thread belongs to one folio: what is above passes on its channel, never its task or thread.
  for (const l of layers || []) apply(l?.channel ? { ...l.channel, ref: undefined } : null, l?.path ?? null);
  apply(own, 'folio');
  const out = cur || { type: DEFAULT_CHANNEL, from: null, default: true };
  const def = channelDef(out.type);
  return { ...out, label: channelLabel(out), def: describeChannel(def) };
}

/** A channel's definition as data (for an API or a page): no RegExps. */
export function describeChannel(def) {
  const d = typeof def === 'string' ? channelDef(def) : def;
  return { id: d.id, label: d.label, noun: d.noun, to: d.to, subject: d.subject, place: d.place, ...(d.ref ? { ref_hint: d.ref.hint } : {}), format: d.format, skill: d.skill, ...(d.unknown ? { unknown: true } : {}) };
}
