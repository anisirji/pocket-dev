import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { fileURLToPath } from 'node:url';
import { until, startServer } from './helpers/server.mjs';
import { workspaceAccess } from './helpers/workspace-access.mjs';
import { Chat } from '../src/chat/chat.js';
import { createRemoteProviders, createRemoteEngine, toolEvent, askEvent } from '../src/chat/remote.js';
import { remoteClaudeOptions } from '../src/chat/remote-claude.js';
import { remoteCodexThread, createRemoteCodexEngine } from '../src/chat/remote-codex.js';
import { createWorkspaceTools, blockedCard } from '../src/chat/workspace-tools.js';
import { createSecureChannel } from '../src/network/secure-channel.js';

const tmp = (t, prefix) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const chatIn = (t, fields = {}) => {
  const root = tmp(t, 'pocket-personal-');
  const chat = Chat.create({ tool: 'claude', cwd: root, settings: { mode: 'default' }, ...fields }, root);
  t.after(() => { chat.closed = true; clearTimeout(chat.persistTimer); });
  return chat;
};

// A real provider endpoint (this computer is "Laptop") with fake connections and a fake engine that records the options it
// was built with. The workspace computer is "Studio". `state` flips trust and sharing; `changed()` announces it.
async function provider(t, { trusted = false, allowed = true } = {}) {
  const keys = crypto.generateKeyPairSync('ed25519');
  const listeners = new Set(), state = { trusted, allowed }, engines = [];
  const connections = { allowed: () => state.allowed, trusted: () => state.trusted, onChange: (fn) => listeners.add(fn), self: () => ({ name: 'Laptop', device: { osLabel: 'macOS' } }) };
  const room = { deviceId: () => 'bbbb', signMessage: (v) => crypto.sign(null, Buffer.from(v), keys.privateKey).toString('base64'),
    members: () => [{ deviceId: 'aaaa', name: 'Studio', device: { osLabel: 'Windows 11' } }] };
  const engineFactory = (chat, options) => {
    const engine = { chat, options, sent: [], stopped: false, async start() {}, async send(input) { engine.sent.push(input); }, async interrupt() {}, async stop() { engine.stopped = true; } };
    engines.push(engine); return engine;
  };
  const providers = createRemoteProviders({ room, connections, engineFactory });
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => { req.roomPeer = { origin: 'aaaa' }; providers.handleUpgrade(req, socket, head, (s) => s.destroy()); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const consumerRoom = { deviceId: () => 'aaaa', route: () => ({ deviceId: 'bbbb', roomId: 'test', sender: 'aaaa', secret: 'test', addresses: [base] }),
    signRequest: (_target, _method, _route, key) => ({ 'x-connection-channel-key': key }),
    verifyMessage: (_peer, value, signature) => crypto.verify(null, Buffer.from(value), keys.publicKey, Buffer.from(signature, 'base64')) };
  const sockets = [];
  // A raw workspace client, free to send anything.
  async function connect() {
    const channel = createSecureChannel({ room: consumerRoom, peerId: 'bbbb', consumer: true });
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/ai/provider`, { headers: { 'x-connection-channel-key': channel.publicKey } });
    sockets.push(ws);
    const inbox = []; let closed = null;
    ws.on('message', (raw) => { if (!ws.pocketCipher) { channel.acceptHello(JSON.parse(raw)); ws.pocketCipher = channel; } else inbox.push(channel.open(raw)); });
    ws.on('close', (code) => { closed = code; });
    await once(ws, 'open'); await until(() => ws.pocketCipher);
    const client = { ws, inbox, closed: () => closed, send: (m) => ws.send(channel.seal(m)) };
    client.init = async (msg = {}) => { client.send({ t: 'init', type: 'claude', settings: { mode: 'default' }, ...msg }); await until(() => inbox.some((m) => m.t === 'ready')); return inbox.find((m) => m.t === 'ready'); };
    return client;
  }
  t.after(async () => { for (const ws of sockets) ws.terminate(); await providers.close(); await new Promise((r) => server.close(r)); });
  return { state, engines, connect, consumerRoom, changed: () => { for (const fn of listeners) fn(); } };
}

test('a mutually trusted session gets the built-in tools; a restricted one does not, even when the workspace asks for them', async (t) => {
  const p = await provider(t, { trusted: false });
  const forged = await p.connect();
  const ready = await forged.init({ personal: true, builtins: true, tools: ['Bash', 'read_file'], settings: { mode: 'bypassPermissions', tools: ['Bash'], mcpServers: { files: {} }, settingSources: ['user'] } });
  assert.equal(ready.personal, false);
  let options = p.engines.at(-1).options;
  assert.deepEqual(options.tools, [], 'no built-in tools');
  assert.equal(options.permissionMode, 'default');
  assert.equal(options.allowDangerouslySkipPermissions, false);
  assert.deepEqual(options.allowedTools, ['mcp__workspace__read_file'], 'only workspace tools, never a forged name');
  assert.deepEqual(Object.keys(options.mcpServers), ['workspace']);
  assert.deepEqual([options.settingSources, options.plugins, options.strictMcpConfig, options.settings.disableAllHooks], [[], [], true, true]);
  assert.equal((await options.canUseTool('Bash', {})).behavior, 'deny');
  assert.deepEqual(Object.keys(p.engines.at(-1).chat.settings).sort(), ['approvalPolicy', 'effort', 'mode', 'model', 'sandbox'], 'unknown settings are dropped');

  p.state.trusted = true;
  const mine = await p.connect();
  assert.equal((await mine.init({ settings: { mode: 'acceptEdits' } })).personal, true);
  options = p.engines.at(-1).options;
  assert.deepEqual(options.tools, { type: 'preset', preset: 'claude_code' }, 'Claude’s own tools');
  assert.equal(options.canUseTool, undefined, 'the engine asks through the chat, as in a local chat');
  assert.equal(options.permissionMode, 'acceptEdits');
  assert.deepEqual([options.settingSources, options.plugins, options.strictMcpConfig, options.settings.disableAllHooks], [[], [], true, true], 'still no inherited MCP, hooks, plugins or skills');
  assert.match(options.systemPrompt.append, /run on Laptop \(macOS\).*The project is on Studio \(Windows 11\)/s);
});

test('the source re-checks trust on every message: lowering it or turning sharing off ends the session at once', async (t) => {
  const p = await provider(t, { trusted: true });
  const quiet = await p.connect(); await quiet.init();
  p.state.trusted = false; // not announced yet: the next message still finds out
  quiet.send({ t: 'send', input: { text: 'run something', images: [] } });
  await until(() => quiet.closed() === 4401);
  assert.deepEqual(p.engines.at(-1).sent, [], 'the turn never reached the engine');
  assert.equal(p.engines.at(-1).stopped, true);

  p.state.trusted = true;
  const announced = await p.connect(); await announced.init();
  p.state.trusted = false; p.changed();
  await until(() => announced.closed() === 4401);
  assert.equal(p.engines.at(-1).stopped, true);

  p.state.trusted = false;
  const shared = await p.connect(); await shared.init();
  p.state.allowed = false; p.changed();
  await until(() => shared.closed() === 4402);
  assert.equal(p.engines.at(-1).stopped, true);
});

test('a restricted session never shows source tool runs or takes answers for source cards', async (t) => {
  const p = await provider(t, { trusted: false });
  const c = await p.connect(); await c.init();
  const { chat } = p.engines.at(-1);
  chat.emit({ type: 'tool-run', name: 'Bash', summary: 'cat ~/.ssh/id_rsa', input: '', output: '', status: 'running' });
  const asked = chat.ask({ type: 'permission-request', kind: 'command', title: 'Run ls', options: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'Deny' }] });
  const request = chat.events.findLast((e) => e.type === 'permission-request');
  c.send({ t: 'answer', id: request.requestId, resolution: { decision: 'allow' } });
  c.send({ t: 'interrupt' });
  assert.deepEqual(await asked, { cancelled: true }, 'only the interrupt ended it');
  assert.equal(c.inbox.some((m) => m.t === 'ask' || m.event?.type === 'tool-run'), false);
});

test('a personal session forwards its own cards without the project option and checks each answer against the card', async (t) => {
  const p = await provider(t, { trusted: true });
  const c = await p.connect(); await c.init();
  const { chat } = p.engines.at(-1);
  const options = [{ id: 'allow', label: 'Allow once' }, { id: 'allow-project', label: 'Always allow in this project' }, { id: 'deny', label: 'Deny' }];
  const first = chat.ask({ type: 'permission-request', kind: 'command', title: 'Run ls', options });
  await until(() => c.inbox.some((m) => m.t === 'ask'));
  const ask = c.inbox.find((m) => m.t === 'ask');
  assert.deepEqual(ask.event.options.map((o) => o.id), ['allow', 'deny']);
  c.send({ t: 'answer', id: ask.id, resolution: { decision: 'allow-project' } });
  assert.deepEqual(await first, { cancelled: true }, 'a decision the card does not offer is a cancel');
  await until(() => c.inbox.some((m) => m.t === 'asked' && m.id === ask.id));
  const second = chat.ask({ type: 'permission-request', kind: 'command', title: 'Run ls', options });
  await until(() => c.inbox.filter((m) => m.t === 'ask').length === 2);
  c.send({ t: 'answer', id: c.inbox.filter((m) => m.t === 'ask')[1].id, resolution: { decision: 'allow', message: 7 } });
  assert.deepEqual(await second, { decision: 'allow' });
});

// The workspace side against the real source endpoint. `access` is this computer's live view of the source.
async function session(t, p, access) {
  const chat = chatIn(t, { provider: { deviceId: 'bbbb', name: 'Laptop' } });
  const engine = createRemoteEngine(chat, { room: p.consumerRoom, access }); chat.engine = engine;
  t.after(() => engine.stop());
  await engine.start();
  return { chat, engine, source: () => p.engines.at(-1) };
}

test('a personal session shows the source’s own tool runs and cards with the computer they run on', async (t) => {
  const p = await provider(t, { trusted: true });
  const { chat, engine, source } = await session(t, p, workspaceAccess({ trusted: true }));
  assert.equal(engine.personal, true);
  assert.match(chat.events.find((e) => e.type === 'status').text, /^Laptop is your computer, so Claude can also use its own tools there\. Project tools run on Studio\.$/);
  chat.startTurn();
  await engine.send({ text: 'hi', images: [] });
  await until(() => source().sent.length === 1);
  assert.match(source().sent[0].text, /Your own tools run on Laptop, not on the workspace computer\./);
  source().chat.emit({ id: 'w1', type: 'tool-run', name: 'mcp__workspace__read_file', summary: 'a.txt', input: '', output: '', status: 'running' });
  source().chat.emit({ id: 'b1', type: 'tool-run', name: 'Bash', summary: 'ls', input: 'ls', output: '', status: 'running', images: ['/private/shot.png'] });
  source().chat.delta('b1', 'output', 'file.txt');
  source().chat.update('b1', { status: 'ok' });
  await until(() => chat.events.find((e) => e.type === 'tool-run' && e.name === 'Bash')?.status === 'ok');
  const run = chat.events.find((e) => e.type === 'tool-run' && e.name === 'Bash');
  assert.deepEqual(run.runsOn, { name: 'Laptop', os: 'Laptop OS' });
  assert.equal(run.output, 'file.txt');
  assert.equal(run.images, undefined, 'images stay on the source');
  assert.equal(chat.events.some((e) => e.name === 'mcp__workspace__read_file'), false, 'workspace tools are recorded here, not copied back');

  const answer = source().chat.ask({ type: 'permission-request', kind: 'command', title: 'Run npm test', detail: 'Run the tests', options: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'Deny' }] });
  await until(() => chat.requests.size === 1);
  const card = chat.events.findLast((e) => e.type === 'permission-request');
  assert.deepEqual([card.title, card.runsOn], ['Run npm test', { name: 'Laptop', os: 'Laptop OS' }]);
  chat.answer(card.requestId, { decision: 'allow' });
  assert.deepEqual(await answer, { decision: 'allow' });
});

test('approval and tool messages from the workspace tools carry the workspace computer’s name and OS', async (t) => {
  const chat = chatIn(t);
  const tools = createWorkspaceTools(chat, { access: workspaceAccess() });
  t.after(() => tools.close());
  fs.writeFileSync(path.join(chat.cwd, 'a.txt'), 'hello');
  chat.startTurn();
  assert.equal(await tools.execute('read_file', { path: 'a.txt' }), 'hello');
  assert.deepEqual(chat.events.find((e) => e.type === 'tool-run').runsOn, { name: 'Studio', os: 'Test OS' });
  const writing = tools.execute('write_file', { path: 'b.txt', content: 'x' });
  await until(() => chat.requests.size === 1);
  const card = chat.events.findLast((e) => e.type === 'permission-request');
  assert.deepEqual(card.runsOn, { name: 'Studio', os: 'Test OS' });
  chat.answer(card.requestId, { decision: 'allow' });
  assert.equal(await writing, 'File saved.');
});

test('this computer lowering trust ends a personal session at once and says so; raising it gives the next session the built-in tools', async (t) => {
  const p = await provider(t, { trusted: true });
  const access = workspaceAccess({ trusted: true });
  const { chat, source } = await session(t, p, access);
  access.set({ trusted: false });
  assert.equal(chat.engine, null, 'no new chat needed: the next message starts a new session');
  const card = chat.events.findLast((e) => e.type === 'blocked');
  assert.equal(card.reason, 'personal');
  assert.equal(card.title, "Laptop's own tools are off");
  assert.match(card.fix, /Full access between Laptop and Studio ended\. Claude now works on Studio only through its workspace tools\./);
  await until(() => source().stopped);

  p.state.trusted = false;
  const restricted = await session(t, p, access);
  assert.equal(restricted.engine.personal, false);
  assert.deepEqual(restricted.source().options.tools, []);
  assert.equal(restricted.engine.stale, false);
  access.set({ trusted: true });
  assert.equal(restricted.engine.stale, true, 'gaining trust starts a session with the built-in tools on the next turn');
});

test('the source ending a personal session or sharing tells the open chat what to change', async (t) => {
  const p = await provider(t, { trusted: true });
  const access = workspaceAccess({ trusted: true });
  const first = await session(t, p, access);
  first.chat.startTurn();
  p.state.trusted = false; p.changed();
  await until(() => first.chat.engine === null);
  assert.equal(first.chat.events.findLast((e) => e.type === 'blocked').reason, 'personal');
  assert.equal(first.chat.turn, null, 'the running turn ends');

  const second = await session(t, p, access);
  p.state.allowed = false; p.changed();
  await until(() => second.chat.engine === null);
  const card = second.chat.events.findLast((e) => e.type === 'blocked');
  assert.deepEqual([card.title, card.fix], ['Claude on Laptop is not shared with Studio', 'Turn on Claude for Studio in Connected Computers on Laptop. This chat keeps its history.']);
});

test('a source that claims a personal session this computer did not agree to gets nothing shown and is ended', async (t) => {
  const p = await provider(t, { trusted: true });
  const access = workspaceAccess({ trusted: false });
  const chat = chatIn(t, { provider: { deviceId: 'bbbb', name: 'Laptop' } });
  const engine = createRemoteEngine(chat, { room: p.consumerRoom, access }); chat.engine = engine;
  t.after(() => engine.stop());
  await assert.rejects(engine.start());
  assert.equal(chat.events.findLast((e) => e.type === 'blocked').reason, 'personal');
  await until(() => p.engines.at(-1).stopped);
});

test('blocked operations say what to change and on which computer', async (t) => {
  const names = { here: 'Studio', provider: "Ani's Mac", ai: 'Claude' };
  assert.deepEqual(blockedCard('terminal', names), { type: 'blocked', reason: 'terminal', title: 'Command not run on Studio', fix: "Turn on AI terminal access for Ani's Mac in Connected Computers on Studio." });
  assert.match(blockedCard('trust-command', names).fix, /^Full access between Studio and Ani's Mac ended, so each command from Ani's Mac needs your approval now\./);
  assert.match(blockedCard('offline', names).fix, /^Check that Ani's Mac is on and Pocket Dev is running there, then send again\. Connection status is in Connected Computers on Studio\.$/);
  assert.match(blockedCard('personal', names).fix, /choose "Yes, it's mine" on both computers in Connected Computers\.$/);

  // A forged run_command with terminal access off: refused, with one card for the turn.
  const chat = chatIn(t);
  const tools = createWorkspaceTools(chat, { access: workspaceAccess() });
  t.after(() => tools.close());
  chat.startTurn();
  for (let i = 0; i < 2; i++) await assert.rejects(tools.execute('run_command', { command: 'touch forged.txt' }), /AI terminal access to Studio is off/);
  const cards = chat.events.filter((e) => e.type === 'blocked');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].fix, 'Turn on AI terminal access for Laptop in Connected Computers on Studio.');
  assert.equal(fs.existsSync(path.join(chat.cwd, 'forged.txt')), false);
});

test('an unreachable source says what to check, and where', async (t) => {
  const server = http.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise((r) => server.close(r));
  const chat = chatIn(t, { provider: { deviceId: 'bbbb', name: 'Laptop' } });
  const room = { deviceId: () => 'aaaa', route: () => ({ deviceId: 'bbbb', roomId: 'r', sender: 'aaaa', secret: 's', addresses: [`http://127.0.0.1:${port}`] }), signRequest: () => ({}) };
  const engine = createRemoteEngine(chat, { room, access: workspaceAccess() });
  chat.startTurn();
  await assert.rejects(engine.start());
  assert.equal(chat.events.findLast((e) => e.type === 'blocked').title, 'Laptop is not reachable');
});

test('Claude options: restricted keeps every built-in tool off; personal turns them on and validates the mode', () => {
  const execute = async () => '';
  const restricted = remoteClaudeOptions(execute);
  assert.deepEqual(restricted.tools, []);
  assert.equal(typeof restricted.canUseTool, 'function');
  const personal = remoteClaudeOptions(execute, undefined, { mode: 'evil', here: { name: 'Laptop', os: 'Linux' }, workspace: { name: 'Studio', os: '' } });
  assert.deepEqual(personal.tools, { type: 'preset', preset: 'claude_code' });
  assert.equal(personal.permissionMode, 'default');
  assert.equal(personal.allowDangerouslySkipPermissions, false);
  assert.equal(personal.settings.includeCoAuthoredBy, false);
  for (const options of [restricted, personal]) {
    assert.deepEqual(options.extraArgs, { 'no-session-persistence': null, 'disable-slash-commands': null });
    assert.deepEqual([options.settingSources, options.plugins, options.strictMcpConfig, options.settings.disableAllHooks, options.settings.enableAllProjectMcpServers], [[], [], true, true, false]);
  }
});

test('Codex: a personal thread keeps its own shell and sandbox here and asks through the chat; inherited servers stay off', async (t) => {
  const personal = { here: { name: 'Laptop', os: 'macOS' }, workspace: { name: 'Studio', os: 'Windows 11' } };
  const config = { mcp_servers: { files: { command: 'x' } } };
  const thread = remoteCodexThread('/tmp/x', config, { model: 'default', approvalPolicy: 'on-request', sandbox: 'danger-full-access' }, undefined, personal);
  assert.deepEqual([thread.approvalPolicy, thread.sandbox, thread.environments], ['on-request', 'danger-full-access', undefined]);
  assert.equal(thread.config.features.shell_tool, undefined, 'its shell is on');
  assert.equal(thread.config.features.apps, false);
  assert.equal(thread.config.features.plugins, false);
  assert.equal(thread.config.mcp_servers.files.enabled, false);
  assert.match(thread.developerInstructions, /run on Laptop \(macOS\)/);
  assert.equal(remoteCodexThread('/tmp/x', config, { approvalPolicy: 'evil', sandbox: 'evil' }, undefined, personal).sandbox, 'workspace-write');
  assert.equal(remoteCodexThread('/tmp/x', config, { model: 'default' }).config.features.shell_tool, false, 'restricted: no shell');

  const chat = chatIn(t, { tool: 'codex', settings: { model: 'default', approvalPolicy: 'untrusted', sandbox: 'workspace-write', effort: 'default' } });
  const calls = [], writes = [];
  let args;
  const rpc = { call: async (method, params) => { calls.push([method, params]);
    if (method === 'config/read') return { config };
    if (method === 'thread/start') return { thread: { id: 'th', environments: [{ environmentId: 'local' }] }, model: 'm' };
    if (method === 'mcpServerStatus/list') return { data: [] };
    if (method === 'turn/start') return { turn: { id: 'tu' } };
    return {}; }, write: (m) => writes.push(m), close: () => {} };
  const engine = createRemoteCodexEngine(chat, { connect: async (given) => { args = given.args; return rpc; }, execute: async () => 'ok', personal });
  t.after(() => engine.stop());
  await engine.start();
  assert.equal(args.includes('shell_tool'), false);
  chat.startTurn();
  await engine.send({ text: 'build', images: [] });
  const turn = calls.find(([m]) => m === 'turn/start')[1];
  assert.deepEqual([turn.approvalPolicy, turn.sandboxPolicy.type, turn.sandboxPolicy.writableRoots, turn.environments], ['untrusted', 'workspaceWrite', [chat.cwd], undefined]);
  rpc.onMessage({ method: 'item/started', params: { threadId: 'th', item: { id: 'c1', type: 'commandExecution', command: "/bin/zsh -lc 'npm test'" } } });
  rpc.onMessage({ method: 'item/commandExecution/outputDelta', params: { threadId: 'th', itemId: 'c1', delta: 'passed' } });
  rpc.onMessage({ id: 5, method: 'item/commandExecution/requestApproval', params: { threadId: 'th', itemId: 'c1', command: "/bin/zsh -lc 'npm test'" } });
  await until(() => chat.requests.size === 1);
  const card = chat.events.findLast((e) => e.type === 'permission-request');
  assert.equal(card.title, 'Run npm test');
  chat.answer(card.requestId, { decision: 'allow-chat' });
  await until(() => writes.some((w) => w.id === 5));
  assert.equal(writes.find((w) => w.id === 5).result.decision, 'acceptForSession');
  rpc.onMessage({ method: 'item/completed', params: { threadId: 'th', item: { id: 'c1', type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0, aggregatedOutput: 'passed' } } });
  assert.deepEqual([chat.find('c1').name, chat.find('c1').status, chat.find('c1').output], ['Shell', 'ok', 'passed']);
  assert.equal(chat.failed, false);
});

test('only bounded, known fields of a tool run or card cross between computers', () => {
  const run = toolEvent({ type: 'tool-run', name: 'Bash', status: 'weird', output: 'x'.repeat(300 * 1024), images: ['/a.png'], secret: 1 });
  assert.deepEqual(Object.keys(run).sort(), ['name', 'output', 'status', 'type']);
  assert.equal(run.status, 'running');
  assert.equal(run.output.length, 256 * 1024);
  assert.equal(toolEvent({ type: 'permission-request' }), null);
  assert.equal(askEvent({ type: 'permission-request', options: [{ id: 'allow-project', label: 'x' }] }), null);
  assert.deepEqual(askEvent({ type: 'question', questions: [{ id: 'q', question: 'Which?', options: [{ label: 'A' }, 7] }] }).questions[0].options, [{ label: 'A', description: '' }]);
});

// Two real computers: Laptop shares Claude (a scripted stand-in) with Studio, whose chat works in Studio's home folder.
const remoteFake = fileURLToPath(new URL('./helpers/fake-remote-claude.mjs', import.meta.url));
async function device(t, displayName, env = {}) {
  const s = await startServer(t, { displayName, env: { POCKET_DEV_ROOM_PING_MS: '200', ...env } });
  s.cookie = (await s.login()).cookie;
  s.call = (method, url, body) => s.request(method, url, { cookie: s.cookie, body });
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  return s;
}
test('my computers: Claude’s own Bash runs on the AI computer after a card naming it; one-sided or restricted sessions have none', { timeout: 120000 }, async (t) => {
  const laptop = await device(t, 'Laptop', { POCKET_DEV_CLAUDE: remoteFake }), studio = await device(t, 'Studio');
  const invite = (await laptop.call('POST', '/api/connections/invite', {})).data;
  assert.equal((await studio.call('POST', '/api/connections/join', { invitation: invite.link, addresses: [studio.base] })).status, 200);
  assert.equal((await laptop.call('PATCH', `/api/connections/${studio.id}/ai/claude`, { enabled: true })).status, 200);
  await until(async () => (await studio.call('GET', '/api/chat/options')).data.tools[`claude@${laptop.id}`]);
  const created = await studio.call('POST', '/api/chat', { tool: `claude@${laptop.id}`, cwd: studio.home, settings: { mode: 'default' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id, state = async () => (await studio.call('GET', `/api/chat/${id}`)).data;
  const say = async (text) => {
    const before = (await state()).events.filter((e) => e.type === 'assistant-text').length;
    assert.equal((await studio.call('POST', `/api/chat/${id}/message`, { text })).status, 202);
    let chat; await until(async () => { chat = await state(); return chat.pending || (chat.status === 'idle' && chat.events.filter((e) => e.type === 'assistant-text').length > before); }, 20000);
    return chat;
  };
  const reply = (chat) => chat.events.findLast((e) => e.type === 'assistant-text').text;
  const ran = () => fs.existsSync(path.join(laptop.home, 'provider-ran.txt'));
  let chat = await say('builtin-bash');
  assert.equal(reply(chat), 'NO BUILT-IN TOOLS', 'someone else’s: no built-in tools');
  assert.deepEqual(chat.remote, { provider: { name: 'Laptop', os: chat.remote.provider.os, online: true }, workspace: { name: 'Studio', os: chat.remote.workspace.os }, personal: false, terminal: false, shared: true });

  assert.equal((await laptop.call('PATCH', `/api/connections/${studio.id}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  await until(async () => (await studio.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === laptop.id).trust === 'asked');
  chat = await say('builtin-bash');
  assert.equal(reply(chat), 'NO BUILT-IN TOOLS', 'one owner saying yes is not enough');

  assert.equal((await studio.call('PATCH', `/api/connections/${laptop.id}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  await until(async () => (await state()).remote.personal);
  chat = await say('builtin-bash');
  assert.equal(chat.pending, true, 'a card in Ask every time');
  const card = chat.events.findLast((e) => e.type === 'permission-request');
  assert.equal(card.title, 'Bash printf provider > provider-ran.txt');
  assert.equal(card.runsOn.name, 'Laptop');
  assert.equal(ran(), false);
  assert.equal((await studio.call('POST', `/api/chat/${id}/answer`, { requestId: card.requestId, decision: 'allow' })).status, 200);
  await until(async () => reply(await state()) === 'BASH RAN', 20000);
  assert.equal(ran(), true, 'it ran on the AI computer');
  assert.equal(fs.existsSync(path.join(studio.home, 'provider-ran.txt')), false, 'not on the workspace computer');
  chat = await state();
  assert.equal(chat.events.findLast((e) => e.type === 'tool-run' && e.name === 'Bash').runsOn.name, 'Laptop');
  assert.match(chat.events.find((e) => e.type === 'status' && /is your computer/.test(e.text)).text, /^Laptop is your computer/);

  // Laptop changes Studio to restricted while the chat is open: the session ends now and the chat says so.
  assert.equal((await laptop.call('PATCH', `/api/connections/${studio.id}`, { computerAccess: false })).status, 200);
  await until(async () => (await state()).events.some((e) => e.type === 'blocked' && e.reason === 'personal'));
  chat = await say('show-options');
  assert.equal(JSON.parse(reply(chat)).tools, '', 'the next turn has no built-in tools, in the same chat');
});
