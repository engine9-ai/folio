import { ValidationError } from './errors.js';
import { utcTimestamp } from './time.js';
import { validateManifest } from './manifest.js';
import { DONE_STATUSES, normalizeTags } from './relations.js';
import { repositoryKey } from './repositories.js';
import { sameFlow } from './flows.js';
import { ccKey } from './cc.js';
import { postMessage } from './comms.js';
import { canHoldFolio, nestedFolioDirs } from './nested.js';

/**
 * Merging two folios (SPEC 4.4.2): everything in the source folio is brought into the target, which keeps its id,
 * its place and its email address; the source's id becomes one of the target's `aliases`. The source is not removed
 * here: the caller removes it (a host first points the old id at the target).
 *
 *   planMerge(target, source, choose)  -> the plan: the merged folio.json, files to copy (and renames), sub-folios to
 *                                         move, conflicts and warnings. Changes nothing.
 *   applyMerge(target, source, plan)   -> does it.
 */

/** How actively a status is being worked: the merged folio takes the more active of two open statuses. */
const ACTIVITY = { active: 6, review: 5, waiting: 4, planned: 3, backlog: 2, draft: 1 };
// A status of the folio's own ("blocked-on-legal") is open work held up somewhere: ranked with waiting.
const activity = (s) => ACTIVITY[s] ?? 4;
const isDone = (s) => DONE_STATUSES.includes(s);

/**
 * The status of the merged folio: the one that isn't complete; of two open ones, the more active (the target's on
 * a tie); of two done ones, completed over archived. A folio with no status takes the other's. Undefined: none.
 */
export function mergedStatus(target, source) {
  if (!target) return source || undefined;
  if (!source) return target;
  const [dt, ds] = [isDone(target), isDone(source)];
  if (dt && !ds) return source;
  if (ds && !dt) return target;
  if (dt && ds) return target === 'completed' || source === 'completed' ? 'completed' : target;
  return activity(source) > activity(target) ? source : target;
}

/** `external` as a list: a folio.json may hold one ({ source, id }) or several (after a merge). */
export const externalList = (x) => (Array.isArray(x) ? x : x ? [x] : []).filter((e) => e && typeof e === 'object' && e.source && e.id !== undefined);

/** Combine two lists, keeping the first of each key (the target's entries win). */
function union(a = [], b = [], key) {
  const out = [...(a || [])];
  const seen = new Set(out.map(key));
  for (const x of b || []) {
    const k = key(x);
    if (k && seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

const contactKey = (c) => (c?.email ? `e:${String(c.email).toLowerCase()}` : `n:${String(c?.name || '').toLowerCase()}`);
const aliasKey = (c) => String(c?.alias || '').toLowerCase();
const linkKey = (l) => l?.url || `path:${l?.path}`;
const relKey = (r) => `${r.type}:${r.target}`;
const extKey = (e) => `${e.source}:${e.id}`;

/** The engine9 account a folio's own connections name, or null. */
function ownAccount(connections = []) {
  const e9 = (connections || []).filter((c) => c?.type === 'engine9' && c.account_id);
  if (e9.length === 1) return e9[0].account_id;
  return e9.find((c) => c.primary === true)?.account_id || null;
}

/** Fields mergeManifests() decides itself; any other field only the source has is carried over as it is. */
const HANDLED = new Set(['format', 'format_revision', 'id', 'title', 'status', 'resolution', 'summary', 'type', 'owner', 'target_date', 'outcome', 'waiting_on', 'hold', 'tags', 'aliases', 'external', 'relationships', 'links', 'contacts', 'cc', 'repositories', 'flows', 'connections', 'created_at', 'updated_at', 'intake']);

/**
 * The merged folio.json. `choose`: { title, status, account_id } picked by the person merging (else the rules).
 * Returns { manifest, conflicts: [{ field, target, source, kept }], warnings: [string] }.
 */
export function mergeManifests(t, s, choose = {}) {
  const conflicts = [];
  const warnings = [];
  const m = JSON.parse(JSON.stringify(t));
  const note = (field, kept) => {
    if (t[field] !== undefined && s[field] !== undefined && JSON.stringify(t[field]) !== JSON.stringify(s[field])) conflicts.push({ field, target: t[field], source: s[field], kept });
  };

  if (choose.title && String(choose.title).trim()) m.title = String(choose.title).trim();
  note('title', m.title);

  const status = choose.status !== undefined ? (choose.status === 'none' || choose.status === '' || choose.status === null ? undefined : String(choose.status)) : mergedStatus(t.status, s.status);
  if (status) m.status = status;
  else delete m.status;
  note('status', m.status ?? null);
  if (m.status && !isDone(m.status)) delete m.resolution;
  else if (!m.resolution && s.resolution && m.status === s.status) m.resolution = s.resolution;

  // The target's own values; the source's only fill gaps.
  for (const k of ['summary', 'type', 'owner', 'target_date', 'outcome']) {
    if (m[k] === undefined && s[k] !== undefined) m[k] = s[k];
    else note(k, m[k]);
  }
  // What an open folio waits for or is held by stays, whichever folio it was on.
  for (const k of ['waiting_on', 'hold']) {
    if (m.status && isDone(m.status)) continue;
    if (m[k] === undefined && s[k] !== undefined && !isDone(s.status)) m[k] = s[k];
  }

  const tags = normalizeTags([...(t.tags || []), ...(s.tags || [])]);
  if (tags.length) m.tags = tags;

  const aliases = [...new Set([...(t.aliases || []), s.id, ...(s.aliases || [])])].filter((a) => a && a !== m.id);
  if (aliases.length) m.aliases = aliases;

  const ext = union(externalList(t.external), externalList(s.external), extKey);
  if (ext.length === 1) m.external = ext[0];
  else if (ext.length) m.external = ext;

  const ids = new Set([t.id, s.id, ...(t.aliases || []), ...(s.aliases || [])]);
  const rels = union(t.relationships, s.relationships, relKey).filter((r) => !ids.has(r.target));
  if (rels.length) m.relationships = rels;
  else delete m.relationships;

  for (const [k, key] of [
    ['links', linkKey],
    ['contacts', contactKey],
    ['cc', ccKey],
  ]) {
    const v = union(t[k], s[k], key);
    if (v.length) m[k] = v;
  }

  const repos = union(t.repositories, s.repositories, repositoryKey);
  if (repos.length) m.repositories = repos;

  const flows = [...(t.flows || [])];
  for (const f of s.flows || []) if (!flows.some((x) => sameFlow(x, f))) flows.push(f);
  if (flows.length) m.flows = flows;

  // Connections by alias, the target's winning. The engine9 account is one of them (SPEC 3.1.4).
  const [ta, sa] = [ownAccount(t.connections), ownAccount(s.connections)];
  const conns = [...(t.connections || [])];
  for (const c of s.connections || []) {
    const i = conns.findIndex((x) => aliasKey(x) === aliasKey(c));
    if (i < 0) conns.push({ ...c });
    else if (JSON.stringify(conns[i]) !== JSON.stringify(c)) conflicts.push({ field: `connections.${c.alias}`, target: conns[i], source: c, kept: conns[i] });
  }
  if (ta && sa && ta !== sa) {
    const pick = choose.account_id || ta;
    if (!choose.account_id) warnings.push(`The folios are for different engine9 accounts (${ta} and ${sa}); the merged folio keeps ${ta}.`);
    conflicts.push({ field: 'account_id', target: ta, source: sa, kept: pick });
    for (const c of conns) if (c.type === 'engine9') c.primary = c.account_id === pick;
  } else if (!ta && sa && choose.account_id && choose.account_id !== sa) {
    for (const c of conns) if (c.type === 'engine9') c.primary = c.account_id === choose.account_id;
  }
  if (conns.length) m.connections = conns;

  // Fields neither folio's tools know about: keep the target's, fill from the source.
  for (const [k, v] of Object.entries(s)) if (!(k in m) && !HANDLED.has(k)) m[k] = v;
  if (utcTimestamp(s.created_at) && utcTimestamp(t.created_at) && utcTimestamp(s.created_at) < utcTimestamp(t.created_at)) m.created_at = utcTimestamp(s.created_at);

  const bad = validateManifest(m).filter((p) => p.level === 'error');
  if (bad.length) throw new ValidationError(bad);
  return { manifest: m, conflicts, warnings };
}

/** Files that make up the folio itself and are merged by hand, not copied. */
const OWN = new Set(['folio.json', 'README.md', 'CONTEXT.md', 'AGENTS.md']);
const TEXT_REF = /\.(json|md|txt)$/i;

/**
 * The part of a path that is moved as one when its name is taken: a folder directly inside Folio's own folders
 * (an email's attachments, a task, an artifact, a Trash entry), else the file itself.
 */
function unitOf(p) {
  const parts = p.split('/');
  return parts.length >= 3 ? parts.slice(0, 2).join('/') : p;
}

/** "name-2.comment.json" for "name.comment.json"; "dir-2" for a folder. */
function bump(unit, n, isFile) {
  const parts = unit.split('/');
  const last = parts.pop();
  const dot = isFile ? last.indexOf('.', 1) : -1;
  const name = dot > 0 ? `${last.slice(0, dot)}-${n}${last.slice(dot)}` : `${last}-${n}`;
  return [...parts, name].join('/');
}

const sameBytes = (a, b) => a && b && a.length === b.length && a.every((x, i) => x === b[i]);

async function bytesOf(fs, p) {
  if (typeof fs.readBytes === 'function') return fs.readBytes(p);
  const r = await fs.read(p);
  return r ? { bytes: new TextEncoder().encode(r.text), etag: r.etag } : null;
}

/** The README's text without its "# Title" line. */
const body = (text) => String(text || '').replace(/^\s*#\s+[^\n]*\n+/, '').trim();

/**
 * What merging `source` into `target` (both Folio objects) would do. Changes nothing. Returns
 * { target_id, source_id, manifest, conflicts, warnings, files: [{ from, to, skip? }], renamed: [{ from, to }],
 *   subfolios: [{ dir, to }], counts: { messages, files, subfolios } }.
 */
export async function planMerge(target, source, choose = {}) {
  const { manifest: t } = await target.manifest();
  const { manifest: s } = await source.manifest();
  if (t.id === s.id) throw new ValidationError('A folio cannot be merged into itself');
  const { manifest, conflicts, warnings } = mergeManifests(t, s, choose);

  const have = new Set(await target.root.list());
  const sourceFiles = (await source.fs.list()).filter((p) => !OWN.has(p));
  // Units of the source whose names are taken in the target by different content get a free name.
  const units = new Map();
  for (const p of sourceFiles) {
    if (p.startsWith('history/')) continue;
    const u = unitOf(p);
    if (!units.has(u)) units.set(u, []);
    units.get(u).push(p);
  }
  const renamed = [];
  const files = [];
  // Every path in the target, and every folder above one, so a name is checked in one lookup.
  const taken = new Set();
  const take = (p) => {
    const parts = p.split('/');
    for (let i = 1; i <= parts.length; i++) taken.add(parts.slice(0, i).join('/'));
  };
  for (const h of have) take(h);
  for (const [u, list] of units) {
    const isFile = list.length === 1 && list[0] === u;
    let to = u;
    let identical = false;
    if (taken.has(u)) {
      identical = isFile && sameBytes((await bytesOf(source.fs, u))?.bytes, (await bytesOf(target.root, u))?.bytes);
      if (!identical) {
        let n = 2;
        while (taken.has(bump(u, n, isFile))) n++;
        to = bump(u, n, isFile);
        renamed.push({ from: u, to });
      }
    }
    for (const p of list) {
      const dest = to + p.slice(u.length);
      take(dest);
      files.push(identical ? { from: p, to: dest, skip: true } : { from: p, to: dest });
    }
  }
  // The source's own record is kept, as it was, under history/merged/<its id>/.
  const keep = `history/merged/${s.id}`;
  for (const p of sourceFiles.filter((x) => x.startsWith('history/'))) files.push({ from: p, to: `${keep}/${p.slice('history/'.length)}` });
  for (const p of OWN) if (await source.fs.exists(p)) files.push({ from: p, to: `${keep}/${p}`, own: true });

  const nested = await nestedFolioDirs(source.root);
  const subfolios = [];
  for (const dir of nested) {
    let to = dir;
    let n = 2;
    while (taken.has(to) || !canHoldFolio(to)) to = `${dir}-${n++}`;
    take(`${to}/folio.json`);
    subfolios.push({ dir, to });
  }

  const messages = files.filter((f) => !f.skip && /^comms\/[^/]+\.(email|comment|update|agent|chat|test)\.json$/.test(f.from)).length;
  const clientCcs = (x) => (x.cc || []).filter((c) => c.audience === 'client').length;
  if (clientCcs(t) && clientCcs(s)) warnings.push('Both folios have client CCs: after the merge each client’s contacts see the other’s client thread.');
  return {
    target_id: t.id,
    source_id: s.id,
    title: { target: t.title, source: s.title },
    manifest,
    conflicts,
    warnings,
    files,
    renamed,
    subfolios,
    counts: { messages, files: files.filter((f) => !f.skip && !f.own && !f.from.startsWith('history/')).length, subfolios: subfolios.length },
  };
}

/** Point the paths a copied file names at their new places (an email's attachments, a message's files). */
function rewrite(text, renamed) {
  let out = text;
  for (const { from, to } of renamed) out = out.split(`${from}/`).join(`${to}/`).split(`"${from}"`).join(`"${to}"`).split(`(${from})`).join(`(${to})`);
  return out;
}

/**
 * Do a merge planned by planMerge(): copy the source's files into the target (renaming as planned, and pointing
 * references at renamed files), add its README, CONTEXT.md and AGENTS.md under a heading, write the merged
 * folio.json (one change record, type "merged"), and post an update to the target's conversation. Sub-folios are
 * moved only with `moveSubfolios` (a host that tracks folio paths moves them itself, from plan.subfolios).
 * The source is left in place for the caller to remove. Returns { manifest, copied, message }.
 */
export async function applyMerge(target, source, plan, { actor = { type: 'unknown' }, via = 'folio-lib', moveSubfolios = false } = {}) {
  const { manifest: before, etag } = await target.manifest();
  if (before.id !== plan.target_id) throw new ValidationError('That plan is for another folio');
  let copied = 0;
  for (const f of plan.files) {
    if (f.skip) continue;
    const r = await bytesOf(source.fs, f.from);
    if (!r) continue;
    let data = r.bytes;
    if (plan.renamed.length && TEXT_REF.test(f.from) && !f.own && !f.to.startsWith('history/')) data = rewrite(new TextDecoder().decode(r.bytes), plan.renamed);
    if (f.to.startsWith('.trash/') && f.to.endsWith('/trash.json') && f.from !== f.to) {
      try {
        const e = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
        e.id = f.to.split('/')[1];
        data = JSON.stringify(e, null, 2) + '\n';
      } catch {
        /* a damaged entry is copied as it is */
      }
    }
    if (await target.root.exists(f.to)) continue; // already copied (a second pass after messages arrived)
    await target.root.write(f.to, data, { ifMatch: null, ...(r.contentType ? { contentType: r.contentType } : {}) });
    copied++;
  }

  const heading = `Merged from ${plan.title.source} (${plan.source_id})`;
  for (const name of ['README.md', 'CONTEXT.md', 'AGENTS.md']) {
    const theirs = body((await source.fs.read(name))?.text);
    if (!theirs) continue;
    const mine = await target.fs.read(name);
    const text = mine ? `${mine.text.replace(/\s+$/, '')}\n\n## ${heading}\n\n${theirs}\n` : name === 'README.md' ? `# ${plan.manifest.title}\n\n## ${heading}\n\n${theirs}\n` : `${theirs}\n`;
    await target.fs.write(name, text, mine ? { ifMatch: mine.etag } : { ifMatch: null });
  }

  if (moveSubfolios) {
    for (const { dir, to } of plan.subfolios) {
      for (const p of await source.root.list(`${dir}/`)) {
        const r = await bytesOf(source.root, p);
        if (r) await target.root.write(`${to}${p.slice(dir.length)}`, r.bytes, { ifMatch: null });
        await source.root.remove(p);
      }
    }
  }

  const next = { ...plan.manifest, updated_at: target.now() };
  const changes = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(next)])) {
    if (k === 'updated_at') continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(next[k])) changes[k] = { from: before[k] ?? null, to: next[k] ?? null };
  }
  await target.fs.write('folio.json', JSON.stringify(next, null, 2) + '\n', { ifMatch: etag });
  await target.recordChange({ type: 'merged', merged: { id: plan.source_id, title: plan.title.source }, changes }, { actor, via });
  if (target.onManifest) await target.onManifest(next);

  const parts = [plan.counts.messages && `${plan.counts.messages} message${plan.counts.messages === 1 ? '' : 's'}`, plan.counts.files - plan.counts.messages > 0 && `${plan.counts.files - plan.counts.messages} file${plan.counts.files - plan.counts.messages === 1 ? '' : 's'}`, plan.counts.subfolios && `${plan.counts.subfolios} sub-folio${plan.counts.subfolios === 1 ? '' : 's'}`].filter(Boolean);
  const message = await postMessage(target, { kind: 'update', actor, via, text: `Merged “${plan.title.source}” (${plan.source_id}) into this folio${parts.length ? `: ${parts.join(', ')}` : ''}.` });
  return { manifest: next, copied, message: message.path };
}

/**
 * Copy what reached the source after a merge was applied (a message filed while it ran). Returns how many files.
 */
export async function copyLateArrivals(target, source, plan) {
  const planned = new Set(plan.files.map((f) => f.from));
  let n = 0;
  for (const p of await source.fs.list()) {
    if (planned.has(p) || OWN.has(p) || p.startsWith('history/')) continue;
    const r = await bytesOf(source.fs, p);
    if (!r) continue;
    let to = p;
    let i = 2;
    let same = false;
    while (await target.root.exists(to)) {
      if (sameBytes(r.bytes, (await bytesOf(target.root, to))?.bytes)) {
        same = true;
        break;
      }
      to = bump(p, i++, true);
    }
    if (same) continue;
    await target.root.write(to, r.bytes, { ifMatch: null });
    n++;
  }
  return n;
}
