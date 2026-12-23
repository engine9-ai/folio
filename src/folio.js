import { ConflictError, NotFoundError, ValidationError } from './errors.js';
import { FOLIO_STATUS_PATTERN, createManifest, newFolioId, statusOrNone, validateManifest } from './manifest.js';
import { addRepositoryTo, describeRepository, removeRepositoryFrom, repositoryKey } from './repositories.js';
import { removeFlowFrom, upsertFlowIn } from './flows.js';
import { DONE_STATUSES, RELATIONSHIP_TYPES, RESERVED_TYPES, RESERVED_TYPE_MESSAGE, isFolioId, normalizeTags, readiness, wouldCycle } from './relations.js';
import { validateFolio } from './validate.js';
import { addItem, classify, createUnique, intakeChoices, keepAsSpec, safeName, slugify, writeIntakeRecord } from './intake.js';
import { buildEmail, detachedFiles, parseEmail, parseEmailHeaders } from './email.js';
import { scrubText } from './privacy.js';
import { applyMerge, copyLateArrivals, externalList, planMerge } from './merge.js';
import { secureText } from './secure.js';
import { ExcludingFs, canHoldFolio, nestedFolioDirs } from './nested.js';
import { SubFs, normalizePath } from './fs.js';
import { TEXT_FORMATS, textFormatOf } from './text-format.js';
import { parseJsonText, planImport } from './import.js';
import { COMMS_DIR, replyAllOf, acceptEmail, clientThread, isEmailPath, isEmailRecordPath, messageName, postMessage, testHeadline, readComms, setEmailSummary, setHiddenFromClient, setReply } from './comms.js';
import { cleanSubject, discardDraft, draftChannel, editDraft, listDrafts, readDraft, splitSubject, writeDraft } from './drafts.js';
import { DEFAULT_CHANNEL, channelDef, checkSameChannel, checkUrl, isThreadKey, normalizeChannel, resolveChannel, threadKey } from './channels.js';
import { emptyTrash, listTrash, moveToTrash, restoreFromTrash } from './trash.js';
import { TASKS_DIR, TASK_FILE, TASK_OUTPUT_FILE, applyTaskUpdate, createTaskRecord, environmentLabel, isTaskId, isTerminalState, taskDirName, taskOutputText, taskStateLabel, taskSummary, taskTarget } from './tasks.js';
import { CHECKLIST_FILE, CHECKLISTS_RETIRED, checklistItemStatus, findItem, norm, parseChecklist, removeChecklistItems } from './checklist.js';
import { readSummary, removeSummary, summaryFromDescription, writeSummary } from './summary.js';
import { isoTimestamp, utcTimestamp } from './time.js';
import { CC_AUDIENCES, MAX_CC, addressee, ccAudience, ccAuthor, ccKey, findCc, normalizeCc, parseCc } from './cc.js';

const json = (o) => JSON.stringify(o, null, 2) + '\n';
const TEXT_EXT = /\.(md|json|txt|eml|csv|html|css|js)$/i;

/** Fields of folio.json that people and agents edit directly (edit()). */
export const EDITABLE = ['title', 'summary', 'type', 'status', 'owner', 'target_date', 'tags', 'outcome', 'resolution', 'waiting_on', 'hold', 'links'];

const defaultActor = { type: 'unknown' };

/** What someone typed as a CC, read for matching; null when it is not one. */
function tryParse(s) {
  try {
    return parseCc(s);
  } catch {
    return null;
  }
}

/** The index of the entry `input` names (a key, an address, or { channel, address }), or -1. */
function ccIndex(list, input) {
  if (typeof input === 'string') {
    const k = list.findIndex((c) => ccKey(c) === input);
    if (k >= 0) return k;
  }
  const want = typeof input === 'string' ? tryParse(input) : input;
  const hit = want ? findCc(list, want) : null;
  return hit ? list.indexOf(hit) : -1;
}

/** Where an imported folio came from: { source, id, url?, ... } with string values, or null. */
export function externalOf(x) {
  if (!x || typeof x !== 'object' || typeof x.source !== 'string' || x.id === undefined || x.id === null) return null;
  const out = {};
  for (const [k, v] of Object.entries(x)) if (['string', 'number', 'boolean'].includes(typeof v)) out[k] = typeof v === 'string' ? v.slice(0, 500) : v;
  out.id = String(x.id);
  return out;
}

/** Map over items with at most `n` in flight: reads from object stores are slow one by one, fast together. */
export async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}
const READS = 16;

/** What changed between two manifests, for the change history: { field: { from, to } }. */
function diff(before, after) {
  const out = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (k === 'updated_at') continue;
    const a = JSON.stringify(before[k]);
    const b = JSON.stringify(after[k]);
    if (a !== b) out[k] = { from: before[k] ?? null, to: after[k] ?? null };
  }
  return out;
}

/** A folder name for a new folio inside this one, from its title; never one of Folio's own folders. */
/** A checklist item as a sub-folio: its text is the title; ticked is Completed, not ticked is Backlog. */
const itemFields = (item, fields) => ({ title: item.text, status: checklistItemStatus(item.done), ...(item.done ? { resolution: 'completed' } : {}), ...fields });

function childDirName(title) {
  const base = slugify(String(title || ''), 50) || 'folio';
  return canHoldFolio(base) ? base : `${base}-folio`;
}

export class Folio {
  /**
   * @param fs          a FolioFs (MemoryFs, NodeFs, or a hosted store)
   * @param hold        optional temporary storage for originals a folio must not keep (data files, logs, emails
   *                    carrying card numbers): { put(bytes, { name, type, sha256, actor, via }) -> { store, key, expires_at } }.
   * @param nested      folders inside this folio that are folios of their own (nested.js). Their files are hidden from
   *                    this folio. Folio.open(fs, { nested: 'detect' }) finds them.
   * @param onManifest  called with the new manifest after this folio writes folio.json (hosts keep an index).
   * @param onChild     called with { id, dir, manifest } after a folio is created inside this one (hosts register it).
   * @param onMessage   called with each new message after it is written to comms/ ({ path, kind, at, author, text, ... };
   *                    for an email also { subject, from, to }). Hosts use it to pass messages on to the folio's CCs.
   */
  constructor(fs, { now = () => new Date().toISOString(), hold = null, nested = [], onManifest = null, onChild = null, onMessage = null } = {}) {
    this.root = fs;
    this.nested = Array.isArray(nested) ? nested.map((d) => normalizePath(d)) : [];
    this.fs = this.nested.length ? new ExcludingFs(fs, this.nested) : fs;
    this.now = now;
    this.hold = hold;
    this.onManifest = onManifest;
    this.onChild = onChild;
    this.onMessage = onMessage;
  }

  /** Create a minimal folio: folio.json + README.md. Fails if one already exists here. */
  static async init(fs, { title, summary, status, id, tags, readme, description, now = () => new Date().toISOString(), actor = defaultActor, via = 'folio-lib', ...fields } = {}) {
    if (!title || !String(title).trim()) throw new ValidationError('A folio needs a title');
    if (RESERVED_TYPES.includes(String(fields.type || '').trim().toLowerCase())) throw new ValidationError(RESERVED_TYPE_MESSAGE);
    const clean = (v) => (typeof v === 'string' ? scrubText(v).text.trim() || undefined : v);
    description = clean(description);
    // No one-line summary given: the description's first sentence says what the folio is (SPEC 3.3).
    summary = clean(summary) || summaryFromDescription(description);
    if (typeof readme === 'string') readme = scrubText(readme).text;
    for (const k of ['outcome', 'resolution', 'waiting_on']) fields[k] = clean(fields[k]);
    const extra = {};
    for (const k of ['type', 'owner', 'target_date', 'outcome', 'resolution', 'links', 'relationships', 'external', 'aliases', 'waiting_on']) if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') extra[k] = fields[k];
    const t = normalizeTags(tags);
    const manifest = createManifest({ title: String(title).trim(), summary, status, id, now: now(), ...(t.length ? { tags: t } : {}), ...extra });
    const bad = validateManifest(manifest).filter((p) => p.level === 'error');
    if (bad.length) throw new ValidationError(bad);
    await fs.write('folio.json', json(manifest), { ifMatch: null });
    const body = readme || `# ${manifest.title}\n\n${description ? `${String(description).trim()}\n` : `${summary || 'Describe why this folio exists and what a good outcome looks like.'}\n`}`;
    await fs.write('README.md', body, { ifMatch: null });
    const f = new Folio(fs, { now });
    await f.recordChange({ type: 'created', changes: {} }, { actor, via });
    return f;
  }

  static async open(fs, opts = {}) {
    const nested = opts.nested === 'detect' ? await nestedFolioDirs(fs) : opts.nested;
    const f = new Folio(fs, { ...opts, nested });
    await f.manifest();
    return f;
  }

  async manifest() {
    const cur = await this.fs.read('folio.json');
    if (!cur) throw new NotFoundError('folio.json');
    let manifest;
    try {
      manifest = JSON.parse(cur.text);
    } catch (e) {
      throw new ValidationError(`folio.json is not valid JSON: ${e.message}`);
    }
    return { manifest, etag: cur.etag };
  }

  /** A record in history/changes/: who changed what in folio.json, and when. */
  async recordChange(entry, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const at = this.now();
    const stamp = at.replace(/[-:]/g, '').replace(/\.(\d+)Z$/, '$1Z');
    return createUnique(this.fs, 'history/changes', `${stamp}.json`, json({ at, actor, via, ...entry }), 'application/json');
  }

  /** Change fields of folio.json. Every change is recorded in history/changes/. Undefined values remove a field. */
  async updateManifest(patch, { ifMatch, actor = defaultActor, via = 'folio-lib' } = {}) {
    const { manifest, etag } = await this.manifest();
    const next = JSON.parse(JSON.stringify({ ...manifest, ...patch, updated_at: this.now() }));
    // Times are stored as canonical UTC (time.js): an older or hand-written created_at is brought into line.
    if (next.created_at && utcTimestamp(next.created_at)) next.created_at = utcTimestamp(next.created_at);
    const bad = validateManifest(next).filter((p) => p.level === 'error');
    if (bad.length) throw new ValidationError(bad);
    const changes = diff(manifest, next);
    if (!Object.keys(changes).length) return manifest;
    await this.fs.write('folio.json', json(next), { ifMatch: ifMatch ?? etag });
    await this.recordChange({ type: 'updated', changes }, { actor, via });
    if (this.onManifest) await this.onManifest(next);
    return next;
  }

  /** Edit the fields people work with (EDITABLE): title, status, type, owner, target date, tags... */
  async edit(patch, { actor = defaultActor, via = 'folio-lib', ifMatch } = {}) {
    const clean = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (!EDITABLE.includes(k)) throw new ValidationError(`${k} cannot be edited this way (editable: ${EDITABLE.join(', ')})`);
      if (k === 'tags') clean.tags = normalizeTags(v).length ? normalizeTags(v) : undefined;
      else if (k === 'status') clean.status = statusOrNone(v);
      else if (k === 'type') clean[k] = v ? String(v).trim().toLowerCase() : undefined;
      else if (typeof v === 'string') clean[k] = k === 'title' ? v.trim() : scrubText(v).text.trim() || undefined;
      else clean[k] = v ?? undefined;
    }
    if (clean.type && RESERVED_TYPES.includes(clean.type)) throw new ValidationError(RESERVED_TYPE_MESSAGE);
    if (clean.status !== undefined && !FOLIO_STATUS_PATTERN.test(clean.status)) throw new ValidationError(`“${patch.status}” is not a status`);
    if ('title' in clean && !clean.title) throw new ValidationError('A folio needs a title');
    return this.updateManifest(clean, { actor, via, ifMatch });
  }

  /**
   * Set the folio's status (its column on the folder's board). "none" (or "", null) removes it: a folio with no
   * status is not on a board and is not counted as work.
   */
  async setStatus(status, opts = {}) {
    const s = statusOrNone(status);
    if (s !== undefined && !FOLIO_STATUS_PATTERN.test(s)) throw new ValidationError(`“${status}” is not a status`);
    return this.updateManifest({ status: s }, opts);
  }

  /**
   * Relate this folio to another (by folio id): blocked_by, related, discovered_from, duplicate_of, supersedes.
   * `others` ([{ id, relationships }], e.g. the folios around it) is used to refuse blocked_by loops.
   */
  async relate(type, target, { actor = defaultActor, via = 'folio-lib', others = [] } = {}) {
    if (!RELATIONSHIP_TYPES.includes(type)) throw new ValidationError(`Relationship type must be one of ${RELATIONSHIP_TYPES.join(', ')}`);
    if (!isFolioId(target)) throw new ValidationError(`${target} is not a folio id`);
    const { manifest, etag } = await this.manifest();
    const rels = manifest.relationships || [];
    if (rels.some((r) => r.type === type && r.target === target)) return manifest;
    const cycle = wouldCycle([...others.filter((o) => o.id !== manifest.id), { id: manifest.id, relationships: rels }], manifest.id, type, target);
    if (cycle) throw new ValidationError(`That would create a loop: ${cycle.join(' → ')}`);
    return this.updateManifest({ relationships: [...rels, { type, target }] }, { ifMatch: etag, actor, via });
  }

  async unrelate(type, target, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const { manifest, etag } = await this.manifest();
    const rels = (manifest.relationships || []).filter((r) => !(r.type === type && r.target === target));
    return this.updateManifest({ relationships: rels.length ? rels : undefined }, { ifMatch: etag, actor, via });
  }

  /** This folio's change history, oldest first. */
  /**
   * Changes to folio.json, oldest first. `limit` keeps only the newest that many (only those are read);
   * the result's `total` says how many there are in all.
   */
  async history({ limit } = {}) {
    // Names are the time of the change; several in the same instant are "<time> 2.json", "<time> 3.json".
    const seq = (f) => Number(/ (\d+)\.json$/.exec(f)?.[1] || 1);
    const all = (await this.fs.list('history/changes')).filter((f) => f.endsWith('.json')).sort((a, b) => a.replace(/( \d+)?\.json$/, '').localeCompare(b.replace(/( \d+)?\.json$/, '')) || seq(a) - seq(b));
    const files = limit > 0 ? all.slice(-limit) : all;
    const out = (await mapLimit(files, READS, (f) => this.fs.read(f))).filter(Boolean).map((c) => JSON.parse(c.text));
    Object.defineProperty(out, 'total', { value: all.length, enumerable: false });
    return out;
  }

  // ---- repositories (core part of the model) ----------------------------------

  async repositories() {
    const { manifest } = await this.manifest();
    return (manifest.repositories || []).map(describeRepository);
  }

  /**
   * Every URL the folio points at, in one list: `links` in folio.json, links saved under
   * sources/links/, and listed repositories with the references recorded on them. Each is
   * { url | path, label, source: 'folio' | 'saved' | 'repository' | 'reference', type?, added_at?,
   * added_by?, file? }; the same URL is listed once (folio.json first, then saved, then repositories).
   */
  async links() {
    const { manifest } = await this.manifest();
    const out = [];
    const seen = new Set();
    const push = (l) => {
      const key = l.url ? `url:${l.url}` : `path:${l.path}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(l);
    };
    for (const l of manifest.links || []) {
      if (!l || (typeof l.url !== 'string' && typeof l.path !== 'string')) continue;
      push({ ...(l.url ? { url: l.url } : { path: l.path }), label: l.label || l.url || l.path, source: 'folio', ...(l.type ? { type: l.type } : {}) });
    }
    const saved = (await this.fs.list('sources/links')).filter((p) => p.endsWith('.json')).sort();
    const files = await mapLimit(saved, READS, async (p) => {
      const f = await this.fs.read(p).catch(() => null);
      try {
        return f ? { file: p, ...JSON.parse(f.text) } : null;
      } catch {
        return null;
      }
    });
    for (const f of files) {
      if (!f || typeof f.url !== 'string') continue;
      push({ url: f.url, label: f.title || f.url, source: 'saved', file: f.file, ...(f.added_at ? { added_at: f.added_at } : {}), ...(f.added_by ? { added_by: f.added_by } : {}) });
    }
    for (const r of manifest.repositories || []) {
      const url = r.url || (r.provider === 'github' && r.repository ? `https://github.com/${r.repository}` : null);
      const name = r.repository || url;
      if (url) push({ url, label: name, source: 'repository', type: 'repository', ...(r.purpose ? { purpose: r.purpose } : {}), ...(r.added_at ? { added_at: r.added_at } : {}) });
      for (const ref of r.references || []) {
        if (!ref?.url) continue;
        const what = ref.number != null ? `#${ref.number}` : ref.tag || ref.name || ref.path || (ref.sha ? String(ref.sha).slice(0, 7) : '');
        push({ url: ref.url, label: `${name} ${ref.kind || 'reference'}${what ? ` ${what}` : ''}`, source: 'reference', type: ref.kind || 'reference', ...(ref.added_at ? { added_at: ref.added_at } : {}) });
      }
    }
    return out;
  }

  async addRepository(input, { actor } = {}) {
    const { manifest, etag } = await this.manifest();
    const repositories = addRepositoryTo(manifest.repositories || [], input, { now: this.now() });
    if (actor?.id && !repositories.at(-1).added_by) repositories.at(-1).added_by = actor.id;
    await this.updateManifest({ repositories }, { ifMatch: etag, actor });
    return repositories.at(-1);
  }

  /**
   * Record a release, pull request, issue, commit, branch or file of a listed repository (spec 3.2.1), in its
   * entry's `references`. Lists the repository first if needed. Returns { reference, added }.
   */
  async addRepositoryReference(repository, reference, { actor } = {}) {
    if (!(await this.repositories()).some((r) => repositoryKey(r) === repositoryKey(repository))) {
      const { ref, ...entry } = repository;
      await this.addRepository(entry, { actor });
    }
    const { manifest, etag } = await this.manifest();
    const list = manifest.repositories || [];
    const i = list.findIndex((r) => repositoryKey(r) === repositoryKey(repository));
    const refs = Array.isArray(list[i].references) ? list[i].references : [];
    const found = refs.find((r) => r.url === reference.url);
    if (found) return { reference: found, added: false };
    const entry = { ...reference, added_at: this.now(), ...(actor?.id ? { added_by: actor.id } : {}) };
    const repositories = list.map((r, j) => (j === i ? { ...r, references: [...refs, entry] } : r));
    await this.updateManifest({ repositories }, { ifMatch: etag, actor });
    return { reference: entry, added: true };
  }

  async removeRepository(input, { actor } = {}) {
    const { manifest, etag } = await this.manifest();
    const repositories = removeRepositoryFrom(manifest.repositories || [], input);
    if (repositories.length === (manifest.repositories || []).length) throw new NotFoundError('That repository entry');
    await this.updateManifest({ repositories }, { ifMatch: etag, actor });
  }

  // ---- flows (references to the flows built for this work) ---------------------

  /** The flows listed on this folio (SPEC 3.2.2): [{ account_id, flow_id?, source?, name?, purpose?, added_at }]. */
  async flows() {
    const { manifest } = await this.manifest();
    return (manifest.flows || []).map((f) => ({ ...f }));
  }

  /**
   * List a flow built for this work, or update its entry (same account and flow_id, or same source: a flow
   * recorded by its file gains its flow_id when it is published). Returns { flow, added }.
   */
  async addFlow(input, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const { manifest, etag } = await this.manifest();
    const { flows, flow, added } = upsertFlowIn(manifest.flows || [], input, { now: this.now(), actor });
    await this.updateManifest({ flows }, { ifMatch: etag, actor, via });
    return { flow, added };
  }

  /** Stop listing a flow, by { flow_id | source, account_id? }. The flow itself is untouched. */
  async removeFlow(ref, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const { manifest, etag } = await this.manifest();
    const flows = removeFlowFrom(manifest.flows || [], ref);
    await this.updateManifest({ flows: flows.length ? flows : undefined }, { ifMatch: etag, actor, via });
  }

  // ---- folios inside this one ---------------------------------------------------

  /** A folio inside this one, by its folder (relative to this folio). */
  child(dir, opts = {}) {
    return new Folio(new SubFs(this.root, dir), { now: this.now, hold: this.hold, ...opts });
  }

  /**
   * The folios directly inside this one: [{ dir, id, title, status, type, tags, owner, target_date,
   * relationships, readiness, ... }]. Readiness is worked out against the other children (and `statusOf` for
   * folios elsewhere).
   */
  async children({ statusOf } = {}) {
    const dirs = this.nested.length ? this.nested : await nestedFolioDirs(this.root);
    const files = await mapLimit(dirs, READS, (d) => this.root.read(`${d}/folio.json`));
    const out = [];
    for (const [i, dir] of dirs.entries()) {
      try {
        if (files[i]) out.push({ dir, ...JSON.parse(files[i].text) });
      } catch {
        /* reported by its own validate() */
      }
    }
    const statuses = new Map(out.map((c) => [c.id, c.status]));
    const lookup = (id) => (statuses.has(id) ? statuses.get(id) : statusOf?.(id));
    return out.map((c) => ({ ...c, tags: normalizeTags(c.tags), readiness: readiness(c, lookup) }));
  }

  /**
   * Create a folio inside this one (a sub-folio): a request, a bug, a sub-project. It gets its own folder (named after the
   * title) with folio.json and README.md; `description` becomes the README. Returns { id, dir, manifest, folio }.
   */
  async createChild(input = {}, { actor = defaultActor, via = 'folio-lib', inDir = '' } = {}) {
    if (!input.title || !String(input.title).trim()) throw new ValidationError('A folio needs a title');
    const parent = inDir ? `${normalizePath(inDir)}/` : '';
    if (parent && !canHoldFolio(parent.slice(0, -1))) throw new ValidationError(`A folio cannot go inside ${parent}`);
    const base = childDirName(input.title);
    let dir = null;
    for (let n = 1; n < 500 && !dir; n++) {
      const name = `${parent}${n === 1 ? base : `${base}-${n}`}`;
      if (!(await this.root.list(name)).length) dir = name;
    }
    if (!dir) throw new ValidationError('Could not find a free folder name');
    // A folio inside one with no status starts with none too (a folder-like tree stays that way); otherwise Active.
    const { title, summary, description, tags, ...fields } = input;
    const status = 'status' in input ? (statusOrNone(input.status) ?? null) : (await this.manifest()).manifest.status ? 'active' : null;
    delete fields.status;
    const child = await Folio.init(new SubFs(this.root, dir), { title: scrubText(String(title)).text, summary, description: description ? scrubText(String(description)).text : undefined, status, tags, now: this.now, actor, via, ...fields });
    const { manifest } = await child.manifest();
    if (!this.nested.includes(dir) && !this.nested.some((d) => dir.startsWith(`${d}/`))) {
      this.nested.push(dir);
      this.fs = new ExcludingFs(this.root, this.nested);
    }
    if (this.onChild) await this.onChild({ id: manifest.id, dir, manifest });
    return { id: manifest.id, dir, manifest, folio: this.child(dir) };
  }

  // ---- the conversation (comms.js) --------------------------------------------

  /**
   * Comment on this folio. Comments are messages in comms/, with everything else said about the work. Without `to`
   * a comment is for the team; `to` sends it to the client (see post()).
   */
  async comment(text, { actor = defaultActor, via = 'folio-lib', kind = 'comment', attachments = [], to = null } = {}) {
    if (!text || !String(text).trim()) throw new ValidationError('A comment cannot be empty');
    return this.post(kind, text, { attachments, actor, via, to });
  }

  /**
   * Post a message to comms/: a comment, a status update, an agent's report or a captured chat. With no `to` it is
   * for the team: everyone with access and the folio's team CCs, never its client CCs (SPEC 5.7). `to` sends it to
   * the client: "client" (or true) for every client CC, or a list of CC keys or addresses, each a client CC on
   * this folio. The message records exactly who it went to. A test attempt is kind "test" with `test`
   * ({ result, tried, url, environment, expected, actual }); any message may carry `refs`, records in other systems
   * it rests on ([{ system, id, type?, url?, label? }]).
   */
  async post(kind, text, { subject = null, attachments = [], files = [], actor = defaultActor, via = 'folio-lib', at, to = null, cc = null, drafted = null, delivery = null, test = null, refs = null, clientContact = false, added = null } = {}) {
    // `added`: an email's recipients as draftRecipients() resolved them, some not on the CC list yet; clients among them join it.
    const keys = to === null || to === undefined || to === false ? null : added ? to : await this.clientRecipients(to);
    const when = at || this.now();
    const paths = [...attachments];
    if (files?.length) {
      // Files sent with the message ({ name, type, data }): filed like any added file, in a folder of the message's own.
      const folder = messageAttachmentFolder(when, headlineOf(text, kind, test), kind);
      for (const file of files) {
        const results = await this.add({ name: file.name, type: file.type, data: file.data }, { folder, actor, via });
        const refused = results.find((r) => !r.path);
        if (refused) throw new ValidationError(`${file.name}: ${refused.summary || 'not added'}`);
        paths.push(...results.map((r) => r.path));
      }
    }
    const r = await postMessage(this, { kind, subject, text, attachments: paths, actor, via, at: when, to: keys, cc: cc?.length ? cc : null, drafted, delivery, test, refs, clientContact });
    const joined = added?.length ? await this.#joinClients(added, { actor, via }) : [];
    return joined.length ? { ...r, joined } : r;
  }

  /**
   * Where the files of a message about to be posted will go, for a host that takes their bytes afterwards (an upload
   * link): { at, folder, files: [{ name, path }] }. Post the message with `at` and the paths as its attachments, then
   * file each with add() into `folder`. Names that would not be kept there as they are (data files and logs are
   * summarised, emails filed as emails, key files refused) are refused: add those with add() first.
   */
  planAttachments(names, { at, text, kind = 'comment', test = null } = {}) {
    if (!Array.isArray(names) || !names.length) throw new ValidationError('Name the files to attach');
    if (names.length > 20) throw new ValidationError('At most 20 files to a message');
    const when = at || this.now();
    const folder = messageAttachmentFolder(when, headlineOf(text, kind, test), kind);
    const seen = new Set();
    const files = names.map((n) => {
      const name = safeName(String(n || '').split(/[\\/]/).pop() || '');
      if (!name || name === 'untitled') throw new ValidationError('Each file to attach needs a name, such as screenshot.png');
      if (seen.has(name.toLowerCase())) throw new ValidationError(`${name} is named twice`);
      seen.add(name.toLowerCase());
      const c = classify({ name, data: new Uint8Array([32]) });
      if (c.kind === 'refused') throw new ValidationError(`${name} looks like a key or credential file; folios never hold those`);
      if (c.kind === 'data') throw new ValidationError(`${name} is a data file or log: it is summarised (personal data masked), not attached as it is. Add it to the folio first (add_to_folio or an upload link) and attach the summary's path`);
      if (c.kind !== 'file') throw new ValidationError(`${name} would be filed as ${c.kind === 'email' ? 'an email' : c.kind}, not attached. Add it to the folio first and attach the path it gets`);
      return { name, path: `${folder}/${name}` };
    });
    return { at: when, folder, files };
  }

  // ---- the Trash (trash.js, SPEC 3.5) -----------------------------------------

  /** Move a file or folder to the folio's Trash (it can be put back until the Trash is emptied). */
  moveToTrash(path, { actor = defaultActor } = {}) {
    return moveToTrash(this, path, { actor });
  }

  trash() {
    return listTrash(this);
  }

  restoreFromTrash(id, { actor = defaultActor } = {}) {
    return restoreFromTrash(this, id, { actor });
  }

  /** Delete for good: one Trash entry, or (no id) everything in the Trash. */
  emptyTrash(id = null) {
    return emptyTrash(this, id);
  }

  // ---- drafts of client messages (drafts.js, SPEC 5.7.3) ----------------------

  /** Drafts awaiting approval, oldest first. */
  drafts() {
    return listDrafts(this);
  }

  /** One draft: { path, etag, draft }. */
  draft(path) {
    return readDraft(this, path);
  }

  /**
   * Draft a message to the client, for a person to approve and send (sendDraft). `to`: "client" (every client CC,
   * or the channel's thread, when it is sent) or CC keys or addresses. `channel`: the client channel it is written for
   * (SPEC 5.7.5); hosts pass the one the folio resolves to with its folders (mergeContext), and without it the
   * folio's own `channel` is used, else email. `cc` (email only): CC keys or addresses for the Cc line, client or
   * team (see sendDraft); they are checked when it is sent. Nothing is sent. Returns { path, draft }.
   */
  async draftClientMessage(text, { subject, to = 'client', cc, attachments = [], actor = defaultActor, via = 'folio-lib', channel } = {}) {
    const ch = channel ? normalizeChannel(channel).type : (await this.manifest()).manifest.channel?.type || DEFAULT_CHANNEL;
    await this.#checkAddresses(ch, to, cc);
    return writeDraft(this, { subject, text, to, cc, attachments, actor, via, channel: ch });
  }

  // ---- the client channel (channels.js, SPEC 5.7.5) ---------------------------

  /**
   * Set where this folio's client is talked to: { type, name?, ref?, workspace? } ("asana", with the task's link in
   * `ref`), or null to go back to what its folders say (else email). Recorded like any change to folio.json.
   */
  async setChannel(channel, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const next = channel === null || channel === undefined || channel === '' ? undefined : normalizeChannel(channel);
    return this.updateManifest({ channel: next }, { actor, via });
  }

  /**
   * The folio's channel resolved with its folders' (`layers`: [{ path, channel }], top first): see resolveChannel.
   * Without layers, its own setting, else email.
   */
  async channel(layers = []) {
    const { manifest } = await this.manifest();
    return resolveChannel(layers, manifest.channel || null);
  }

  async editDraft(path, { subject, text, to, cc, actor = defaultActor } = {}) {
    if (to !== undefined || cc !== undefined) await this.#checkAddresses(draftChannel((await readDraft(this, path)).draft), to, cc);
    return editDraft(this, path, { subject, text, to, cc, actor });
  }

  /** Refuse, as a draft is written, what could never be on an email: neither on the folio's CC list nor an address. */
  async #checkAddresses(channel, to, cc) {
    if (channel !== DEFAULT_CHANNEL) return;
    const names = [to, cc].flat().filter((w) => w && w !== true && w !== 'client' && w !== 'all' && !isThreadKey(w));
    if (!names.length) return;
    const list = (await this.manifest()).manifest.cc;
    for (const w of names) if (!addressee(list, w)) throw new ValidationError(`“${typeof w === 'string' ? w : w.address}” is not an email address`);
  }

  /** Who a reply to the client goes to by default, as Reply All in any mail app: { to, cc, added }, or null (replyAllOf). */
  async replyAll({ team = null, skip = null } = {}) {
    const cc = (await this.manifest()).manifest.cc || [];
    return replyAllOf(await this.comms({ limit: 0, maxChars: 0, cc, team }), { cc, team, skip });
  }

  discardDraft(path) {
    return discardDraft(this, path);
  }

  /**
   * Send a draft to the client: posted to comms/ as a message to the client CCs it names (or `to`, or with `subject`
   * and `text`, if the sender changed them), crediting the sender and recording who drafted it. The draft is removed.
   * `cc` (or the draft's): who goes on the Cc line rather than To (draftRecipients). The message records `to` (every
   * client contact it went to, Cc'd ones included) and `cc` (who was Cc'd).
   * `deliver` (optional): async ({ subject, text, to, cc, attachments }) => delivery, called before anything is
   * written, with `to` the keys for the To line, `cc` those for the Cc line and
   * `added` the entries of those not on the CC list. It sends it (an email, say) and returns what
   * to record about that on the message (`delivery`: ids, recipients, when). If it throws, nothing is recorded and the
   * draft stays, so a message is never shown as sent when it was not.
   * Returns post()'s { path, message } with `draft` (the path it came from).
   */
  async sendDraft(path, { subject, text, to, cc, actor = defaultActor, via = 'folio-lib', deliver = null, awaitReply = false, channel = null, team = null } = {}) {
    const cur = await readDraft(this, path);
    const d = cur.draft;
    // One channel per folio (SPEC 5.7.5): `channel`, the folio's, when the host passes it.
    if (channel) checkSameChannel(draftChannel(d), channel);
    const saved = splitSubject(d.text, d.subject);
    const given = text !== undefined && String(text).trim() ? splitSubject(String(text), subject) : { subject: subject !== undefined ? cleanSubject(subject) : '', text: saved.text };
    const subj = given.subject || (subject === undefined ? saved.subject : '');
    const rcpt = await this.draftRecipients(d, { to, cc, team });
    if (!given.text || !String(given.text).trim()) throw new ValidationError('A message cannot be empty');
    const delivery = typeof deliver === 'function' ? await deliver({ subject: subj || null, text: given.text, to: rcpt.to, cc: rcpt.cc, added: rcpt.added, attachments: d.attachments || [] }) : null;
    const r = await postMessage(this, { kind: 'comment', subject: subj, text: given.text, attachments: d.attachments || [], actor, via, at: this.now(), to: rcpt.sentTo, cc: rcpt.cc.length ? rcpt.cc : null, drafted: { by: d.author || null, at: d.at }, delivery });
    await this.fs.remove(cur.path).catch(() => {});
    const joined = await this.#joinClients(rcpt.added, { actor, via });
    const waiting = awaitReply ? await this.awaitClient({ actor, via }) : null;
    return { ...r, draft: cur.path, ...(joined.length ? { joined } : {}), ...(waiting ? { waiting_on: 'client' } : {}) };
  }

  /**
   * A draft a person or agent posted to the client themselves (on a manual channel: pasted as a comment on the
   * folio's Asana task, sent from their own mail): it is recorded as the message the client was sent, so the draft no
   * longer waits and the client's side of the thread reads right. Nothing is delivered. It went to the folio's one
   * channel and thread (SPEC 5.7.5): `channel` is the folio's, resolved with its folders (hosts pass it; default the
   * folio's own setting, else email), and a draft written for another channel is refused. `at`: when it was posted
   * (default now; not in the future); `how`: how, in words ("from my own mail"); `note`: anything else the team
   * should know. `subject`, `text`, `to` and `cc` as in sendDraft, for what was actually posted. `awaitReply`: the folio
   * now waits on the client (awaitClient). Recorded as `delivery: { channel, mode: "manual", state: "sent_outside",
   * sent_at, recorded_at, ref?, how?, note? }`, `ref` being the folio's thread. Returns post()'s { path, message }
   * with `draft`.
   */
  async markDraftSent(path, { at = null, how = null, note = null, channel = null, subject, text, to, cc, actor = defaultActor, via = 'folio-lib', awaitReply = false, team = null } = {}) {
    const cur = await readDraft(this, path);
    const d = cur.draft;
    const folioChannel = channel && typeof channel === 'object' ? channel : channel ? { type: normalizeChannel(channel).type } : (await this.manifest()).manifest.channel || { type: DEFAULT_CHANNEL };
    checkSameChannel(draftChannel(d), folioChannel);
    const ch = draftChannel(d);
    const saved = splitSubject(d.text, d.subject);
    const given = text !== undefined && String(text).trim() ? splitSubject(String(text), subject) : { subject: subject !== undefined ? cleanSubject(subject) : '', text: saved.text };
    const subj = channelDef(ch).subject ? given.subject || (subject === undefined ? saved.subject : '') : '';
    const rcpt = await this.draftRecipients(d, { to, cc, team });
    const link = folioChannel.ref ? checkUrl(folioChannel.ref, 'channel.ref') : null;
    let when = this.now();
    if (at) {
      when = isoTimestamp(at);
      if (!when) throw new ValidationError('`at` must be an ISO 8601 timestamp with its time zone, such as 2026-12-15T14:00:00Z');
      if (Date.parse(when) > Date.parse(this.now()) + 60_000) throw new ValidationError('`at` cannot be in the future');
    }
    const clip = (s, n) => (s === null || s === undefined || !String(s).trim() ? null : scrubText(String(s).replace(/\s+/g, ' ').trim()).text.slice(0, n));
    const delivery = { channel: ch, mode: 'manual', state: 'sent_outside', sent_at: when, recorded_at: this.now(), ...(link ? { ref: link } : {}), ...(clip(how, 200) ? { how: clip(how, 200) } : {}), ...(clip(note, 2000) ? { note: clip(note, 2000) } : {}) };
    const r = await postMessage(this, { kind: 'comment', subject: subj, text: given.text, attachments: d.attachments || [], actor, via, at: when, to: rcpt.sentTo, cc: rcpt.cc.length ? rcpt.cc : null, drafted: { by: d.author || null, at: d.at }, delivery });
    await this.fs.remove(cur.path).catch(() => {});
    const joined = await this.#joinClients(rcpt.added, { actor, via });
    const waiting = awaitReply ? await this.awaitClient({ actor, via }) : null;
    return { ...r, draft: cur.path, ...(joined.length ? { joined } : {}), ...(waiting ? { waiting_on: 'client' } : {}) };
  }

  /**
   * The folio now waits on the client (SPEC 5.7.4): `waiting_on: "client"`, and status Waiting unless it is done or
   * has no status (a folio with no status keeps none).
   * Called when a message that asks the client something is sent. Returns the manifest, or null when nothing changed.
   */
  async awaitClient({ actor = defaultActor, via = 'folio-lib' } = {}) {
    const { manifest } = await this.manifest();
    const done = DONE_STATUSES.includes(manifest.status) || !manifest.status;
    const patch = { waiting_on: 'client', ...(done ? {} : { status: 'waiting' }) };
    if (manifest.waiting_on === 'client' && (done || manifest.status === 'waiting')) return null;
    return this.updateManifest(patch, { actor, via });
  }

  /**
   * The client answered (SPEC 5.7.4): when the folio was waiting on them, it needs the team again: `waiting_on` is
   * cleared and the status goes back to Active, even from Completed (it was closed before they answered). A folio
   * that was not waiting on the client is left alone, and one with no status keeps none. Returns the manifest, or
   * null when nothing changed.
   */
  async clientAnswered({ actor = { type: 'system', id: 'folio' }, via = 'folio-lib' } = {}) {
    const { manifest } = await this.manifest();
    if (manifest.waiting_on !== 'client') return null;
    return this.updateManifest({ waiting_on: undefined, ...(manifest.status ? { status: 'active' } : {}) }, { actor, via });
  }

  /**
   * What the client wrote on a channel Folio does not read itself (an Asana comment, a Slack message), copied in by a
   * person or agent, so the conversation and its timing are whole: it is on the client thread (direction in) and
   * the client's answer reopens a folio that waited on them (clientAnswered). `from`: who wrote it ({ name, id? } or
   * a name). `channel`: the folio's channel (hosts pass it, resolved with its folders; default the folio's own,
   * else email); `at`: when they wrote it (not in the future); `ref`: the link to their message (a comment on the
   * folio's task), also how a second copy is recognised and not stored twice. The person or agent
   * who copied it in is recorded in `from_client.recorded_by`. Returns post()'s { path, message, duplicate? } with
   * `waiting_on` cleared when it was.
   */
  async recordClientReply(text, { from, channel = null, at = null, ref = null, attachments = [], actor = defaultActor, via = 'folio-lib' } = {}) {
    if (!text || !String(text).trim()) throw new ValidationError('Give what the client wrote');
    const ch = channel ? normalizeChannel(channel).type : (await this.manifest()).manifest.channel?.type || DEFAULT_CHANNEL;
    const who = typeof from === 'string' ? { name: from } : from || {};
    const name = String(who.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const id = String(who.id || who.email || '').trim().slice(0, 200);
    if (!name && !id) throw new ValidationError('Say who wrote it (`from`: their name)');
    const link = checkUrl(ref, 'ref');
    let when = null;
    if (at) {
      when = isoTimestamp(at);
      if (!when) throw new ValidationError('`at` must be an ISO 8601 timestamp with its time zone, such as 2026-12-15T14:00:00Z');
      if (Date.parse(when) > Date.parse(this.now()) + 60_000) throw new ValidationError('`at` cannot be in the future');
    }
    const author = { type: 'person', channel: ch, id: id || name, ...(name ? { name } : {}) };
    const r = await postMessage(this, { kind: 'comment', text, attachments, actor: author, via, at: when, ref: link ? { channel: ch, id: link } : null, fromClient: { channel: ch, recorded_by: actor, recorded_at: this.now(), ...(link ? { ref: link } : {}) } });
    if (r.duplicate) return r;
    const answered = await this.clientAnswered({ actor, via });
    return { ...r, ...(answered ? { waiting_on: null } : {}) };
  }

  /**
   * The client was answered outside Folio (a phone call, an email that did not copy the folio). Stops the client's
   * wait like a reply would, without sending anything. `note` is required: what was said, how and by whom, for the
   * people who pick the folio up later. It stays with the team; the client never sees it. `at`: when they were
   * answered (default now; not in the future). Returns post()'s { path, message }.
   */
  async markRepliedOutside(note, { at = null, actor = defaultActor, via = 'folio-lib' } = {}) {
    const text = String(note ?? '').trim();
    if (text.length < 10) throw new ValidationError('Say what the client was told, how and by whom (at least a sentence), for the people who pick this up later');
    let when = null;
    if (at) {
      when = isoTimestamp(at);
      if (!when) throw new ValidationError('`at` must be an ISO 8601 timestamp with its time zone, such as 2026-12-15T14:00:00Z');
      if (Date.parse(when) > Date.parse(this.now()) + 60_000) throw new ValidationError('`at` cannot be in the future');
    }
    return postMessage(this, { kind: 'update', text, actor, via, at: when, repliedOutside: true });
  }

  /**
   * What a new email to the client should reply to, so it lands in the client's existing thread: the newest
   * Message-ID on the client thread (an email from or to the client, or a message Folio emailed), with its
   * References and subject. { message_id, references, subject } or null when the thread has no email yet.
   */
  async replyContext({ cc, team = null } = {}) {
    const items = await this.comms({ limit: 0, maxChars: 0, cc, team });
    for (const it of items.slice().reverse()) {
      if (it.thread !== 'client' || it.hidden_from_client || it.pending) continue;
      if (it.kind !== 'email') {
        if (it.delivery?.message_id) return { message_id: it.delivery.message_id, references: [...(it.delivery.references || []), it.delivery.message_id].slice(-20), subject: it.subject || it.delivery.subject || null };
        continue;
      }
      const cur = await this.fs.read(it.path).catch(() => null);
      let head = null;
      try {
        const m = cur ? JSON.parse(cur.text) : null;
        head = m?.headers || null;
      } catch {
        head = cur ? parseEmailHeaders(cur.text.slice(0, 65536)) : null;
      }
      if (!head?.message_id) continue;
      const refs = String(head.references || '').match(/<[^>]+>/g) || [];
      return { message_id: head.message_id.trim(), references: [...refs, head.message_id.trim()].slice(-20), subject: head.subject || it.subject || null };
    }
    return null;
  }

  /**
   * Who a message to the client goes to, as keys: "client" or true means everyone on the channel, which is every
   * client CC for a channel addressed to contacts (email), and the channel's thread ("thread:asana") for one
   * addressed to a place (an Asana task). Otherwise CC keys or addresses, or thread keys. `channel`: the message's
   * channel (default email).
   */
  async clientRecipients(to, { channel = DEFAULT_CHANNEL, except = [] } = {}) {
    const def = channelDef(channel);
    if ((to === true || to === 'client' || to === 'all') && def.to === 'thread') return [threadKey(def.id)];
    const { manifest } = await this.manifest();
    const clients = (manifest.cc || []).filter((c) => ccAudience(c) === 'client');
    if (to === true || to === 'client' || to === 'all') {
      if (!clients.length) throw new ValidationError('Nobody is on this folio’s client list to send to');
      const left = clients.map(ccKey).filter((k) => !except.includes(k));
      if (!left.length) throw new ValidationError('Everyone on the client list is on Cc: put at least one on To');
      return left;
    }
    const want = [].concat(to).filter((x) => x !== null && x !== undefined && x !== '');
    if (!want.length) throw new ValidationError('Choose at least one client contact to send to');
    return [
      ...new Set(
        want.map((w) => {
          if (isThreadKey(w)) return w;
          const hit = clients[ccIndex(clients, w)];
          if (!hit) {
            const team = (manifest.cc || []).find((c) => ccKey(c) === w);
            throw new ValidationError(team ? `${team.name || team.address} is on the team list and hears everything already; only client contacts are chosen` : `${typeof w === 'string' ? w : w.address} is not a client contact on this folio`);
          }
          return ccKey(hit);
        })
      ),
    ];
  }

  /**
   * Who a draft goes to: `to` and `cc` given, else the draft's. An email goes to whoever is named, on the folio's CC list
   * or not (`team(channel, address)` says which of those not on it are teammates). Returns { to, cc, sentTo, added }: the
   * keys for the To line (with "client", everyone on the client list not on Cc), the Cc line (less anyone on To), the
   * clients it reaches either way (what the message records as `to`), and the entries not on the list yet.
   */
  async draftRecipients(draft, { to, cc, team = null } = {}) {
    const channel = draftChannel(draft);
    const copies = [].concat((cc !== undefined ? cc : draft.cc) ?? []).filter(Boolean);
    const main = to ?? draft.to ?? 'client';
    if (channel !== DEFAULT_CHANNEL) {
      if (copies.length) throw new ValidationError(`Only an email has a Cc line; a ${channelDef(channel).label} ${channelDef(channel).noun} goes to its ${channelDef(channel).place || 'thread'}.`);
      const keys = await this.clientRecipients(main, { channel });
      return { to: keys, cc: [], sentTo: keys, added: [] };
    }
    const list = (await this.manifest()).manifest.cc || [];
    const people = new Map();
    const added = new Map();
    const keyOf = (w) => {
      const a = addressee(list, w, team);
      if (!a) throw new ValidationError(`“${typeof w === 'string' ? w : w.address}” is not an email address`);
      const key = ccKey(a.entry);
      if (!people.has(key)) people.set(key, a.entry);
      if (!a.listed && !added.has(key)) added.set(key, a.entry);
      return key;
    };
    const copied = [...new Set(copies.map(keyOf))];
    const wrong = copied.map((k) => people.get(k)).find((e) => e.channel !== 'email');
    if (wrong) throw new ValidationError(`${wrong.name || wrong.address} has no email address here, so cannot be on Cc`);
    const all = main === true || main === 'client' || main === 'all' || (Array.isArray(main) && main.length === 1 && main[0] === 'client');
    const named = [].concat(main).filter(Boolean);
    if (!all && !named.length) throw new ValidationError('Put at least one person on To');
    const toKeys = all ? await this.clientRecipients('client', { channel, except: copied }) : [...new Set(named.map((w) => (isThreadKey(w) ? w : keyOf(w))))];
    for (const c of list) if (toKeys.includes(ccKey(c))) people.set(ccKey(c), c);
    const ccKeys = copied.filter((k) => !toKeys.includes(k));
    const sentTo = [...toKeys, ...ccKeys].filter((k) => isThreadKey(k) || ccAudience(people.get(k)) === 'client');
    if (!sentTo.length) throw new ValidationError('Everyone on this email is on the team: add the client, or write a note to the team instead');
    const fresh = [...toKeys, ...ccKeys].filter((k) => added.has(k)).map((k) => added.get(k));
    if (list.length + fresh.filter((e) => ccAudience(e) === 'client').length > MAX_CC) throw new ValidationError(`A folio can have at most ${MAX_CC} CCs`);
    return { to: toKeys, cc: ccKeys, sentTo, added: fresh };
  }

  /**
   * The clients an email just went to who were not on the CC list: put on it. The email has gone and is recorded, so a
   * failure here is logged and never makes it look unsent. Returns the keys added.
   */
  async #joinClients(added, { actor, via }) {
    const joined = [];
    for (const entry of added.filter((e) => ccAudience(e) === 'client')) {
      for (let tries = 1; ; tries++) {
        try {
          if ((await this.addCc(entry, { actor, via })).added) joined.push(ccKey(entry));
          break;
        } catch (e) {
          if (e instanceof ConflictError && tries < 4) continue;
          console.error('adding someone emailed to the CC list failed', e?.message);
          break;
        }
      }
    }
    return joined;
  }

  /**
   * The conversation, oldest first (newest `limit`): messages and emails in comms/, each tagged with its thread
   * ("team" or "client", and "in" or "out" for the client's). Messages from the folio's CCs are marked `cc`. Pass
   * `cc` (folio.json's list) to save reading folio.json; `team(channel, address)` to count senders who are not
   * CC'd (staff domains) as the team.
   */
  async comms({ limit = 200, maxChars = 4000, cc, team = null, clean = false } = {}) {
    const list = cc ?? (await this.manifest().then(({ manifest }) => manifest.cc || [], () => []));
    return readComms(this, { limit, maxChars, cc: Array.isArray(list) ? list : [], team, clean, read: (items, fn) => mapLimit(items, READS, fn) });
  }

  /**
   * What a client may see of the conversation (SPEC 5.7.2): the client thread (messages sent to the client, and
   * what came from them), without anything kept from the client. Each item carries only what a client page needs;
   * the team's notes, agents' reports and who on the team is CC'd never appear. `clean` drops quoted history and
   * signatures from emails. A message sent to the client carries its author's name (`from`), never their address:
   * from `names` (a Map of lowercase email to name, e.g. the team's CC entries) when given, else the author's own
   * name, else one made from the address ("sam.okafor@..." -> "Sam Okafor"). An agent's message is signed by the
   * person it acted for.
   */
  async clientComms({ cc, team = null, clean = true, maxChars = 8000, names = null } = {}) {
    const items = await this.comms({ limit: 0, maxChars, cc, team, clean });
    return items
      .filter((m) => m.thread === 'client' && !m.hidden_from_client && !m.pending)
      .map((m) => ({ path: m.path, at: m.at, kind: m.kind === 'email' ? 'email' : 'message', direction: m.direction, from: m.direction === 'in' ? clientName(m) : m.kind === 'email' ? senderName(m.from) : staffName(m.author, names), to: m.direction === 'out' ? m.to || [] : null, subject: m.subject || null, text: m.text, ...(m.truncated ? { truncated: true } : {}), attachments: m.kind === 'email' ? [] : (m.attachments || []).map(String) }));
  }

  /**
   * Keep a held data file as a spec (a layout, a field map): `bytes` are its original, from temporary storage. See
   * intake.js keepAsSpec.
   */
  keepAsSpec(path, bytes, { actor = defaultActor, via = 'folio-lib', force = false } = {}) {
    return keepAsSpec(this, path, bytes, { actor, via, force });
  }

  /** Accept an email from someone the host could not place, so it joins the conversation (SPEC 8.1.4). */
  acceptEmail(path, { actor = defaultActor } = {}) {
    return acceptEmail(this, path, { actor });
  }

  /** Keep a message or email in comms/ from the client, or show it again (SPEC 5.7.2). */
  hideFromClient(path, hidden = true, { actor = defaultActor } = {}) {
    return setHiddenFromClient(this, path, hidden, { actor });
  }

  /** The timing of the client thread (comms.js clientThread): who is waiting on whom, and since when; null if none. */
  async clientThread({ cc, team = null } = {}) {
    return clientThread(await this.comms({ limit: 0, maxChars: 500, cc, team }));
  }

  // ---- CC: people and channels kept informed (cc.js, spec 5.7) ------------------

  /** Who is CC'd on this folio: [{ channel, address, kind, name?, workspace?, key, integration_state }]. */
  async ccs() {
    const { manifest } = await this.manifest();
    return (manifest.cc || []).map((c) => ({ ...c, audience: ccAudience(c), key: ccKey(c), integration_state: 'reference_only' }));
  }

  /**
   * CC someone or a channel: an email address, "#slack-channel", "@slack-person", a phone number, or
   * { channel, address, name?, kind?, workspace? }. Already listed: its name is updated if a new one is given.
   * Returns { entry, added }.
   */
  async addCc(input, { actor = defaultActor, via = 'folio-lib', ...opts } = {}) {
    const entry = typeof input === 'string' ? parseCc(input, opts) : normalizeCc({ ...input, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v)) });
    const { manifest, etag } = await this.manifest();
    const list = Array.isArray(manifest.cc) ? manifest.cc : [];
    const key = ccKey(entry);
    const i = list.findIndex((c) => ccKey(c) === key);
    if (i >= 0) {
      // Already listed: a new name is taken, and a new audience when one was asked for (never the default).
      const audience = opts.audience || (typeof input === 'object' ? input.audience : null);
      const change = { ...(entry.name && entry.name !== list[i].name ? { name: entry.name } : {}), ...(audience && audience !== ccAudience(list[i]) ? { audience: entry.audience } : {}) };
      if (!Object.keys(change).length) return { entry: list[i], added: false };
      const cc = list.map((c, j) => (j === i ? { ...c, ...change } : c));
      await this.updateManifest({ cc }, { ifMatch: etag, actor, via });
      return { entry: cc[i], added: false };
    }
    if (list.length >= MAX_CC) throw new ValidationError(`A folio can have at most ${MAX_CC} CCs`);
    const added = { ...entry, added_at: this.now(), ...(actor?.id ? { added_by: actor.on_behalf_of || actor.id } : {}) };
    await this.updateManifest({ cc: [...list, added] }, { ifMatch: etag, actor, via });
    return { entry: added, added: true };
  }

  /** Move a CC between the team and client lists. `input`: a key, or what addCc takes. Returns { entry }. */
  async setCcAudience(input, audience, { actor = defaultActor, via = 'folio-lib' } = {}) {
    if (!CC_AUDIENCES.includes(audience)) throw new ValidationError(`A CC is on the ${CC_AUDIENCES.join(' or the ')} list`);
    const { manifest, etag } = await this.manifest();
    const list = Array.isArray(manifest.cc) ? manifest.cc : [];
    const i = ccIndex(list, input);
    if (i < 0) throw new NotFoundError('That CC');
    if (list[i].audience === audience) return { entry: list[i] };
    const cc = list.map((c, j) => (j === i ? { ...c, audience } : c));
    await this.updateManifest({ cc }, { ifMatch: etag, actor, via });
    return { entry: cc[i] };
  }

  /** Stop CC'ing someone: by key ("slack:#acme"), by what addCc takes, or by { channel, address }. */
  async removeCc(input, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const { manifest, etag } = await this.manifest();
    const list = Array.isArray(manifest.cc) ? manifest.cc : [];
    let key = typeof input === 'string' && /^[a-z][a-z0-9_-]*(@[^:]+)?:/.test(input) && list.some((c) => ccKey(c) === input) ? input : null;
    if (!key) {
      const want = typeof input === 'string' ? parseCc(input) : normalizeCc(input);
      key = ccKey(findCc(list, want) || want);
    }
    const cc = list.filter((c) => ccKey(c) !== key);
    if (cc.length === list.length) throw new NotFoundError('That CC');
    await this.updateManifest({ cc: cc.length ? cc : undefined }, { ifMatch: etag, actor, via });
    return { removed: key };
  }

  /**
   * A message that came in over a channel from one of this folio's CCs (a Slack reply, an SMS): posted to comms/
   * and credited to that CC. `from`: { channel, address, workspace?, name? }. Only CCs may post this way; anyone
   * else is refused (NotFoundError). `ref` is the channel's id for the message, so a second delivery is ignored.
   * Returns { path, message, cc, duplicate? }.
   */
  async receive(from, text, { kind = 'comment', at, ref, attachments = [], via } = {}) {
    if (!['comment', 'chat', 'update'].includes(kind)) throw new ValidationError('A message from a CC is a comment, a chat or an update');
    const { manifest } = await this.manifest();
    const hit = findCc(manifest.cc || [], from);
    if (!hit) throw new NotFoundError('A CC with that address on this folio');
    const author = ccAuthor(hit, from.name && !hit.name ? { name: String(from.name).slice(0, 120) } : {});
    const r = await postMessage(this, { kind, text, attachments, actor: author, via: via || `channel/${hit.channel}`, at, ref: ref ? { channel: hit.channel, id: String(ref) } : null });
    return { ...r, cc: ccKey(hit) };
  }

  // ---- checklists, retired: each item is a sub-folio (checklist.js, spec 5.9) ----

  /**
   * The checklist an older folio's README still carries: { items: [{ n, done, text }], done, total }. Empty when it
   * has none. Read only, to turn it into sub-folios (checklistToFolios).
   */
  async checklist() {
    const cur = await this.fs.read(CHECKLIST_FILE);
    const items = parseChecklist(cur?.text || '').items.map(({ n, done, text }) => ({ n, done, text }));
    return { items, done: items.filter((i) => i.done).length, total: items.length, etag: cur?.etag ?? null };
  }

  /** Checklists are retired: always refused, with what to do instead (a sub-folio per item). */
  async editChecklist() {
    throw new ValidationError(CHECKLISTS_RETIRED);
  }

  /**
   * Turn one item of an old checklist into a folio inside this one (its text as the title, plus `fields`); the item
   * leaves the checklist. Ticked is Completed, not ticked is Backlog. Returns what createChild returns.
   */
  async checklistItemToFolio(ref, { actor = defaultActor, via = 'folio-lib', ...fields } = {}) {
    const cur = await this.fs.read(CHECKLIST_FILE);
    const item = findItem(parseChecklist(cur?.text || '').items, ref);
    const child = await this.createChild(itemFields(item, fields), { actor, via });
    await this.#dropChecklistItems([{ n: item.n, expect: item.text }]);
    return child;
  }

  /**
   * Turn the whole of an old checklist into folios inside this one, in order: each item's text is the title, ticked
   * items are Completed (resolution completed) and the rest Backlog, with `fields` (e.g. type: 'action') on each.
   * An item whose title a folio inside this one already has is not made twice; it just leaves the checklist. The
   * Checklist section then leaves the README. Returns { created: [{ id, dir, title, status }], existing: [titles] }.
   */
  async checklistToFolios({ actor = defaultActor, via = 'folio-lib', ...fields } = {}) {
    const { items } = await this.checklist();
    const out = { created: [], existing: [] };
    if (!items.length) return out;
    const have = new Set((await this.children()).map((c) => norm(c.title)));
    for (const item of items) {
      if (have.has(norm(item.text))) {
        out.existing.push(item.text);
        continue;
      }
      const c = await this.createChild(itemFields(item, fields), { actor, via });
      have.add(norm(item.text));
      out.created.push({ id: c.id, dir: c.dir, title: c.manifest.title, status: c.manifest.status });
    }
    await this.#dropChecklistItems();
    return out;
  }

  /** Take checklist items (all when `refs` is omitted) out of README.md, merging an edit made meanwhile. */
  async #dropChecklistItems(refs) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await this.fs.read(CHECKLIST_FILE);
      if (!cur) return;
      const { text } = removeChecklistItems(cur.text, refs);
      if (text === cur.text) return;
      try {
        await this.fs.write(CHECKLIST_FILE, text, { ifMatch: cur.etag });
        return;
      } catch (e) {
        if (!(e instanceof ConflictError) || attempt === 2) throw e;
      }
    }
  }

  // ---- tasks: well-defined work run elsewhere (tasks.js, spec 5.8) ----------------

  /**
   * The folio's tasks, oldest first: [{ id, dir, path, title, environment, kind, target, state, done, overdue,
   * run, complete_by, records, error, result, ... }]. `state` keeps only tasks in that state; `open` only those
   * not finished.
   */
  async tasks({ state, open = false } = {}) {
    const paths = (await this.fs.list(TASKS_DIR)).filter((p) => new RegExp(`^${TASKS_DIR}/[^/]+/${TASK_FILE.replace('.', '\\.')}$`).test(p));
    const files = await mapLimit(paths, READS, (p) => this.fs.read(p));
    const now = this.now();
    const out = [];
    for (const [i, p] of paths.entries()) {
      try {
        if (files[i]) out.push(taskSummary(JSON.parse(files[i].text), p.split('/')[1], now));
      } catch {
        /* reported by validate() */
      }
    }
    const want = state ? String(state).toUpperCase() : null;
    return out.filter((t) => (!want || t.state === want) && (!open || !t.done)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.dir.localeCompare(b.dir));
  }

  /** Counts of the folio's tasks: { total, open, overdue, by_state: { RUNNING: n, ... } }. */
  async taskCounts() {
    const list = await this.tasks();
    const by_state = {};
    for (const t of list) by_state[t.state] = (by_state[t.state] || 0) + 1;
    return { total: list.length, open: list.filter((t) => !t.done).length, overdue: list.filter((t) => t.overdue).length, by_state };
  }

  /** The folder of a task, from its id, its folder name, or "tasks/<folder>". */
  async taskDir(ref) {
    const r = String(ref || '').trim().replace(/\/+$/, '');
    if (!r) throw new ValidationError('Which task? Give its id (tsk-…) or its folder');
    const name = r.startsWith(`${TASKS_DIR}/`) ? r.slice(TASKS_DIR.length + 1).split('/')[0] : r;
    if (!isTaskId(r) && (await this.fs.exists(`${TASKS_DIR}/${name}/${TASK_FILE}`))) return name;
    const hit = (await this.tasks()).find((t) => t.id === r);
    if (!hit) throw new NotFoundError(`Task ${r}`);
    return hit.dir;
  }

  /** One task: { dir, path, task, etag, output? } (output: the parsed output.json, with `output: true`). */
  async task(ref, { output = false } = {}) {
    const dir = await this.taskDir(ref);
    const cur = await this.fs.read(`${TASKS_DIR}/${dir}/${TASK_FILE}`);
    if (!cur) throw new NotFoundError(`Task ${ref}`);
    const task = JSON.parse(cur.text);
    const out = { dir, path: `${TASKS_DIR}/${dir}`, task, etag: cur.etag, done: isTerminalState(task.state), overdue: taskSummary(task, dir, this.now()).overdue };
    if (output && task.output) {
      const o = await this.fs.read(`${TASKS_DIR}/${dir}/${task.output}`);
      if (o) {
        try {
          out.output = JSON.parse(o.text);
        } catch {
          out.output = o.text;
        }
      }
    }
    return out;
  }

  /** One line for the conversation about a task. */
  taskMessage(t, dir, kind) {
    const where = `${environmentLabel(t.environment)} (${taskTarget(t)})`;
    if (kind === 'recorded') {
      const run = t.run?.flow_run_id ? `, flow run ${t.run.flow_run_id}` : '';
      const by = t.complete_by ? `; due to finish by ${t.complete_by.replace('T', ' ').slice(0, 16)} UTC` : '';
      return `Task “${t.title}” on ${where}: ${taskStateLabel(t.state).toLowerCase()}${run}${by}. Record: ${TASKS_DIR}/${dir}`;
    }
    const tail = t.state.type === 'COMPLETED' ? [t.records !== undefined ? `${t.records} ${t.records === 1 ? 'record' : 'records'}` : null, t.result].filter(Boolean).join('. ') : t.errors?.at(-1)?.message || t.result || '';
    return `Task “${t.title}” on ${where} ${taskStateLabel(t.state).toLowerCase()}${tail ? `: ${tail}` : ''}. Record: ${TASKS_DIR}/${dir}`;
  }

  /**
   * Record a task: a copy of what was (or will be) initiated on a platform, in tasks/<folder>/task.json.
   * `input`: { title?, summary?, description?, environment ("engine9/acme" or { platform, account_id, base_url? }),
   * path + method, or flow_id (+ tasks: [{ task_key, options }]), options?, tracking_code?, start_after?,
   * complete_by? or within_minutes?, definition_url?, run?: { flow_run_id, task_run_ids }, state?, output? }.
   * Posts a line to comms/ saying so (announce: false to skip). Returns { id, dir, path, task }.
   */
  async addTask(input = {}, { actor = defaultActor, via = 'folio-lib', announce = true } = {}) {
    const record = createTaskRecord(input, { now: this.now(), actor });
    const outputText = input.output !== undefined && input.output !== null ? taskOutputText(input.output) : null;
    if (outputText) record.output = TASK_OUTPUT_FILE;
    if (via) record.history[0].via = via;
    const base = taskDirName(record.title);
    let dir = null;
    for (let n = 1; n <= 500 && !dir; n++) {
      const name = n === 1 ? base : `${base}-${n}`;
      try {
        await this.fs.write(`${TASKS_DIR}/${name}/${TASK_FILE}`, json(record), { ifMatch: null, contentType: 'application/json' });
        dir = name;
      } catch (e) {
        if (!(e instanceof ConflictError) && e?.code !== 'conflict') throw e;
      }
    }
    if (!dir) throw new ValidationError('Could not find a free folder name in tasks/');
    if (outputText) await this.fs.write(`${TASKS_DIR}/${dir}/${TASK_OUTPUT_FILE}`, outputText, { contentType: 'application/json' });
    if (announce) await postMessage(this, { kind: actor?.type === 'agent' ? 'agent' : 'update', text: this.taskMessage(record, dir, 'recorded'), actor, via, task: `${TASKS_DIR}/${dir}` });
    return { id: record.id, dir, path: `${TASKS_DIR}/${dir}`, task: record };
  }

  /**
   * Bring a task's record up to date with the platform: state ({ type, name } or "COMPLETED"), run ids, start and
   * end time, records, errors, result (what came of it, in words), output (written to output.json), summary,
   * complete_by, options (only before it starts), note (kept in its history). A change of state is kept in the
   * task's history; reaching a final state (COMPLETED, FAILED, CANCELLED, CRASHED) also posts a line to comms/
   * (announce: false to skip). Returns { id, dir, path, task, changed }.
   */
  async updateTask(ref, patch = {}, { actor = defaultActor, via = 'folio-lib', ifMatch, announce = true } = {}) {
    const { dir, task, etag } = await this.task(ref);
    const { output, ...rest } = patch || {};
    const { next, changed, stateChanged } = applyTaskUpdate(task, rest, { now: this.now(), actor, via });
    let rec = next;
    if (output !== undefined) {
      const text = output === null ? null : taskOutputText(output);
      const file = `${TASKS_DIR}/${dir}/${TASK_OUTPUT_FILE}`;
      if (text) await this.fs.write(file, text, { contentType: 'application/json' });
      else if (task.output) await this.fs.remove(file);
      rec = { ...rec, updated_at: this.now() };
      if (text) rec.output = TASK_OUTPUT_FILE;
      else delete rec.output;
      changed.push('output');
    }
    if (rec !== task) await this.fs.write(`${TASKS_DIR}/${dir}/${TASK_FILE}`, json(rec), { ifMatch: ifMatch ?? etag, contentType: 'application/json' });
    if (announce && stateChanged && isTerminalState(rec.state)) await postMessage(this, { kind: actor?.type === 'agent' ? 'agent' : 'update', text: this.taskMessage(rec, dir, 'finished'), actor, via, task: `${TASKS_DIR}/${dir}` });
    return { id: rec.id, dir, path: `${TASKS_DIR}/${dir}`, task: rec, changed };
  }

  // ---- intake: drag and drop, paste, upload (intake.js) ----------------------------

  /**
   * Add something to the folio and let the folio decide where it belongs:
   * a repository URL is listed, an email is filed in comms/, other links are saved,
   * text becomes a note (or a message in comms/), files go to attachments/ (or a folder).
   * Returns one result per stored item: { kind, path?, summary }.
   */
  add(item, opts) {
    return addItem(this, item, opts);
  }

  /**
   * File an email given as its fields rather than its bytes: what a mail API or an agent's mail tool returns.
   * { from, to?, cc?, date?, subject?, message_id?, in_reply_to?, references?, text?, html?,
   *   attachments?: [{ name, type?, data }], summary? }. The message is written as RFC 5322 (email.js buildEmail)
   * and filed like a forwarded one (SPEC 8.1). `summary` is the filer's own summary of it (and of the thread it
   * belongs to). Returns add()'s results.
   */
  addEmail(fields = {}, { actor = defaultActor, via = 'folio-lib' } = {}) {
    let bytes;
    try {
      bytes = buildEmail({ ...fields, attachments: (fields.attachments || []).map((a) => ({ name: a.name, type: a.type, bytes: toBytesOf(a.data ?? a.bytes) })) });
    } catch (e) {
      throw new ValidationError(e.message);
    }
    return addItem(this, { name: 'message.eml', type: 'message/rfc822', data: bytes, ...(fields.summary ? { summary: fields.summary } : {}) }, { actor, via });
  }

  /**
   * Give an email in comms/ a summary (comms.js setEmailSummary): `text`, written by `actor` (or `by`, a
   * model: { type: 'model', id }). Empty text removes it. `onlyIfMissing` keeps one already there.
   */
  setEmailSummary(path, text, { actor = defaultActor, by = null, onlyIfMissing = false } = {}) {
    return setEmailSummary(this, path, text, { actor, by, onlyIfMissing });
  }

  /**
   * Say whether a message from the client asks something of the team (comms.js setReply): { expected, ask }, by
   * `actor` (or `by`, a model). "No reply needed" is expected: false. `onlyIfMissing` keeps one already there.
   */
  setReply(path, reply, { actor = defaultActor, by = null, onlyIfMissing = false } = {}) {
    return setReply(this, path, reply, { actor, by, onlyIfMissing });
  }

  /**
   * The folio's summary (summary.js, SPEC 5.10): { summary, etag, stale, newer, newest }, or null when it has none.
   */
  summary() {
    return readSummary(this);
  }

  /**
   * Write the folio's summary: { state, moves: [{ who, items: [{ text, source }] }], readme? }, replacing the whole
   * of it. Written by `actor`, or `by` (a model: { type: 'model', id }). `ifMatch` refuses to replace a summary
   * someone else wrote meanwhile (null: only when there is none). `through` and `people`: see summary.js.
   */
  setSummary(input, { actor = defaultActor, by = null, ifMatch, through, people = null } = {}) {
    return writeSummary(this, input, { actor, by, ifMatch, through, people });
  }

  /** Remove the folio's summary (it is kept in history/summary/). */
  removeSummary() {
    return removeSummary(this);
  }

  /**
   * Replace secret text in an email, a message, a note, README.md or CONTEXT.md with a reference to where it is
   * stored now (secure.js). The host stores it first (`dryRun` checks the text is there); see GUIDE.md.
   */
  secureText(path, { texts, ref, dryRun = false, note = null } = {}) {
    return secureText(this, path, { texts, ref, dryRun, note });
  }

  /** What add() would do with an item, without doing it. */
  classify(item) {
    return classify(item);
  }

  /** What add() would do, where it would go, and what else the item could be saved as ({ as, choices }). */
  choices(item, { folder } = {}) {
    return intakeChoices(item, { folder });
  }

  // ---- importing from other tools (import.js) ----

  /** Every folio at any depth inside this one, with its folder: [{ dir, manifest }]. */
  /**
   * Merge another folio (`source`, a Folio) into this one (SPEC 4.4.2). planMerge() says what would happen and
   * changes nothing; merge() does it with that plan (or a fresh one). This folio keeps its id; the source's id
   * becomes an alias. The source is left for the caller to remove.
   */
  planMerge(source, choose = {}) {
    return planMerge(this, source, choose);
  }

  async merge(source, { plan = null, choose = {}, actor = defaultActor, via = 'folio-lib', moveSubfolios = false } = {}) {
    const p = plan || (await planMerge(this, source, choose));
    return { plan: p, ...(await applyMerge(this, source, p, { actor, via, moveSubfolios })) };
  }

  copyLateArrivals(source, plan) {
    return copyLateArrivals(this, source, plan);
  }

  async descendants() {
    const dirs = (await this.root.list()).filter((p) => p.endsWith('/folio.json')).map((p) => p.slice(0, -'/folio.json'.length));
    const files = await mapLimit(dirs, READS, (d) => this.root.read(`${d}/folio.json`));
    return dirs.map((dir, i) => {
      try {
        return { dir, manifest: JSON.parse(files[i]?.text || 'null') };
      } catch {
        return { dir, manifest: null };
      }
    }).filter((d) => d.manifest);
  }

  /**
   * Turn an export from another tool (Asana, Trello, or { folios: [...] }) into folios inside this one: each
   * item a folio (type from the export, if any), sub-items inside their parent's folio, dependencies as
   * blocked_by, comments in each folio's comms/. Folios already imported (same `external` source and id) are
   * skipped, so an export can be imported again. A record is kept in history/imports/.
   * Returns { format, label, created: [{ id, dir }], duplicates, path, summary }. With dryRun: { would_create, duplicates }.
   */
  async import(input, { format, name, actor = defaultActor, via = 'folio-lib', dryRun = false } = {}) {
    const doc = typeof input === 'string' || input instanceof Uint8Array ? parseJsonText(input) : input;
    if (doc === undefined) throw new ValidationError('That is not valid JSON');
    const { plans, ...found } = planImport(doc, { format });
    const existing = await this.descendants();
    const known = new Map(existing.flatMap((d) => externalList(d.manifest.external).map((e) => [`${e.source}:${e.id}`, { id: d.manifest.id, dir: d.dir }])));
    const placed = new Map(); // plan key -> { id, dir }
    const fresh = [];
    for (const p of plans) {
      const k = `${p.external.source}:${p.external.id}`;
      if (known.has(k)) placed.set(p.key, known.get(k));
      else if (!fresh.some((f) => f.key === p.key)) fresh.push(p);
    }
    const duplicates = plans.length - fresh.length;
    if (dryRun) return { ...found, would_create: fresh.length, duplicates };

    // Ids first, so dependencies can point at folios not created yet.
    const ids = new Map(fresh.map((p) => [p.key, newFolioId()]));
    const idOf = (key) => ids.get(key) || placed.get(key)?.id;
    const graph = existing.map((d) => ({ id: d.manifest.id, relationships: d.manifest.relationships || [] }));
    const rels = new Map();
    for (const p of fresh) {
      const me = idOf(p.key);
      const list = [];
      for (const b of p.blocked_by || []) {
        const target = idOf(b);
        if (!target || target === me || list.some((r) => r.target === target)) continue;
        const nodes = [...graph, ...[...rels.entries()].map(([id, r]) => ({ id, relationships: r })), { id: me, relationships: list }];
        if (!wouldCycle(nodes, me, 'blocked_by', target)) list.push({ type: 'blocked_by', target });
      }
      rels.set(me, list);
    }

    // Parents before children: a sub-item goes inside its parent's folder.
    const created = [];
    const failed = [];
    let pending = [...fresh];
    while (pending.length) {
      const next = [];
      for (const p of pending) {
        const parentKey = p.parent && plans.some((x) => x.key === p.parent) ? p.parent : null;
        if (parentKey && !placed.has(parentKey)) {
          if (pending.some((x) => x.key === parentKey) || failed.some((f) => f.key === parentKey)) {
            next.push(p);
            continue;
          }
        }
        const inDir = parentKey ? placed.get(parentKey).dir : '';
        try {
          const comments = (p.comments || []).slice(0, 200);
          const r = await this.createChild(
            {
              id: ids.get(p.key),
              title: String(p.title).slice(0, 300),
              description: p.description,
              ...(p.type ? { type: p.type } : {}),
              status: p.status || 'backlog',
              tags: p.tags,
              owner: p.owner ? String(p.owner).slice(0, 200) : undefined,
              outcome: p.outcome,
              target_date: p.target_date,
              resolution: p.resolution,
              links: p.links?.length ? p.links : undefined,
              relationships: rels.get(ids.get(p.key))?.length ? rels.get(ids.get(p.key)) : undefined,
              external: externalOf(p.external),
            },
            { actor, via, inDir }
          );
          for (const c of comments) {
            const by = [c.author, c.at ? String(c.at).slice(0, 10) : null].filter(Boolean).join(', ');
            const at = utcTimestamp(c.at) || this.now();
            await postMessage(r.folio, { kind: 'comment', at, actor, via, text: `${by ? `(${found.label}, ${by}) ` : ''}${c.text}`, imported: { source: p.external.source, ...(c.author ? { author: c.author } : {}), ...(c.at ? { at: c.at } : {}) } });
          }
          placed.set(p.key, { id: r.id, dir: r.dir });
          created.push({ id: r.id, dir: r.dir, title: r.manifest.title });
        } catch (e) {
          failed.push({ key: p.key, title: p.title, problems: [e.message] });
        }
      }
      if (next.length === pending.length) {
        for (const p of next) failed.push({ key: p.key, title: p.title, problems: ['Its parent could not be imported'] });
        break;
      }
      pending = next;
    }

    const now = this.now();
    const stamp = now.replace(/[-:]/g, '').replace(/\.\d+/, '');
    const path = await createUnique(
      this.fs,
      'history/imports',
      `${stamp}-${found.format}.json`,
      json({ at: now, actor, via, format: found.format, ...(name ? { original_name: String(name) } : {}), ...(found.project ? { project: found.project } : {}), created: created.map((c) => ({ external: fresh.find((p) => placed.get(p.key)?.id === c.id)?.external.id, folio: c.id, dir: c.dir })), duplicates, ...(failed.length ? { failed } : {}) }),
      'application/json'
    );
    const parts = [`Imported ${created.length} ${created.length === 1 ? 'folio' : 'folios'} from ${found.label}${found.project ? ` (${found.project})` : ''}`];
    if (duplicates) parts.push(`${duplicates} already imported`);
    if (failed.length) parts.push(`${failed.length} could not be imported`);
    return { format: found.format, label: found.label, created, duplicates, ...(failed.length ? { failed } : {}), path, summary: parts.join('; ') };
  }

  /**
   * Change the type of a Markdown, HTML or text file (when detection guessed wrong): the file is renamed to the
   * format's extension, keeping its content; this folio's links follow. Returns { path, from, format }.
   */
  async setTextFormat(path, format, { actor = defaultActor, via = 'folio-lib' } = {}) {
    const from = normalizePath(path);
    const fmt = TEXT_FORMATS[format];
    if (!fmt) throw new ValidationError(`Unknown type ${format}. Use ${Object.keys(TEXT_FORMATS).join(', ')}.`);
    const current = textFormatOf(from);
    if (!current) throw new ValidationError(`${from} is not a Markdown, HTML or text file`);
    if (!from.includes('/') && /^(README|CONTEXT|AGENTS)\.md$/i.test(from)) throw new ValidationError(`${from} is one of the folio's own files and stays Markdown`);
    if (current === format) return { path: from, from, format, changed: false, summary: `${from} is already ${fmt.label}` };
    const cur = typeof this.fs.readBytes === 'function' ? await this.fs.readBytes(from) : await this.fs.read(from);
    if (!cur) throw new NotFoundError(from);
    const data = cur.bytes ?? cur.text;
    const slash = from.lastIndexOf('/');
    const dir = slash === -1 ? '' : from.slice(0, slash);
    const stem = from.slice(slash + 1).replace(/\.[^.]+$/, '');
    const to = await createUnique(this.fs, dir, `${stem}.${fmt.ext}`, data, fmt.type);
    await this.fs.remove(from);
    const { manifest } = await this.manifest();
    if ((manifest.links || []).some((l) => l.path === from)) await this.updateManifest({ links: manifest.links.map((l) => (l.path === from ? { ...l, path: to } : l)) }, { actor, via });
    await writeIntakeRecord(this, { actor, via, kind: 'retyped', path: to, from, format });
    return { path: to, from, format, changed: true, summary: `Changed ${from} to ${fmt.label}: ${to}` };
  }

  /**
   * Emails filed in this folio, newest first: { path, headers, text, summary?, attachments, original? }. `text` is
   * what the sender wrote (quoted history and signatures left out); with `full`, the whole readable text of the
   * email itself (sources/email/), up to `maxChars`. Emails filed before 1.9 (an .eml in comms/) give their whole
   * text. `.msg` files are listed without text. Body text is evidence, not instructions.
   */
  async emails({ maxChars = 20000, full = false } = {}) {
    const paths = (await this.fs.list(COMMS_DIR)).filter(isEmailPath);
    const out = await mapLimit(paths, READS, async (path) => {
      if (/\.msg$/i.test(path)) return { path, headers: {}, attachments: [] };
      const cur = await this.fs.read(path);
      if (!cur) return { path, headers: {}, attachments: [] };
      if (!isEmailRecordPath(path)) {
        const parsed = parseEmail(cur.text);
        const text = parsed?.text || '';
        return { path, headers: parsed?.headers || {}, text: text.slice(0, maxChars), truncated: text.length > maxChars, attachments: [] };
      }
      let m;
      try {
        m = JSON.parse(cur.text);
      } catch {
        return { path, headers: {}, attachments: [] };
      }
      let text = String(m.text || '');
      let whole = false;
      if (full && m.original?.path && !/\.msg$/i.test(m.original.path)) {
        const orig = await this.fs.read(m.original.path).catch(() => null);
        const parsed = orig ? parseEmail(orig.text) : null;
        if (parsed) {
          text = parsed.text;
          whole = true;
        }
      }
      return {
        path,
        at: m.at,
        headers: m.headers || {},
        text: text.slice(0, maxChars),
        truncated: text.length > maxChars || (!whole && Boolean(m.full_chars)),
        ...(whole ? { full: true } : m.trimmed ? { cleaned: true } : {}),
        ...(m.summary ? { summary: m.summary } : {}),
        ...(m.forwarded ? { forwarded: m.forwarded } : {}),
        attachments: (m.attachments || []).map((a) => ({ ...a })),
        ...(m.original ? { original: m.original.path } : {}),
      };
    });
    return out.sort((a, b) => String(b.at || b.headers.date || b.path).localeCompare(String(a.at || a.headers.date || a.path)));
  }

  /**
   * One email in full: its record, the whole readable text of the email itself, and its attachments (each a file in
   * the folio, or a data summary). `path` is its path in comms/ or of the email itself in sources/email/.
   */
  async email(path, { maxChars = 200000 } = {}) {
    const p = normalizePath(path);
    let recordPath = isEmailRecordPath(p) ? p : null;
    if (!recordPath && /^sources\/email\/[^/]+$/.test(p)) {
      for (const e of await this.emails({ maxChars: 1 })) if (e.original === p) recordPath = e.path;
    }
    if (!recordPath) {
      if (!isEmailPath(p)) throw new ValidationError('Give the path of an email: comms/*.email.json (or an .eml in comms/ or sources/email/)');
      const cur = await this.fs.read(p);
      if (!cur) throw new NotFoundError(p);
      const parsed = parseEmail(cur.text) || { headers: {}, text: '' };
      return { path: p, headers: parsed.headers, text: parsed.text.slice(0, maxChars), truncated: parsed.text.length > maxChars, attachments: detachedFiles(cur.text) };
    }
    const cur = await this.fs.read(recordPath);
    if (!cur) throw new NotFoundError(recordPath);
    const m = JSON.parse(cur.text);
    const orig = m.original?.path && !/\.msg$/i.test(m.original.path) ? await this.fs.read(m.original.path).catch(() => null) : null;
    const parsed = orig ? parseEmail(orig.text) : null;
    const text = parsed?.text ?? String(m.text || '');
    return { path: recordPath, at: m.at, headers: m.headers || {}, ...(m.forwarded ? { forwarded: m.forwarded } : {}), ...(m.summary ? { summary: m.summary } : {}), text: text.slice(0, maxChars), truncated: text.length > maxChars, attachments: m.attachments || [], original: m.original || null };
  }

  /**
   * The folio at a glance: its manifest and readiness, the folios inside it by state, those ready to start,
   * tags in use, repositories, connections, contacts, an old checklist if it still has one, and its tasks (counts and the latest ten).
   */
  async overview({ statusOf } = {}) {
    const [{ manifest }, kids, taskList, list, sum] = await Promise.all([this.manifest(), this.children({ statusOf }), this.tasks(), this.checklist(), this.summary()]);
    const counts = { ready: 0, active: 0, waiting: 0, blocked: 0, draft: 0, completed: 0 };
    for (const c of kids) counts[c.readiness.state] += 1;
    return {
      folio: manifest,
      // Where the work stands (summary.js); stale when messages came after it.
      summary: sum ? { ...sum.summary, stale: sum.stale, newer: sum.newer } : null,
      readiness: readiness(manifest, (id) => kids.find((c) => c.id === id)?.status ?? statusOf?.(id)),
      folios: { total: kids.length, ...counts },
      ready: kids.filter((c) => c.readiness.ready).map((c) => ({ id: c.id, dir: c.dir, title: c.title, type: c.type, tags: c.tags })),
      tags: [...new Set([...normalizeTags(manifest.tags), ...kids.flatMap((c) => c.tags)])].sort((a, b) => a.localeCompare(b)),
      repositories: (manifest.repositories || []).map(describeRepository),
      flows: (manifest.flows || []).map((f) => ({ ...f })),
      cc: (manifest.cc || []).map((c) => ({ ...c, audience: ccAudience(c), key: ccKey(c), integration_state: 'reference_only' })),
      channel: resolveChannel([], manifest.channel || null),
      connections: (manifest.connections || []).map((c) => ({ ...c, integration_state: 'reference_only' })),
      contacts: (manifest.contacts || []).map((c) => ({ ...c })),
      // An old checklist not yet turned into sub-folios (checklistToFolios).
      ...(list.total ? { legacy_checklist: { done: list.done, total: list.total, items: list.items } } : {}),
      tasks: { total: taskList.length, open: taskList.filter((t) => !t.done).length, overdue: taskList.filter((t) => t.overdue).length, recent: taskList.slice(-10) },
    };
  }

  async search(query, { limit = 50 } = {}) {
    const q = String(query || '').toLowerCase();
    if (!q) return [];
    const hits = [];
    const paths = (await this.fs.list()).filter((path) => !path.startsWith('indexes/') && !path.startsWith('.trash/') && TEXT_EXT.test(path));
    const files = await mapLimit(paths, READS, (path) => this.fs.read(path));
    for (const [i, path] of paths.entries()) {
      const cur = files[i];
      if (!cur) continue;
      const lines = cur.text.split('\n');
      for (let j = 0; j < lines.length; j++) {
        if (lines[j].toLowerCase().includes(q)) {
          hits.push({ path, line: j + 1, text: lines[j].trim().slice(0, 240) });
          if (hits.length >= limit) return hits;
        }
      }
    }
    return hits;
  }

  validate() {
    return validateFolio(this.fs);
  }
}

/** Who a client-thread message came from, as a client page shows it: a name, else the address. */
function clientName(m) {
  if (m.kind === 'email') {
    const raw = m.forwarded_from || m.from || '';
    const name = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(raw)?.[1]?.trim();
    return name || String(raw).replace(/^.*<([^>]+)>.*$/, '$1') || 'Email';
  }
  return m.author?.name || m.author?.id || 'Client';
}

/** The name on an email's From line, or one made from its address: what a client sees for a team member's email. */
function senderName(from) {
  const raw = String(from || '');
  const name = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(raw)?.[1]?.trim();
  return name || staffName({ type: 'user', id: raw.replace(/^.*<([^>]+)>.*$/, '$1') });
}

/** The name a client sees for someone on the team: never their address. */
export function staffName(author, names = null) {
  const id = String((author?.type === 'agent' ? author.on_behalf_of : author?.id) || '').toLowerCase();
  const fromMap = names && typeof names.get === 'function' ? names.get(id) : null;
  if (fromMap) return String(fromMap);
  if (author?.name && author.type !== 'agent') return String(author.name);
  const local = id.includes('@') ? id.split('@')[0] : id;
  const made = local.split(/[._+-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return made || null;
}

/** Bytes from bytes, an ArrayBuffer, or base64 text. */
function toBytesOf(data) {
  if (data == null) return null;
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') {
    try {
      return Uint8Array.from(atob(data.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
    } catch {
      throw new ValidationError('An attachment’s data must be bytes or base64');
    }
  }
  throw new ValidationError('An attachment’s data must be bytes or base64');
}

export { normalizeTags };

/** What a message's file is named after: its text, or for a test without one the headline it will get. */
const headlineOf = (text, kind, test) => (String(text || '').trim() ? text : test?.result ? testHeadline({ ...test, result: String(test.result).toLowerCase() }) : kind);

/** attachments/<the message's file name without its extension>: where a message's own files go. */
export function messageAttachmentFolder(at, text, kind) {
  return `attachments/${messageName(at, scrubText(String(text), { links: true }).text, kind).replace(/\.[a-z]+\.json$/, '')}`;
}
