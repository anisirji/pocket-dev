import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import multicastDns from 'multicast-dns';
import { createNearby } from '../src/network/nearby.js';
import { sasCode } from '../src/auth/nearby-requests.js';
import { createRoom } from '../src/rooms/room.js';
import { createBus, startRelay } from './helpers/nearby-bus.mjs';
import { startServer, until, pause } from './helpers/server.mjs';

const id = () => crypto.randomBytes(8).toString('hex');
function computer(transport, extra = {}) {
  const me = { deviceId: id(), name: 'Computer', os: 'macos', osLabel: 'macOS', members: 0, port: 7777, ips: ['192.168.1.20'], ...extra };
  let visible = true;
  const nearby = createNearby({ transport, self: () => me, discoverable: () => visible, queryEveryMs: 0, answerWaitMs: 30, ...extra.options });
  return { me, nearby, hide: () => { visible = false; nearby.announce(); } };
}

test('computers on the same network find each other by name and OS, and never list themselves', async () => {
  const bus = createBus();
  const a = computer(bus('192.168.1.20'), { name: 'Ani’s MacBook', ips: ['192.168.1.20'] });
  const b = computer(bus('192.168.1.21'), { name: 'Office PC', os: 'windows', osLabel: 'Windows 11', ips: ['192.168.1.21'], port: 7790, members: 2 });
  const c = computer(bus('192.168.1.22'), { name: 'Build box', os: 'linux', osLabel: 'Linux', ips: ['192.168.1.22'] });
  const seen = await a.nearby.list();
  assert.deepEqual(seen.map(({ name, os: system, osLabel, members }) => ({ name, os: system, osLabel, members })),
    [{ name: 'Build box', os: 'linux', osLabel: 'Linux', members: 0 }, { name: 'Office PC', os: 'windows', osLabel: 'Windows 11', members: 2 }]);
  assert.deepEqual(a.nearby.find(b.me.deviceId).addresses, ['http://192.168.1.21:7790'], 'the address comes from the A record and the SRV port');
  assert.equal(a.nearby.find(a.me.deviceId), null, 'a computer never lists itself');
  assert.equal((await c.nearby.list()).length, 2);
});

test('a computer with discovery off is not listed, and turning it off removes it at once', async () => {
  const bus = createBus();
  const a = computer(bus()), b = computer(bus()), c = computer(bus());
  assert.equal((await a.nearby.list()).length, 2);
  b.hide();
  await pause(10);
  assert.deepEqual((await a.nearby.list()).map((e) => e.deviceId), [c.me.deviceId], 'the goodbye removed it before its entry went stale');
  const d = computer(bus(), { options: { discoverable: () => false } });
  assert.ok(!(await a.nearby.list()).some((e) => e.deviceId === d.me.deviceId), 'a computer that starts hidden never answers');
  assert.ok((await d.nearby.list()).some((e) => e.deviceId === a.me.deviceId), 'a hidden computer can still look');
});

test('an entry not seen for two minutes is dropped', async () => {
  const bus = createBus();
  let clock = 1_000_000;
  const a = computer(bus(), { options: { now: () => clock } });
  const link = bus();
  const b = computer(link);
  await a.nearby.list();
  assert.ok(a.nearby.find(b.me.deviceId));
  link.muted = true;
  clock += 119_000;
  await a.nearby.list();
  assert.ok(a.nearby.find(b.me.deviceId), 'still listed just under two minutes after it last answered');
  clock += 2_000;
  assert.equal(a.nearby.find(b.me.deviceId), null, 'gone once it has been silent for two minutes');
});

test('the verification code is the same on both computers and changes when a key is swapped', () => {
  const key = () => crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const a = { publicKey: key(), nonce: crypto.randomBytes(32).toString('hex') }, b = { publicKey: key(), nonce: crypto.randomBytes(32).toString('hex') };
  const code = sasCode(a, b);
  assert.match(code, /^\d{6}$/);
  assert.equal(sasCode(b, a), code, 'both computers compute the same code');
  const attacker = { ...b, publicKey: key() };
  assert.notEqual(sasCode(a, attacker), code, 'a computer in the middle with its own key gets a different code');
  assert.notEqual(sasCode(a, { ...b, nonce: crypto.randomBytes(32).toString('hex') }), code);
  assert.notEqual(sasCode({ ...a, nonce: b.nonce }, { ...b, nonce: a.nonce }), code, 'each nonce stays tied to its own key');
});

// Two rooms in one process, wired to each other's API, so an invitation's accept runs exactly as it does between servers.
function wiredRooms(t, names) {
  const rooms = {};
  const fetchImpl = async (target, init) => {
    const url = new URL(target);
    const room = rooms[url.hostname];
    let status = 0, payload;
    await room.handleApi({ method: init.method, headers: { 'content-type': 'application/json', ...init.headers } }, null, url,
      { readJson: async () => JSON.parse(init.body), sendJson: (_res, s, body) => { status = s; payload = body; }, loggedIn: true });
    return { status, json: async () => payload };
  };
  for (const name of names) {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-nearby-'));
    t.after(() => { rooms[name].close(); fs.rmSync(stateDir, { recursive: true, force: true }); });
    rooms[name] = createRoom({ stateDir, fetchImpl, intervalMs: 60_000, allowLoopback: () => false });
  }
  return rooms;
}

test('an invitation bound to one computer’s key is useless to anyone who overhears it', async (t) => {
  const { a, b, c } = wiredRooms(t, ['a', 'b', 'c']);
  await a.create({ name: 'A', addresses: ['http://a'] });
  const { token, hosts } = await a.inviteLink({ boundKey: b.publicKey() });
  assert.deepEqual(hosts, ['http://a']);

  await assert.rejects(c.join({ code: token, host: hosts, name: 'C', addresses: ['http://c'] }), (err) => err.code === 'wrong-code', 'another computer with its own key is refused');

  // An eavesdropper that also copied B's public key still cannot prove it holds B's private key.
  const accept = async (body) => {
    let reply;
    await a.handleApi({ method: 'POST', headers: { 'content-type': 'application/json' } }, null, new URL('http://a/api/room/accept'),
      { readJson: async () => body, sendJson: (_res, status, data) => { reply = { status, data }; } });
    return reply;
  };
  const forged = await accept({ code: token, publicKey: b.publicKey(), deviceId: b.deviceId(), name: 'B', addresses: ['http://evil'], hostSecret: 'x'.repeat(64), proof: c.signMessage('anything') });
  assert.equal(forged.status, 403);
  assert.equal(forged.data.code, 'wrong-code');
  assert.equal(a.view().room.members.length, 1, 'nobody joined');

  const joined = await b.join({ code: token, host: hosts, name: 'B', addresses: ['http://b'] });
  assert.equal(joined.room.hostId, a.deviceId(), 'the refusals did not spend the invitation; the bound computer joins');
  await assert.rejects(c.join({ code: token, host: hosts, name: 'C', addresses: ['http://c'] }), (err) => err.code === 'used-code');
});

// ---- Real servers on a test relay ----------------------------------------------------------------------------------

let relay;
const PING = { POCKET_DEV_ROOM_PING_MS: '200' };
async function device(t, name, env = {}) {
  relay ??= await startRelay();
  const s = await startServer(t, { displayName: name, env: { ...PING, POCKET_DEV_NEARBY_RELAY: relay.address, ...env } });
  s.name = name;
  s.id = (await s.local('GET', '/api/connections')).data.deviceId;
  s.summary = async () => (await s.local('GET', '/api/connections')).data;
  s.nearby = async () => (await s.local('GET', '/api/nearby')).data;
  s.connect = (other) => s.local('POST', `/api/nearby/${other.id}/connect`, {});
  s.act = (requestId, action) => s.local('POST', `/api/nearby/requests/${requestId}/${action}`, {});
  s.incoming = async () => (await s.summary()).nearby.incoming;
  s.outgoing = async () => (await s.summary()).nearby.outgoing;
  s.saved = () => ({ room: JSON.parse(fs.readFileSync(path.join(s.stateDir, 'room.json'), 'utf8')).room,
    grants: JSON.parse(fs.readFileSync(path.join(s.stateDir, 'connections.json'), 'utf8')).grants });
  return s;
}
test.after(() => relay?.close());
const sees = (b, a) => until(async () => (await b.nearby()).devices.some((d) => d.deviceId === a.id), 15000);
async function linkJoin(host, joiner) {
  const invite = await host.local('POST', '/api/connections/invite', { route: 'wifi' });
  assert.equal((await joiner.local('POST', '/api/connections/join', { invitation: invite.data.link })).status, 200);
}
// B asks A; A sees the request. Returns both request ids.
async function ask(b, a) {
  await sees(b, a);
  const sent = await b.connect(a);
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.outgoing.state, 'waiting');
  let request;
  await until(async () => { request = (await a.incoming()).find((r) => r.deviceId === b.id && r.state === 'asked'); return request; });
  assert.equal(request.name, b.name);
  assert.equal(request.osLabel, (await b.summary()).computers.find((c) => c.self).device.osLabel);
  assert.equal(request.code, undefined, 'no code before the owner accepts');
  return { mine: sent.data.outgoing.requestId, theirs: request.requestId };
}
async function verify(b, a, ids) {
  assert.equal((await a.act(ids.theirs, 'accept')).status, 200);
  let out;
  await until(async () => { out = await b.outgoing(); return out.state === 'verify'; });
  const inc = (await a.incoming()).find((r) => r.requestId === ids.theirs);
  assert.match(out.code, /^\d{6}$/);
  assert.equal(inc.code, out.code, 'both computers show the same code');
  return out.code;
}
async function confirmBoth(b, a, ids) {
  assert.equal((await a.act(ids.theirs, 'confirm')).status, 200);
  assert.equal((await b.act(ids.mine, 'confirm')).status, 200);
  await until(async () => (await b.outgoing())?.state === 'done' && (await a.incoming()).find((r) => r.requestId === ids.theirs)?.state === 'done', 15000);
}
const nothingStored = (...list) => { for (const s of list) { const { room, grants } = s.saved(); assert.equal(room, null, `${s.name} has no network`); assert.deepEqual(grants, {}, `${s.name} has no grants`); } };
async function asksOwnership(x, y) {
  await until(async () => (await x.summary()).computers.find((c) => c.deviceId === y.id)?.trust === 'ask');
}

test('nearby: a declined request stores nothing on either computer', async (t) => {
  const a = await device(t, 'Alpha'), b = await device(t, 'Beta');
  await sees(b, a);
  const entry = (await b.nearby()).devices.find((d) => d.deviceId === a.id);
  assert.equal(entry.name, 'Alpha');
  assert.equal(entry.connected, false);
  assert.ok(!(await b.nearby()).devices.some((d) => d.deviceId === b.id), 'a server never lists itself');
  const ids = await ask(b, a);
  assert.equal((await a.act(ids.theirs, 'decline')).status, 200);
  await until(async () => (await b.outgoing()).state === 'declined');
  nothingStored(a, b);
});

test('nearby: cancelling at the code check, on either side, stores nothing', async (t) => {
  const a = await device(t, 'Alpha'), b = await device(t, 'Beta');
  let ids = await ask(b, a);
  await verify(b, a, ids);
  assert.equal((await a.act(ids.theirs, 'confirm')).status, 200);
  assert.equal((await b.act(ids.mine, 'cancel')).status, 200, 'the codes did not match on B');
  await until(async () => (await a.incoming()).find((r) => r.requestId === ids.theirs)?.state === 'cancelled');
  nothingStored(a, b);

  ids = await ask(b, a);
  await verify(b, a, ids);
  assert.equal((await b.act(ids.mine, 'confirm')).status, 200);
  assert.equal((await a.act(ids.theirs, 'cancel')).status, 200, 'the codes did not match on A');
  await until(async () => (await b.outgoing()).state === 'cancelled');
  await pause(500);
  nothingStored(a, b);
});

test('nearby: with no connections on either side, the requester joins, and both are asked about ownership', async (t) => {
  const a = await device(t, 'Alpha'), b = await device(t, 'Beta');
  const ids = await ask(b, a);
  await verify(b, a, ids);
  await confirmBoth(b, a, ids);
  assert.equal(b.saved().room.hostId, a.id, 'B joined A');
  await asksOwnership(a, b);
  await asksOwnership(b, a);
  assert.equal((await b.nearby()).devices.find((d) => d.deviceId === a.id)?.connected ?? true, true, 'a connected computer is marked');
});

test('nearby: the computer with no connections joins the one that has them, either way round', async (t) => {
  const a = await device(t, 'Alpha'), b = await device(t, 'Beta'), c = await device(t, 'Gamma');
  await linkJoin(a, c);
  let ids = await ask(b, a);
  await verify(b, a, ids);
  await confirmBoth(b, a, ids);
  assert.equal(b.saved().room.hostId, a.id, 'B joined A’s network');
  assert.deepEqual(a.saved().room.members.map((m) => m.deviceId).sort(), [a.id, b.id, c.id].sort());
  await asksOwnership(a, b);
  await asksOwnership(b, a);

  const d = await device(t, 'Delta');
  // D (no connections) asks B (in A's network): D joins that network.
  ids = await ask(d, b);
  await verify(d, b, ids);
  await confirmBoth(d, b, ids);
  assert.equal(d.saved().room.hostId, a.id, 'D joined the network B belongs to');
  await asksOwnership(d, b);
  await asksOwnership(b, d);
});

test('nearby: a requester with connections is joined by a computer that has none', async (t) => {
  const a = await device(t, 'Alpha'), b = await device(t, 'Beta'), c = await device(t, 'Gamma');
  await linkJoin(b, c);
  const ids = await ask(b, a);
  await verify(b, a, ids);
  await confirmBoth(b, a, ids);
  assert.equal(a.saved().room.hostId, b.id, 'A joined B’s network');
  await asksOwnership(a, b);
  await asksOwnership(b, a);
});

test('nearby: with connections on both sides nothing is sent until the requester leaves its network', async (t) => {
  const a = await device(t, 'Alpha'), b = await device(t, 'Beta'), c = await device(t, 'Gamma'), d = await device(t, 'Delta');
  await linkJoin(a, c);
  await linkJoin(b, d);
  await until(async () => (await b.nearby()).devices.find((x) => x.deviceId === a.id)?.members === 1, 15000);
  const refused = await b.connect(a);
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, 'existing-connections');
  assert.equal(refused.data.count, 1);
  await pause(300);
  assert.deepEqual(await a.incoming(), [], 'A was never asked');
  const before = b.saved().room;
  assert.deepEqual(before.members.map((m) => m.deviceId).sort(), [b.id, d.id].sort(), 'B kept its connections');

  assert.equal((await b.local('POST', '/api/connections/leave', { roomId: before.id, handoverTo: d.id, confirmed: true })).status, 200);
  const ids = await ask(b, a);
  await verify(b, a, ids);
  await confirmBoth(b, a, ids);
  assert.equal(b.saved().room.hostId, a.id, 'after leaving, B joined A’s network');
});

// ---- The peer routes refuse what a stranger can send ------------------------------------------------------------

function stranger(to) {
  const keys = crypto.generateKeyPairSync('ed25519');
  const from = crypto.randomBytes(8).toString('hex');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
  const seal = (message, key = keys.privateKey) => {
    const text = JSON.stringify({ ...message, from, to, time: Date.now(), id: crypto.randomBytes(16).toString('hex') });
    return { message: text, signature: crypto.sign(null, Buffer.from(`pocketdev-nearby-v1\n${text}`), key).toString('base64') };
  };
  const request = () => seal({ type: 'request', name: `Stranger ${from.slice(0, 4)}`, os: 'linux', osLabel: 'Linux', publicKey, commit: crypto.randomBytes(32).toString('hex'), members: 0 });
  return { from, publicKey, keys, seal, request };
}
const peerPost = (s, route, body) => s.request('POST', `/api/nearby/${route}`, { body });

test('nearby: open requests are capped, and every follow-up must carry the requester’s signature', async (t) => {
  const a = await device(t, 'Alpha', { POCKET_DEV_PEER_LOCK_MS: '60000' });
  const first = stranger(a.id);
  const answer = await peerPost(a, 'request', first.request());
  assert.equal(answer.status, 200, JSON.stringify(answer.data));
  const reply = JSON.parse(answer.data.message);
  assert.equal(reply.type, 'reply');
  assert.ok(crypto.verify(null, Buffer.from(`pocketdev-nearby-v1\n${answer.data.message}`), reply.publicKey, Buffer.from(answer.data.signature, 'base64')), 'A signs its answer');

  const update = (message, key) => peerPost(a, 'update', first.seal({ requestId: reply.requestId, ...message }, key));
  const other = crypto.generateKeyPairSync('ed25519');
  assert.equal((await update({ type: 'status' }, other.privateKey)).status, 403, 'a follow-up signed with another key is refused');
  assert.equal((await peerPost(a, 'update', { message: first.seal({ type: 'status', requestId: reply.requestId }).message })).status, 403, 'an unsigned follow-up is refused');
  const once = first.seal({ type: 'status', requestId: reply.requestId });
  assert.equal((await peerPost(a, 'update', once)).status, 200);
  assert.equal((await peerPost(a, 'update', once)).status, 403, 'a replayed follow-up is refused');
  assert.equal((await update({ type: 'reveal', nonce: crypto.randomBytes(32).toString('hex') })).status, 400, 'a nonce that does not match the commitment is refused');

  for (let i = 0; i < 4; i++) assert.equal((await peerPost(a, 'request', stranger(a.id).request())).status, 200);
  const flood = await peerPost(a, 'request', stranger(a.id).request());
  assert.equal(flood.status, 429, 'a sixth open request is refused');
  assert.equal(flood.data.code, 'too-many-requests');
  assert.equal((await a.incoming()).length, 5);
  const spoof = stranger(a.id);
  const spoofed = JSON.parse(spoof.request().message);
  spoofed.from = first.from;
  const text = JSON.stringify(spoofed);
  const asFirst = await peerPost(a, 'request', { message: text, signature: crypto.sign(null, Buffer.from(`pocketdev-nearby-v1\n${text}`), spoof.keys.privateKey).toString('base64') });
  assert.equal(asFirst.status, 409, 'another key cannot replace a computer’s open request');
  nothingStored(a);
});

// ---- Real multicast ---------------------------------------------------------------------------------------------

async function multicastWorks(port) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  try {
    socket.bind(port);
    await once(socket, 'listening');
    socket.addMembership('224.0.0.251');
    socket.setMulticastLoopback(true);
    const heard = once(socket, 'message');
    socket.send('probe', port, '224.0.0.251');
    return await Promise.race([heard.then(() => true), pause(1000).then(() => false)]);
  } catch { return false; } finally { socket.close(); }
}

test('real multicast: two computers find each other over mDNS', async (t) => {
  const port = 40000 + crypto.randomInt(20000);
  if (!await multicastWorks(port)) return t.skip('multicast is not available here');
  const a = computer(multicastDns({ port }), { name: 'Multicast A' });
  const b = computer(multicastDns({ port }), { name: 'Multicast B' });
  t.after(() => { a.nearby.close(); b.nearby.close(); });
  await until(async () => (await a.nearby.list()).some((e) => e.deviceId === b.me.deviceId), 5000);
  assert.equal(a.nearby.find(b.me.deviceId).name, 'Multicast B');
});
