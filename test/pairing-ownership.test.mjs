import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, until } from './helpers/server.mjs';
import { restart } from './helpers/room-pair.mjs';

const env = { POCKET_DEV_ROOM_PING_MS: '200' };
async function device(t) {
  const s = await startServer(t, { env });
  s.cookie = (await s.login()).cookie;
  s.call = (method, url, body) => s.request(method, url, { cookie: s.cookie, body });
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  s.to = (target, method, url, body) => s.call(method, `/m/${target.id}${url}`, body);
  s.peer = async (other) => (await s.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === other.id);
  return s;
}
async function pair(t) {
  const a = await device(t), b = await device(t);
  // Old clients sent these flags; they must not grant anything now.
  const invite = (await a.call('POST', '/api/connections/invite', { connectionType: 'personal' })).data;
  const joined = await b.call('POST', '/api/connections/join', { code: invite.code, host: a.base, addresses: [b.base], name: 'Laptop', connectionType: 'personal' });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  return { a, b };
}
const questions = (s) => JSON.parse(fs.readFileSync(path.join(s.stateDir, 'connections.json'), 'utf8')).ownershipQuestions;

test('only the computer that showed the QR is asked, and Yes grants the joiner access to it alone', async (t) => {
  const { a, b } = await pair(t);
  const asked = await a.peer(b);
  assert.equal(asked.ownership, 'ask');
  assert.equal(asked.computerAccess, false);
  const host = await b.peer(a);
  assert.equal(host.ownership, 'waiting', 'the joiner waits for the host owner');
  assert.equal(host.computerAccess, false);
  assert.deepEqual(questions(b), {}, 'the joiner keeps no ownership question');
  assert.equal((await b.to(a, 'GET', '/api/files/places')).status, 403, 'unanswered means AI only');

  assert.equal((await b.to(a, 'PATCH', `/api/connections/${b.id}`, { computerAccess: true, confirmOwnership: true, joinedAt: asked.joinedAt })).status, 403, 'a room peer cannot answer');
  assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: true, confirmOwnership: true, joinedAt: asked.joinedAt - 1 })).status, 409, 'a stale answer is refused');
  assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: true, joinedAt: asked.joinedAt })).status, 400, 'Yes still needs ownership confirmation');
  assert.equal((await a.peer(b)).ownership, 'ask');

  assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: true, confirmOwnership: true, joinedAt: asked.joinedAt })).status, 200);
  assert.equal((await a.peer(b)).ownership, null);
  assert.equal((await a.peer(b)).computerAccess, true);
  await until(async () => (await b.peer(a)).ownership === null);
  const after = await b.peer(a);
  assert.equal(after.canOpen, true, 'the joiner learns the host owner said yes');
  assert.equal(after.computerAccess, false, 'the host gets no access to the joiner without its owner');
  assert.equal(after.needsApproval, true, 'the joiner can approve the host in one step');
  assert.equal((await b.to(a, 'GET', '/api/files/places')).status, 200);
  assert.equal((await a.to(b, 'GET', '/api/files/places')).status, 403);
});

test('No keeps the connection AI-only and the joiner stops waiting', async (t) => {
  const { a, b } = await pair(t);
  const { joinedAt } = await a.peer(b);
  assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: false, joinedAt })).status, 200);
  assert.equal((await a.peer(b)).ownership, null);
  await until(async () => (await b.peer(a)).ownership === null);
  assert.equal((await b.peer(a)).canOpen, false);
  assert.equal((await b.to(a, 'GET', '/api/files/places')).status, 403);
});

test('the question survives a restart, clears when the computer leaves, and an old answer cannot reach a new join', async (t) => {
  let { a, b } = await pair(t);
  const first = (await a.peer(b)).joinedAt;
  a = await restart(t, a, env);
  a.call = (method, url, body) => a.request(method, url, { cookie: a.cookie, body });
  a.peer = async (other) => (await a.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === other.id);
  assert.equal((await a.peer(b)).ownership, 'ask', 'still asked after restart');

  assert.equal((await b.call('POST', '/api/connections/leave', {})).status, 200);
  await until(async () => !(await a.peer(b)));
  assert.deepEqual(questions(a), {});
  const gone = await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: true, confirmOwnership: true, joinedAt: first });
  assert.equal(gone.status, 404);
  assert.match(gone.data.error, /no longer connected/);

  const invite = (await a.call('POST', '/api/connections/invite', {})).data;
  assert.equal((await b.call('POST', '/api/connections/join', { code: invite.code, host: a.base, addresses: [b.base] })).status, 200);
  const again = await a.peer(b);
  assert.equal(again.ownership, 'ask');
  assert.notEqual(again.joinedAt, first);
  assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: true, confirmOwnership: true, joinedAt: first })).status, 409);
  assert.equal((await a.peer(b)).computerAccess, false);
});
