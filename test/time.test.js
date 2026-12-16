import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, ValidationError, isCanonicalTimestamp, isoDay, isoTimestamp, parseEmailHeaders, utcTimestamp, validateManifest } from '../src/index.js';

test('isoTimestamp: what a caller gives is strict ISO 8601 with a zone (or a date, midnight UTC), returned as canonical UTC', () => {
  assert.equal(isoTimestamp('2026-12-15T14:00:00Z'), '2026-12-15T14:00:00.000Z');
  assert.equal(isoTimestamp('2026-12-15T09:00:00-05:00'), '2026-12-15T14:00:00.000Z');
  assert.equal(isoTimestamp('2026-12-15T09:00-0500'), '2026-12-15T14:00:00.000Z');
  assert.equal(isoTimestamp('2026-12-15T23:30:00+09'), '2026-12-15T14:30:00.000Z');
  assert.equal(isoTimestamp('2026-12-15T14:00:00.123456Z'), '2026-12-15T14:00:00.123Z');
  assert.equal(isoTimestamp('2026-12-15'), '2026-12-15T00:00:00.000Z');
  for (const bad of ['2026-12-15T14:00:00', '2026-12-15 14:00:00Z', 'Tue, 15 Dec 2026 14:00:00 +0000', 'yesterday', '2026-02-30', '2026-13-01', '2026-12-15T24:00Z', '', null]) assert.equal(isoTimestamp(bad), null, String(bad));
});

test('utcTimestamp: times from other systems become canonical UTC; one with no zone is UTC, never the machine’s local time', () => {
  assert.equal(utcTimestamp('Tue, 15 Dec 2026 09:00:00 -0500'), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp('Tue, 15 Dec 2026 14:00:00 GMT'), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp('2026-12-15T14:00:00'), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp('2026-12-15 14:00:00'), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp('Tue, 15 Dec 2026 14:00:00'), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp('2026-12-15T14:00:00.000Z~abc123'), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp(Date.UTC(2026, 11, 15, 14)), '2026-12-15T14:00:00.000Z');
  assert.equal(utcTimestamp('not a time'), null);
  assert.equal(isoDay('2026-12-15'), '2026-12-15');
  assert.equal(isoDay('2026-02-30'), null);
  assert.ok(isCanonicalTimestamp('2026-12-15T14:00:00.000Z'));
  assert.ok(!isCanonicalTimestamp('2026-12-15T14:00:00Z'));
});

test('stored times are UTC: an email’s Date header, a message’s at, a manifest’s dates', async () => {
  assert.equal(parseEmailHeaders('From: a@b.c\r\nDate: Tue, 15 Dec 2026 09:00:00 -0500\r\n\r\nx').date, '2026-12-15T14:00:00.000Z');
  const odd = parseEmailHeaders('From: a@b.c\r\nDate: sometime soon\r\n\r\nx');
  assert.equal(odd.date, undefined);
  assert.equal(odd.date_header, 'sometime soon');

  let n = 0;
  const now = () => new Date(Date.UTC(2026, 11, 16) + n++ * 1000).toISOString();
  const folio = await Folio.init(new MemoryFs(), { title: 'Times', now, status: 'active' });
  const f = await Folio.open(folio.fs, { now });
  const actor = { type: 'user', id: 'a@b.c' };
  const r = await f.post('comment', 'Imported note', { actor, at: '2026-12-15T09:00:00-05:00' });
  assert.equal(r.message.at, '2026-12-15T14:00:00.000Z');
  await assert.rejects(f.post('comment', 'x', { actor, at: 'whenever' }), ValidationError);
  // A caller's time with no zone is refused where a person or agent gives it.
  await assert.rejects(f.markRepliedOutside('Told them on the phone.', { at: '2026-12-15T09:00:00', actor }), /ISO 8601/);

  const { manifest } = await f.manifest();
  assert.ok(isCanonicalTimestamp(manifest.created_at));
  assert.ok(validateManifest({ ...manifest, created_at: '2026-12-15T09:00:00-05:00' }).some((p) => p.code === 'manifest_date_utc' && p.level === 'warning'));
  assert.ok(validateManifest({ ...manifest, target_date: '2026-02-30' }).some((p) => p.code === 'manifest_target_date'));
});
