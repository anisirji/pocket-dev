import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { windowsWorkspaceCommand } from './windows-workspace-command.js';
import { engineEnv } from './env.js';

const LIMIT = 256 * 1024;
const within = (root, file) => { const relative = path.relative(root, file); return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)); };
const bad = (message) => { throw new Error(message); };
const secret = (file) => /(^|[/\\])(?:\.env(?:\..*)?|\.ssh|\.aws|\.pocket-dev|\.codex|\.claude|\.git|credentials(?:\.json)?)(?:[/\\]|$)/i.test(file);
export const WORKSPACE_TOOLS = [
  { name: 'read_file', description: 'Read a UTF-8 file in the workspace. Paths are relative to the project.', properties: { path: { type: 'string' }, offset: { type: 'integer' }, length: { type: 'integer' } }, required: ['path'] },
  { name: 'list_files', description: 'List a directory in the workspace.', properties: { path: { type: 'string' } }, required: ['path'] },
  { name: 'write_file', description: 'Write a UTF-8 file in the workspace after approval.', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  { name: 'create_directory', description: 'Create a directory in the workspace after approval. Create parent directories first.', properties: { path: { type: 'string' } }, required: ['path'] },
  { name: 'ask_user', description: 'Ask the workspace owner a question and wait for their answer.', properties: { question: { type: 'string' }, choices: { type: 'array' } }, required: ['question'] },
  { name: 'run_command', description: 'Run a shell command in the project folder on the workspace computer after its permission checks. Use PowerShell on Windows and sh on macOS/Linux. Use for searches, Git, installs, builds and tests.', properties: { command: { type: 'string' } }, required: ['command'] },
];

const COMMAND_MS = 20 * 60_000;
// Pocket Dev's own settings and secrets stay out of a shared AI's commands. PORT would also make a dev server take Pocket Dev's port.
const OWN = /^(POCKET_DEV_.*|PORT|LABEL)$/i;
export function commandEnv(parent = engineEnv(), platform = process.platform) {
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) => !OWN.test(key)));
  if (platform === 'win32' && env.PATH && env.Path) delete env.Path;
  return { ...env, TERM: 'dumb' };
}

const NO_ACCESS = { terminal: () => false, trusted: () => false, scope: () => 'none', onChange: () => () => {}, here: { name: os.hostname(), osLabel: process.platform }, source: 'shared AI', provider: 'the AI source computer', ai: 'Shared AI' };

// A card that says why an operation did not happen, and what to change on which computer. `here` is the workspace
// computer and `provider` the computer the AI comes from.
export function blockedCard(reason, { here, provider, ai = 'Shared AI' }) {
  const card = {
    terminal: [`Command not run on ${here}`, `Turn on AI terminal access for ${provider} in Connected Computers on ${here}.`],
    'trust-command': [`Command stopped on ${here}`, `Full access between ${here} and ${provider} ended, so each command from ${provider} needs your approval now. Ask again to run it with an approval card.`],
    personal: [`${provider}'s own tools are off`, `Full access between ${provider} and ${here} ended. ${ai} now works on ${here} only through its workspace tools. To turn them back on, choose "Yes, it's mine" on both computers in Connected Computers.`],
    sharing: [`${ai} on ${provider} is not shared with ${here}`, `Turn on ${ai} for ${here} in Connected Computers on ${provider}. This chat keeps its history.`],
    offline: [`${provider} is not reachable`, `Check that ${provider} is on and Pocket Dev is running there, then send again. Connection status is in Connected Computers on ${here}.`],
  }[reason];
  return { type: 'blocked', reason, title: card[0], fix: card[1] };
}
// One card per reason and turn is enough. Outside a turn, a card repeats only after something else happened.
export function noteBlocked(chat, card) {
  const same = (e) => e?.type === 'blocked' && e.reason === card.reason;
  if (chat.turn ? chat.events.some((e) => same(e) && e.at >= chat.turn.startedAt) : same(chat.events.at(-1))) return;
  chat.emit(card);
}

// Workspace tools execute only here, never on the AI source. Commands run as this computer's user with its real
// environment and network. `access` is read on every call: the AI source computer's trust and terminal switch can change
// at any moment, and a running command is stopped when its permission goes away.
export function createWorkspaceTools(chat, { platform = process.platform, spawnImpl = spawn, access = NO_ACCESS, env = commandEnv(undefined, platform) } = {}) {
  const root = fs.realpathSync(chat.cwd);
  const abort = new AbortController();
  const shell = platform === 'win32' ? 'PowerShell' : 'sh';
  const where = `${access.here.name} (${access.here.osLabel})`;
  const runsOn = { name: access.here.name, os: access.here.osLabel };
  const off = () => `AI terminal access to ${access.here.name} is off. Turn it on in Connected Computers → ${access.provider}.`;
  const block = (reason) => noteBlocked(chat, blockedCard(reason, { here: access.here.name, provider: access.provider, ai: access.ai }));
  // 'personal' when the AI source ended the session because full access ended, which it may learn before this computer does.
  let active = true, endedBy = null;
  const assert = (signal) => { if (signal?.aborted || !active || chat.closed || !chat.turn || chat.turn.interrupted) bad('This workspace session is no longer active.'); };
  const safePath = (given, writing = false) => {
    if (typeof given !== 'string' || given.includes('\0') || given.length > 4096) bad('Invalid workspace path.');
    const lexical = path.resolve(root, given || '.');
    if (!within(root, lexical) || secret(path.relative(root, lexical))) bad('This path is outside the authorized workspace or contains credentials.');
    const real = writing ? path.join(fs.realpathSync(path.dirname(lexical)), path.basename(lexical)) : fs.realpathSync(lexical);
    if (!within(root, real) || secret(path.relative(root, real))) bad('A link points outside the authorized workspace or contains credentials.');
    if (writing && fs.lstatSync(real, { throwIfNoEntry: false })?.isSymbolicLink()) bad('Writing through links is not allowed.');
    return real;
  };
  // A command from a computer that is not mutually "mine" needs a card every time, even in Bypass, unless this exact
  // command was allowed for this chat. Commands from my computer and file changes follow the chat's permission mode.
  async function approve(name, args, signal) {
    if (chat.settings.mode === 'plan' || chat.settings.sandbox === 'read-only') bad('This conversation is read only.');
    const command = name === 'run_command', strict = command && !access.trusted();
    const key = command ? `remote:terminal:${access.scope()}:${args.command}` : `remote:${name}:${args.path}`;
    if (chat.grants.includes(key)) return;
    if (!strict && (chat.settings.mode === 'bypassPermissions' || (chat.settings.approvalPolicy === 'never' && chat.settings.sandbox !== 'read-only') || (chat.settings.mode === 'acceptEdits' && !command))) return;
    if (chat.settings.mode === 'dontAsk' || chat.settings.approvalPolicy === 'never') bad('This operation has not been approved and this conversation is set to never ask.');
    const result = await chat.ask({ type: 'permission-request', kind: command ? 'command' : 'file', runsOn,
      title: name === 'write_file' ? `Write ${args.path}` : name === 'create_directory' ? `Create ${args.path}` : args.command,
      detail: command ? `Runs on ${where} · Workspace: ${root} · Shell: ${shell}\nRuns as your user account with network access. It can change files outside this project.\nAI: ${access.source}`
        : `On ${where} · Workspace: ${root}\nAI: ${access.source}${name === 'write_file' ? `\n\n${args.content}` : ''}`,
      options: [{ id: 'allow', label: 'Allow once' }, { id: 'allow-chat', label: command ? 'Allow this exact command in this chat' : 'Allow in this chat' }, { id: 'deny', label: 'Deny' }],
    }, signal);
    assert(signal);
    if (result.cancelled || !['allow', 'allow-chat'].includes(result.decision)) bad('The workspace owner denied this operation.');
    if (result.decision === 'allow-chat') chat.addGrant(key);
  }
  // macOS and Linux: a shell in its own process group, so stopping kills every descendant. Windows: PowerShell inside a
  // Job Object that ends its descendants when it exits. The tail of the output streams into the tool card while it runs.
  function command(text, signal, progress) {
    const spec = platform === 'win32' ? windowsWorkspaceCommand(text, env) : { bin: '/bin/sh', args: ['-c', text], env };
    // Windows: PowerShell reads its script from this private file (see windows-workspace-command.js); removed at the end.
    if (spec.scriptPath) fs.writeFileSync(spec.scriptPath, spec.script, { mode: 0o600 });
    const cleanup = () => { if (spec.scriptPath) fs.rm(spec.scriptPath, { force: true }, () => {}); };
    return new Promise((resolve, reject) => {
      const child = spawnImpl(spec.bin, spec.args, { cwd: root, env: spec.env, windowsHide: true, detached: platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '', dirty = false, ended = false, timedOut = false;
      const kill = () => { if (platform === 'win32') { try { child.kill('SIGKILL'); } catch {} return; } try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
      const timer = setTimeout(() => { timedOut = true; kill(); }, COMMAND_MS);
      const stream = setInterval(() => { if (dirty) { dirty = false; progress(output); } }, 500);
      signal.addEventListener('abort', kill, { once: true });
      const append = (chunk) => { output = (output + chunk.toString()).slice(-LIMIT); dirty = true; };
      child.stdout.on('data', append); child.stderr.on('data', append);
      // Background processes the command left behind end with it, and their copies of the output pipes close.
      child.on('exit', () => { kill(); setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 2000).unref?.(); });
      const finish = (error, code, exitSignal) => {
        if (ended) return; ended = true; clearTimeout(timer); clearInterval(stream); signal.removeEventListener('abort', kill); kill(); cleanup();
        if (error) return reject(error);
        resolve(`${output}${timedOut ? `\nStopped after ${COMMAND_MS / 60_000} minutes.` : ''}\n${exitSignal ? `Exit signal: ${exitSignal}` : `Exit code: ${code}`}`);
      };
      child.on('error', (err) => finish(err)); child.on('close', (code, exitSignal) => finish(null, code, exitSignal));
    });
  }
  async function runCommand(args, signal, id) {
    if (!access.terminal()) { block('terminal'); bad(off()); }
    if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 16000 || args.command.includes('\0')) bad('Invalid command.');
    // A command that ran without a card because the computer was mine stops when that trust ends, even with the switch on.
    const mine = access.trusted(), still = () => access.terminal() && (!mine || access.trusted());
    const revoke = new AbortController();
    const unsubscribe = access.onChange(() => { if (!still()) revoke.abort(); });
    const both = AbortSignal.any([signal, revoke.signal]);
    try {
      await approve('run_command', args, both); assert(both);
      if (!still()) bad(off());
      const result = await command(args.command, both, (output) => chat.update(id, { output }));
      assert(both);
      return result;
    } catch (err) {
      // The session itself may end first when trust is lowered, so the permission decides the message.
      const trustEnded = mine && (endedBy === 'personal' || !access.trusted());
      if (revoke.signal.aborted || !still() || trustEnded) {
        const allowed = trustEnded ? (access.terminalSwitch?.() ?? access.terminal()) : access.terminal();
        // The source ending a personal session puts up its own card, which covers this.
        if (endedBy !== 'personal') block(allowed ? 'trust-command' : 'terminal');
        bad(`${allowed ? `Full access between ${access.here.name} and ${access.provider} ended, so its commands need your approval again.` : off()} The command was stopped.`);
      }
      throw err;
    } finally { unsubscribe(); }
  }
  return {
    context: () => ({ computer: access.here.name, os: access.here.osLabel, platform, cwd: root, shell,
      commands: !access.terminal() ? `Unavailable. ${off()} File tools are available.`
        : `run_command runs on ${access.here.name} as its user, with its real environment and network access, ${access.trusted() ? "following this chat's permission mode" : 'after the owner approves each command'}.` }),
    async execute(name, args, { signal: requestedSignal } = {}) {
      const signal = requestedSignal ? AbortSignal.any([abort.signal, requestedSignal]) : abort.signal;
      assert(signal);
      if (!WORKSPACE_TOOLS.some((t) => t.name === name) || !args || typeof args !== 'object' || Array.isArray(args)) bad('Unknown workspace operation.');
      const id = crypto.randomBytes(8).toString('hex');
      chat.emit({ id, type: 'tool-run', name, summary: args.path || args.command || '', input: JSON.stringify(args).slice(0, LIMIT), output: '', status: 'running', runsOn });
      try {
        let result;
        if (name === 'read_file') {
          const file = safePath(args.path);
          const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
          try {
            const stat = fs.fstatSync(fd), offset = args.offset ?? 0, length = args.length ?? LIMIT;
            if (!stat.isFile() || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > LIMIT) bad('Choose a file and a byte range of at most 256 KB.');
            const data = Buffer.alloc(Math.min(length, Math.max(0, stat.size - offset)));
            const read = fs.readSync(fd, data, 0, data.length, offset);
            result = data.subarray(0, read).toString('utf8');
          } finally { fs.closeSync(fd); }
        } else if (name === 'list_files') result = fs.readdirSync(safePath(args.path), { withFileTypes: true }).filter((e) => !secret(e.name)).slice(0, 2000).map((e) => `${e.name}${e.isDirectory() ? '/' : ''}`).join('\n');
        else if (name === 'write_file') {
          if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > LIMIT) bad('Write at most 256 KB at a time.');
          safePath(args.path, true); await approve(name, args, signal); assert(signal);
          const fd = fs.openSync(safePath(args.path, true), fs.constants.O_WRONLY | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0), 0o600);
          try { if (fs.fstatSync(fd).nlink > 1) bad('Writing to hard-linked files is not allowed.'); fs.ftruncateSync(fd, 0); fs.writeFileSync(fd, args.content); } finally { fs.closeSync(fd); }
          result = 'File saved.';
        } else if (name === 'create_directory') {
          safePath(args.path, true); await approve(name, args, signal); assert(signal);
          fs.mkdirSync(safePath(args.path, true)); result = 'Directory created.';
        } else if (name === 'ask_user') {
          if (typeof args.question !== 'string' || !args.question.trim() || args.question.length > 2000 || (args.choices !== undefined && (!Array.isArray(args.choices) || args.choices.length > 8 || args.choices.some((v) => typeof v !== 'string' || v.length > 200)))) bad('Invalid question.');
          const response = await chat.ask({ type: 'question', runsOn, questions: [{ id: 'answer', header: 'Question', question: args.question,
            options: (args.choices || []).map((label) => ({ label, description: '' })), multiSelect: false, allowOther: true }] }, signal);
          assert(signal); if (response.cancelled) bad('The question was cancelled.'); result = (response.answers?.answer || []).join(', ');
        } else result = await runCommand(args, signal, id);
        assert(signal); chat.update(id, { status: 'ok', output: result }); return result;
      } catch (err) { chat.update(id, { status: 'error', output: err.message }); throw err; }
    },
    close(reason = null) { endedBy ??= reason; active = false; abort.abort(); },
  };
}
