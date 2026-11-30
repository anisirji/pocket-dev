import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, until } from './helpers/server.mjs';
import { restart } from './helpers/room-pair.mjs';

const env = { POCKET_DEV_ROOM_PING_MS: '200' };
function wire(s) {
  s.call = (method, url, body) => s.request(method, url, { cookie: s.cookie, body });
  s.to = (target, method, url, body) => s.call(method, `/m/${target.id}${url}`, body);
  s.peer = async (other) => (await s.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === other.id);
  s.answer = async (other, yes, extra = {}) => s.call('PATCH', `/api/connections/${other.id}`, { computerAccess: yes, ...(yes && { confirmOwnership: true }), ...extra });
  return s;
}
async function device(t) {
  const s = await startServer(t, { env });
  s.cookie = (await s.login()).cookie;
  wire(s);
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  return s;
}
async function join(host, joiner) {
  // Old clients sent these flags; they must not grant anything now.
  const invite = (await host.call('POST', '/api/connections/invite', { connectionType: 'personal' })).data;
  const joined = await joiner.call('POST', '/api/connections/join', { invitation: invite.link, addresses: [joiner.base], connectionType: 'personal' });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
}
async function pair(t) {
  const a = await device(t), b = await device(t);
  await join(a, b);
  return { a, b };
}
const questions = (s) => JSON.parse(fs.readFileSync(path.join(s.stateDir, 'connections.json'), 'utf8')).ownershipQuestions;
const files = async (from, to) => (await from.to(to, 'GET', '/api/files/places')).status;
const trustIs = (s, other, trust) => until(async () => (await s.peer(other))?.trust === trust);

test('both computers are asked after a join, and one yes gives neither side full access', async (t) => {
  const { a, b } = await pair(t);
  const onA = await a.peer(b), onB = await b.peer(a);
  assert.equal(onA.trust, 'ask'); assert.equal(onB.trust, 'ask', 'the joiner is asked too');
  assert.ok(questions(a)[b.id] && questions(b)[a.id]);
  assert.equal(onA.pairedAt, onB.pairedAt, 'both sides name the same join');
  assert.equal(await files(b, a), 403); assert.equal(await files(a, b), 403);

  assert.equal((await b.to(a, 'PATCH', `/api/connections/${b.id}`, { computerAccess: true, confirmOwnership: true })).status, 403, 'a room peer cannot answer');
  assert.equal((await a.answer(b, true, { pairedAt: onA.pairedAt - 1 })).status, 409, 'a stale answer is refused');
  assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: true, pairedAt: onA.pairedAt })).status, 400, 'Yes needs ownership confirmation');

  assert.equal((await a.answer(b, true, { pairedAt: onA.pairedAt })).status, 200);
  assert.equal((await a.peer(b)).trust, 'waiting');
  await trustIs(b, a, 'asked');
  for (const [from, to] of [[a, b], [b, a]]) {
    const seen = await from.peer(to);
    assert.equal(seen.canOpen, false); assert.equal(seen.connectionType, 'external');
    assert.equal(await files(from, to), 403, 'one-sided yes opens nothing');
  }
  assert.equal((await b.call('GET', '/api/room/devices')).data.devices.find((d) => d.deviceId === a.id).rank, 'external');

  assert.equal((await b.answer(a, true, { pairedAt: onB.pairedAt })).status, 200);
  await trustIs(a, b, 'mine');
  assert.equal((await b.peer(a)).trust, 'mine');
  assert.deepEqual(questions(a), {}); assert.deepEqual(questions(b), {});
  for (const [from, to] of [[a, b], [b, a]]) {
    const seen = await from.peer(to);
    assert.equal(seen.canOpen, true); assert.equal(seen.connectionType, 'personal'); assert.equal(seen.terminal, true, 'my computer includes the terminal');
    assert.equal(await files(from, to), 200);
  }
});

test('Keep restricted answers the request, and Mark as my computer asks again', async (t) => {
  const { a, b } = await pair(t);
  await a.answer(b, true);
  await trustIs(b, a, 'asked');
  assert.equal((await b.answer(a, false)).status, 200);
  assert.equal((await b.peer(a)).trust, 'external', 'the declined request does not come back by itself');
  assert.equal((await a.peer(b)).trust, 'waiting');
  assert.equal(await files(b, a), 403);
  await a.answer(b, true);
  await trustIs(b, a, 'asked');
  assert.equal((await b.answer(a, true)).status, 200);
  await trustIs(a, b, 'mine');

  assert.equal((await a.answer(b, false)).status, 200, 'change to restricted');
  assert.equal(await files(b, a), 403, 'lowering trust takes effect at once on this side');
  await until(async () => await files(a, b) === 403);
  assert.equal((await a.peer(b)).trust, 'external');
  await trustIs(b, a, 'waiting');
});

test('trust never spreads through a third computer', async (t) => {
  const a = await device(t), b = await device(t), c = await device(t);
  await join(a, b); await join(a, c);
  await until(async () => (await b.call('GET', '/api/room')).data.room.members.length === 3);
  for (const [x, y] of [[a, b], [b, a], [b, c], [c, b]]) assert.equal((await x.answer(y, true)).status, 200);
  await trustIs(a, b, 'mine'); await trustIs(c, b, 'mine'); await trustIs(b, c, 'mine');
  assert.equal(await files(a, b), 200); assert.equal(await files(b, c), 200); assert.equal(await files(c, b), 200);
  assert.equal(await files(a, c), 403, 'A-B and B-C give A nothing on C');
  assert.equal(await files(c, a), 403);
  assert.equal((await a.peer(c)).trust, 'ask');
  assert.equal((await c.peer(a)).trust, 'ask');
});

test('the question survives a restart, clears when the computer leaves, and an old answer cannot reach a new join', async (t) => {
  let { a, b } = await pair(t);
  const first = (await a.peer(b)).pairedAt;
  a = wire(await restart(t, a, env));
  assert.equal((await a.peer(b)).trust, 'ask', 'still asked after restart');

  assert.equal((await b.call('POST', '/api/connections/leave', {})).status, 200);
  await until(async () => !(await a.peer(b)));
  assert.deepEqual(questions(a), {}); assert.deepEqual(questions(b), {});
  const gone = await a.answer(b, true, { pairedAt: first });
  assert.equal(gone.status, 404);
  assert.match(gone.data.error, /no longer connected/);

  await join(a, b);
  const again = await a.peer(b);
  assert.equal(again.trust, 'ask');
  assert.notEqual(again.pairedAt, first);
  assert.equal((await a.answer(b, true, { pairedAt: first })).status, 409);
  assert.equal((await a.peer(b)).computerAccess, false);
});
