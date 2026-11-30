import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createConnections } from '../src/auth/connections.js';
import { createRoom } from '../src/rooms/room.js';
import { createSecureChannel } from '../src/network/secure-channel.js';
import { Chat } from '../src/chat/chat.js';
import { createWorkspaceTools } from '../src/chat/workspace-tools.js';

function fixture(t, { installed = () => ({ claude: true, codex: true }), supported = () => ['claude', 'codex'], savedState, profile } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-connections-unit-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const keys = crypto.generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
  if (savedState) fs.writeFileSync(path.join(stateDir, 'connections.json'), JSON.stringify(savedState));
  let members = [{ deviceId: 'aaaa', name: 'This computer', status: 'online' }, { deviceId: 'bbbb', name: 'Peer', status: 'offline', publicKey }];
  const listeners = [], drop = [], pair = [];
  let resolver, keyResolver, advertised;
  const room = {
    members: () => members, deviceId: () => 'aaaa', legacyMembers: [],
    setAccessResolver: (fn, keys) => { resolver = fn; keyResolver = keys; }, setLocalAccess: (value) => { advertised = value; },
    onChange: (fn) => listeners.push(fn), onDrop: (fn) => drop.push(fn), onPair: (fn) => pair.push(fn),
  };
  const connections = createConnections({ room, profile, stateDir, installed, supported, schemas: async () => ({ claude: [] }) });
  const call = async (method, route, body, { owner = true, origin } = {}) => {
    let result;
    await connections.handleApi({ method, ...(origin && { roomPeer: { origin } }) }, {}, new URL(route, 'http://local'), {
      owner, readJson: async () => body || {}, sendJson: (_res, status, value) => { result = { status, body: value }; },
    });
    return result;
  };
  return { stateDir, room, connections, call, publicKey, resolver: (id) => resolver(id), pin: (id) => keyResolver(id),
    add: (deviceId) => members.push({ deviceId, name: deviceId, status: 'offline', publicKey }),
    refresh: () => listeners.forEach((fn) => fn()),
    peerSays: (access) => { members[1].access = { aaaa: access }; listeners.forEach((fn) => fn()); },
    advertised: () => advertised, pair: () => pair.forEach((fn) => fn({ deviceId: 'bbbb' })),
    remove: () => { members = members.slice(0, 1); listeners.forEach((fn) => fn()); }, leave: () => { members = []; } };
}

test('computers carry device details, and with no network this computer is named by the display name', async (t) => {
  const device = { os: 'windows', osLabel: 'Windows 11', hostname: 'DESKTOP-7Q2' };
  const f = fixture(t, { profile: { current: () => ({ name: 'Ani', device }) } });
  f.room.members()[1].device = { os: 'macos', osLabel: 'macOS', hostname: 'anis-mbp' };
  const inNetwork = (await f.connections.summary()).computers;
  assert.deepEqual(inNetwork.map((c) => [c.name, c.device?.osLabel ?? null]), [['This computer', null], ['Peer', 'macOS']]);
  f.leave();
  const [self] = (await f.connections.summary()).computers;
  assert.equal(self.name, 'Ani');
  assert.deepEqual(self.device, device);
  assert.equal(self.self, true);
});

test('installed Claude can be shared without an API-key or subscription gate', async (t) => {
  const f = fixture(t);
  assert.equal((await f.call('PATCH', '/api/connections/providers/claude', { enabled: true })).status, 200);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { ai: ['claude'] })).status, 200);
  assert.equal(f.connections.allowed('bbbb', 'claude'), true);
  assert.equal(f.connections.allowed('bbbb', 'codex'), false);
  assert.equal(f.resolver('bbbb').computerAccess, false);
  assert.equal(f.pin('bbbb'), f.publicKey);
  const directory = await f.call('GET', '/api/ai/providers', undefined, { origin: 'bbbb', owner: false });
  assert.equal(directory.status, 200);
  assert.deepEqual(directory.body.providers.map((p) => p.type), ['claude']);
  assert.equal(JSON.stringify(directory.body).includes('publicKey'), false);
});

test('sharing with all computers includes later members, survives reload and never grants computer access', async (t) => {
  const f = fixture(t); f.add('cccc');
  const result = await f.call('PATCH', '/api/connections/providers/claude', { enabled: true, allComputers: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.sharingAll, true);
  for (const id of ['bbbb', 'cccc']) {
    assert.equal(f.connections.allowed(id, 'claude'), true);
    assert.equal(f.connections.allowed(id, 'codex'), false);
    assert.equal(f.resolver(id).computerAccess, false);
    assert.equal(f.pin(id), f.publicKey);
  }
  f.add('dddd'); f.refresh();
  assert.equal(f.connections.allowed('dddd', 'claude'), true);
  assert.deepEqual(f.advertised().dddd.ai, ['claude']);
  assert.equal(f.resolver('dddd').computerAccess, false);
  assert.equal((await f.connections.summary()).providers.claude.sharingAll, true);
  const savedState = JSON.parse(fs.readFileSync(path.join(f.stateDir, 'connections.json')));
  const reloaded = fixture(t, { savedState }); reloaded.add('eeee'); reloaded.refresh();
  assert.equal(reloaded.connections.allowed('eeee', 'claude'), true);
  assert.equal(reloaded.resolver('eeee').computerAccess, false);
});

test('global stop removes current and future AI grants; disconnected computers stay disconnected', async (t) => {
  const f = fixture(t); f.add('cccc');
  await f.call('DELETE', '/api/connections/cccc');
  await f.call('PATCH', '/api/connections/providers/claude', { enabled: true, allComputers: true });
  assert.equal(f.connections.allowed('cccc', 'claude'), false);
  await f.call('POST', '/api/connections/cccc/reconnect'); f.refresh();
  assert.equal(f.connections.allowed('cccc', 'claude'), false, 'reconnecting restores no grants');
  await f.call('PATCH', '/api/connections/providers/claude', { enabled: false, allComputers: true });
  f.add('dddd'); f.refresh();
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
  assert.equal(f.connections.allowed('dddd', 'claude'), false);
  assert.deepEqual(f.resolver('bbbb').ai, []);
  await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true });
  assert.equal(f.connections.allowed('dddd', 'claude'), false, 'an individual grant does not restore the sharing default');
});

test('legacy provider enablement and invalid or unauthorized defaults never expand sharing', async (t) => {
  const f = fixture(t, { savedState: { version: 1, providers: { claude: true }, grants: {} } });
  f.add('cccc'); f.refresh();
  assert.equal(f.connections.allowed('cccc', 'claude'), false);
  for (const options of [{ owner: false }, { origin: 'bbbb' }]) {
    assert.equal((await f.call('PATCH', '/api/connections/providers/claude', { enabled: true, allComputers: true }, options)).status, 403);
  }
  assert.equal((await f.call('PATCH', '/api/connections/providers/claude', { enabled: true, allComputers: 'yes' })).status, 400);
  assert.equal((await f.connections.summary()).providers.claude.sharingAll, false);
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
});

test('one sharing action makes AI discoverable only to its selected computer and can revoke it', async (t) => {
  const f = fixture(t); f.add('cccc');
  const shared = await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true });
  assert.equal(shared.status, 200);
  assert.equal(shared.body.enabled, true);
  assert.equal(f.connections.allowed('bbbb', 'claude'), true);
  assert.equal(f.connections.allowed('cccc', 'claude'), false);
  assert.equal(f.connections.allowed('bbbb', 'codex'), false);
  assert.equal(f.resolver('bbbb').computerAccess, false);
  const directory = await f.call('GET', '/api/ai/providers', undefined, { origin: 'bbbb', owner: false });
  assert.deepEqual(directory.body.providers.map((provider) => provider.type), ['claude']);
  assert.deepEqual(f.advertised().bbbb.ai, ['claude']);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: false })).body.enabled, false);
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
  assert.deepEqual(f.advertised().bbbb.ai, []);
});

test('sharing after a global stop restores only the selected recipient and preserves other providers', async (t) => {
  const f = fixture(t); f.add('cccc');
  await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true });
  await f.call('PATCH', '/api/connections/cccc/ai/claude', { enabled: true });
  await f.call('PATCH', '/api/connections/cccc/ai/codex', { enabled: true });
  await f.call('PATCH', '/api/connections/providers/claude', { enabled: false });
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
  await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true });
  assert.equal(f.connections.allowed('bbbb', 'claude'), true);
  assert.equal(f.connections.allowed('cccc', 'claude'), false);
  assert.equal(f.connections.allowed('cccc', 'codex'), true);
  assert.deepEqual(f.resolver('cccc').ai, ['codex']);
});

test('single-action sharing rejects unauthorized, disconnected and unsupported grants without changing permissions', async (t) => {
  const f = fixture(t);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true }, { owner: false })).status, 403);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true }, { origin: 'bbbb' })).status, 403);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: 'yes' })).status, 400);
  assert.equal((await f.call('PATCH', '/api/connections/aaaa/ai/claude', { enabled: true })).status, 409);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb/ai/antigravity', { enabled: true })).status, 409);
  await f.call('DELETE', '/api/connections/bbbb');
  assert.equal((await f.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true })).status, 409);
  assert.equal(f.connections.connected('bbbb'), false);
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
  const unavailable = fixture(t, { installed: () => ({}) });
  assert.equal((await unavailable.call('PATCH', '/api/connections/bbbb/ai/claude', { enabled: true })).status, 409);
  assert.equal((await unavailable.connections.summary()).providers.claude.enabled, false);
});

test('only the target owner can grant computer access, with explicit ownership confirmation', async (t) => {
  const f = fixture(t);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { computerAccess: true })).status, 400);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { computerAccess: true, confirmOwnership: true }, { origin: 'bbbb' })).status, 403);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { computerAccess: true, confirmOwnership: true })).status, 200);
  assert.equal(f.advertised().bbbb.computerAccess, true, 'this side announces its own answer');
  assert.equal(f.resolver('bbbb').computerAccess, false, 'one yes is not enough');
  f.peerSays({ computerAccess: true, trustedAt: 1 });
  assert.equal(f.resolver('bbbb').computerAccess, true, 'both yes is full access');
  assert.equal(f.connections.trusted('bbbb'), true);
  await f.call('PATCH', '/api/connections/bbbb', { computerAccess: false });
  assert.equal(f.resolver('bbbb').computerAccess, false, 'the other side cannot keep access after this side says no');
});

test('an announced yes alone never grants access, and terminal access needs its own confirmed switch', async (t) => {
  const f = fixture(t);
  f.peerSays({ computerAccess: true, trustedAt: 5 });
  assert.equal(f.resolver('bbbb').computerAccess, false);
  assert.equal(f.connections.terminal('bbbb'), false);
  const asked = (await f.connections.summary()).computers.find((c) => c.deviceId === 'bbbb');
  assert.equal(asked.trust, 'asked'); assert.equal(asked.canOpen, false); assert.equal(asked.terminal, false);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { terminal: true })).status, 400, 'turning terminal on needs confirmation');
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { terminal: 'yes', confirmTerminal: true })).status, 400);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { terminal: true, confirmTerminal: true }, { origin: 'bbbb' })).status, 403);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { terminal: true, confirmTerminal: true })).status, 200);
  assert.equal(f.connections.terminal('bbbb'), true);
  assert.equal(f.resolver('bbbb').computerAccess, false, 'terminal access is not computer access');
  const first = f.connections.terminalScope('bbbb');
  await f.call('PATCH', '/api/connections/bbbb', { terminal: true, confirmTerminal: true });
  assert.equal(f.connections.terminalScope('bbbb'), first, 'on stays the same permission');
  await f.call('PATCH', '/api/connections/bbbb', { terminal: false });
  assert.equal(f.connections.terminalScope('bbbb'), null);
  await new Promise((resolve) => setTimeout(resolve, 2));
  await f.call('PATCH', '/api/connections/bbbb', { terminal: true, confirmTerminal: true });
  assert.notEqual(f.connections.terminalScope('bbbb'), first, 'on again is a new permission');
  await f.call('DELETE', '/api/connections/bbbb');
  assert.equal(f.connections.terminal('bbbb'), false);
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { terminal: true, confirmTerminal: true })).status, 409, 'a disconnected computer cannot be given terminal access');
  assert.equal((await f.call('PATCH', '/api/connections/bbbb', { computerAccess: true, confirmOwnership: true })).status, 409);
  assert.equal(f.connections.connected('bbbb'), false, 'a change never quietly undoes a disconnect');
});

test('disconnect revokes access and provider sessions; reconnect restores no previous permissions', async (t) => {
  const f = fixture(t); let changes = 0;
  f.connections.onChange(() => changes++);
  await f.call('PATCH', '/api/connections/providers/claude', { enabled: true });
  await f.call('PATCH', '/api/connections/bbbb', { computerAccess: true, confirmOwnership: true, ai: ['claude'] });
  await f.call('DELETE', '/api/connections/bbbb');
  assert.equal(f.connections.connected('bbbb'), false);
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
  assert.equal(f.resolver('bbbb').computerAccess, false);
  assert.equal((await f.call('POST', '/api/connections/bbbb/reconnect')).status, 200);
  assert.equal(f.connections.connected('bbbb'), true);
  assert.equal(f.connections.allowed('bbbb', 'claude'), false);
  assert.equal(f.resolver('bbbb').computerAccess, false);
  assert.ok(changes >= 4);
  f.remove();
  assert.equal(f.connections.connected('bbbb'), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.stateDir, 'connections.json'))).grants.bbbb, undefined);
});

test('a fresh pairing pins the peer identity and grants no computer access', (t) => {
  const f = fixture(t);
  f.pair();
  assert.equal(f.resolver('bbbb').computerAccess, false);
  assert.equal(f.pin('bbbb'), f.publicKey);
  assert.equal(f.advertised().bbbb.computerAccess, false);
  assert.equal(f.advertised().bbbb.trustedAt, undefined, 'no request without a yes');
});

function identities() {
  const keys = new Map(['aaaa', 'bbbb'].map((id) => [id, crypto.generateKeyPairSync('ed25519')]));
  const room = (id) => ({ deviceId: () => id,
    signMessage: (message) => crypto.sign(null, Buffer.from(message), keys.get(id).privateKey).toString('base64'),
    verifyMessage: (peer, message, signature) => crypto.verify(null, Buffer.from(message), keys.get(peer).publicKey, Buffer.from(signature, 'base64')),
  });
  return room;
}
test('relayed AI data is encrypted and rejects alteration, replay, and a forged source identity', () => {
  const room = identities();
  const consumer = createSecureChannel({ room: room('aaaa'), peerId: 'bbbb', consumer: true });
  const provider = createSecureChannel({ room: room('bbbb'), peerId: 'aaaa', consumer: false });
  const hello = provider.serverHello(consumer.publicKey); consumer.acceptHello(hello);
  const message = consumer.seal({ t: 'tool-result', result: 'PRIVATE PROJECT' });
  assert.equal(message.includes('PRIVATE PROJECT'), false);
  const altered = JSON.parse(message); altered.body = Buffer.from('tampered').toString('base64');
  assert.throws(() => provider.open(JSON.stringify(altered)));
  assert.deepEqual(provider.open(message), { t: 'tool-result', result: 'PRIVATE PROJECT' });
  assert.throws(() => provider.open(message), /replayed/);
  assert.deepEqual(consumer.open(provider.seal({ t: 'done' })), { t: 'done' });
  const other = createSecureChannel({ room: room('aaaa'), peerId: 'bbbb', consumer: true });
  assert.throws(() => other.acceptHello(hello), /verified/);
});

test('legacy state and project copies survive migration without inheriting admin privileges', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-legacy-unit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copy = path.join(root, 'collaborator-workspaces', 'saved'); fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'work.txt'), 'valuable unfinished work');
  fs.writeFileSync(path.join(root, 'room.json'), JSON.stringify({ deviceId: 'aaaa', room: { id: 'room', hostId: 'aaaa', revoked: [], members: [
    { deviceId: 'aaaa', name: 'Owner', level: 'admin', role: 'host', addresses: ['http://owner'], joinedAt: 1 },
    { deviceId: 'bbbb', name: 'Legacy peer', level: 'admin', role: 'member', addresses: ['http://peer'], joinedAt: 1 },
  ] }, outbox: [] }));
  const room = createRoom({ stateDir: root, every: () => () => {}, fetchImpl: async () => ({ status: 200, json: async () => ({}) }) });
  createConnections({ room, stateDir: root });
  assert.deepEqual(room.view().room.trustedAdmins, []);
  assert.equal(fs.readFileSync(path.join(copy, 'work.txt'), 'utf8'), 'valuable unfinished work');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'room.json'))).deviceId, 'aaaa');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'connections.json'))).migration.legacyDeviceIds.length, 2);
});

test('workspace operations support chunked reads, owner questions, directories, and hard-link write protection', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-tools-unit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'project'); fs.mkdirSync(cwd);
  const outside = path.join(root, 'outside'); fs.writeFileSync(outside, 'private');
  fs.linkSync(outside, path.join(cwd, 'link'));
  fs.writeFileSync(path.join(cwd, 'large'), 'a'.repeat(300000) + 'tail');
  const chat = Chat.create({ tool: 'claude', cwd, settings: {} }, root); chat.startTurn();
  const tools = createWorkspaceTools(chat);
  t.after(() => { tools.close(); chat.closed = true; clearTimeout(chat.persistTimer); });
  assert.equal(await tools.execute('read_file', { path: 'large', offset: 300000, length: 4 }), 'tail');
  const directory = tools.execute('create_directory', { path: 'src' });
  chat.answer([...chat.requests.keys()][0], { decision: 'allow' }); await directory;
  assert.ok(fs.statSync(path.join(cwd, 'src')).isDirectory());
  const question = tools.execute('ask_user', { question: 'Which framework?', choices: ['React', 'Vue'] });
  chat.answer([...chat.requests.keys()][0], { answers: { answer: ['Vue'] } }); assert.equal(await question, 'Vue');
  const writing = tools.execute('write_file', { path: 'link', content: 'must not write' });
  chat.answer([...chat.requests.keys()][0], { decision: 'allow' });
  await assert.rejects(writing, /hard-linked/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'private');
});

test('real Room pairing signs identities end to end without granting transitive computer access', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-pair-unit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const devices = new Map();
  const transport = async (url, options) => {
    const target = devices.get(new URL(url).origin); let result;
    await target.room.handleApi({ method: options.method, headers: options.headers }, {}, new URL(url), {
      readJson: async () => JSON.parse(options.body), sendJson: (_res, status, body) => { result = { status, body }; },
    });
    return { status: result.status, json: async () => result.body };
  };
  const make = (name) => {
    const address = `http://${name}`, stateDir = path.join(root, name);
    const room = createRoom({ stateDir, urls: () => ({ lan: address }), every: () => () => {}, fetchImpl: transport });
    const connections = createConnections({ room, stateDir });
    const call = async (method, route, body) => {
      let result;
      await connections.handleApi({ method }, {}, new URL(route, address), { owner: true, readJson: async () => body,
        sendJson: (_res, status, body) => { result = { status, body }; } });
      assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body;
    };
    const computer = { room, connections, call, address }; devices.set(address, computer); return computer;
  };
  const a = make('host'), b = make('personal'), c = make('external');
  await a.room.create({ addresses: [a.address] });
  await b.call('POST', '/api/connections/join', { code: a.room.invite({}).code, host: a.address, addresses: [b.address] });
  await a.call('PATCH', `/api/connections/${b.room.deviceId()}`, { computerAccess: true, confirmOwnership: true });
  await b.call('PATCH', `/api/connections/${a.room.deviceId()}`, { computerAccess: true, confirmOwnership: true });
  await c.call('POST', '/api/connections/join', { code: a.room.invite({}).code, host: a.address, addresses: [c.address], connectionType: 'personal' });
  await b.room.tick();
  assert.equal(a.connections.grant(c.room.deviceId()).computerAccess, false, 'a stale connectionType flag from a joiner grants nothing');
  assert.equal(b.connections.grant(c.room.deviceId()).computerAccess, false, 'personal trust does not extend to new members');
  const route = b.room.route(a.room.deviceId());
  const headers = { 'x-room-id': route.roomId, 'x-room-sender': route.sender, 'x-room-secret': route.secret, 'x-room-from': b.room.deviceId(),
    ...b.room.signRequest(a.room.deviceId(), 'GET', '/api/files/places') };
  const principal = a.room.authPeerRequest(headers, { method: 'GET', path: '/api/files/places' });
  assert.equal(principal.level, 'admin');
  assert.throws(() => a.room.authPeerRequest(headers, { method: 'GET', path: '/api/files/places' }), /already used/);
  const wrongTarget = { ...headers, ...b.room.signRequest(c.room.deviceId(), 'GET', '/api/files/places') };
  assert.throws(() => a.room.authPeerRequest(wrongTarget, { method: 'GET', path: '/api/files/places' }), /signed/);
  await a.call('PATCH', `/api/connections/${b.room.deviceId()}`, { computerAccess: false });
  const revoked = { ...headers, ...b.room.signRequest(a.room.deviceId(), 'GET', '/api/files/places') };
  assert.equal(a.room.authPeerRequest(revoked, { method: 'GET', path: '/api/files/places' }).level, 'external');
});

test('shared workspace permissions honor Plan, Accept edits, Never ask and explicitly selected Bypass', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-modes-unit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const chat = Chat.create({ tool: 'claude', cwd: root, settings: { mode: 'plan' } }, root); chat.startTurn();
  const tools = createWorkspaceTools(chat);
  t.after(() => { tools.close(); chat.closed = true; clearTimeout(chat.persistTimer); });
  await assert.rejects(tools.execute('write_file', { path: 'work.txt', content: 'plan must not write' }), /read only/);
  assert.equal(fs.existsSync(path.join(root, 'work.txt')), false);
  chat.settings.mode = 'acceptEdits';
  await tools.execute('write_file', { path: 'work.txt', content: 'edits approved by mode' });
  assert.equal(chat.requests.size, 0);
  chat.settings.mode = 'dontAsk';
  await assert.rejects(tools.execute('write_file', { path: 'work.txt', content: 'unapproved' }), /never ask/);
  assert.equal(fs.readFileSync(path.join(root, 'work.txt'), 'utf8'), 'edits approved by mode');
  chat.settings.mode = 'bypassPermissions';
  await tools.execute('write_file', { path: 'work.txt', content: 'explicitly approved by mode' });
  assert.equal(chat.requests.size, 0);
  assert.equal(fs.readFileSync(path.join(root, 'work.txt'), 'utf8'), 'explicitly approved by mode');
  await assert.rejects(tools.execute('write_file', { path: '../outside', content: 'must stay inside' }), /outside/);
});

test('cancelling one expired tool approval prevents its write without closing other workspace operations', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-tool-expiry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const chat = Chat.create({ tool: 'claude', cwd: root, settings: {} }, root); chat.startTurn();
  const tools = createWorkspaceTools(chat);
  t.after(() => { tools.close(); chat.closed = true; clearTimeout(chat.persistTimer); });
  const request = new AbortController();
  const writing = tools.execute('write_file', { path: 'late.txt', content: 'must not appear' }, { signal: request.signal });
  const requestId = [...chat.requests.keys()][0];
  request.abort();
  await assert.rejects(writing, /no longer active/);
  assert.equal(chat.requests.size, 0);
  chat.answer(requestId, { decision: 'allow' });
  assert.equal(fs.existsSync(path.join(root, 'late.txt')), false);
  fs.writeFileSync(path.join(root, 'current.txt'), 'still active');
  assert.equal(await tools.execute('read_file', { path: 'current.txt' }), 'still active');
});
