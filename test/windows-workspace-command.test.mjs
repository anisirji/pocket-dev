import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Chat } from '../src/chat/chat.js';
import { createWorkspaceTools, commandEnv } from '../src/chat/workspace-tools.js';
import { windowsWorkspaceCommand } from '../src/chat/windows-workspace-command.js';
import { workspaceAccess } from './helpers/workspace-access.mjs';

function fixture(t, settings = {}, access = { terminal: true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-windows-command-'));
  const root = path.join(dir, "project with ' quotes"); fs.mkdirSync(root);
  const chat = Chat.create({ tool: 'claude', cwd: root, settings }, dir); chat.startTurn();
  const calls = [];
  const tools = createWorkspaceTools(chat, { platform: 'win32', access: workspaceAccess(access), env: { SystemRoot: 'C:\\Windows', Path: 'C:\\Tools', USERPROFILE: 'C:\\Users\\owner', TERM: 'dumb' }, spawnImpl: (bin, args, options) => {
    calls.push({ bin, args, options });
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {};
    setImmediate(() => { child.stdout.write('WINDOWS_WORKSPACE_OK'); child.emit('close', 0, null); });
    return child;
  } });
  t.after(() => { tools.close(); chat.closed = true; clearTimeout(chat.persistTimer); fs.rmSync(dir, { recursive: true, force: true }); });
  return { chat, root, tools, calls };
}
test("Windows commands from someone else's computer need a card even in Bypass and run as the user on the workspace", async (t) => {
  const f = fixture(t, { mode: 'bypassPermissions' });
  const running = f.tools.execute('run_command', { command: 'git status' });
  assert.equal(f.calls.length, 0);
  const card = f.chat.events.findLast(e => e.type === 'permission-request');
  assert.match(card.detail, /Shell: PowerShell\nRuns as your user account with network access\. It can change files outside this project\./);
  assert.ok(card.detail.includes(f.root));
  f.chat.answer(card.requestId, { decision: 'allow-chat' });
  assert.match(await running, /WINDOWS_WORKSPACE_OK/);
  assert.equal(f.calls[0].options.cwd, fs.realpathSync(f.root));
  assert.match(f.calls[0].bin, /powershell\.exe$/);
  assert.equal(f.calls[0].options.detached, false);
  assert.equal(f.calls[0].options.env.USERPROFILE, 'C:\\Users\\owner', 'the real profile, not a temporary one');
  await f.tools.execute('run_command', { command: 'git status' });
  assert.equal(f.calls.length, 2, 'the exact approved command can be remembered');
  const denied = f.tools.execute('run_command', { command: 'git clone https://example.invalid/project' });
  const next = f.chat.events.findLast(e => e.type === 'permission-request');
  f.chat.answer(next.requestId, { decision: 'deny' });
  await assert.rejects(denied, /denied/);
  assert.equal(f.calls.length, 2, 'approval does not cover a different command');
});
test('Windows commands from my computer follow Bypass, and terminal off refuses before PowerShell starts', async (t) => {
  const mine = fixture(t, { mode: 'bypassPermissions' }, { trusted: true });
  assert.match(await mine.tools.execute('run_command', { command: 'git status' }), /WINDOWS_WORKSPACE_OK/);
  const off = fixture(t, { mode: 'bypassPermissions' }, {});
  await assert.rejects(off.tools.execute('run_command', { command: 'git status' }), /AI terminal access to Studio is off/);
  assert.equal(off.calls.length, 0);
});
test('Plan, Never ask and cancelled Windows approvals cannot launch commands', async (t) => {
  for (const settings of [{ mode: 'plan' }, { sandbox: 'read-only' }, { mode: 'dontAsk' }, { approvalPolicy: 'never' }]) {
    const f = fixture(t, settings);
    await assert.rejects(f.tools.execute('run_command', { command: 'git status' }), /read only|never ask/);
    assert.equal(f.calls.length, 0);
  }
  const f = fixture(t); const pending = f.tools.execute('run_command', { command: 'git status' });
  f.tools.close(); await assert.rejects(pending, /no longer active/);
  assert.equal(f.calls.length, 0);
});
test("Windows launcher keeps command text intact and uses the user's environment without Pocket Dev's own", () => {
  const command = 'Write-Output "unicode Ω"; $x="quotes\' and $()"\nWrite-Output $x';
  const env = commandEnv({ SystemRoot: 'C:\\Windows', Path: 'C:\\Tools', PATH: 'C:\\Tools;C:\\More', POCKET_DEV_PASSWORD: 'PRIVATE', PORT: '7777', USERPROFILE: 'C:\\Users\\owner' }, 'win32');
  const spec = windowsWorkspaceCommand(command, env, { scriptDir: 'C:\\Temp\\private' });
  assert.equal(spec.env.PATH, 'C:\\Tools;C:\\More'); assert.equal(spec.env.Path, undefined, 'one PATH entry');
  assert.equal(spec.env.USERPROFILE, 'C:\\Users\\owner');
  for (const key of ['POCKET_DEV_PASSWORD', 'PORT']) assert.equal(spec.env[key], undefined);
  const encoded = /FromBase64String\('([^']+)'\)/.exec(spec.script)[1];
  assert.equal(Buffer.from(encoded, 'base64').toString(), command);
  assert.ok(spec.args.includes('-NoProfile'));
  assert.match(spec.scriptPath, /^C:\\Temp\\private\\pocket-command-[0-9a-f]{16}\.ps1$/);
  // A long -EncodedCommand is blocked by Defender's command-line heuristic; the command line holds only the loader.
  assert.equal(spec.args.includes('-EncodedCommand'), false);
  assert.ok(spec.args.at(-1).length < 200 && spec.args.at(-1).includes(`'${spec.scriptPath}'`));
});
test('Windows launcher quotes a script path holding an apostrophe', () => {
  const spec = windowsWorkspaceCommand('exit 0', { SystemRoot: 'C:\\Windows' }, { scriptDir: "C:\\Users\\O'Brien\\Temp\\x" });
  assert.match(spec.args.at(-1), /'C:\\Users\\O''Brien\\Temp\\x\\pocket-command-[0-9a-f]{16}\.ps1'/);
});
test('native Windows execution runs PowerShell, reports failures and cancels descendants', { skip: process.platform !== 'win32' }, async (t) => {
  const f = fixture(t);
  // Exercise real processes rather than the fixture's transport stub.
  const tools = createWorkspaceTools(f.chat, { access: workspaceAccess({ terminal: true }) }); t.after(() => tools.close());
  f.chat.ask = async () => ({ decision: 'allow' });
  const output = await tools.execute('run_command', { command: 'Set-Content -LiteralPath result.txt -Value WINDOWS_NATIVE_OK; Get-Content result.txt; (Get-Location).Path; exit 0' });
  assert.match(output, /WINDOWS_NATIVE_OK/); assert.match(output, /Exit code: 0/);
  assert.equal(fs.readFileSync(path.join(f.root, 'result.txt'), 'utf8').trim(), 'WINDOWS_NATIVE_OK');
  const failed = await tools.execute('run_command', { command: 'exit 7' }); assert.match(failed, /Exit code: 7/);
  const childScript = Buffer.from("Start-Sleep -Seconds 4; Set-Content -LiteralPath late.txt -Value BAD", 'utf16le').toString('base64');
  const running = tools.execute('run_command', { command: `Start-Process powershell.exe -ArgumentList '-NoProfile','-EncodedCommand','${childScript}' -NoNewWindow; Set-Content started.txt CHILD_STARTED; Start-Sleep -Seconds 30` });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !fs.existsSync(path.join(f.root, 'started.txt'))) await new Promise(r => setTimeout(r, 100));
  assert.equal(fs.existsSync(path.join(f.root, 'started.txt')), true, 'the command started its child process');
  tools.close(); await assert.rejects(running, /no longer active/);
  await new Promise(r => setTimeout(r, 4500));
  assert.equal(fs.existsSync(path.join(f.root, 'late.txt')), false);
});
