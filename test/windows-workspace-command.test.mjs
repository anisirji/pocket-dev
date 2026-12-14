import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Chat } from '../src/chat/chat.js';
import { createWorkspaceTools } from '../src/chat/workspace-tools.js';
import { windowsWorkspaceCommand } from '../src/chat/windows-workspace-command.js';

function fixture(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-windows-command-'));
  const root = path.join(dir, "project with ' quotes"); fs.mkdirSync(root);
  const chat = Chat.create({ tool: 'claude', cwd: root, settings }, dir); chat.startTurn();
  const calls = [];
  const tools = createWorkspaceTools(chat, { platform: 'win32', spawnImpl: (bin, args, options) => {
    calls.push({ bin, args, options });
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {};
    setImmediate(() => { child.stdout.write('WINDOWS_WORKSPACE_OK'); child.emit('close', 0, null); });
    return child;
  } });
  t.after(() => { tools.close(); chat.closed = true; clearTimeout(chat.persistTimer); fs.rmSync(dir, { recursive: true, force: true }); });
  return { chat, root, tools, calls };
}
test('native Windows commands require explicit scope approval even in Bypass and run on the workspace', async (t) => {
  const f = fixture(t, { mode: 'bypassPermissions' });
  const running = f.tools.execute('run_command', { command: 'git status' });
  assert.equal(f.calls.length, 0);
  const card = f.chat.events.findLast(e => e.type === 'permission-request');
  assert.match(card.detail, /Windows account without a filesystem or network sandbox/);
  assert.ok(card.detail.includes(f.root));
  f.chat.answer(card.requestId, { decision: 'allow-chat' });
  assert.match(await running, /WINDOWS_WORKSPACE_OK/);
  assert.equal(f.calls[0].options.cwd, fs.realpathSync(f.root));
  assert.match(f.calls[0].bin, /powershell\.exe$/);
  assert.equal(f.calls[0].options.detached, false);
  assert.notEqual(f.calls[0].options.env.USERPROFILE, process.env.USERPROFILE);
  await f.tools.execute('run_command', { command: 'git status' });
  assert.equal(f.calls.length, 2, 'the exact approved command can be remembered');
  const denied = f.tools.execute('run_command', { command: 'git clone https://example.invalid/project' });
  const next = f.chat.events.findLast(e => e.type === 'permission-request');
  f.chat.answer(next.requestId, { decision: 'deny' });
  await assert.rejects(denied, /denied/);
  assert.equal(f.calls.length, 2, 'approval does not cover a different command');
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
test('Windows launcher keeps command text intact and excludes inherited credentials and profiles', () => {
  const command = 'Write-Output "unicode Ω"; $x="quotes\' and $()"\nWrite-Output $x';
  const spec = windowsWorkspaceCommand(command, 'C:\\Temp\\private', { SystemRoot: 'C:\\Windows', Path: 'C:\\Tools', ANTHROPIC_API_KEY: 'PRIVATE', AWS_SECRET_ACCESS_KEY: 'PRIVATE', NODE_OPTIONS: 'PRIVATE', USERPROFILE: 'C:\\Users\\owner' });
  assert.equal(spec.env.PATH, 'C:\\Tools');
  assert.equal(spec.env.USERPROFILE, 'C:\\Temp\\private');
  for (const key of ['ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'NODE_OPTIONS']) assert.equal(spec.env[key], undefined);
  const encoded = /FromBase64String\('([^']+)'\)/.exec(spec.script)[1];
  assert.equal(Buffer.from(encoded, 'base64').toString(), command);
  assert.ok(spec.args.includes('-NoProfile'));
  assert.equal(spec.scriptPath, 'C:\\Temp\\private\\pocket-command.ps1');
  // A long -EncodedCommand is blocked by Defender's command-line heuristic; the command line holds only the loader.
  assert.equal(spec.args.includes('-EncodedCommand'), false);
  assert.ok(spec.args.at(-1).length < 200 && spec.args.at(-1).includes("'C:\\Temp\\private\\pocket-command.ps1'"));
});
test('Windows launcher quotes a script path holding an apostrophe', () => {
  const spec = windowsWorkspaceCommand('exit 0', "C:\\Users\\O'Brien\\Temp\\x", { SystemRoot: 'C:\\Windows' });
  assert.ok(spec.args.at(-1).includes("'C:\\Users\\O''Brien\\Temp\\x\\pocket-command.ps1'"));
});
test('native Windows execution runs PowerShell, reports failures and cancels descendants', { skip: process.platform !== 'win32' }, async (t) => {
  const f = fixture(t);
  // Exercise real processes rather than the fixture's transport stub.
  const tools = createWorkspaceTools(f.chat); t.after(() => tools.close());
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
