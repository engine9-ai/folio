import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio, MemoryFs, ValidationError, cleanEmailText, forwardedFrom, forwardedHeaders, helpdeskNotice } from '../src/index.js';

let clock = 0;
const now = () => new Date(Date.UTC(2026, 10, 9, 15, 0, clock++)).toISOString();
const staff = { type: 'user', id: 'chris@engine9.ai' };
const team = (channel, address) => channel === 'email' && /@engine9\.ai$/.test(address);

const FORWARD = [
  'From: Chris Lundberg <chris@engine9.ai>',
  'To: folio+fol-abcd@engine9.ai',
  'Subject: Fwd: Donation form is slow',
  'Date: Mon, 09 Nov 2026 16:00:00 +0000',
  'Message-ID: <fwd-1@engine9.ai>',
  '',
  '--',
  'Chris Lundberg',
  '',
  '> Begin forwarded message:',
  '> ',
  '> From: Tim Thornburg <tim@acme.org>',
  '> Subject: Donation form is slow',
  '> Date: November 8, 2026 at 4:40:03 PM EST',
  '> To: Chris Lundberg <chris@engine9.ai>',
  '> ',
  '> Our year-end form takes nine seconds on phones.',
  '> Can you look before Monday?',
  '> ',
  '> Tim',
  '> CONFIDENTIALITY NOTICE. This email message is for the sole use of the intended recipient.',
].join('\n');

const make = async () => {
  const folio = await Folio.init(new MemoryFs(), { title: 'Donation form slow', now, actor: staff });
  await folio.addCc('Tim Thornburg <tim@acme.org>', { actor: staff });
  await folio.addCc({ channel: 'email', address: 'sam@engine9.ai', audience: 'team' }, { actor: staff });
  return folio;
};

test('forwardedHeaders and forwardedFrom read the message a forward carries', () => {
  const body = FORWARD.split('\n\n').slice(1).join('\n\n');
  const h = forwardedHeaders(body);
  assert.equal(forwardedFrom(body), 'tim@acme.org');
  assert.match(h.subject, /Donation form is slow/);
  assert.match(h.date, /November 8/);
  assert.equal(forwardedHeaders('Just a note.\n\nThanks'), null);
});

test('cleanEmailText keeps what was written and drops quotes, signatures and legal notices', () => {
  const reply = 'Thanks, that fixed it.\n\nTim\n--\nTim Thornburg\nVP Data\n\nOn Mon, Nov 9, 2026 at 10:00 AM Chris <chris@engine9.ai> wrote:\n> Try now.\n> Chris';
  const r = cleanEmailText(reply);
  assert.equal(r.text, 'Thanks, that fixed it.\n\nTim');
  assert.equal(r.trimmed, true);
  // A forward whose sender added only a signature reads as the forwarded message.
  const f = cleanEmailText(FORWARD.split('\n\n').slice(1).join('\n\n'));
  assert.match(f.text, /^Forwarded message\nFrom: Tim Thornburg <tim@acme.org>/);
  assert.match(f.text, /Our year-end form takes nine seconds on phones\.\nCan you look before Monday\?/);
  assert.doesNotMatch(f.text, /CONFIDENTIALITY|Chris Lundberg\n/);
  assert.doesNotMatch(f.text, /^>/m);
  // Nothing left after cleaning: the original comes back.
  assert.deepEqual(cleanEmailText('> only a quote'), { text: '> only a quote', trimmed: false });
  assert.deepEqual(cleanEmailText(''), { text: '', trimmed: false });
});

test('an email forwarded in by the team from a client opens the client thread', async () => {
  const folio = await make();
  await folio.add({ text: FORWARD, as: 'auto' }, { actor: staff });
  const items = await folio.comms({ team });
  const email = items.find((m) => m.kind === 'email');
  assert.equal(email.thread, 'client');
  assert.equal(email.direction, 'in');
  assert.equal(email.forwarded, true);
  assert.match(email.forwarded_from, /tim@acme\.org/);
  const t = await folio.clientThread({ team });
  assert.equal(t.waiting, 'us');
  // Forwarded from someone on the team, it stays the team's.
  const internal = FORWARD.replace(/tim@acme\.org/g, 'sam@engine9.ai').replace(/<fwd-1@/, '<fwd-2@');
  const f2 = await Folio.init(new MemoryFs(), { title: 'Internal', now, actor: staff });
  await f2.add({ text: internal, as: 'auto' }, { actor: staff });
  assert.equal((await f2.comms({ team })).find((m) => m.kind === 'email').thread, 'team');
});

test('a client email forwarded in by someone on the team CC list is still the client’s (Gmail’s *bold* name too)', async () => {
  const folio = await make();
  await folio.addCc({ channel: 'email', address: 'chris@engine9.ai', audience: 'team' }, { actor: staff });
  const gmail = FORWARD.replace('> From: Tim Thornburg <tim@acme.org>', '> From: *Tim Thornburg* <tim@acme.org>');
  await folio.add({ text: gmail, as: 'auto' }, { actor: staff });
  const email = (await folio.comms({ team })).find((m) => m.kind === 'email');
  assert.equal(email.cc, 'email:chris@engine9.ai');
  assert.equal(email.thread, 'client');
  assert.equal(email.forwarded, true);
  assert.equal(email.forwarded_from, 'Tim Thornburg <tim@acme.org>');
  // A plain note from that team CC stays with the team.
  const note = FORWARD.split('\n\n')[0].replace('Fwd: Donation form is slow', 'Status').replace('<fwd-1@', '<note-1@') + '\n\nLooking at it now.';
  const f2 = await make();
  await f2.addCc({ channel: 'email', address: 'chris@engine9.ai', audience: 'team' }, { actor: staff });
  await f2.add({ text: note, as: 'auto' }, { actor: staff });
  assert.equal((await f2.comms({ team })).find((m) => m.kind === 'email').thread, 'team');
});

test('a forward of an email already filed is not filed again; what the forwarder wrote is kept as a comment', async () => {
  const folio = await make();
  const original = [
    'From: Tim Thornburg <tim@acme.org>',
    'To: Chris Lundberg <chris@engine9.ai>',
    'Cc: folio+fol-abcd@engine9.ai',
    'Subject: Donation form is slow',
    'Date: Sun, 08 Nov 2026 21:40:03 +0000',
    'Message-ID: <orig-1@acme.org>',
    '',
    'Our year-end form takes nine seconds on phones.',
    'Can you look before Monday?',
    '',
    'Tim',
  ].join('\n');
  const [first] = await folio.add({ text: original, as: 'auto' }, { actor: staff });
  const withNote = FORWARD.replace('--\nChris Lundberg', 'Sam, can you take this one?\n\n--\nChris Lundberg');
  const [again] = await folio.add({ text: withNote, as: 'auto' }, { actor: staff });
  assert.equal(again.duplicate, true);
  assert.equal(again.forward_of, first.path);
  const items = await folio.comms({ team });
  assert.equal(items.filter((m) => m.kind === 'email').length, 1, 'one email');
  const note = items.find((m) => m.kind === 'comment');
  assert.match(note.text, /^Sam, can you take this one\?/);
  assert.equal(note.author.id, 'chris@engine9.ai');
  // Forwarded with nothing added: no comment either.
  const bare = await make();
  await bare.add({ text: original, as: 'auto' }, { actor: staff });
  const [r] = await bare.add({ text: FORWARD, as: 'auto' }, { actor: staff });
  assert.equal(r.duplicate, true);
  assert.equal((await bare.comms({ team })).length, 1);
  // A different email from the same person with the same subject is filed.
  const other = await make();
  await other.add({ text: original.replace('nine seconds', 'two seconds now, thanks').replace('<orig-1@', '<orig-2@'), as: 'auto' }, { actor: staff });
  const [o] = await other.add({ text: FORWARD, as: 'auto' }, { actor: staff });
  assert.equal(o.duplicate, undefined);
  assert.equal((await other.comms({ team })).filter((m) => m.kind === 'email').length, 2);
});

test('clientComms shows a client only the client thread, and nothing kept from them', async () => {
  const folio = await make();
  const asked = await folio.receive({ channel: 'email', address: 'tim@acme.org' }, 'Any news?');
  await folio.comment('INTERNAL: upsell the CDN add-on', { actor: staff });
  await folio.post('agent', 'Ran the PageSpeed check: 41/100', { actor: { type: 'agent', id: 'claude', on_behalf_of: 'chris@engine9.ai' } });
  const sent = await folio.comment('We found it: a 4 MB image. Fixed today.', { actor: { ...staff, name: 'Chris' }, to: 'client', attachments: ['attachments/before-after.png'] });
  const oops = await folio.comment('Sorry, wrong folio', { actor: staff, to: 'client' });
  await folio.hideFromClient(oops.path, true, { actor: staff });

  const seen = await folio.clientComms({ team });
  assert.deepEqual(seen.map((m) => m.text), ['Any news?', 'We found it: a 4 MB image. Fixed today.']);
  assert.equal(seen[0].direction, 'in');
  assert.equal(seen[0].from, 'Tim Thornburg');
  assert.equal(seen[1].direction, 'out');
  assert.equal(seen[1].from, 'Chris'); // the author's name, never their address
  assert.deepEqual(seen[1].attachments, ['attachments/before-after.png']);
  const everything = JSON.stringify(seen);
  for (const secret of ['INTERNAL', 'PageSpeed', 'sam@engine9.ai', 'wrong folio', 'chris@engine9.ai']) assert.ok(!everything.includes(secret), `${secret} reached the client`);
  assert.equal(seen[0].path, asked.path);
  assert.equal(seen[1].path, sent.path);

  // The team still sees the hidden message, marked.
  const all = await folio.comms({ team });
  assert.equal(all.find((m) => m.path === oops.path).hidden_from_client, true);
  // A hidden message does not count in the timing either: the last thing sent is still the fix.
  assert.equal((await folio.clientThread({ team })).last_out, sent.message.at);

  // Showing it again.
  await folio.hideFromClient(oops.path, false, { actor: staff });
  assert.equal((await folio.clientComms({ team })).length, 3);
  await assert.rejects(folio.hideFromClient('notes/x.md', true), ValidationError);
  await assert.rejects(folio.hideFromClient('comms/2026-01-01-nothing.comment.json', true), ValidationError);
});

test('a folio with messages kept from the client still validates', async () => {
  const { validateFolio } = await import('../src/index.js');
  const folio = await make();
  const m = await folio.comment('Not for Tim', { actor: staff, to: 'client' });
  await folio.hideFromClient(m.path, true, { actor: staff });
  const r = await validateFolio(folio.fs);
  assert.deepEqual((r.errors || r.problems || []).filter((e) => /hidden/.test(JSON.stringify(e))), []);
});

test('staffName: a name for the client, never an address', async () => {
  const { staffName } = await import('../src/index.js');
  assert.equal(staffName({ type: 'user', id: 'sam.okafor@engine9.ai' }), 'Sam Okafor');
  assert.equal(staffName({ type: 'user', id: 'chris@engine9.ai', name: 'Chris Lundberg' }), 'Chris Lundberg');
  assert.equal(staffName({ type: 'user', id: 'chris@engine9.ai' }, new Map([['chris@engine9.ai', 'Chris L.']])), 'Chris L.');
  assert.equal(staffName({ type: 'agent', id: 'claude', on_behalf_of: 'pat@engine9.ai' }), 'Pat');
  assert.equal(staffName(null), null);
});

const ZENDESK_FORWARD = [
  'From: Chris Lundberg <chris@engine9.ai>',
  'To: folio+fol-abcd@engine9.ai',
  'Subject: Fwd: New reply on Chris Lundberg ticket from Tim Thornburg -- Donation form',
  'Date: Mon, 09 Nov 2026 16:00:00 +0000',
  'Message-ID: <fwd-zd@engine9.ai>',
  '',
  'Begin forwarded message:',
  '',
  'From: "Tim Thornburg (Engine9)" <support@engine9.ai>',
  'Subject: New reply on Chris Lundberg ticket from Tim Thornburg -- Donation form',
  'Date: November 8, 2026 at 4:40:03 PM EST',
  'To: Chris Lundberg <chris@engine9.ai>',
  '',
  '##- Please type your reply above this line -##',
  'The ticket < Donation form > assigned to you at engine9.zendesk.com/agent/tickets/4225 has a new reply.',
  '',
  'Ticket title: Donation form',
  'Status: Open',
  'Requester: Tim Thornburg @ tim@acme.org <mailto:tim@acme.org>',
  'Assigned to: Chris Lundberg',
  '',
  'Our year-end form takes nine seconds on phones.',
  '',
  'Ticket #\t4225',
  'Requester\tTim Thornburg ',
  'This email is a service from Engine9. Delivered by Zendesk [WY7D5M-VWP5R]Ticket-Id:4225Account-Subdomain:engine9',
].join('\n');

test('helpdeskNotice reads a Zendesk ticket notification: the ticket and who asked', () => {
  const body = ZENDESK_FORWARD.split('\n\n').slice(1).join('\n\n');
  assert.deepEqual(helpdeskNotice(body), { system: 'zendesk', ticket: '4225', url: null, requester: 'Tim Thornburg <tim@acme.org>' });
  assert.equal(helpdeskNotice(FORWARD), null);
});

test('a Zendesk notification forwarded in is the requester’s, in the client thread, not the helpdesk address’s', async () => {
  const folio = await make();
  await folio.add({ text: ZENDESK_FORWARD, as: 'auto' }, { actor: staff });
  const email = (await folio.comms({ team })).find((m) => m.kind === 'email');
  assert.equal(email.forwarded_from, 'Tim Thornburg <tim@acme.org>');
  assert.equal(email.helpdesk.ticket, '4225');
  assert.equal(email.thread, 'client');
  assert.equal(email.direction, 'in');
  assert.equal(email.forwarded, true);
});
