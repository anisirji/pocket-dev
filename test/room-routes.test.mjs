import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRoom, routeKind } from '../src/rooms/room.js';
import { startServer, until, freePort } from './helpers/server.mjs';

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const LAN = 'http://192.168.1.5:7777', QUICK = 'https://abc-def.trycloudflare.com', DOMAIN = 'https://pd.example.com', HOST = 'http://10.0.0.1:7777';

// A room loaded from a saved room.json, with a fetch that reaches every address except those in `down`.
function fixture(t, { host = true, peer = [QUICK, LAN], mine = [HOST], urls = () => ({}) } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-room-routes-'));
  const members = host
    ? [{ deviceId: 'aaaa1111', name: 'Host', addresses: mine, role: 'host' }, { deviceId: 'bbbb2222', name: 'Peer', addresses: peer, role: 'member', hostSecret: 'h'.repeat(64), secretHash: sha('m') }]
    : [{ deviceId: 'aaaa1111', name: 'Host', addresses: peer, role: 'host' }, { deviceId: 'bbbb2222', name: 'Me', addresses: mine, role: 'member' }];
  const room = host ? { id: 'r1', hostId: 'aaaa1111', revoked: [], members } : { id: 'r1', hostId: 'aaaa1111', revoked: [], memberSecret: 'm', hostSecretHash: sha('h'), members };
  fs.writeFileSync(path.join(stateDir, 'room.json'), JSON.stringify({ deviceId: host ? 'aaaa1111' : 'bbbb2222', room, outbox: [], invitations: {} }));
  const down = new Set(), calls = [];
  const fetchImpl = async (url, options) => {
    const { origin, pathname } = new URL(url);
    calls.push({ origin, route: pathname.split('/').pop(), body: JSON.parse(options.body) });
    if (down.has(origin)) throw new TypeError('fetch failed');
    return { status: 200, json: async () => ({ ok: true }) };
  };
  const r = createRoom({ stateDir, fetchImpl, urls, settleMs: 40, allowLoopback: () => false, every: () => () => {} });
  t.after(() => { r.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });
  return { room: r, down, calls, stored: () => JSON.parse(fs.readFileSync(path.join(stateDir, 'room.json'), 'utf8')) };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('addresses are told apart by route', () => {
  assert.deepEqual([LAN, 'http://studio.local:7777', QUICK, DOMAIN, 'nonsense'].map(routeKind), ['lan', 'lan', 'quick', 'domain', null]);
});

test('a dead LAN address falls back to the internet route, which is then preferred until LAN answers again', async (t) => {
  const { room, down, calls } = fixture(t, { peer: [QUICK, LAN] });
  assert.deepEqual(room.route('bbbb2222').addresses, [LAN, QUICK], 'the local network is tried first');
  down.add(LAN);
  await room.tick();
  const pings = () => calls.filter((c) => c.route === 'ping').map((c) => c.origin);
  assert.deepEqual(pings(), [LAN, QUICK]);
  assert.equal(room.members().find((m) => m.deviceId === 'bbbb2222').status, 'online', 'the second address carried the call');
  assert.deepEqual(room.route('bbbb2222').addresses, [QUICK, LAN], 'the route that answered goes first next time');
  assert.deepEqual(room.routeStatus('bbbb2222'), { deviceId: 'bbbb2222', name: 'Peer', online: true, via: null,
    routes: { lan: 'down', quick: 'ok', domain: 'off' }, current: { kind: 'quick', address: QUICK } });
  down.delete(LAN);
  calls.length = 0;
  await room.tick();
  assert.deepEqual(pings(), [LAN], 'the timer looks at the local network first again');
  assert.deepEqual(room.route('bbbb2222').addresses, [LAN, QUICK], 'LAN is preferred again');
  assert.equal(room.routeStatus('bbbb2222').current.kind, 'lan');
  assert.equal(room.routeStatus('bbbb2222').routes.lan, 'ok');
});

test('a member reaches the others through its host, on the host route that answered', async (t) => {
  const { room, down } = fixture(t, { host: false, peer: [DOMAIN, LAN], mine: ['http://192.168.1.9:7777'] });
  down.add(LAN);
  await room.tick();
  const r = room.route('aaaa1111');
  assert.deepEqual(r.addresses, [DOMAIN, LAN]);
  room.routeResult(r, LAN, true);
  assert.deepEqual(room.route('aaaa1111').addresses, [LAN, DOMAIN], 'a caller that got through on LAN moves it first');
  assert.equal(room.routeStatus('aaaa1111').current.kind, 'lan');
});

test('Test connection tries every route itself and reports each one; nothing else is called', async (t) => {
  const { room, down, calls } = fixture(t, { peer: [LAN, QUICK] });
  down.add(LAN); down.add(QUICK);
  await room.tick();
  assert.equal(room.members().find((m) => m.deviceId === 'bbbb2222').status, 'offline');
  const before = await room.testRoutes('bbbb2222');
  assert.deepEqual([before.online, before.routes, before.current], [false, { lan: 'down', quick: 'down', domain: 'off' }, null]);
  down.delete(QUICK);
  calls.length = 0;
  const after = await room.testRoutes('bbbb2222');
  assert.deepEqual([after.online, after.routes, after.current?.kind], [true, { lan: 'down', quick: 'ok', domain: 'off' }, 'quick'], 'a working route reconnects at once');
  assert.ok(calls.every((c) => [LAN, QUICK].includes(c.origin) && c.route === 'ping'), 'only the addresses already known, and only pings');
  assert.equal(JSON.stringify(after).includes('h'.repeat(64)), false, 'no secret in the answer');
});

test('a new address waits for the network to settle, is told to the host once, and is told again after a failure', async (t) => {
  let lan = 'http://192.168.1.9:7777';
  const { room, down, calls, stored } = fixture(t, { host: false, peer: [HOST], mine: [lan], urls: () => ({ lan }) });
  const told = () => calls.filter((c) => c.route === 'notify' && c.body.type === 'address');
  for (const next of ['http://192.168.1.20:7777', 'http://10.1.1.4:7777', 'http://172.16.0.8:7777']) { lan = next; room.addressesChanged(); await pause(5); }
  await until(() => told().length === 1);
  await pause(80);
  assert.equal(told().length, 1, 'a flapping network sends one update');
  assert.deepEqual(told()[0].body.addresses, ['http://172.16.0.8:7777']);
  assert.equal(told()[0].body.secret, 'm', 'the same member secret: no new pairing');
  assert.deepEqual(stored().room.members.find((m) => m.deviceId === 'bbbb2222').addresses, ['http://172.16.0.8:7777']);

  down.add(HOST);
  lan = 'http://172.16.0.9:7777'; room.addressesChanged();
  await until(() => told().length === 2);
  await pause(60);
  down.delete(HOST);
  await room.tick();
  assert.equal(told().length, 3, 'the update that did not arrive goes out on the timer');
  assert.deepEqual(told()[2].body.addresses, ['http://172.16.0.9:7777']);
  await room.tick();
  assert.equal(told().length, 3, 'and only once');
  lan = null; room.addressesChanged(); await pause(80);
  assert.equal(told().length, 3, 'no address at all keeps the last one');
});

// Two real servers. Workspace B joins host A, both say "mine", and B shares Claude.
const fake = fileURLToPath(new URL('./helpers/fake-claude.mjs', import.meta.url));
const env = { POCKET_DEV_CLAUDE: fake, POCKET_DEV_ROOM_PING_MS: '200', POCKET_DEV_IP_POLL_MS: '100', POCKET_DEV_ADDRESS_SETTLE_MS: '200' };
async function device(t) {
  const s = await startServer(t, { env });
  s.cookie = (await s.login()).cookie;
  s.call = (method, url, body) => s.request(method, url, { cookie: s.cookie, body });
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  s.to = (target, method, url, body) => s.call(method, `/m/${target.id}${url}`, body);
  s.json = (name) => JSON.parse(fs.readFileSync(path.join(s.stateDir, name), 'utf8'));
  return s;
}
async function pair(t) {
  const a = await device(t), b = await device(t);
  const invite = await a.call('POST', '/api/connections/invite', {});
  assert.equal((await b.call('POST', '/api/connections/join', { invitation: invite.data.link, name: 'Workspace B', addresses: [b.base] })).status, 200);
  return { a, b };
}

test('a member whose LAN address changes keeps working: the host learns it, requests and shared AI reach it, no new pairing', async (t) => {
  const { a, b } = await pair(t);
  for (const [s, peer] of [[a, b], [b, a]]) assert.equal((await s.call('PATCH', `/api/connections/${peer.id}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  assert.equal((await b.call('PATCH', `/api/connections/${a.id}/ai/claude`, { enabled: true })).status, 200);
  await until(async () => (await a.to(b, 'GET', '/api/files/places')).status === 200);
  const grants = () => [a.json('connections.json').grants[b.id], b.json('connections.json').grants[a.id]];
  const before = { grants: grants(), member: b.json('room.json').room, hostRecord: a.json('room.json').room.members.find((m) => m.deviceId === b.id) };

  // B's old network address stops working, as when the laptop moves to another Wi-Fi.
  const dead = `http://127.0.0.1:${await freePort()}`;
  assert.equal((await b.call('POST', '/api/room/address', { addresses: [dead] })).status, 200);
  assert.equal((await a.to(b, 'GET', '/api/files/places')).status, 502, 'the old address reaches nothing');

  // Then its LAN address changes. B notices, and tells the host without anyone touching it.
  fs.writeFileSync(b.lanIp, 'localhost');
  const moved = `http://localhost:${b.port}`;
  await until(async () => (await a.call('GET', '/api/room')).data.room.members.find((m) => m.deviceId === b.id).addresses[0] === moved, 15000);
  await until(async () => (await a.to(b, 'GET', '/api/files/places')).status === 200);
  assert.equal((await b.to(a, 'GET', '/api/files/places')).status, 200, 'and the other way');

  const created = await a.call('POST', '/api/chat', { tool: `claude@${b.id}`, cwd: a.home });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal((await a.call('POST', `/api/chat/${created.data.id}/message`, { text: 'hello' })).status, 202);
  await until(async () => (await a.call('GET', `/api/chat/${created.data.id}`)).data.events.some((e) => e.text === 'first answer'), 15000);

  const after = b.json('room.json').room, hostRecord = a.json('room.json').room.members.find((m) => m.deviceId === b.id);
  assert.deepEqual([after.id, after.memberSecret, after.hostSecretHash], [before.member.id, before.member.memberSecret, before.member.hostSecretHash], 'the same room and secrets');
  assert.deepEqual([hostRecord.joinedAt, hostRecord.publicKey, hostRecord.secretHash], [before.hostRecord.joinedAt, before.hostRecord.publicKey, before.hostRecord.secretHash], 'the same member and identity');
  assert.deepEqual(grants(), before.grants, 'grants unchanged');
  assert.equal((await a.call('GET', '/api/room')).data.room.members.length, 2);
});

test('the Connection API reports each route from this computer, turns nothing on and carries no secret', async (t) => {
  const { a, b } = await pair(t);
  await until(async () => (await a.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === b.id)?.online);
  const tested = await a.call('POST', `/api/connections/${b.id}/routes`);
  assert.equal(tested.status, 200, JSON.stringify(tested.data));
  assert.deepEqual([tested.data.online, tested.data.routes, tested.data.current?.kind], [true, { lan: 'ok', quick: 'off', domain: 'off' }, 'lan']);
  const read = await b.call('GET', `/api/connections/${a.id}/routes`);
  assert.deepEqual([read.status, read.data.routes.lan], [200, 'ok']);
  assert.equal((await a.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === b.id).route, 'lan');
  const secrets = [a.json('room.json').room.members.find((m) => m.deviceId === b.id).hostSecret, b.json('room.json').room.memberSecret];
  for (const s of secrets) assert.equal(JSON.stringify([tested.data, read.data]).includes(s), false);
  const state = await a.status();
  assert.deepEqual([state.network.internet.kind, state.network.tunnel.status], ['off', 'off'], 'no route is turned on by a test');
  assert.equal(fs.existsSync(path.join(a.record, 'argv')), false, 'cloudflared never started');
  assert.equal((await a.request('POST', `/api/connections/${b.id}/routes`)).status, 403, 'only the logged-in owner');
  assert.equal((await a.call('GET', `/api/connections/${a.id}/routes`)).status, 404, 'not for this computer itself');
});
