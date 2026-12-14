import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createPlatform } from '../src/core/platform.js';
import { fileURLToPath } from 'node:url';
import { startServer, until, HOSTNAME, TOKEN } from './helpers/server.mjs';
import { fileURLToPath } from 'node:url';

// The server emulates macOS and runs helpers/fake-power.mjs as osascript, sudo, pmset and scutil. Windows cannot start a
// script file as a program (spawn EFTYPE), so these run on macOS and Linux only.
const NO_STUB = process.platform === 'win32' && 'the macOS tool stub is a Node script, which Windows cannot run as a program';
const PASSWORD = 'fixture pass\'word';
// A phone on Wi-Fi: a request that is not from this Mac itself and not through the tunnel (no TLS on either hop).
const PHONE = { 'x-forwarded-for': '192.168.1.50' };

async function fixture(t, { network, token } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-power-actions-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'power.json');
  const update = (patch) => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), ...patch }));
  fs.writeFileSync(file, JSON.stringify({ disabled: false, closed: false, password: PASSWORD }));
  const stub = fileURLToPath(new URL('./helpers/fake-power.mjs', import.meta.url));
  const server = await startServer(t, { network, token, env: { POCKET_DEV_PLATFORM: 'darwin', POCKET_DEV_POWER_FIXTURE: file,
    POCKET_DEV_PMSET: stub, POCKET_DEV_IOREG: stub, POCKET_DEV_OSASCRIPT: stub, POCKET_DEV_UPDATE_CHECK: stub,
    POCKET_DEV_SUDO: stub, POCKET_DEV_SCUTIL: stub, USER: 'fixture-user', POCKET_DEV_SHUTDOWN_BLOCKED_MS: '150' } });
  const { cookie } = await server.login();
  const call = (action, body, extra = {}) => server.request('POST', `/api/power/${action}`, { cookie, body, ...extra });
  const read = () => JSON.parse(fs.readFileSync(file));
  const log = () => fs.existsSync(`${file}.log`) ? fs.readFileSync(`${file}.log`, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  return { server, cookie, call, read, update, log };
}

test('lid changes require login, CSRF, explicit confirmation and a boolean; legacy local routes cannot elevate', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t), body = { confirmed: true, disabled: true };
  assert.equal((await f.call('lid', body, { cookie: undefined })).status, 401);
  assert.equal((await f.call('lid', body, { csrf: false })).status, 403);
  for (const bad of [{}, { confirmed: false, disabled: true }, { confirmed: true, disabled: 'on' }]) assert.equal((await f.call('lid', bad)).status, 400);
  assert.equal((await f.call('shutdown-force', {})).status, 400);
  assert.equal((await f.server.request('POST', '/api/local/power/lid', { body })).status, 403);
  assert.equal((await f.server.request('POST', '/api/local/power/shutdown-force', { body: { confirmed: true } })).status, 403);
  assert.deepEqual(f.log(), []);
});

test('lid on and off use native authorization, verify the setting and never create a terminal', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t);
  for (const disabled of [true, false]) {
    const result = await f.call('lid', { disabled, confirmed: true, command: 'ignored; not a command API' });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.lidSleepDisabled, disabled); assert.equal(result.data.authorizationPending, null);
  }
  assert.equal(f.log().length, 2);
  for (const item of f.log()) { assert.match(item.script, /with administrator privileges/); assert.doesNotMatch(item.script, /ignored|sudo|Terminal/); }
  assert.deepEqual((await f.server.request('GET', '/api/sessions', { cookie: f.cookie })).data, []);
});

test('closed lid, cancellation and failed authorization keep the original setting', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t);
  f.update({ closed: true }); assert.equal((await f.call('lid', { disabled: true, confirmed: true })).status, 409); assert.deepEqual(f.log(), []);
  f.update({ closed: false, cancel: true }); const cancel = await f.call('lid', { disabled: true, confirmed: true });
  assert.equal(cancel.status, 409); assert.equal(cancel.data.cancelled, true); assert.equal(f.read().disabled, false);
  f.update({ cancel: false, fail: true }); assert.equal((await f.call('lid', { disabled: true, confirmed: true })).status, 503); assert.equal(f.read().disabled, false);
});

test('one pending approval refuses competing actions and rechecks the lid after approval', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t); f.update({ hold: true });
  const pending = f.call('lid', { disabled: true, confirmed: true });
  await until(() => f.log().length === 1);
  assert.equal((await f.server.request('GET', '/api/power', { cookie: f.cookie })).data.authorizationPending, 'lid');
  assert.equal((await f.call('lid', { disabled: true, confirmed: true })).status, 409);
  assert.equal((await f.call('sleep', { confirmed: true })).status, 409);
  f.update({ closed: true, hold: false }); assert.equal((await pending).status, 503); assert.equal(f.read().disabled, false);
});

test('sleep with lid sleep disabled restores it through authorization and honors update refusal', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t); f.update({ disabled: true, updating: true });
  assert.equal((await f.call('sleep', { confirmed: true })).status, 409); assert.deepEqual(f.log(), []);
  f.update({ updating: false }); assert.equal((await f.call('sleep', {})).status, 400);
  f.update({ cancel: true }); assert.equal((await f.call('sleep', { confirmed: true })).status, 409); assert.equal(f.read().disabled, true);
  f.update({ cancel: false }); assert.equal((await f.call('sleep', { confirmed: true })).status, 202); assert.equal(f.read().disabled, false);
  await until(() => f.log().some((item) => item.sleep));
  assert.deepEqual((await f.server.request('GET', '/api/sessions', { cookie: f.cookie })).data, []);
});

test('force shutdown requires confirmation and approval; cancellation does not end terminals or schedule shutdown', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t); f.update({ cancel: true });
  const terminal = await f.server.request('POST', '/api/sessions', { cookie: f.cookie, body: { cwd: f.server.home } });
  assert.equal(terminal.status, 201);
  assert.equal((await f.call('shutdown-force', { confirmed: true })).status, 409);
  assert.equal((await f.server.request('GET', '/api/power', { cookie: f.cookie })).data.shutdown, null);
  assert.equal(f.log().some((item) => item.forceShutdown), false);
  const sessions = (await f.server.request('GET', '/api/sessions', { cookie: f.cookie })).data;
  assert.ok(sessions.some((session) => session.id === terminal.data.id && session.exitCode == null));
  f.update({ cancel: false, updating: true }); assert.equal((await f.call('shutdown-force', { confirmed: true })).status, 409);
  f.update({ updating: false }); assert.equal((await f.call('shutdown-force', { confirmed: true })).status, 202);
  assert.equal(f.log().filter((item) => item.forceShutdown).length, 1);
});

// Every password the server saw must have reached sudo on standard input only.
function assertPasswordOnlyOnStdin(f, password = PASSWORD) {
  for (const item of f.log()) {
    if (item.sudo) {
      assert.deepEqual(item.sudo.slice(0, 6), ['-S', '-k', '-p', '', '/bin/sh', '-c']); assert.equal(item.sudo.length, 7);
      assert.equal(item.sudo.some((arg) => arg.includes(password)), false, 'password is never in argv');
    }
    if (item.script) assert.equal(item.script.includes(password), false);
  }
  assert.equal(f.server.logs().includes(password), false, 'password is never logged');
  assert.equal(fs.readFileSync(path.join(f.server.root, 'config.json'), 'utf8').includes(password), false);
}

test('this Mac gets the native prompt; a phone types the password, warned only when the link is not encrypted', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t, { network: { wifi: true, internet: { kind: 'domain', hostname: HOSTNAME } }, token: TOKEN });
  assert.deepEqual((await f.server.request('GET', '/api/power', { cookie: f.cookie })).data.adminAuth, { method: 'native' });
  const phone = await f.server.login({ headers: PHONE });
  assert.deepEqual((await f.server.request('GET', '/api/power', { cookie: phone.cookie, headers: PHONE })).data.adminAuth,
    { method: 'password', user: 'fixture-user', computer: 'Fixture Mac', encrypted: false });
  const tunnel = await f.server.login({ via: 'tunnel' });
  assert.deepEqual((await f.server.request('GET', '/api/power', { cookie: tunnel.cookie, via: 'tunnel' })).data.adminAuth,
    { method: 'password', user: 'fixture-user', computer: 'Fixture Mac', encrypted: true });
  // A password sent from this Mac's own browser is ignored: macOS still asks in its own prompt.
  const local = await f.call('lid', { disabled: true, confirmed: true, password: PASSWORD });
  assert.equal(local.status, 200, JSON.stringify(local.data));
  assert.equal(f.log().length, 1); assert.match(f.log()[0].script, /with administrator privileges/);
  // Through the tunnel the same fixed command runs under sudo with the password on standard input.
  const remote = await f.server.request('POST', '/api/power/lid', { cookie: tunnel.cookie, via: 'tunnel', body: { disabled: false, confirmed: true, password: PASSWORD } });
  assert.equal(remote.status, 200, JSON.stringify(remote.data)); assert.equal(remote.data.lidSleepDisabled, false);
  assert.equal(f.log()[1].stdin, `${PASSWORD}\n`);
  assertPasswordOnlyOnStdin(f);
});

test('a phone must send the password; sudo runs only the fixed command, with the password on standard input', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t);
  const phone = await f.server.login({ headers: PHONE });
  const call = (action, body) => f.server.request('POST', `/api/power/${action}`, { cookie: phone.cookie, headers: PHONE, body });
  const missing = await call('lid', { disabled: true, confirmed: true });
  assert.equal(missing.status, 400); assert.equal(missing.data.passwordRequired, true);
  assert.equal(missing.data.error, 'Enter the password for fixture-user on Fixture Mac.');
  assert.equal((await call('lid', { disabled: true, confirmed: true, password: 'two\nlines' })).status, 400);
  assert.deepEqual(f.log(), [], 'nothing runs without a usable password');

  // Extra fields cannot choose the command: only the four fixed strings reach sudo.
  const lid = await call('lid', { disabled: true, confirmed: true, password: PASSWORD, command: 'touch /tmp/pwned', action: 'rm -rf /' });
  assert.equal(lid.status, 200, JSON.stringify(lid.data)); assert.equal(f.read().disabled, true);
  const sleep = await call('sleep', { confirmed: true, password: PASSWORD });
  assert.equal(sleep.status, 202, JSON.stringify(sleep.data)); assert.equal(f.read().disabled, false);
  const force = await call('shutdown-force', { confirmed: true, password: PASSWORD });
  assert.equal(force.status, 202, JSON.stringify(force.data));
  const sudo = f.log().filter((item) => item.sudo);
  assert.equal(sudo.length, 3); assert.equal(f.log().some((item) => item.script), false, 'no native prompt on the Mac');
  for (const item of sudo) {
    assert.equal(item.stdin, `${PASSWORD}\n`);
    assert.doesNotMatch(item.sudo[6], /pwned|rm -rf/);
  }
  assert.match(sudo[0].sudo[6], /^\/bin\/echo pocket-dev-authorized >&2; .*AppleClamshellState.*disablesleep 1$/);
  assert.match(sudo[1].sudo[6], /softwareupdated.*disablesleep 0$/);
  assert.match(sudo[2].sudo[6], /softwareupdated.*\/sbin\/shutdown -h now$/);
  assert.equal(f.log().filter((item) => item.forceShutdown).length, 1);
  assertPasswordOnlyOnStdin(f);
});

test('a wrong password or a non-admin account changes nothing and says why; a guard after approval is not a wrong password', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t);
  const phone = await f.server.login({ headers: PHONE });
  const lid = (password) => f.server.request('POST', '/api/power/lid', { cookie: phone.cookie, headers: PHONE, body: { disabled: true, confirmed: true, password } });
  const wrong = await lid('not it');
  assert.equal(wrong.status, 403); assert.equal(wrong.data.passwordRejected, true);
  assert.equal(wrong.data.error, "That password didn't work. Nothing was changed.");
  assert.equal(f.read().disabled, false);
  f.update({ notAdmin: true });
  const notAdmin = await lid(PASSWORD);
  assert.equal(notAdmin.status, 403); assert.equal(notAdmin.data.notAdmin, true); assert.equal(notAdmin.data.passwordRejected, undefined);
  assert.match(notAdmin.data.error, /fixture-user is not an administrator on Fixture Mac/);
  f.update({ notAdmin: false, hold: true });
  const pending = lid(PASSWORD);
  await until(() => f.log().length === 3);
  f.update({ closed: true, hold: false });
  const guarded = await pending;
  assert.equal(guarded.status, 503); assert.equal(guarded.data.error, 'Open the laptop lid before changing lid sleep.');
  assert.equal(guarded.data.passwordRejected, undefined); assert.equal(f.read().disabled, false);
  assertPasswordOnlyOnStdin(f);
});

test('five wrong passwords lock out every password, the right one included, without running sudo', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t);
  const phone = await f.server.login({ headers: PHONE });
  const lid = (password) => f.server.request('POST', '/api/power/lid', { cookie: phone.cookie, headers: PHONE, body: { disabled: true, confirmed: true, password } });
  for (let i = 1; i <= 4; i++) { const r = await lid(`guess ${i}`); assert.equal(r.status, 403); assert.equal(r.data.locked, undefined); }
  const fifth = await lid('guess 5');
  assert.equal(fifth.status, 403); assert.equal(fifth.data.locked, true); assert.match(fifth.data.error, /Too many wrong passwords\. Try again in 5 minutes/);
  const runs = f.log().length;
  assert.equal(runs, 5);
  const locked = await lid(PASSWORD);
  assert.equal(locked.status, 429); assert.equal(locked.data.locked, true); assert.ok(locked.data.retryAfterSeconds > 0);
  const force = await f.server.request('POST', '/api/power/shutdown-force', { cookie: phone.cookie, headers: PHONE, body: { confirmed: true, password: PASSWORD } });
  assert.equal(force.status, 429);
  assert.equal(f.log().length, runs, 'a locked request never reaches sudo'); assert.equal(f.read().disabled, false);
});

test('a right password resets the wrong-password count', { skip: NO_STUB }, async (t) => {
  const f = await fixture(t);
  const phone = await f.server.login({ headers: PHONE });
  const lid = (disabled, password) => f.server.request('POST', '/api/power/lid', { cookie: phone.cookie, headers: PHONE, body: { disabled, confirmed: true, password } });
  for (let i = 0; i < 4; i++) assert.equal((await lid(true, 'nope')).status, 403);
  assert.equal((await lid(true, PASSWORD)).status, 200);
  for (let i = 0; i < 4; i++) assert.equal((await lid(false, 'nope')).data.locked, undefined);
  assert.equal((await lid(false, PASSWORD)).status, 200);
});

test('native Mac authorization scripts compile without executing a power action', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-power-compile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const scripts = [];
  const platform = createPlatform({ platform: 'darwin', run: async (_cmd, args) => {
    if (args[0] === '-e') scripts.push(args[1]);
    return { code: 0, stdout: 'SleepDisabled 1\n"AppleClamshellState" = No', stderr: '' };
  } });
  await platform.setLidSleepDisabled(true); await platform.setLidSleepDisabled(false); await platform.prepareSleep(); await platform.forceShutDown();
  assert.equal(scripts.length, 4);
  for (const [index, script] of scripts.entries()) {
    const result = spawnSync('/usr/bin/osacompile', ['-o', path.join(root, `${index}.scpt`), '-'], { input: script, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    const command = JSON.parse(script.slice('do shell script '.length, -' with administrator privileges'.length));
    const shell = spawnSync('/bin/sh', ['-n'], { input: command, encoding: 'utf8', timeout: 10000 });
    assert.equal(shell.status, 0, shell.stderr);
  }
});
