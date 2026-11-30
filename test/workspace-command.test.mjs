import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { Chat } from '../src/chat/chat.js';
import { createWorkspaceTools, commandEnv } from '../src/chat/workspace-tools.js';
import { workspaceAccess } from './helpers/workspace-access.mjs';
import { until } from './helpers/server.mjs';

const posix = { skip: process.platform === 'win32' };
function fixture(t, { settings = { mode: 'bypassPermissions' }, ...access } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-command-'));
  const root = path.join(temp, 'project'); fs.mkdirSync(root);
  const chat = Chat.create({ tool: 'claude', cwd: root, settings }, temp); chat.startTurn();
  const grants = workspaceAccess(access);
  const tools = createWorkspaceTools(chat, { access: grants });
  t.after(() => { tools.close(); chat.closed = true; clearTimeout(chat.persistTimer); fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const card = () => chat.events.findLast((e) => e.type === 'permission-request' && chat.requests.has(e.requestId));
  return { chat, root, temp, tools, access: grants, card, file: (name) => path.join(root, name) };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('terminal off: run_command is refused with where to turn it on, and nothing runs', posix, async (t) => {
  const f = fixture(t);
  await assert.rejects(f.tools.execute('run_command', { command: 'touch ran.txt' }), /AI terminal access to Studio is off\. Turn it on in Connected Computers → Laptop\./);
  assert.equal(fs.existsSync(f.file('ran.txt')), false);
  assert.match(f.tools.context().commands, /^Unavailable\. AI terminal access to Studio is off/);
  assert.equal(await f.tools.execute('list_files', { path: '.' }), '', 'file tools stay available');
});

test("someone else's computer: every command needs a card even in Bypass, and only the exact command is remembered", posix, async (t) => {
  const f = fixture(t, { terminal: true });
  const running = f.tools.execute('run_command', { command: 'printf one > one.txt' });
  await until(() => f.card());
  assert.equal(fs.existsSync(f.file('one.txt')), false, 'nothing runs before the answer');
  const card = f.card();
  assert.equal(card.kind, 'command');
  assert.equal(card.detail, `Runs on Studio (Test OS) · Workspace: ${fs.realpathSync(f.root)} · Shell: sh\nRuns as your user account with network access. It can change files outside this project.\nAI: Claude on Laptop`);
  assert.deepEqual(card.options.map((o) => o.label), ['Allow once', 'Allow this exact command in this chat', 'Deny']);
  f.chat.answer(card.requestId, { decision: 'allow-chat' });
  assert.match(await running, /Exit code: 0$/);
  await f.tools.execute('run_command', { command: 'printf one > one.txt' });
  assert.equal(f.card(), undefined, 'the exact command was allowed for this chat');
  const other = f.tools.execute('run_command', { command: 'printf two > two.txt' });
  await until(() => f.card());
  f.chat.answer(f.card().requestId, { decision: 'deny' });
  await assert.rejects(other, /denied/);
  assert.equal(fs.existsSync(f.file('two.txt')), false);
  f.chat.settings.mode = 'dontAsk';
  await assert.rejects(f.tools.execute('run_command', { command: 'printf three > three.txt' }), /never ask/);
  f.chat.settings.mode = 'plan';
  await assert.rejects(f.tools.execute('run_command', { command: 'printf one > one.txt' }), /read only/, 'Plan refuses even an allowed command');
});

test('an allowed exact command needs a card again once its permission is given again or comes from another level', posix, async (t) => {
  const f = fixture(t, { terminal: true });
  const allow = async (command) => {
    const running = f.tools.execute('run_command', { command });
    await until(() => f.card()); f.chat.answer(f.card().requestId, { decision: 'allow-chat' });
    return running;
  };
  await allow('printf again');
  await f.tools.execute('run_command', { command: 'printf again' });
  assert.equal(f.card(), undefined);
  f.access.set({ epoch: 1 });
  const after = f.tools.execute('run_command', { command: 'printf again' });
  await until(() => f.card());
  assert.ok(f.card(), 'turning the switch on again starts with no allowed commands');
  f.chat.answer(f.card().requestId, { decision: 'deny' }); await assert.rejects(after, /denied/);
  f.access.set({ trusted: true, epoch: 0 }); f.chat.settings.mode = 'default';
  await allow('printf mine');
  f.access.set({ trusted: false });
  const lowered = f.tools.execute('run_command', { command: 'printf mine' });
  await until(() => f.card());
  assert.ok(f.card(), 'an allowance given on my computer does not carry over once it is restricted');
  f.chat.answer(f.card().requestId, { decision: 'deny' }); await assert.rejects(lowered, /denied/);
});

test('my computer: Bypass runs commands without a card, other modes still ask', posix, async (t) => {
  const f = fixture(t, { trusted: true });
  assert.match(await f.tools.execute('run_command', { command: 'printf mine' }), /^mine\nExit code: 0$/);
  assert.equal(f.card(), undefined);
  assert.match(f.tools.context().commands, /following this chat's permission mode/);
  f.chat.settings.mode = 'acceptEdits';
  const asked = f.tools.execute('run_command', { command: 'printf edits' });
  await until(() => f.card());
  f.chat.answer(f.card().requestId, { decision: 'allow' });
  assert.match(await asked, /edits/);
});

test("commands use the user's real HOME and network, without Pocket Dev's own settings", posix, async (t) => {
  const server = http.createServer((_req, res) => res.end('LOCAL_NETWORK_OK'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close());
  const saved = { POCKET_DEV_PASSWORD: process.env.POCKET_DEV_PASSWORD, PORT: process.env.PORT };
  Object.assign(process.env, { POCKET_DEV_PASSWORD: 'hunter2', PORT: '7777' });
  t.after(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const f = fixture(t, { trusted: true });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const output = await f.tools.execute('run_command', { command: `printf 'home=%s\\n' "$HOME"; printf 'pw=%s port=%s\\n' "$POCKET_DEV_PASSWORD" "$PORT"; pwd; "${process.execPath}" -e "fetch('${url}').then((r) => r.text()).then(console.log)"` });
  assert.match(output, new RegExp(`home=${os.homedir()}\\n`));
  assert.match(output, /pw= port=\n/);
  assert.ok(output.includes(fs.realpathSync(f.root)), 'cwd is the project root');
  assert.match(output, /LOCAL_NETWORK_OK\n\nExit code: 0$/);
  assert.equal(commandEnv({ PATH: '/bin', POCKET_DEV_STATE_DIR: '/x', LABEL: 'dev.pocket', HOME: '/home/me' }).HOME, '/home/me');
  assert.deepEqual(Object.keys(commandEnv({ PATH: '/bin', POCKET_DEV_STATE_DIR: '/x', LABEL: 'dev.pocket' })).sort(), ['PATH', 'TERM']);
});

test('output streams into the tool card while the command runs, and failures keep their exit code', posix, async (t) => {
  const f = fixture(t, { trusted: true });
  const running = f.tools.execute('run_command', { command: 'echo first-line; sleep 2; echo second-line; exit 3' });
  await until(() => f.chat.events.findLast((e) => e.type === 'tool-run')?.output.includes('first-line'), 1800);
  const card = f.chat.events.findLast((e) => e.type === 'tool-run');
  assert.equal(card.status, 'running'); assert.doesNotMatch(card.output, /second-line/);
  assert.match(await running, /first-line\nsecond-line\n\nExit code: 3$/);
  assert.equal(f.chat.events.findLast((e) => e.type === 'tool-run').status, 'ok');
});

// A shell that starts a background child and a subshell with its own child, then waits.
const tree = 'sleep 60 & echo $! > child.pid; (sleep 60 & echo $! > grandchild.pid; wait) & echo $$ > shell.pid; wait';
async function started(f) {
  const files = ['shell.pid', 'child.pid', 'grandchild.pid'].map(f.file);
  await until(() => files.every((file) => fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim()));
  const pids = files.map((file) => Number(fs.readFileSync(file, 'utf8')));
  assert.ok(pids.every(alive));
  return pids;
}

test('turning terminal access off kills the running command and all of its descendants', posix, async (t) => {
  const f = fixture(t, { terminal: true });
  const running = f.tools.execute('run_command', { command: tree });
  await until(() => f.card()); f.chat.answer(f.card().requestId, { decision: 'allow' });
  const pids = await started(f);
  f.access.set({ terminal: false });
  await assert.rejects(running, /AI terminal access to Studio is off\. .* The command was stopped\./);
  await until(() => pids.every((pid) => !alive(pid)), 3000);
  assert.equal(f.access.listeners(), 0, 'the command stopped watching the permission');
});

test('lowering trust stops a command that ran without a card, even with the terminal switch on', posix, async (t) => {
  const f = fixture(t, { trusted: true, terminal: true });
  const running = f.tools.execute('run_command', { command: tree });
  const pids = await started(f);
  assert.equal(f.card(), undefined, 'Bypass on my computer');
  f.access.set({ trusted: false });
  await assert.rejects(running, /Full access between Studio and Laptop ended, so its commands need your approval again\. The command was stopped\./);
  await until(() => pids.every((pid) => !alive(pid)), 3000);
});

test('lowering trust stops a command that ran on my-computer access, and closing the session stops the next', posix, async (t) => {
  const f = fixture(t, { trusted: true });
  const running = f.tools.execute('run_command', { command: tree });
  const pids = await started(f);
  f.access.set({ trusted: false });
  await assert.rejects(running, /The command was stopped/);
  await until(() => pids.every((pid) => !alive(pid)), 3000);
  for (const name of ['shell.pid', 'child.pid', 'grandchild.pid']) fs.rmSync(f.file(name));
  f.access.set({ trusted: true });
  const next = f.tools.execute('run_command', { command: tree });
  const more = await started(f);
  f.tools.close();
  await assert.rejects(next, /no longer active/);
  await until(() => more.every((pid) => !alive(pid)), 3000);
});
