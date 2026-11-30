import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { startServer, until } from './helpers/server.mjs';
import { workspaceAccess } from './helpers/workspace-access.mjs';
import { Chat } from '../src/chat/chat.js';
import { createRemoteEngine } from '../src/chat/remote.js';
import { createSecureChannel } from '../src/network/secure-channel.js';

const posix = { skip: process.platform === 'win32', timeout: 90000 };
const remoteFake = fileURLToPath(new URL('./helpers/fake-remote-claude.mjs', import.meta.url));
async function device(t, env = {}) {
  const s = await startServer(t, { env: { POCKET_DEV_ROOM_PING_MS: '200', ...env } });
  s.cookie = (await s.login()).cookie;
  s.call = (method, url, body) => s.request(method, url, { cookie: s.cookie, body });
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  return s;
}
// A shares Claude with B. B's project is its home folder. A hosts the network unless the workspace B does.
async function setup(t, { workspaceHosts = false } = {}) {
  const a = await device(t, { POCKET_DEV_CLAUDE: remoteFake }), b = await device(t);
  const [host, joiner] = workspaceHosts ? [b, a] : [a, b];
  const invite = (await host.call('POST', '/api/connections/invite', {})).data;
  assert.equal((await joiner.call('POST', '/api/connections/join', { invitation: invite.link, addresses: [joiner.base] })).status, 200);
  assert.equal((await a.call('PATCH', `/api/connections/${b.id}/ai/claude`, { enabled: true })).status, 200);
  await until(async () => (await b.call('GET', '/api/chat/options')).data.tools[`claude@${a.id}`]);
  const created = await b.call('POST', '/api/chat', { tool: `claude@${a.id}`, cwd: b.home, settings: { mode: 'bypassPermissions' }, confirmBypass: true });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  b.chatId = created.data.id;
  b.chatState = async () => (await b.call('GET', `/api/chat/${b.chatId}`)).data;
  // Sends a prompt and waits until the reply is done or waits for a card.
  b.say = async (text) => {
    const before = (await b.chatState()).events.filter((e) => e.type === 'assistant-text').length;
    assert.equal((await b.call('POST', `/api/chat/${b.chatId}/message`, { text })).status, 202);
    let chat;
    await until(async () => { chat = await b.chatState(); return chat.pending || (chat.status === 'idle' && chat.events.filter((e) => e.type === 'assistant-text').length > before); }, 20000);
    return chat;
  };
  b.answer = async (decision) => {
    const card = (await b.chatState()).events.findLast((e) => e.type === 'permission-request');
    assert.equal((await b.call('POST', `/api/chat/${b.chatId}/answer`, { requestId: card.requestId, decision })).status, 200);
  };
  b.idle = () => until(async () => (await b.chatState()).status === 'idle', 20000);
  b.terminal = (on) => b.call('PATCH', `/api/connections/${a.id}`, on ? { terminal: true, confirmTerminal: true } : { terminal: false });
  return { a, b };
}
const lastReply = (chat) => chat.events.findLast((e) => e.type === 'assistant-text').text;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const tree = 'sleep 60 & echo $! > child.pid; (sleep 60 & echo $! > grandchild.pid; wait) & echo $$ > shell.pid; wait';
async function treePids(b) {
  const files = ['shell.pid', 'child.pid', 'grandchild.pid'].map((name) => path.join(b.home, name));
  await until(() => files.every((file) => fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim()), 15000);
  const pids = files.map((file) => Number(fs.readFileSync(file, 'utf8')));
  for (const file of files) fs.rmSync(file);
  assert.ok(pids.every(alive));
  return pids;
}

test("someone else's computer: terminal off withholds run_command; on, each command needs a card even in Bypass and runs as the user", posix, async (t) => {
  const { a, b } = await setup(t);
  let chat = await b.say('list-tools');
  assert.match(lastReply(chat), /read_file/); assert.doesNotMatch(lastReply(chat), /run_command/, 'the init tool list leaves it out');
  chat = await b.say('run-command<<<touch forged.txt>>>');
  assert.equal(chat.pending, false);
  assert.equal(fs.existsSync(path.join(b.home, 'forged.txt')), false);

  assert.equal((await b.call('PATCH', `/api/connections/${a.id}`, { terminal: true })).status, 400, 'turning it on needs the confirmation');
  assert.equal((await b.terminal(true)).status, 200);
  assert.equal((await b.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === a.id).terminal, true);
  chat = await b.say('list-tools');
  assert.match(lastReply(chat), /run_command/, 'the next turn starts a session that offers it');

  const server = http.createServer((_req, res) => res.end('LOCAL_NETWORK_OK'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close());
  const fetchIt = `"${process.execPath}" -e "fetch('http://127.0.0.1:${server.address().port}/').then((r) => r.text()).then(console.log)" > net.txt`;
  chat = await b.say(`run-command<<<printf '%s' "$HOME" > home.txt; ${fetchIt}>>>`);
  assert.equal(chat.pending, true, 'a card even in Bypass');
  const card = chat.events.findLast((e) => e.type === 'permission-request');
  assert.match(card.detail, /^Runs on Test user \(.+\) · Workspace: .+ · Shell: sh\nRuns as your user account with network access\. It can change files outside this project\.\nAI: Claude on Test user$/);
  assert.equal(fs.existsSync(path.join(b.home, 'home.txt')), false);
  await b.answer('allow'); await b.idle();
  assert.equal(fs.readFileSync(path.join(b.home, 'home.txt'), 'utf8'), b.home, 'the real HOME of the workspace user');
  assert.equal(fs.readFileSync(path.join(b.home, 'net.txt'), 'utf8').trim(), 'LOCAL_NETWORK_OK');
  assert.equal(fs.existsSync(path.join(a.home, 'home.txt')), false, 'nothing runs on the AI source');
});

test('turning terminal off or disconnecting during a command kills its whole process tree', posix, async (t) => {
  const { a, b } = await setup(t);
  assert.equal((await b.terminal(true)).status, 200);
  let chat = await b.say(`run-command<<<${tree}>>>`);
  assert.equal(chat.pending, true);
  await b.answer('allow');
  let pids = await treePids(b);
  assert.equal((await b.terminal(false)).status, 200);
  await until(() => pids.every((pid) => !alive(pid)), 5000);
  await b.idle();
  chat = await b.chatState();
  assert.match(chat.events.findLast((e) => e.type === 'tool-run').output, /AI terminal access to Test user is off\. .* The command was stopped\./);

  assert.equal((await b.terminal(true)).status, 200);
  chat = await b.say(`run-command<<<${tree}>>>`);
  assert.equal(chat.pending, true);
  await b.answer('allow');
  pids = await treePids(b);
  assert.equal((await b.call('DELETE', `/api/connections/${a.id}`)).status, 200);
  await until(() => pids.every((pid) => !alive(pid)), 5000);
});

test('my computer: all tools are offered without switches and Bypass runs a command without a card', posix, async (t) => {
  const { a, b } = await setup(t);
  for (const [x, y] of [[a, b], [b, a]]) assert.equal((await x.call('PATCH', `/api/connections/${y.id}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  await until(async () => (await b.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === a.id).trust === 'mine');
  let chat = await b.say('list-tools');
  assert.match(lastReply(chat), /run_command/);
  chat = await b.say('run-command<<<printf mine > mine.txt>>>');
  assert.equal(chat.pending, false, 'Bypass skips the card on my computer');
  assert.equal(fs.readFileSync(path.join(b.home, 'mine.txt'), 'utf8'), 'mine');

  assert.equal((await b.call('PATCH', `/api/connections/${a.id}`, { computerAccess: false })).status, 200, 'change to restricted');
  chat = await b.say('list-tools');
  assert.doesNotMatch(lastReply(chat), /run_command/, 'restricted again: no terminal without the switch');
});

test('the AI source changing to restricted stops a command on my computer, also when the workspace hosts the network', posix, async (t) => {
  for (const workspaceHosts of [false, true]) {
    const { a, b } = await setup(t, { workspaceHosts });
    for (const [x, y] of [[a, b], [b, a]]) assert.equal((await x.call('PATCH', `/api/connections/${y.id}`, { computerAccess: true, confirmOwnership: true })).status, 200);
    await until(async () => (await b.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === a.id).trust === 'mine');
    assert.equal((await b.call('POST', `/api/chat/${b.chatId}/message`, { text: `run-command<<<${tree}>>>` })).status, 202);
    const pids = await treePids(b);
    assert.equal((await b.chatState()).pending, false, 'Bypass on my computer runs it without a card');
    assert.equal((await a.call('PATCH', `/api/connections/${b.id}`, { computerAccess: false })).status, 200);
    await until(() => pids.every((pid) => !alive(pid)), 5000);
    let run;
    await until(async () => { run = (await b.chatState()).events.findLast((e) => e.type === 'tool-run'); return run.status === 'error'; });
    assert.match(run.output, /AI terminal access to Test user is off\. .* The command was stopped\./);
  }
});

// A provider that ignores the tool list it was given and asks for run_command anyway.
test('the workspace refuses a forged run_command even when the provider offers it', { timeout: 20000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-forged-'));
  const keys = crypto.generateKeyPairSync('ed25519');
  const server = http.createServer(), wss = new WebSocketServer({ noServer: true });
  const provider = { deviceId: () => 'bbbb', signMessage: (value) => crypto.sign(null, Buffer.from(value), keys.privateKey).toString('base64') };
  let init, toProvider;
  const results = [];
  server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => {
    const channel = createSecureChannel({ room: provider, peerId: 'aaaa', consumer: false });
    ws.send(JSON.stringify(channel.serverHello(req.headers['x-connection-channel-key'])));
    toProvider = (message) => ws.send(channel.seal(message));
    ws.on('message', (raw) => {
      const message = channel.open(raw);
      if (message.t === 'init') { init = message; toProvider({ t: 'ready' }); } else if (message.t === 'tool-result') results.push(message);
    });
  }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const room = {
    deviceId: () => 'aaaa',
    route: () => ({ deviceId: 'bbbb', roomId: 'test', sender: 'aaaa', secret: 'test', addresses: [`http://127.0.0.1:${server.address().port}`] }),
    signRequest: (_target, _method, _route, key) => ({ 'x-connection-channel-key': key }),
    verifyMessage: (_peer, value, signature) => crypto.verify(null, Buffer.from(value), keys.publicKey, Buffer.from(signature, 'base64')),
  };
  const chat = Chat.create({ tool: 'claude', cwd: root, provider: { deviceId: 'bbbb' }, settings: { mode: 'bypassPermissions' } }, root);
  const access = workspaceAccess();
  const engine = createRemoteEngine(chat, { room, access }); chat.engine = engine;
  t.after(async () => {
    await engine.stop(); chat.closed = true; clearTimeout(chat.persistTimer);
    for (const ws of wss.clients) ws.terminate();
    await new Promise((resolve) => wss.close(resolve)); await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  await engine.start();
  assert.deepEqual(init.tools, ['read_file', 'list_files', 'write_file', 'create_directory', 'ask_user']);
  chat.startTurn();
  toProvider({ t: 'tool', id: 'forged', name: 'run_command', args: { command: 'touch forged.txt' } });
  await until(() => results.length === 1, 5000);
  assert.match(results[0].error, /AI terminal access to Studio is off/);
  assert.equal(fs.existsSync(path.join(root, 'forged.txt')), false);
  assert.equal(engine.stale, false);
  access.set({ terminal: true });
  assert.equal(engine.stale, true, 'a new tool list needs a new source session');
});
