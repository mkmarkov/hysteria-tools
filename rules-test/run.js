'use strict';
// Runs the cases of ../rules-tests.md against the Firestore emulator. No npm packages: Node's built-in fetch only.
// Run from this folder:
//   firebase emulators:exec --only firestore --project demo-hysteria "node run.js"
// Everything here is made up (project id, keys, uids, names). It talks only to the local emulator.

const PROJECT = 'demo-hysteria';
const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const BASE = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const CLEAR = `http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`;

// ---- Firestore REST value encoding
class Dbl { constructor(n) { this.n = n; } }          // a double (JS can't tell 60 from 60.0)
function enc(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Dbl) return { doubleValue: v.n };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: encFields(v) } };
}
function encFields(o) {
  const f = {};
  for (const k of Object.keys(o)) if (o[k] !== undefined) f[k] = enc(o[k]);
  return f;
}

// ---- who is calling: an unsigned token, as the emulator accepts (the official testing library does the same)
function b64(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function token(uid) {
  const iat = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({
    iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, sub: uid, user_id: uid, iat, exp: iat + 3600,
    firebase: { sign_in_provider: 'anonymous', identities: {} } }) + '.';
}
const UIDS = { off1: 'uid-officer-1', off2: 'uid-officer-2', revoked: 'uid-revoked', other: 'uid-other' };
function headers(who) {
  const h = { 'content-type': 'application/json' };
  if (who === 'admin') h.authorization = 'Bearer owner';
  else if (who !== 'anon') h.authorization = 'Bearer ' + token(UIDS[who]);
  return h;
}

async function call(who, method, path, body) {
  const res = await fetch(BASE + path, { method, headers: headers(who), body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, text };
}
async function admin(method, path, data) {
  const r = await call('admin', method, path, data ? { fields: encFields(data) } : undefined);
  if (r.status !== 200) throw new Error('seed failed ' + path + ' ' + r.status + ' ' + r.text);
}

// ---- seed: two officers (two different keys), one session whose key was revoked, one user with no session
const KEY1 = 'demo-officer-key-one-0123456789';
const KEY2 = 'demo-officer-key-two-0123456789';
const KEY_REVOKED = 'demo-revoked-key-0123456789';
async function reset(pre) {
  const r = await fetch(CLEAR, { method: 'DELETE' });
  if (!r.ok) throw new Error('clear failed ' + r.status);
  await admin('PATCH', '/officerKeys/' + KEY1, { label: 'Officer One' });
  await admin('PATCH', '/officerKeys/' + KEY2, { label: 'Officer Two' });
  await admin('PATCH', '/officerSessions/' + UIDS.off1, { key: KEY1, at: 1 });
  await admin('PATCH', '/officerSessions/' + UIDS.off2, { key: KEY2, at: 1 });
  await admin('PATCH', '/officerSessions/' + UIDS.revoked, { key: KEY_REVOKED, at: 1 });   // no officerKeys/KEY_REVOKED
  for (const [coll, id, data] of pre || []) await admin('PATCH', '/' + coll + '/' + id, data);
}

// ---- document builders
const now = Math.floor(Date.now() / 1000);
const EV = '123456789012345678';
function without(o, ...ks) { const c = { ...o }; for (const k of ks) delete c[k]; return c; }

const clicked = now - 100;
function signup(over, idOverride) {
  const d = { type: 'signup', eventId: EV, character: 'Aldor', class: 'PRIEST', spec: 'Holy', action: 'signup',
    clickedAt: clicked, status: 'new', createdAt: now, uid: UIDS.off1, ...over };
  return { id: idOverride || `signup_${d.eventId}_aldor_${d.clickedAt}`, data: d };
}
function armory(over) {
  return { name: 'Aldor', class: 'PRIEST', level: 60, race: 'Human', ilvl: 55, items: { 1: 'item:1234:0', 5: 'item:77' },
    profs: [{ id: 164, rank: 300, max: 300 }], reportedAt: now, confirmedAt: now, storedAt: now, source: 'self',
    addonVersion: '1.2.3', uploadedAt: now, uploaderUid: UIDS.off1, ...over };
}
function loot(over) {
  return { recordId: 'Aldor-1790000000-1', rev: 1, t: now - 50, sid: 's1', group: 'Prime', gid: 'g1', instance: 'Molten Core',
    boss: 'Lucifron', item: 'item:1234:0', itemID: 1234, winner: 'Aldor', response: 'Need', rcode: 1, reason: '',
    owner: 'Bori', method: 'ML', given: 0, void: false, replaced: ['item:55'], uploadedAt: now, uploaderUid: UIDS.off1,
    ...over };
}
const LID = 'loot_aldor_1790000000_1';

// ---- cases: [label, who, op, collection, id, data, expect, pre]
const cases = [];
function T(label, who, op, coll, id, data, expect, pre) { cases.push({ label, who, op, coll, id, data, expect, pre }); }
const A = 'allow', D = 'deny', R = 'refused';   // refused = the REST layer says no (400 or 409) before the rules run

// requests: sign-up
{
  const ok = signup();
  T('sign-up valid', 'off1', 'create', 'requests', ok.id, ok.data, A);
  T('sign-up valid, second officer', 'off2', 'create', 'requests', signup({ uid: UIDS.off2 }).id, signup({ uid: UIDS.off2 }).data, A);
  T('sign-up duplicate id (second create, REST documentId)', 'off2', 'create', 'requests', ok.id, signup({ uid: UIDS.off2 }).data, R,
    [['requests', ok.id, ok.data]]);
  T('sign-up duplicate id (create with exists=false)', 'off2', 'createx', 'requests', ok.id, signup({ uid: UIDS.off2 }).data, R,
    [['requests', ok.id, ok.data]]);
  T('sign-up duplicate id (plain upsert over it)', 'off2', 'upsert', 'requests', ok.id, signup({ uid: UIDS.off2 }).data, D,
    [['requests', ok.id, ok.data]]);
  T('sign-up upsert of a new id', 'off2', 'upsert', 'requests', ok.id, signup({ uid: UIDS.off2 }).data, A);
  for (const a of ['tentative', 'absence']) {
    const s = signup({ action: a });
    T('sign-up action ' + a, 'off1', 'create', 'requests', s.id, s.data, A);
  }
  for (const a of ['absent', 'maybe', 'Signup']) {
    const s = signup({ action: a });
    T('sign-up action ' + a, 'off1', 'create', 'requests', s.id, s.data, D);
  }
  const el = signup({ character: 'Élodie Marie' }, `signup_${EV}_c389lodie_marie_${clicked}`);
  T('sign-up accented name with a space', 'off1', 'create', 'requests', el.id, el.data, A);
  for (const [n, nm] of [['slash', 'Bad/Name'], ['dash', 'Bad-Name'], ['pipe', 'Bad|Name'], ['leading space', ' Lead'],
    ['trailing space', 'Trail '], ['double space', 'Two  Spaces'], ['newline', 'Line\nBreak'], ['U+202E', 'Ab‮cd'],
    ['U+0085', 'Ab\u0085cd'], ['zero-width space', 'Ab​cd'], ['one character', 'A'], ['49 characters', 'a'.repeat(49)]]) {
    const s = signup({ character: nm });
    T('sign-up name: ' + n, 'off1', 'create', 'requests', s.id, s.data, D);
  }
  {
    const big = signup({ eventId: '9'.repeat(20), character: 'A'.repeat(48), spec: 'S'.repeat(20) });
    const bid = `signup_${'9'.repeat(20)}_${'a'.repeat(48)}_${clicked}`;
    T('sign-up maximal (20-digit event id, 48-character name, 20-character spec)', 'off1', 'create', 'requests', bid, big.data, A);
    const hex = signup({ character: 'Aé'.repeat(24) });
    T('sign-up 48-character accented name (hex id of 110 characters)', 'off1', 'create', 'requests',
      `signup_${EV}_a${'c3a9'.repeat(24)}_${clicked}`, hex.data, A);
  }
  for (const sp of ['-', 'Holy', 'Fire Mage']) {
    const s = signup({ spec: sp });
    T('sign-up spec ' + sp, 'off1', 'create', 'requests', s.id, s.data, A);
  }
  for (const sp of ['-x', 'Holy-', 'x'.repeat(21), '', 'Ho/ly']) {
    const s = signup({ spec: sp });
    T('sign-up spec "' + sp + '"', 'off1', 'create', 'requests', s.id, s.data, D);
  }
  const g = signup();
  for (const [n, id] of [['slash', `signup_${EV}_al/dor_${clicked}`], ['upper case', `signup_${EV}_Aldor_${clicked}`],
    ['accent', `signup_${EV}_aldör_${clicked}`], ['longer than 160', `signup_${EV}_${'a'.repeat(150)}_${clicked}`],
    ['not a sign-up id', 'random-id'], ['another event id', `signup_999999999999999999_aldor_${clicked}`],
    ['another clickedAt', `signup_${EV}_aldor_${clicked - 1}`]]) {
    T('sign-up id: ' + n, 'off1', 'create', 'requests', id, g.data, n === 'slash' ? R : D);
  }
  for (const [n, o] of [['eventId 14 digits', { eventId: '12345678901234' }], ['eventId 21 digits', { eventId: '1'.repeat(21) }],
    ['eventId letters', { eventId: '12345678901234567a' }], ['eventId a number', { eventId: 123456789012345678 }],
    ['clickedAt a double', { clickedAt: new Dbl(clicked) }], ['clickedAt a string', { clickedAt: String(clicked) }],
    ['clickedAt 1000', { clickedAt: 1000 }], ['clickedAt 2 days ahead', { clickedAt: now + 172800 }],
    ['clickedAt 4 days old', { clickedAt: now - 345600 }], ['status done', { status: 'done' }],
    ['uid of another user', { uid: UIDS.off2 }], ['class DEATHKNIGHT', { class: 'DEATHKNIGHT' }],
    ['createdAt a string', { createdAt: 'now' }], ['extra key gid', { gid: 'g1' }], ['extra key by', { by: 'Aldor' }]]) {
    const s = signup(o);
    const id = ('eventId' in o || 'clickedAt' in o) ? undefined : s.id;
    // keep the id in step with the document where the id is not what is being tested
    const own = ('eventId' in o && typeof o.eventId === 'string') ? `signup_${o.eventId}_aldor_${clicked}`
      : ('clickedAt' in o && typeof o.clickedAt === 'number') ? `signup_${EV}_aldor_${o.clickedAt}`
      : ('clickedAt' in o) ? `signup_${EV}_aldor_${clicked}` : s.id;
    T('sign-up: ' + n, 'off1', 'create', 'requests', id === undefined ? own : id, s.data, D);
  }
  for (const k of ['type', 'eventId', 'character', 'class', 'spec', 'action', 'clickedAt', 'status', 'createdAt', 'uid']) {
    T('sign-up missing ' + k, 'off1', 'create', 'requests', ok.id, without(ok.data, k), D);
  }
  T('sign-up by a user without a session', 'other', 'create', 'requests', ok.id, ok.data, D);
  T('sign-up by a revoked key', 'revoked', 'create', 'requests', ok.id, signup({ uid: UIDS.revoked }).data, D);
  T('sign-up by someone not signed in', 'anon', 'create', 'requests', ok.id, ok.data, D);
  T('sign-up spoofing another officer uid', 'off2', 'create', 'requests', ok.id, ok.data, D);
  T('request get by officer', 'off1', 'get', 'requests', ok.id, null, A, [['requests', ok.id, ok.data]]);
  T('request get by other user', 'other', 'get', 'requests', ok.id, null, D, [['requests', ok.id, ok.data]]);
  T('request get by anonymous', 'anon', 'get', 'requests', ok.id, null, D, [['requests', ok.id, ok.data]]);
  T('request get by revoked key', 'revoked', 'get', 'requests', ok.id, null, D, [['requests', ok.id, ok.data]]);
  T('request list by officer', 'off1', 'list', 'requests', '', null, D, [['requests', ok.id, ok.data]]);
  T('request list by other user', 'other', 'list', 'requests', '', null, D, [['requests', ok.id, ok.data]]);
  T('request list by anonymous', 'anon', 'list', 'requests', '', null, D, [['requests', ok.id, ok.data]]);
  T('request update by officer', 'off1', 'update', 'requests', ok.id, { ...ok.data, spec: 'Shadow' }, D, [['requests', ok.id, ok.data]]);
  T('request delete by officer', 'off1', 'delete', 'requests', ok.id, null, D, [['requests', ok.id, ok.data]]);

  // the owner's existing request types still work
  const ce = { type: 'create_event', gid: 'g1', date: '2026-12-10', status: 'new', createdAt: now, uid: UIDS.off1 };
  T('existing create_event', 'off1', 'create', 'requests', 'r1', ce, A);
  T('existing delete_event', 'off1', 'create', 'requests', 'r2', { ...ce, type: 'delete_event' }, A);
  T('existing signup_status', 'off1', 'create', 'requests', 'r3', { ...ce, type: 'signup_status' }, A);
  T('existing send_reminder', 'off1', 'create', 'requests', 'r4',
    { ...ce, type: 'send_reminder', to: ['Aldor'], text: 'Please sign up', mode: 'dm' }, A);
  T('existing upload_image', 'off1', 'create', 'requests', 'r5',
    { type: 'upload_image', gid: 'g1', data: 'AAAA', status: 'new', createdAt: now, uid: UIDS.off1 }, A);
  T('create_event by a revoked key', 'revoked', 'create', 'requests', 'r6', { ...ce, uid: UIDS.revoked }, D);
  T('create_event with sign-up keys mixed in', 'off1', 'create', 'requests', 'r7', { ...ce, eventId: EV }, D);
}

// armory
{
  const a = armory();
  const pre = [['armory', 'aldor', a]];
  T('armory read by anyone', 'anon', 'get', 'armory', 'aldor', null, A, pre);
  T('armory list by anyone', 'anon', 'list', 'armory', '', null, A, pre);
  T('armory create by officer', 'off1', 'create', 'armory', 'aldor', a, A);
  T('armory update with an older reportedAt', 'off1', 'update', 'armory', 'aldor', armory({ reportedAt: now - 10 }), D, pre);
  T('armory update with an equal reportedAt', 'off1', 'update', 'armory', 'aldor', armory({ ilvl: 70 }), A, pre);
  T('armory update with a newer reportedAt', 'off1', 'update', 'armory', 'aldor', armory({ reportedAt: now + 10 }), A, pre);
  T('armory upsert over a newer report (older reportedAt)', 'off1', 'upsert', 'armory', 'aldor', armory({ reportedAt: now - 10 }), D, pre);
  T('armory update by another officer', 'off2', 'update', 'armory', 'aldor', armory({ ilvl: 60, uploaderUid: UIDS.off2 }), A, pre);
  T('armory empty class', 'off1', 'create', 'armory', 'aldor', armory({ class: '' }), A);
  T('armory name with a space', 'off1', 'create', 'armory', 'mary_ann', armory({ name: 'Mary Ann' }), A);
  T('armory accented name (hex id)', 'off1', 'create', 'armory', 'c389lodie_marie', armory({ name: 'Élodie Marie' }), A);
  T('armory name does not match the id', 'off1', 'create', 'armory', 'bori', a, D);
  T('armory name with a space, wrong id', 'off1', 'create', 'armory', 'maryann', armory({ name: 'Mary Ann' }), D);
  for (const id of ['Aldor', 'a', 'al/dor', 'aldor-x', 'x'.repeat(73)]) {
    T('armory bad id ' + id, 'off1', 'create', 'armory', id, a, id.includes('/') ? R : D);
  }
  for (const [n, o] of [['slot 4', { items: { 4: 'item:1' } }], ['slot 19', { items: { 19: 'item:1' } }],
    ['item not an item string', { items: { 1: 'banana' } }], ['item a number', { items: { 1: 5 } }],
    ['item 201 characters', { items: { 1: 'item:' + '1'.repeat(197) } }], ['items a string', { items: 'x' }],
    ['items a list', { items: ['item:1'] }], ['profs 7 entries', { profs: Array(7).fill({ id: 164, rank: 1, max: 1 }) }],
    ['profs entry a string', { profs: ['x'.repeat(5000)] }], ['profs entry with extra key', { profs: [{ id: 1, rank: 1, max: 1, x: 1 }] }],
    ['profs entry rank a string', { profs: [{ id: 1, rank: 'a', max: 1 }] }],
    ['profs entry rank a double', { profs: [{ id: 1, rank: new Dbl(1.5), max: 1 }] }],
    ['profs a map', { profs: { a: 1 } }], ['level 101', { level: 101 }], ['level a double', { level: new Dbl(60.5) }],
    ['level -1', { level: -1 }], ['ilvl 1001', { ilvl: 1001 }], ['race 21 characters', { race: 'r'.repeat(21) }],
    ['class DEATHKNIGHT', { class: 'DEATHKNIGHT' }], ['source other', { source: 'other' }],
    ['uploaderUid of another user', { uploaderUid: UIDS.off2 }], ['time out of range', { reportedAt: 5 }],
    ['addonVersion 13 characters', { addonVersion: '1'.repeat(13) }], ['name with U+202E', { name: 'Ab‮cd' }],
    ['extra key notes', { notes: 'x' }]]) {
    T('armory: ' + n, 'off1', 'create', 'armory', 'aldor', armory(o), D);
  }
  for (const k of Object.keys(a)) T('armory missing ' + k, 'off1', 'create', 'armory', 'aldor', without(a, k), D);
  T('armory create by other user', 'other', 'create', 'armory', 'aldor', armory({ uploaderUid: UIDS.other }), D);
  T('armory create by revoked key', 'revoked', 'create', 'armory', 'aldor', armory({ uploaderUid: UIDS.revoked }), D);
  T('armory create by anonymous', 'anon', 'create', 'armory', 'aldor', a, D);
  // the largest document the helper can send: all 17 slots at the longest item, 6 professions, every text at its limit.
  // (Rules stop after 1000 expressions; this once failed with "maximum of 1000 expressions to evaluate has been reached".)
  {
    const longItem = 'item:' + '1'.repeat(12) + ':1'.repeat(90);
    const slots = {}; for (const k of [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]) slots[k] = longItem;
    const profs = Array.from({ length: 6 }, (_, i) => ({ id: 100000 - i, rank: 1000, max: 1000 }));
    const big = armory({ name: 'a'.repeat(48), level: 100, race: 'r'.repeat(20), ilvl: 1000, items: slots, profs,
      reportedAt: 4000000000, confirmedAt: 4000000000, storedAt: 4000000000, uploadedAt: 4000000000, addonVersion: '1'.repeat(12) });
    T('armory maximal document (17 slots, 6 professions, all texts at the limit)', 'off1', 'create', 'armory', 'a'.repeat(48), big, A);
    T('armory maximal document, update over an older one', 'off1', 'update', 'armory', 'a'.repeat(48), big, A,
      [['armory', 'a'.repeat(48), armory({ name: 'a'.repeat(48) })]]);
    const shortSlots = {}; for (const k of Object.keys(slots)) shortSlots[k] = 'item:1';
    T('armory 17 short slots with 6 professions', 'off1', 'create', 'armory', 'aldor', armory({ items: shortSlots, profs }), A);
    T('armory empty items and empty profs', 'off1', 'create', 'armory', 'aldor', armory({ items: {}, profs: [] }), A);
    T('armory one item of 186 characters', 'off1', 'create', 'armory', 'aldor', armory({ items: { 1: 'item:1' + ':1'.repeat(90) } }), A);
    T('armory 18 slots', 'off1', 'create', 'armory', 'aldor', armory({ items: { ...slots, 4: 'item:1' } }), D);
    T('armory one slot with a bad item among 17 good ones', 'off1', 'create', 'armory', 'aldor',
      armory({ items: { ...shortSlots, 18: 'item:1|item:2' } }), D);
    T('armory one slot with a number among good ones', 'off1', 'create', 'armory', 'aldor', armory({ items: { ...shortSlots, 18: 7 } }), D);
    T('armory one slot with an empty string', 'off1', 'create', 'armory', 'aldor', armory({ items: { ...shortSlots, 18: '' } }), D);
    T('armory 6 professions, the last one with a double rank', 'off1', 'create', 'armory', 'aldor',
      armory({ profs: [...profs.slice(0, 5), { id: 1, rank: new Dbl(1.5), max: 1 }] }), D);
    for (const [n, pr] of [['all strings', { id: 'a', rank: 'b', max: 'c' }], ['an id string', { id: '1', rank: 1, max: 1 }],
      ['a null rank', { id: 1, rank: null, max: 1 }], ['a bool id', { id: true, rank: 1, max: 1 }],
      ['two doubles that add up to an int', { id: new Dbl(0.5), rank: new Dbl(0.5), max: 1 }],
      ['an unknown key instead of max', { id: 1, rank: 1, x: 1 }]]) {
      T('armory profession with ' + n, 'off1', 'create', 'armory', 'aldor', armory({ profs: [pr] }), D);
    }
    T('armory profession with a missing key', 'off1', 'create', 'armory', 'aldor', armory({ profs: [{ id: 1, rank: 1 }] }), D);
  }
  T('armory delete by officer', 'off1', 'delete', 'armory', 'aldor', null, A, pre);
  T('armory delete by other user', 'other', 'delete', 'armory', 'aldor', null, D, pre);
  T('armory delete by anonymous', 'anon', 'delete', 'armory', 'aldor', null, D, pre);
  T('armory delete by revoked key', 'revoked', 'delete', 'armory', 'aldor', null, D, pre);
}

// loot
{
  const l = loot();
  const pre = [['loot', LID, l]];
  T('loot read by anyone', 'anon', 'get', 'loot', LID, null, A, pre);
  T('loot list by anyone', 'anon', 'list', 'loot', '', null, A, pre);
  T('loot create', 'off1', 'create', 'loot', LID, l, A);
  T('loot create with only the required fields', 'off1', 'create', 'loot', LID,
    { recordId: l.recordId, rev: 1, t: l.t, winner: 'Aldor', owner: 'Bori', uploadedAt: now, uploaderUid: UIDS.off1 }, A);
  T('loot update rev 2 (stored 1)', 'off2', 'update', 'loot', LID, loot({ rev: 2, void: true, uploaderUid: UIDS.off2 }), A, pre);
  T('loot update rev 11 (stored 1)', 'off1', 'update', 'loot', LID, loot({ rev: 11 }), A, pre);
  T('loot update rev 12 (stored 1)', 'off1', 'update', 'loot', LID, loot({ rev: 12 }), A, pre);
  T('loot update 15 -> 16', 'off1', 'update', 'loot', LID, loot({ rev: 16 }), A, [['loot', LID, loot({ rev: 15 })]]);
  T('loot update 16 -> 16', 'off1', 'update', 'loot', LID, loot({ rev: 16 }), D, [['loot', LID, loot({ rev: 16 })]]);
  T('loot update 16 -> 900', 'off1', 'update', 'loot', LID, loot({ rev: 900 }), A, [['loot', LID, loot({ rev: 16 })]]);
  T('loot update same rev, changed content', 'off1', 'update', 'loot', LID, loot({ winner: 'Bori' }), D, pre);
  T('loot update lower rev', 'off1', 'update', 'loot', LID, loot({ rev: 1 }), D, [['loot', LID, loot({ rev: 5 })]]);
  T('loot update rev 1000 (stored 995)', 'off1', 'update', 'loot', LID, loot({ rev: 1000 }), A, [['loot', LID, loot({ rev: 995 })]]);
  T('loot update rev 1001 (stored 995)', 'off1', 'update', 'loot', LID, loot({ rev: 1001 }), D, [['loot', LID, loot({ rev: 995 })]]);
  T('loot update same owner, higher rev', 'off1', 'update', 'loot', LID, loot({ rev: 3, owner: 'Bori' }), A, pre);
  T('loot update changing the owner', 'off1', 'update', 'loot', LID, loot({ rev: 3, owner: 'Cora' }), D, pre);
  T('loot update with another recordId', 'off1', 'update', 'loot', LID, loot({ rev: 2, recordId: 'Bori-1790000000-1' }), D, pre);
  T('loot created twice (second create, REST documentId)', 'off1', 'create', 'loot', LID, l, R, pre);
  T('loot created twice (create with exists=false, same rev)', 'off1', 'createx', 'loot', LID, l, R, pre);
  T('loot upsert over it with a higher rev', 'off1', 'upsert', 'loot', LID, loot({ rev: 2 }), A, pre);
  T('loot create rev 15', 'off1', 'create', 'loot', LID, loot({ rev: 15 }), A);
  T('loot create rev 1000', 'off1', 'create', 'loot', LID, loot({ rev: 1000 }), A);
  T('loot create rev 1001', 'off1', 'create', 'loot', LID, loot({ rev: 1001 }), D);
  T('loot create rev 0', 'off1', 'create', 'loot', LID, loot({ rev: 0 }), D);
  // item name and quality (optional)
  T('loot create with name and q', 'off1', 'create', 'loot', LID, loot({ name: 'Band of Testing', q: 4 }), A);
  T('loot create without name and q', 'off1', 'create', 'loot', LID, loot(), A);
  T('loot create with a 100-character name, q 0', 'off1', 'create', 'loot', LID, loot({ name: 'a'.repeat(100), q: 0 }), A);
  T('loot create with q 7', 'off1', 'create', 'loot', LID, loot({ q: 7 }), A);
  T('loot create with a name of non-ASCII letters', 'off1', 'create', 'loot', LID, loot({ name: 'Bague de Lumière' }), A);
  T('loot create with a 101-character name', 'off1', 'create', 'loot', LID, loot({ name: 'a'.repeat(101) }), D);
  T('loot create with a control character in the name', 'off1', 'create', 'loot', LID, loot({ name: 'Bad\u0001name' }), D);
  T('loot create with a newline in the name', 'off1', 'create', 'loot', LID, loot({ name: 'Bad\nname' }), D);
  T('loot create with a | in the name', 'off1', 'create', 'loot', LID, loot({ name: '|cffff0000Red|r' }), D);
  T('loot create with U+0085 in the name', 'off1', 'create', 'loot', LID, loot({ name: 'Ab\u0085cd' }), D);
  T('loot create with q 8', 'off1', 'create', 'loot', LID, loot({ q: 8 }), D);
  T('loot create with q -1', 'off1', 'create', 'loot', LID, loot({ q: -1 }), D);
  T('loot create with q a string', 'off1', 'create', 'loot', LID, loot({ q: '3' }), D);
  T('loot create with q a double', 'off1', 'create', 'loot', LID, loot({ q: new Dbl(3.5) }), D);
  T('loot create with name a number', 'off1', 'create', 'loot', LID, loot({ name: 5 }), D);
  T('loot create with name a list', 'off1', 'create', 'loot', LID, loot({ name: ['x'] }), D);
  T('loot create rev a double', 'off1', 'create', 'loot', LID, loot({ rev: new Dbl(1.5) }), D);
  for (const id of ['Loot_x', 'other_x', 'loot_a/b', 'loot-x']) T('loot bad id ' + id, 'off1', 'create', 'loot', id, l, id.includes('/') ? R : D);
  for (const [n, o] of [['winner with a slash', { winner: 'Bad/Name' }], ['owner with U+0085', { owner: 'Ab\u0085cd' }],
    ['boss 61 characters', { boss: 'b'.repeat(61) }], ['response 17 characters', { response: 'r'.repeat(17) }],
    ['method auto', { method: 'auto' }], ['rcode 6', { rcode: 6 }], ['replaced 3 entries', { replaced: ['item:1', 'item:2', 'item:3'] }],
    ['replaced huge string element', { replaced: ['x'.repeat(5000)] }], ['replaced number element', { replaced: [5] }],
    ['replaced a string', { replaced: 'item:1' }], ['void a string', { void: 'yes' }], ['itemID a double', { itemID: new Dbl(1.5) }],
    ['item not an item', { item: 'banana' }], ['uploaderUid of another user', { uploaderUid: UIDS.off2 }],
    ['extra key votes', { votes: [] }], ['extra key notes', { notes: 'x' }], ['t out of range', { t: 5 }],
    ['recordId 121 characters', { recordId: 'r'.repeat(121) }]]) {
    T('loot: ' + n, 'off1', 'create', 'loot', LID, loot(o), D);
  }
  {
    const full = loot({ recordId: 'r'.repeat(120), rev: 1000, sid: 's'.repeat(80), group: 'g'.repeat(24), gid: 'g'.repeat(20),
      instance: 'i'.repeat(60), boss: 'b'.repeat(60), item: 'item:' + '1'.repeat(12) + ':1'.repeat(90), itemID: 9999999,
      winner: 'w'.repeat(48), response: 'r'.repeat(16), rcode: 5, reason: 'x'.repeat(40), owner: 'o'.repeat(48), method: 'manual',
      given: 4000000000, void: true, replaced: ['item:' + '1'.repeat(194), 'item:' + '1'.repeat(194)], name: 'n'.repeat(100), q: 7,
      t: 4000000000, uploadedAt: 4000000000 });
    const BID = 'loot_' + 'a'.repeat(195);
    T('loot maximal record (every field at its limit, 200-character id)', 'off1', 'create', 'loot', BID, full, A);
    T('loot maximal record, update', 'off1', 'update', 'loot', BID, full, A,
      [['loot', BID, { ...full, rev: 999 }]]);
  }
  // wgid: the winner's group on the site
  for (const [n, v] of [['g2', 'g2'], ['empty', ''], ['g123456', 'g123456']]) T('loot wgid ok: ' + n, 'off1', 'create', 'loot', LID, loot({ wgid: v }), A);
  T('loot wgid absent', 'off1', 'create', 'loot', LID, l, A);
  T('loot wgid update from absent to g2 with a higher rev', 'off1', 'update', 'loot', LID, loot({ rev: 2, wgid: 'g2' }), A, pre);
  for (const [n, v] of [['x', 'x'], ['G2', 'G2'], ['g', 'g'], ['g1234567', 'g1234567'], ['nogroup', 'nogroup'], ['with a space', 'g2 '],
    ['a number', 2], ['null', null], ['a list', ['g2']], ['a bool', true], ['g2 and a newline', 'g2\n']]) {
    T('loot wgid ' + n, 'off1', 'create', 'loot', LID, loot({ wgid: v }), D);
  }
  T('loot wgid by a non-officer', 'other', 'create', 'loot', LID, loot({ wgid: 'g2', uploaderUid: UIDS.other }), D);
  T('loot delete by officer', 'off1', 'delete', 'loot', LID, null, D, pre);
  T('loot create by other user', 'other', 'create', 'loot', LID, loot({ uploaderUid: UIDS.other }), D);
  T('loot create by revoked key', 'revoked', 'create', 'loot', LID, loot({ uploaderUid: UIDS.revoked }), D);
  T('loot create by anonymous', 'anon', 'create', 'loot', LID, l, D);
  T('loot update by other user', 'other', 'update', 'loot', LID, loot({ rev: 2 }), D, pre);
}

// lootLog
{
  const LL = 'll_0123456789abcdef0123456789abcdef';
  const ll = (o) => ({ t: now - 30, sid: 'session-1', k: 'award', by: 'Aldor', to: 'Bori', i: 3, item: 1234, a: 'Lucifron', b: 'Need/Greed - x',
    n: 2, group: 'Prime', via: 'Cora', uploaderUid: UIDS.off1, uploadedAt: now, ...o });
  const pre = [['lootLog', LL, ll()]];
  T('lootLog create by officer', 'off1', 'create', 'lootLog', LL, ll(), A);
  T('lootLog create by officer 2', 'off2', 'create', 'lootLog', LL, ll({ uploaderUid: UIDS.off2 }), A);
  T('lootLog create with only the required fields', 'off1', 'create', 'lootLog', LL,
    { t: now - 30, sid: 's', k: 'session_start', by: 'Aldor', uploaderUid: UIDS.off1, uploadedAt: now }, A);
  T('lootLog duplicate create (REST documentId)', 'off2', 'create', 'lootLog', LL, ll({ uploaderUid: UIDS.off2 }), R, pre);
  T('lootLog upsert over an existing entry', 'off1', 'upsert', 'lootLog', LL, ll({ n: 3 }), D, pre);
  T('lootLog get by officer', 'off1', 'get', 'lootLog', LL, null, A, pre);
  T('lootLog list by officer', 'off1', 'list', 'lootLog', '', null, A, pre);
  for (const w of ['other', 'revoked', 'anon']) {
    T('lootLog get by ' + w, w, 'get', 'lootLog', LL, null, D, pre);
    T('lootLog list by ' + w, w, 'list', 'lootLog', '', null, D, pre);
    T('lootLog create by ' + w, w, 'create', 'lootLog', LL, ll({ uploaderUid: UIDS[w] }), D);
  }
  T('lootLog update by officer', 'off1', 'update', 'lootLog', LL, ll({ n: 3 }), D, pre);
  T('lootLog delete by officer', 'off1', 'delete', 'lootLog', LL, null, D, pre);
  for (const id of ['ll_0123', 'LL_0123456789abcdef0123456789abcdef', 'll_0123456789ABCDEF0123456789abcdef',
    'll_0123456789abcdef0123456789abcdef0', 'xx_0123456789abcdef0123456789abcdef', 'logentry']) {
    T('lootLog bad id ' + id, 'off1', 'create', 'lootLog', id, ll(), D);
  }
  for (const [n, o] of [['t 1699999999', { t: 1699999999 }], ['t in the far future', { t: now + 5 * 86400 }],
    ['t a double', { t: new Dbl(now - 5) }], ['t a string', { t: String(now) }],
    ['sid empty', { sid: '' }], ['sid 81 characters', { sid: 's'.repeat(81) }], ['sid a number', { sid: 5 }],
    ['k empty', { k: '' }], ['k upper case', { k: 'Award' }], ['k 25 characters', { k: 'a'.repeat(25) }], ['k with a digit', { k: 'a1' }],
    ['by with a slash', { by: 'Bad/Name' }], ['by with U+202E', { by: 'Ab‮cd' }], ['by one character', { by: 'A' }],
    ['to with a dash', { to: 'Bad-Name' }], ['via with U+0085', { via: 'Ab\u0085cd' }],
    ['i 0', { i: 0 }], ['i 101', { i: 101 }], ['i a double', { i: new Dbl(1.5) }],
    ['item 0', { item: 0 }], ['item 10000000', { item: 10000000 }], ['item a string', { item: 'item:1' }],
    ['a 61 characters', { a: 'a'.repeat(61) }], ['a with a pipe', { a: 'x|y' }], ['a with a newline', { a: 'x\ny' }],
    ['a with U+200B', { a: 'x​y' }], ['b 61 characters', { b: 'b'.repeat(61) }], ['b a number', { b: 5 }],
    ['n 1000001', { n: 1000001 }], ['group 25 characters', { group: 'g'.repeat(25) }],
    ['group with a pipe', { group: 'a|b' }], ['uploaderUid of another user', { uploaderUid: UIDS.off2 }],
    ['uploadedAt 25 hours old', { uploadedAt: now - 90000 }], ['uploadedAt 61 minutes ahead', { uploadedAt: now + 3660 }],
    ['uploadedAt a string', { uploadedAt: 'now' }], ['unknown extra field', { extra: 1 }], ['extra field notes', { notes: 'x' }]]) {
    T('lootLog: ' + n, 'off1', 'create', 'lootLog', LL, ll(o), D);
  }
  for (const [n, o] of [['a 60 characters', { a: 'a'.repeat(60) }], ['a with a slash and a dash', { a: 'a/b-c' }],
    ['a empty', { a: '' }], ['t 1700000000', { t: 1700000000 }], ['t a day ahead', { t: now + 80000 }], ['i 100', { i: 100 }],
    ['item 9999999', { item: 9999999 }], ['n 0', { n: 0 }], ['n 1000000', { n: 1000000 }],
    ['uploadedAt 23 hours old', { uploadedAt: now - 82800 }], ['uploadedAt 59 minutes ahead', { uploadedAt: now + 3540 }], ['group 24 characters', { group: 'g'.repeat(24) }],
    ['sid 80 characters', { sid: 's'.repeat(80) }], ['k 24 characters', { k: 'a_'.repeat(12) }], ['by accented with a space', { by: 'Élodie Marie' }]]) {
    T('lootLog ok: ' + n, 'off1', 'create', 'lootLog', LL, ll(o), A);
  }
  // autoaward, histvoid, rules: the rules have no kind list (k is any 1..24 of a-z and _), so these are format checks
  for (const [k, o] of [['autoaward', { b: 'Disenchant' }], ['histvoid', { b: 'Mistake' }], ['histvoid', { b: undefined }],
    ['rules', { b: 'autoaward, council', sid: '-', to: undefined, i: undefined, item: undefined }]]) {
    const e = ll({ k, ...o }); for (const f of Object.keys(e)) if (e[f] === undefined) delete e[f];
    T('lootLog kind ' + k + ' allowed' + (o.b === undefined ? ' without b' : ''), 'off1', 'create', 'lootLog', LL, e, A);
    T('lootLog kind ' + k + ' with an unknown extra field', 'off1', 'create', 'lootLog', LL, { ...e, extra: 1 }, D);
  }
  T('lootLog unknown kind with upper case', 'off1', 'create', 'lootLog', LL, ll({ k: 'Autoaward' }), D);
  T('lootLog kind rules with b of 61 characters', 'off1', 'create', 'lootLog', LL, ll({ k: 'rules', sid: '-', b: 'b'.repeat(61) }), D);
  T('lootLog maximal entry (every field at its limit)', 'off1', 'create', 'lootLog', LL,
    ll({ sid: 's'.repeat(80), k: 'a_'.repeat(12), by: 'b'.repeat(48), to: 't'.repeat(48), via: 'v'.repeat(48), i: 100, item: 9999999,
      a: 'a'.repeat(60), b: 'b'.repeat(60), n: 1000000, group: 'g'.repeat(24) }), A);
  for (const k of ['t', 'sid', 'k', 'by', 'uploaderUid', 'uploadedAt']) T('lootLog missing ' + k, 'off1', 'create', 'lootLog', LL, without(ll(), k), D);
}

// consumes
{
  const DAY = new Date(now * 1000).toISOString().slice(0, 10);
  const D8 = DAY.replace(/-/g, '');
  const CID = 'aldor_' + D8;
  const cons = (over) => ({ name: 'Aldor', date: DAY, zone: 'Molten Core', pulls: 12,
    buffs: { 'Elixir of the Mongoose': 12, 'Well Fed': 10 }, weapon: { 'Dense Sharpening Stone': 8 },
    used: { 'Healing Potion': 3, 'Iron Grenade': 2 }, firstAt: now - 7200, lastAt: now - 60, uploadedAt: now,
    uploaderUid: UIDS.off1, rev: 1, ...over });
  // n distinct labels of exactly len characters (letters, digits, a space and an apostrophe), every count = val
  const labels = (n, len, val) => {
    const m = {};
    for (let i = 0; i < n; i++) m['L' + String(i).padStart(2, '0') + " x'".padEnd(len - 3, 'y')] = val;
    return m;
  };
  const c = cons();
  const pre = [['consumes', CID, c]];
  T('consumes read by anyone', 'anon', 'get', 'consumes', CID, null, A, pre);
  T('consumes list by anyone', 'anon', 'list', 'consumes', '', null, A, pre);
  T('consumes create by officer', 'off1', 'create', 'consumes', CID, c, A);
  T('consumes create by officer 2', 'off2', 'create', 'consumes', CID, cons({ uploaderUid: UIDS.off2 }), A);
  T('consumes create with empty maps and zero pulls', 'off1', 'create', 'consumes', CID,
    cons({ pulls: 0, buffs: {}, weapon: {}, used: {}, zone: '' }), A);
  T('consumes create by upsert (PATCH without a precondition)', 'off1', 'upsert', 'consumes', CID, c, A);
  T('consumes created twice (second create, REST documentId)', 'off1', 'create', 'consumes', CID, c, R, pre);
  T('consumes update rev 2 (stored 1)', 'off2', 'update', 'consumes', CID, cons({ rev: 2, pulls: 20, uploaderUid: UIDS.off2 }), A, pre);
  T('consumes upsert rev 2 over rev 1', 'off1', 'upsert', 'consumes', CID, cons({ rev: 2 }), A, pre);
  T('consumes update rev 1 -> 500', 'off1', 'update', 'consumes', CID, cons({ rev: 500 }), A, pre);
  T('consumes update with the same rev', 'off1', 'update', 'consumes', CID, cons({ rev: 1, pulls: 20 }), D, pre);
  T('consumes upsert with the same rev', 'off1', 'upsert', 'consumes', CID, cons({ rev: 1, pulls: 20 }), D, pre);
  T('consumes update with a lower rev', 'off1', 'update', 'consumes', CID, cons({ rev: 3 }), D, [['consumes', CID, cons({ rev: 5 })]]);
  T('consumes update 999999 -> 1000000', 'off1', 'update', 'consumes', CID, cons({ rev: 1000000 }), A, [['consumes', CID, cons({ rev: 999999 })]]);
  T('consumes update by another user', 'other', 'update', 'consumes', CID, cons({ rev: 2 }), D, pre);
  T('consumes update by a revoked key', 'revoked', 'update', 'consumes', CID, cons({ rev: 2, uploaderUid: UIDS.revoked }), D, pre);
  T('consumes update by anonymous', 'anon', 'update', 'consumes', CID, cons({ rev: 2 }), D, pre);
  T('consumes update changing the character', 'off1', 'update', 'consumes', CID, cons({ rev: 2, name: 'Bori' }), D, pre);
  T('consumes update changing the night', 'off1', 'update', 'consumes', CID, cons({ rev: 2, date: '2026-01-02' }), D, pre);
  T('consumes delete by officer', 'off1', 'delete', 'consumes', CID, null, D, pre);
  T('consumes delete by anonymous', 'anon', 'delete', 'consumes', CID, null, D, pre);
  T('consumes create by other user', 'other', 'create', 'consumes', CID, cons({ uploaderUid: UIDS.other }), D);
  T('consumes create by revoked key', 'revoked', 'create', 'consumes', CID, cons({ uploaderUid: UIDS.revoked }), D);
  T('consumes create by anonymous', 'anon', 'create', 'consumes', CID, c, D);
  // ids
  T('consumes name with a space', 'off1', 'create', 'consumes', 'mary_ann_' + D8, cons({ name: 'Mary Ann' }), A);
  T('consumes accented name (hex id)', 'off1', 'create', 'consumes', 'c389lodie_marie_' + D8, cons({ name: 'Élodie Marie' }), A);
  T('consumes name with a space, wrong id', 'off1', 'create', 'consumes', 'maryann_' + D8, cons({ name: 'Mary Ann' }), D);
  T('consumes name does not match the id', 'off1', 'create', 'consumes', 'bori_' + D8, c, D);
  T('consumes id with another night than the date', 'off1', 'create', 'consumes', 'aldor_20200101', c, D);
  for (const id of ['Aldor_' + D8, 'aldor_' + D8.slice(1), 'aldor_' + D8 + '1', 'aldor' + D8, 'aldor', 'a_' + D8, '_' + D8,
    'aldor-x_' + D8, 'aldor_2026010a', 'x'.repeat(73) + '_' + D8]) {
    T('consumes bad id ' + id, 'off1', 'create', 'consumes', id, c, D);
  }
  T('consumes id with a slash', 'off1', 'create', 'consumes', 'aldor/x_' + D8, c, R);
  // fields
  for (const k of Object.keys(c)) T('consumes missing ' + k, 'off1', 'create', 'consumes', CID, without(c, k), D);
  T('consumes with an extra field', 'off1', 'create', 'consumes', CID, cons({ extra: 1 }), D);
  T('consumes with a notes field', 'off1', 'create', 'consumes', CID, cons({ notes: 'x' }), D);
  for (const [n, o] of [['date 2026-13-01', { date: '2026-13-01' }], ['date 2026-1-01', { date: '2026-1-01' }],
    ['date as a number', { date: 20261206 }], ['date with a time', { date: DAY + 'T00:00' }],
    ['zone 41 characters', { zone: 'z'.repeat(41) }], ['zone with a |', { zone: 'a|b' }], ['zone with a newline', { zone: 'a\nb' }],
    ['zone a number', { zone: 5 }], ['zone null', { zone: null }],
    ['pulls -1', { pulls: -1 }], ['pulls 10001', { pulls: 10001 }], ['pulls a double', { pulls: new Dbl(3.5) }],
    ['pulls a string', { pulls: '3' }], ['pulls null', { pulls: null }],
    ['firstAt after lastAt', { firstAt: now, lastAt: now - 100 }], ['firstAt 1000', { firstAt: 1000 }],
    ['lastAt a double', { lastAt: new Dbl(1.5e9) }], ['lastAt a string', { lastAt: 'x' }],
    ['uploadedAt 25 hours old', { uploadedAt: now - 90000 }], ['uploadedAt 61 minutes ahead', { uploadedAt: now + 3660 }],
    ['uploadedAt a string', { uploadedAt: 'now' }], ['uploaderUid of another user', { uploaderUid: UIDS.off2 }],
    ['rev 0', { rev: 0 }], ['rev -1', { rev: -1 }], ['rev 1000001', { rev: 1000001 }], ['rev a double', { rev: new Dbl(1.5) }],
    ['rev a string', { rev: '1' }], ['name with a slash', { name: 'Bad/Name' }], ['name one character', { name: 'A' }],
    ['name 49 characters', { name: 'a'.repeat(49) }]]) {
    T('consumes: ' + n, 'off1', 'create', 'consumes', CID, cons(o), D);
  }
  for (const [n, o] of [['zone 40 characters', { zone: 'z'.repeat(40) }], ['zone with a dash and a quote', { zone: "Ahn'Qiraj - Temple" }],
    ['pulls 10000', { pulls: 10000 }], ['uploadedAt 23 hours old', { uploadedAt: now - 82800 }],
    ['uploadedAt 59 minutes ahead', { uploadedAt: now + 3540 }], ['firstAt equal to lastAt', { firstAt: now - 5, lastAt: now - 5 }],
    ['rev 1000000', { rev: 1000000 }]]) {
    T('consumes ok: ' + n, 'off1', 'create', 'consumes', CID, cons(o), A);
  }
  T('consumes ok: night 2020-01-31', 'off1', 'create', 'consumes', 'aldor_20200131', cons({ date: '2020-01-31' }), A);
  // the three maps: buffs, weapon, used
  for (const f of ['buffs', 'weapon', 'used']) {
    for (const [n, v] of [['a list', ['x']], ['a string', 'x'], ['null', null], ['a number', 5],
      ['41 labels', labels(41, 10, 1)], ['a label of 41 characters', { ['a'.repeat(41)]: 1 }],
      ['an empty label', { '': 1 }], ['a label with a |', { 'a|b': 1 }], ['a label with a | in a full set', { ...labels(39, 10, 1), 'a|b': 1 }],
      ['a label with a newline', { 'a\nb': 1 }], ['a label with U+200B', { 'a​b': 1 }], ['a label with U+0085', { 'a\u0085b': 1 }],
      ['a count of 0', { A: 0 }], ['a count of -1', { A: -1 }], ['a count of 301', { A: 301 }], ['a count of 2.0 as a double', { A: new Dbl(2) }], ['a count of 10000', { A: 10000 }],
      ['a count a string', { A: '1' }], ['a count a double', { A: new Dbl(1.5) }],
      ['a count a bool', { A: true }], ['a count null', { A: null }], ['a count a map', { A: { x: 1 } }],
      ['a bad count last among 40 good ones', { ...labels(39, 10, 5), Z: 'x' }],
      ['a bad count first among 40 good ones', { A: 0, ...labels(39, 10, 5) }]]) {
      // an empty label is refused by the REST layer itself (400) before the rules run
      T('consumes ' + f + ' ' + n, 'off1', 'create', 'consumes', CID, cons({ [f]: v }), n === 'an empty label' ? R : D);
    }
    for (const [n, v] of [['empty', {}], ['one label', { A: 1 }], ['40 labels of 10 characters', labels(40, 10, 7)],
      ['a label of 40 characters', { ['a'.repeat(40)]: 1 }], ['a count of 300', { A: 300 }],
      ["labels with an apostrophe, a dot, brackets and accents", { "Minor Troll's Blood Elixir": 1, 'R.O.I.D.S.': 2, 'Elixir (Greater)': 3,
        'Élixir de Lumière': 4 }]]) {
      T('consumes ok: ' + f + ' ' + n, 'off1', 'create', 'consumes', CID, cons({ [f]: v }), A);
    }
  }
  // the largest document: 40 labels of 40 characters with counts of 300 in each of the three maps, every text at its limit
  {
    const big = (over) => cons({ name: 'a'.repeat(48), zone: 'z'.repeat(40), pulls: 10000, buffs: labels(40, 40, 300),
      weapon: labels(40, 40, 300), used: labels(40, 40, 300), firstAt: 4000000000 - 5, lastAt: 4000000000, uploadedAt: now,
      rev: 1000000, ...over });
    const BID = 'a'.repeat(48) + '_' + D8;
    T('consumes maximal document (40 labels of 40 characters in each map, counts 300, every text at its limit)', 'off1',
      'create', 'consumes', BID, big(), A);
    T('consumes maximal document, update', 'off1', 'update', 'consumes', BID, big(), A, [['consumes', BID, big({ rev: 999999 })]]);
    T('consumes maximal document with 41 labels in the last map', 'off1', 'create', 'consumes', BID,
      big({ used: labels(41, 40, 300) }), D);
    T('consumes maximal document with one label of 41 characters in the first map', 'off1', 'create', 'consumes', BID,
      big({ buffs: { ...labels(39, 40, 300), ['b'.repeat(41)]: 1 } }), D);
    T('consumes maximal document with one bad count in the last map', 'off1', 'create', 'consumes', BID,
      big({ used: { ...labels(39, 40, 300), Z: 301 } }), D);
  }
}

// raids
{
  const DAY = new Date(now * 1000).toISOString().slice(0, 10);
  const D8 = DAY.replace(/-/g, '');
  const RID = 'g1_moltencore_' + D8;
  const NL = String.fromCharCode(10);
  const bosses = (n, len) => Array.from({ length: n }, (_, i) => ({ name: ('Boss ' + i).padEnd(len || 6, 'x'), encounter: 100 + i,
    at: now - 3000 + i, kills: 1, wipes: 0 }));
  const people = (n, len) => {
    const m = {};
    for (let i = 0; i < n; i++) m[('Pl' + String(i).padStart(2, '0')).padEnd(len || 6, 'x')] = { class: 'WARRIOR', seen: 2, of: 3 };
    return m;
  };
  const raid = (over) => ({ date: DAY, gid: 'g1', gids: ['g1'], zk: 'moltencore', group: 'Prime', zone: 'Molten Core', start: now - 7200, end: now - 60,
    bosses: bosses(2), attendees: { Aldor: { class: 'PRIEST', seen: 2, of: 2 }, Bori: { class: '', seen: 1, of: 2 } },
    snapshots: 2, rev: 1, uploadedAt: now, uploaderUid: UIDS.off1, ...over });
  const r = raid();
  const pre = [['raids', RID, r]];
  T('raids read by anyone', 'anon', 'get', 'raids', RID, null, A, pre);
  T('raids list by anyone', 'anon', 'list', 'raids', '', null, A, pre);
  T('raids create by officer', 'off1', 'create', 'raids', RID, r, A);
  T('raids create by officer 2', 'off2', 'create', 'raids', RID, raid({ uploaderUid: UIDS.off2 }), A);
  T('raids create without a group (nogroup)', 'off1', 'create', 'raids', 'nogroup_moltencore_' + D8,
    raid({ gid: 'nogroup', gids: ['nogroup'], group: '' }), A);
  T('raids create by upsert (PATCH without a precondition)', 'off1', 'upsert', 'raids', RID, r, A);
  T('raids created twice (second create, REST documentId)', 'off1', 'create', 'raids', RID, r, R, pre);
  T('raids update rev 2 (stored 1)', 'off2', 'update', 'raids', RID, raid({ rev: 2, snapshots: 3, uploaderUid: UIDS.off2 }), A, pre);
  T('raids upsert rev 2 over rev 1', 'off1', 'upsert', 'raids', RID, raid({ rev: 2 }), A, pre);
  T('raids update rev 999999 -> 1000000', 'off1', 'update', 'raids', RID, raid({ rev: 1000000 }), A, [['raids', RID, raid({ rev: 999999 })]]);
  T('raids update with the same rev', 'off1', 'update', 'raids', RID, raid({ rev: 1, snapshots: 3 }), D, pre);
  T('raids upsert with the same rev', 'off1', 'upsert', 'raids', RID, raid({ rev: 1, snapshots: 3 }), D, pre);
  T('raids update with a lower rev', 'off1', 'update', 'raids', RID, raid({ rev: 3 }), D, [['raids', RID, raid({ rev: 5 })]]);
  T('raids update by another user', 'other', 'update', 'raids', RID, raid({ rev: 2, uploaderUid: UIDS.other }), D, pre);
  T('raids update by a revoked key', 'revoked', 'update', 'raids', RID, raid({ rev: 2, uploaderUid: UIDS.revoked }), D, pre);
  T('raids update by anonymous', 'anon', 'update', 'raids', RID, raid({ rev: 2 }), D, pre);
  T('raids update changing the group id', 'off1', 'update', 'raids', RID, raid({ rev: 2, gid: 'g2', gids: ['g2'] }), D, pre);
  T('raids update changing the night', 'off1', 'update', 'raids', RID, raid({ rev: 2, date: '2026-01-02' }), D, pre);
  T('raids delete by officer', 'off1', 'delete', 'raids', RID, null, A, pre);
  T('raids delete by another officer', 'off2', 'delete', 'raids', RID, null, A, pre);
  T('raids delete by another user', 'other', 'delete', 'raids', RID, null, D, pre);
  T('raids delete by a revoked key', 'revoked', 'delete', 'raids', RID, null, D, pre);
  T('raids delete by anonymous', 'anon', 'delete', 'raids', RID, null, D, pre);
  T('raids create by other user', 'other', 'create', 'raids', RID, raid({ uploaderUid: UIDS.other }), D);
  T('raids create by revoked key', 'revoked', 'create', 'raids', RID, raid({ uploaderUid: UIDS.revoked }), D);
  T('raids create by anonymous', 'anon', 'create', 'raids', RID, r, D);
  T('raids create with the uploaderUid of another user', 'off1', 'create', 'raids', RID, raid({ uploaderUid: UIDS.off2 }), D);
  for (const id of ['G1_moltencore_' + D8, 'g1-x_moltencore_' + D8, 'g1_moltencore_' + D8.slice(1), 'g1_moltencore_' + D8 + '0',
    'g1moltencore_' + D8, '_moltencore_' + D8, 'g1_moltencore_2020010a', 'g1_' + D8, 'g1_moltencore' + D8, 'g1_MoltenCore_' + D8,
    'g1_other_' + D8, 'g1__' + D8, 'a'.repeat(41) + '_moltencore_' + D8]) {
    T('raids bad id ' + id, 'off1', 'create', 'raids', id, r, D);
  }
  T('raids id with a slash', 'off1', 'create', 'raids', 'g1/x_moltencore_' + D8, r, R);
  T('raids id of another group than gid', 'off1', 'create', 'raids', 'g2_moltencore_' + D8, r, D);
  T('raids id with another night than the date', 'off1', 'create', 'raids', 'g1_moltencore_20200101', r, D);
  T('raids id of another zone than zk', 'off1', 'create', 'raids', 'g1_onyxiaslair_' + D8, r, D);
  T('raids id in the old format <gid>_<date>', 'off1', 'create', 'raids', 'g1_' + D8, without(without(r, 'zk'), 'gids'), D);
  T('raids two runs of one night with another zone', 'off1', 'create', 'raids', 'g1_onyxiaslair_' + D8, raid({ zk: 'onyxiaslair', zone: "Onyxia's Lair" }), A);
  // runs: zk, gids, awards
  const aw = (n, len) => Array.from({ length: n }, (_, i) => ('loot_a' + i + '_').padEnd(len || 12, 'x'));
  for (const [n, v] of [['empty', ''], ['17 characters', 'z'.repeat(17)], ['upper case', 'MoltenCore'], ['with a space', 'molten core'],
    ['with an underscore', 'molten_core'], ['with a dash', 'molten-core'], ['a number', 5], ['null', null], ['a list', ['moltencore']]]) {
    T('raids zk ' + n, 'off1', 'create', 'raids', RID, raid({ zk: v }), D);
  }
  T('raids ok: zk of 1 character', 'off1', 'create', 'raids', 'g1_m_' + D8, raid({ zk: 'm' }), A);
  T('raids ok: zk of 16 characters', 'off1', 'create', 'raids', 'g1_' + 'm'.repeat(16) + '_' + D8, raid({ zk: 'm'.repeat(16) }), A);
  T('raids ok: zk with digits', 'off1', 'create', 'raids', 'g1_zone2_' + D8, raid({ zk: 'zone2' }), A);
  T('raids zk 16 characters with the id of 17', 'off1', 'create', 'raids', 'g1_' + 'm'.repeat(17) + '_' + D8, raid({ zk: 'm'.repeat(17) }), D);
  for (const [n, v] of [['empty', []], ['5 entries', ['g1', 'g2', 'g3', 'g4', 'g5']], ['lead not first', ['g2', 'g1']],
    ['lead missing', ['g2']], ['a bad gid', ['g1', 'x']], ['upper case gid', ['g1', 'G2']], ['gid g without digits', ['g1', 'g']],
    ['gid of 7 digits', ['g1', 'g1234567']], ['empty gid', ['g1', '']], ['a gid with |', ['g1', 'g2|g3']],
    ['a number entry', ['g1', 2]], ['null entry', ['g1', null]], ['a map', { 0: 'g1' }], ['a string', 'g1'], ['null', null],
    ['nogroup after a group', ['g1', 'nogroup2']]]) {
    T('raids gids ' + n, 'off1', 'create', 'raids', RID, raid({ gids: v }), D);
  }
  for (const [n, v] of [['one', ['g1']], ['two', ['g1', 'g2']], ['four', ['g1', 'g2', 'g3', 'g4']], ['gid of 6 digits', ['g1', 'g123456']],
    ['nogroup behind the lead', ['g1', 'nogroup']]]) {
    T('raids ok: gids ' + n, 'off1', 'create', 'raids', RID, raid({ gids: v }), A);
  }
  T('raids ok: gids nogroup alone', 'off1', 'create', 'raids', 'nogroup_moltencore_' + D8, raid({ gid: 'nogroup', gids: ['nogroup'], group: '' }), A);
  T('raids ok: merged run, group names joined', 'off1', 'create', 'raids', RID, raid({ gids: ['g1', 'g2'], group: 'Prime + Endgame' }), A);
  T('raids gids[0] is not the gid (lead g1, list starts with g2)', 'off1', 'create', 'raids', RID, raid({ gids: ['g2', 'g1'] }), D);
  T('raids update changing gids with a higher rev', 'off1', 'update', 'raids', RID, raid({ rev: 2, gids: ['g1', 'g2'] }), A, pre);
  for (const [n, v] of [['one', ['loot_a_1']], ['empty', []], ['100 entries', aw(100)], ['100 entries of 200 characters', aw(100, 200)],
    ['an id with digits and underscores', ['loot_aldor_1790000000_1']], ['two ids', ['loot_a_1', 'loot_b_2']]]) {
    T('raids ok: awards ' + n, 'off1', 'create', 'raids', RID, raid({ awards: v }), A);
  }
  for (const [n, v] of [['101 entries', aw(101)], ['an id without the loot_ prefix', ['a_1']], ['an id of just loot_', ['loot_']],
    ['an id with upper case', ['loot_Aldor_1']], ['an id with a dash', ['loot_a-b']], ['an id with a slash', ['loot_a/b']],
    ['an id with |', ['loot_a|loot_b']], ['an id of 201 characters', ['loot_' + 'a'.repeat(196)]], ['an empty string entry', ['']],
    ['a bad entry among good ones', ['loot_a_1', 'bad', 'loot_b_2']], ['a number entry', ['loot_a_1', 5]], ['null entry', ['loot_a_1', null]],
    ['a map', { 0: 'loot_a_1' }], ['a string', 'loot_a_1'], ['null', null], ['a number', 3]]) {
    T('raids awards ' + n, 'off1', 'create', 'raids', RID, raid({ awards: v }), D);
  }
  T('raids ok: awards left out', 'off1', 'create', 'raids', RID, r, A);
  T('raids awards by a non-officer', 'other', 'create', 'raids', RID, raid({ awards: ['loot_a_1'], uploaderUid: UIDS.other }), D);
  T('raids update rev 2 adding awards', 'off1', 'update', 'raids', RID, raid({ rev: 2, awards: ['loot_a_1'] }), A, pre);
  T('raids update with the same rev adding awards', 'off1', 'update', 'raids', RID, raid({ rev: 1, awards: ['loot_a_1'] }), D, pre);
  for (const k of Object.keys(r)) T('raids missing ' + k, 'off1', 'create', 'raids', RID, without(r, k), D);
  T('raids with an extra field', 'off1', 'create', 'raids', RID, raid({ extra: 1 }), D);
  T('raids with an uploaded-by name', 'off1', 'create', 'raids', RID, raid({ by: 'Aldor' }), D);
  for (const [n, v] of [['2026-13-01', '2026-13-01'], ['2026-1-01', '2026-1-01'], ['a number', 20261201], ['with a time', DAY + 'T10:00'],
    ['null', null]]) T('raids date ' + n, 'off1', 'create', 'raids', RID, raid({ date: v }), D);
  for (const [n, f, v] of [['group of 61 characters', 'group', 'g'.repeat(61)], ['group with |', 'group', 'a|b'],
    ['group with a newline', 'group', 'a' + NL + 'b'], ['group a number', 'group', 5], ['group null', 'group', null],
    ['zone of 61 characters', 'zone', 'z'.repeat(61)], ['zone with |', 'zone', 'a|b'], ['zone a number', 'zone', 5],
    ['gid with upper case', 'gid', 'G1'], ['gid empty', 'gid', ''], ['gid a number', 'gid', 1],
    ['start a string', 'start', '100'], ['start a double', 'start', new Dbl(1700000000.5)], ['start 1000', 'start', 1000],
    ['end before start', 'end', now - 8000], ['end a string', 'end', 'x'], ['end past 4000000000', 'end', 4000000001],
    ['snapshots 0', 'snapshots', 0], ['snapshots 301', 'snapshots', 301], ['snapshots a double', 'snapshots', new Dbl(2)],
    ['snapshots a string', 'snapshots', '2'], ['uploadedAt 25 hours old', 'uploadedAt', now - 90000],
    ['uploadedAt 2 hours ahead', 'uploadedAt', now + 7200], ['uploadedAt a string', 'uploadedAt', 'x'],
    ['rev 0', 'rev', 0], ['rev -1', 'rev', -1], ['rev 1000001', 'rev', 1000001], ['rev a double', 'rev', new Dbl(1)],
    ['rev a string', 'rev', '1']]) {
    T('raids ' + n, 'off1', 'create', 'raids', RID, raid({ [f]: v }), D);
  }
  // containers
  for (const [n, v] of [['a map', { a: 1 }], ['a string', 'x'], ['null', null], ['a number', 3], ['21 entries', bosses(21)]]) {
    T('raids bosses ' + n, 'off1', 'create', 'raids', RID, raid({ bosses: v }), D);
  }
  for (const [n, v] of [['empty', []], ['one', bosses(1)], ['20 with 60-character names', bosses(20, 60)]]) {
    T('raids ok: bosses ' + n, 'off1', 'create', 'raids', RID, raid({ bosses: v }), A);
  }
  for (const [n, v] of [['empty', {}], ['a list', [1, 2]], ['a string', 'x'], ['null', null], ['81 names', people(81)],
    ['a name of 1 character', { A: { class: '', seen: 1, of: 1 } }], ['a name of 49 characters', { ['a'.repeat(49)]: { class: '', seen: 1, of: 1 } }],
    ['a name with |', { 'Al|dor': { class: '', seen: 1, of: 1 } }], ['a name with a dash', { 'Al-dor': { class: '', seen: 1, of: 1 } }],
    ['a name with a slash', { 'Al/dor': { class: '', seen: 1, of: 1 } }], ['a name with a newline', { ['Al' + NL + 'dor']: { class: '', seen: 1, of: 1 } }],
    ['a name with U+200B', { ['Al' + String.fromCharCode(0x200b) + 'dor']: { class: '', seen: 1, of: 1 } }],
    ['one bad name among 79 good ones', { ...people(79), 'x|y': { class: '', seen: 1, of: 1 } }]]) {
    T('raids attendees ' + n, 'off1', 'create', 'raids', RID, raid({ attendees: v }), D);
  }
  for (const [n, v] of [['one', { Aldor: { class: 'PRIEST', seen: 1, of: 1 } }],
    ['a name with a space and an accent', { 'Élodie Marie': { class: 'MAGE', seen: 1, of: 1 } }],
    ['80 names', people(80)], ['names of 48 characters', people(5, 48)], ['names of 2 characters', { Al: { class: '', seen: 1, of: 1 } }]]) {
    T('raids ok: attendees ' + n, 'off1', 'create', 'raids', RID, raid({ attendees: v }), A);
  }
  // wcl: optional, exactly a report link
  const base = 'https://forever.warcraftlogs.com/reports/';
  for (const [n, v] of [['forever', base + 'vWD9cmpryxKB1J8d'], ['www', 'https://www.warcraftlogs.com/reports/vWD9cmpryxKB1J8d'],
    ['classic', 'https://classic.warcraftlogs.com/reports/vWD9cmpryxKB1J8d'], ['8-character code', base + 'abcdefgh'],
    ['32-character code', base + 'a'.repeat(32)]]) T('raids wcl ok: ' + n, 'off1', 'create', 'raids', RID, raid({ wcl: v }), A);
  for (const [n, v] of [['another host', 'https://evil.example/reports/vWD9cmpryxKB1J8d'],
    ['a look-alike host', 'https://forever.warcraftlogs.com.evil.example/reports/vWD9cmpryxKB1J8d'],
    ['http', 'http://forever.warcraftlogs.com/reports/vWD9cmpryxKB1J8d'], ['a 7-character code', base + 'abcdefg'],
    ['a 33-character code', base + 'a'.repeat(33)], ['a path after the code', base + 'vWD9cmpryxKB1J8d/x'],
    ['a query', base + 'vWD9cmpryxKB1J8d?fight=1'], ['a fragment', base + 'vWD9cmpryxKB1J8d#fight=1'],
    ['the user report list', 'https://forever.warcraftlogs.com/user/reports-list/1401586'], ['empty', ''],
    ['over 100 characters', base + 'a'.repeat(32) + '/' + 'b'.repeat(40)], ['a number', 5], ['null', null],
    ['a list', [base + 'vWD9cmpryxKB1J8d']]]) T('raids wcl ' + n, 'off1', 'create', 'raids', RID, raid({ wcl: v }), D);
  T('raids ok: uploadedAt 23 hours old', 'off1', 'create', 'raids', RID, raid({ uploadedAt: now - 82800 }), A);
  T('raids ok: end = start, times at 4000000000', 'off1', 'create', 'raids', RID, raid({ start: 4000000000, end: 4000000000 }), A);
  T('raids ok: rev 1000000, snapshots 300', 'off1', 'create', 'raids', RID, raid({ rev: 1000000, snapshots: 300 }), A);
  // the largest document: 80 attendees with 48-character names, 20 bosses with 60-character names, every text at its limit
  {
    const big = (over) => raid({ gid: 'g123456', gids: ['g123456', 'g2', 'g3', 'nogroup'], zk: 'z'.repeat(16), awards: aw(100, 200), group: 'g'.repeat(60), zone: 'z'.repeat(60), bosses: bosses(20, 60),
      attendees: people(80, 48), snapshots: 300, start: 4000000000 - 9, end: 4000000000, rev: 1000000,
      wcl: base + 'a'.repeat(32), ...over });
    const BID = 'g123456_' + 'z'.repeat(16) + '_' + D8;
    T('raids maximal document (80 attendees, 20 bosses, every text at its limit)', 'off1', 'create', 'raids', BID, big(), A);
    T('raids maximal document, update', 'off1', 'update', 'raids', BID, big(), A, [['raids', BID, big({ rev: 999999 })]]);
    T('raids maximal document with 81 attendees', 'off1', 'create', 'raids', BID, big({ attendees: people(81, 48) }), D);
    T('raids maximal document with 21 bosses', 'off1', 'create', 'raids', BID, big({ bosses: bosses(21, 60) }), D);
    T('raids maximal document with one name of 49 characters', 'off1', 'create', 'raids', BID,
      big({ attendees: { ...people(79, 48), ['b'.repeat(49)]: { class: '', seen: 1, of: 1 } } }), D);
  }
}

// closed
T('attendance is closed (officer create)', 'off1', 'create', 'attendance', 'a1', { at: now, kind: 'boss', members: [] }, D);
T('attendance is closed (officer read)', 'off1', 'get', 'attendance', 'a1', null, D);
// "needs replacement" marks (docs/replace.js): officers only, reading too
{
  const mark = (over) => ({ char: 'Aldor', gid: 'g1', by: UIDS.off1, ...over });
  const M = (label, who, data, expect, pre, id) => T('replace mark: ' + label, who, 'batch', 'replaceMarks', '', [['replaceMarks', id || 'aldor', data]], expect, pre);
  const stored = [['replaceMarks', 'aldor', { ...mark(), at: 1 }]];
  const log = (action, text) => ['audit', 'entry1', { who: 'Officer One', uid: UIDS.off1, area: 'roster', action, text, gid: 'g1' }];
  T('replace mark: set together with its audit entry', 'off1', 'batch', 'replaceMarks', '',
    [['replaceMarks', 'aldor', mark()], log('mark_replace', 'Marked Aldor (Priest) in PRIME as needs replacement')], A);
  T('replace mark: cleared together with its audit entry', 'off1', 'batch', 'replaceMarks', '',
    [['replaceMarks', 'aldor', null], log('clear_replace', 'Cleared "needs replacement" of Aldor (Priest) in PRIME')], A, stored);
  M('set again by another officer, in another group', 'off2', mark({ by: UIDS.off2, gid: 'g2' }), A, stored);
  M('accented name with a space, encoded id', 'off1', mark({ char: 'Élodie Marie' }), A, null, '%C3%A9lodie%20marie');
  M('48-character name, 400-character id', 'off1', mark({ char: 'a'.repeat(48) }), A, null, 'a'.repeat(400));
  M('401-character id', 'off1', mark(), D, null, 'a'.repeat(401));
  for (const who of ['other', 'revoked', 'anon']) {
    M('set by ' + who, who, mark({ by: UIDS[who] || 'x' }), D);
    M('cleared by ' + who, who, null, D, stored);
    T('replace mark: read by ' + who, who, 'get', 'replaceMarks', 'aldor', null, D, stored);
    T('replace mark: listed by ' + who, who, 'list', 'replaceMarks', '', null, D, stored);
  }
  T('replace mark: read by an officer', 'off2', 'get', 'replaceMarks', 'aldor', null, A, stored);
  T('replace mark: listed by an officer', 'off2', 'list', 'replaceMarks', '', null, A, stored);
  T('replace mark: own time instead of the server time', 'off1', 'upsert', 'replaceMarks', 'aldor', mark({ at: now }), D);
  for (const [n, over] of [['uid of another officer', { by: UIDS.off2 }], ['extra field', { note: 'x' }], ['empty name', { char: '' }],
    ['49-character name', { char: 'a'.repeat(49) }], ['name a number', { char: 5 }], ['no name', { char: undefined }],
    ['empty group', { gid: '' }], ['21-character group', { gid: 'g'.repeat(21) }], ['group a number', { gid: 1 }], ['no group', { gid: undefined }]])
    M(n, 'off1', mark(over), D);
}
// bot settings (bot.html)
{
  const full = { enabled: true, model: 'some-model', reasoning_effort: 'low', temperature: 1.5, history: 20, recent_replies: 10,
    flopped_replies: 8, cooldown_seconds: 15, max_per_10min: 40, channel_ids: ['123456789012345678'],
    log_channel_id: '123456789012345678', consumables: ['flask of', 'well fed'], consumable_casts: ['dark rune'],
    boss_notes: { 'Some Boss': 'Move out of the fire.' }, roles_auto: false, updatedAt: now };
  const B = (label, who, data, expect, pre) => T('bot settings: ' + label, who, 'upsert', 'botconfig', 'chat', data, expect, pre);
  B('every field', 'off1', full, A);
  B('every field, over an existing document', 'off2', full, A, [['botconfig', 'chat', full]]);
  B('only updatedAt (all defaults)', 'off1', { updatedAt: now }, A);
  B('boss notes and roles_auto kept from a loaded document', 'off1', { boss_notes: full.boss_notes, roles_auto: true, history: 5, updatedAt: now }, A,
    [['botconfig', 'chat', { boss_notes: full.boss_notes, roles_auto: true }]]);
  for (const who of ['other', 'revoked', 'anon']) B('refused for ' + who, who, full, D);
  B('unknown field', 'off1', { ...full, extra: 1 }, D);
  B('no log channel (empty text)', 'off1', { log_channel_id: '' }, A);
  B('log channel of 21 characters', 'off1', { log_channel_id: '1'.repeat(21) }, A);
  for (const [n, v] of [['22 characters', '1'.repeat(22)], ['a number', 123456], ['null', null], ['a list', ['1']]])
    B('log channel ' + n, 'off1', { log_channel_id: v }, D);
  const names = k => Array.from({ length: k }, (_, i) => 'name ' + i);
  for (const f of ['consumables', 'consumable_casts']) {
    B(f + ' empty', 'off1', { [f]: [] }, A);
    B(f + ' 80 names', 'off1', { [f]: names(80) }, A);
    for (const [n, v] of [['81 names', names(81)], ['a string', 'flask of'], ['a map', { a: 'b' }], ['null', null]])
      B(f + ' ' + n, 'off1', { [f]: v }, D);
  }
  for (const [n, v] of [['a string', 'yes'], ['null', null]]) B('roles_auto ' + n, 'off1', { roles_auto: v }, D);
  const notes = k => Object.fromEntries(names(k).map(x => [x, 'note']));
  B('boss notes 60 bosses', 'off1', { boss_notes: notes(60) }, A);
  for (const [n, v] of [['61 bosses', notes(61)], ['a list', ['x']], ['a string', 'x']]) B('boss notes ' + n, 'off1', { boss_notes: v }, D);
  T('bot settings: read by an officer', 'off1', 'get', 'botconfig', 'chat', null, A, [['botconfig', 'chat', full]]);
  T('bot settings: read without a key', 'anon', 'get', 'botconfig', 'chat', null, D, [['botconfig', 'chat', full]]);
  T('bot settings: the bot status is closed to officers\' writes', 'off1', 'upsert', 'botconfig', 'status', { seenAt: 1 }, D);
}
T('unknown collection is closed', 'off1', 'create', 'somethingelse', 'x', { a: 1 }, D);
T('unknown collection read', 'anon', 'get', 'somethingelse', 'x', null, D);

// ---- run
async function act(c) {
  const p = '/' + c.coll + (c.id ? '/' + c.id : '');
  const body = c.data ? { fields: encFields(c.data) } : undefined;
  switch (c.op) {
    case 'create': return call(c.who, 'POST', '/' + c.coll + '?documentId=' + encodeURIComponent(c.id), body);
    case 'createx': return call(c.who, 'PATCH', p + '?currentDocument.exists=false', body);
    case 'upsert': return call(c.who, 'PATCH', p, body);
    case 'update': return call(c.who, 'PATCH', p + '?currentDocument.exists=true', body);
    // writes of a browser batch: c.data = [[collection, id, fields | null = delete], ...]; `at` is set to the server time
    case 'batch': return call(c.who, 'POST', ':commit', { writes: c.data.map(([coll, id, d]) => {
      const name = `projects/${PROJECT}/databases/(default)/documents/${coll}/${id}`;
      return d ? { update: { name, fields: encFields(d) }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] } : { delete: name };
    }) });
    case 'get': return call(c.who, 'GET', p);
    case 'list': return call(c.who, 'GET', '/' + c.coll);
    case 'delete': return call(c.who, 'DELETE', p);
    default: throw new Error('op ' + c.op);
  }
}

(async () => {
  let pass = 0, fail = 0;
  const only = process.argv[2];
  for (const c of cases) {
    if (only && !c.label.includes(only)) continue;
    await reset(c.pre);
    const r = await act(c);
    const got = r.status === 200 ? A : (r.status === 403 ? D : ((r.status === 400 || r.status === 409) && c.expect === R ? R : 'error ' + r.status));
    const ok = got === c.expect;
    if (ok) pass++; else fail++;
    const extra = (!ok || /duplicate|twice|slash|a.b|al.dor|upsert/.test(c.label)) ? '   [HTTP ' + r.status + ' ' + r.text.replace(/\s+/g, ' ').slice(0, 160) + ']' : '';
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + c.label + '  (' + c.who + ' ' + c.op + ' ' + c.coll + ': expected ' + c.expect + ', got ' + got + ')' + extra);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed, ' + (pass + fail) + ' cases');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
