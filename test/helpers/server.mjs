import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { isolatedEnv } from '../isolated-env.mjs';

// Starts a real Pocket Dev server in a throwaway HOME and state folder, with stubs for everything that would touch
// this Mac: power commands, model binaries, and cloudflared. Shared by the internet-access and approval suites.
export const REPO = process.env.TEST_REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HOSTNAME = 'pocket.example.test';
export const TOKEN = 'eyJhIjoiMDEyMzQ1Njc4OSIsInQiOiJmYWtlLXR1bm5lbC10b2tlbiIsInMiOiJzZWNyZXQifQ';
export const PHONE_IP = '203.0.113.5';
// On Windows an Admin state read starts PowerShell for the scheduled task, battery and open apps (several seconds each
// when tests run in parallel or antivirus scans the launch), so a request there gets longer before it counts as hung.
const REQUEST_TIMEOUT_MS = process.platform === 'win32' ? 30000 : 10000;
// Startup also runs those PowerShell queries on Windows, so under a parallel run it gets the same allowance as CI.
// The 3.1.0 line waits 30 s everywhere; servers start slower on Windows and under a loaded suite.
const STARTUP_MS = 30000;
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await fn()) return; await pause(50); }
  assert.fail('Condition timed out');
}
export async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
export const lanAddress = () => Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;

// Answers like Cloudflare's trace endpoint, with the phone's address as this Mac's public address.
export async function traceServer(t, ip = PHONE_IP) {
  const server = http.createServer((req, res) => { server.hits++; res.end(`fl=1f1\nh=1.1.1.1\nip=${ip}\nts=1\n`); });
  server.hits = 0;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}/cdn-cgi/trace`, server };
}

// A stand-in for cloudflared: records how it was started, prints what cloudflared prints, and waits to be killed.
// A token that ends in "bad" fails the way an unauthorized tunnel does, and every Quick link start gets a new hostname.
function fakeCloudflared(root) {
  if (process.platform === 'win32') return windowsFakeCloudflared();
  const file = path.join(root, 'cloudflared');
  fs.writeFileSync(file, `#!/bin/sh
printf '%s\\n' "$@" > "$POCKET_DEV_FAKE_CF/argv"
env > "$POCKET_DEV_FAKE_CF/env"
case "$TUNNEL_TOKEN" in *bad) echo "ERR Unauthorized: Failed to get tunnel" >&2; exit 1;; esac
case "$*" in *--url*) n=$(($(cat "$POCKET_DEV_FAKE_CF/starts" 2>/dev/null || echo 0) + 1)); echo "$n" > "$POCKET_DEV_FAKE_CF/starts"; echo "INF |  https://quick-fixture-$n.trycloudflare.com  |" >&2;; esac
echo "INF Registered tunnel connection connIndex=0" >&2
exec sleep 300
`, { mode: 0o700 });
  return file;
}

// Windows cannot start a shell script as a program. There the stand-in is this Node under the name cloudflared.exe (a
// hard link, made once per run), and NODE_OPTIONS preloads a script that acts as the shell version above when, and only
// when, the running program is that cloudflared.exe. It then waits to be killed, so Node never loads "tunnel" as a script.
const WIN_CF_PRELOAD = `const fs = require('node:fs'), path = require('node:path');
if (path.basename(process.execPath).toLowerCase() === 'cloudflared.exe') {
  const rec = process.env.POCKET_DEV_FAKE_CF;
  const args = [path.basename(process.argv[1] || ''), ...process.argv.slice(2)];
  fs.writeFileSync(path.join(rec, 'argv'), args.map((a) => a + '\\n').join(''));
  fs.writeFileSync(path.join(rec, 'env'), Object.entries(process.env).map(([k, v]) => k + '=' + v + '\\n').join(''));
  const say = (line) => fs.writeSync(2, line + '\\n');
  if ((process.env.TUNNEL_TOKEN || '').endsWith('bad')) { say('ERR Unauthorized: Failed to get tunnel'); process.exit(1); }
  if (args.includes('--url')) {
    const startsFile = path.join(rec, 'starts');
    const n = (Number(fs.existsSync(startsFile) ? fs.readFileSync(startsFile, 'utf8') : 0) || 0) + 1;
    fs.writeFileSync(startsFile, n + '\\n');
    say('INF |  https://quick-fixture-' + n + '.trycloudflare.com  |');
  }
  say('INF Registered tunnel connection connIndex=0');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300000);
  process.exit(0);
}
`;
let winCf;
function windowsFakeCloudflared() {
  if (winCf) return winCf;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-fake-cf-'));
  process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  const file = path.join(dir, 'cloudflared.exe');
  try { fs.linkSync(process.execPath, file); } catch { fs.copyFileSync(process.execPath, file); }
  const preload = path.join(dir, 'fake-cloudflared.cjs');
  fs.writeFileSync(preload, WIN_CF_PRELOAD);
  // NODE_OPTIONS reads a backslash inside quotes as an escape, so the path goes in with forward slashes.
  winCf = { file, env: { NODE_OPTIONS: `--require "${preload.replaceAll('\\', '/')}"` } };
  return winCf;
}

// `reuse` starts the same server again after it was killed: same state folder, HOME, config and ports.
export async function startServer(t, { network, devices, token, lanIpFile = true, traceUrl, env: extraEnv, reuse, repo = REPO, displayName = 'Test user' } = {}) {
  const root = reuse ? reuse.root : fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-internet-'));
  const home = path.join(root, 'home'), state = path.join(root, 'state'), record = path.join(root, 'cloudflared-record');
  const config = path.join(root, 'config.json');
  const lanIp = path.join(root, 'lan-ip');
  if (!reuse) {
    fs.mkdirSync(home);
    fs.mkdirSync(path.join(home, 'Desktop'));
    fs.mkdirSync(state, { mode: 0o700 });
    fs.mkdirSync(record);
    fs.writeFileSync(config, JSON.stringify({ password: 'test-password', awake: 'off', fileRoots: [home], maxDevices: 20, ...(displayName && { displayName }), ...(network && { network }) }));
    if (devices) fs.writeFileSync(path.join(state, 'devices.json'), JSON.stringify({ devices }));
    if (token) fs.writeFileSync(path.join(state, 'tunnel-token'), `${token}\n`, { mode: 0o600 });
    fs.writeFileSync(lanIp, '127.0.0.1');
  }
  const port = reuse ? reuse.port : await freePort(), adminPort = reuse?.adminPort ?? await freePort();
  const stub = path.join(root, 'read-only-stub');
  fs.writeFileSync(stub, '#!/bin/sh\nprintf "No\\n"\n', { mode: 0o700 });
  const shell = path.join(root, 'test-shell');
  // macOS's global interactive zsh config saves history after the PTY's parent exits.
  // A test shell needs no user startup files or history writers racing directory cleanup.
  fs.writeFileSync(shell, '#!/bin/sh\nexec /bin/zsh -f\n', { mode: 0o700 });
  const proc = spawn(process.execPath, ['server.js'], { cwd: repo, env: isolatedEnv(home, {
    SHELL: process.platform === 'win32' ? 'powershell.exe' : process.platform === 'darwin' ? shell : '/bin/zsh', HISTFILE: '/dev/null', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
    PORT: String(port), POCKET_DEV_ADMIN_PORT: String(adminPort), POCKET_DEV_CONFIG: config,
    POCKET_DEV_STATE_DIR: state, POCKET_DEV_NO_OPEN: '1', POCKET_DEV_CLAUDE: '/nonexistent/claude',
    POCKET_DEV_CODEX: '/nonexistent/codex', POCKET_DEV_PMSET: stub, POCKET_DEV_IOREG: stub, POCKET_DEV_TOP: stub, POCKET_DEV_MEMORY_PRESSURE: stub,
    POCKET_DEV_UPDATE_CHECK: stub, POCKET_DEV_OSASCRIPT: stub, POCKET_DEV_TERMINAL_HOST: 'off',
    POCKET_DEV_SCREENCAPTURE: stub,
    POCKET_DEV_INPUT_PYTHON: stub,
    ...(() => { const cf = fakeCloudflared(root); return typeof cf === 'string' ? { POCKET_DEV_CLOUDFLARED: cf } : { POCKET_DEV_CLOUDFLARED: cf.file, ...cf.env }; })(),
    POCKET_DEV_FAKE_CF: record,
    POCKET_DEV_PROCESS_FIXTURE: path.join(root, 'no-processes.json'), POCKET_DEV_ROOM_ALLOW_LOOPBACK: '1',
    POCKET_DEV_TRACE_URL: traceUrl ?? 'http://127.0.0.1:9/trace', POCKET_DEV_HANDOFF_TTL_MS: '1500',
    ...(lanIpFile && { POCKET_DEV_LAN_IP_FILE: lanIp }),
    ...extraEnv,
  }), stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d; });
  proc.stderr.on('data', (d) => { logs += d; });
  t.after(async () => {
    if (proc.exitCode === null) {
      proc.kill('SIGTERM');
      await Promise.race([once(proc, 'exit'), pause(5000).then(() => proc.kill('SIGKILL'))]);
    }
    // Provider subprocesses and OS file watchers may release their last file just after the server exits. On Windows a
    // terminal's PowerShell or a status query the server started can hold its folder a few seconds longer (EPERM), and
    // only the promise form of rm retries EPERM there.
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: process.platform === 'win32' ? 20 : 5, retryDelay: 100 });
  });
  await until(() => { assert.equal(proc.exitCode, null, `server exited during startup:\n${logs}`); return /Admin \(this (Mac|computer) only\)/.test(logs); }, STARTUP_MS);
  const base = `http://127.0.0.1:${port}`, admin = `http://127.0.0.1:${adminPort}`;

  // `via: 'tunnel'` sends what the connector on the Mac would: a loopback connection carrying the proxy headers.
  // http.request, not fetch, because fetch refuses to send a chosen Host header.
  function request(method, endpoint, { cookie, body, headers = {}, adminRequest = false, csrf = true, via } = {}) {
    const tunnel = via === 'tunnel' ? { host: HOSTNAME, 'x-forwarded-proto': 'https', 'cf-connecting-ip': PHONE_IP } : {};
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      // agent: false, a connection per request: a pooled keep-alive socket reused just as the server closes it ends in
      // ECONNRESET, which a busy computer hits now and then.
      const req = http.request((adminRequest ? admin : base) + endpoint, { method, timeout: REQUEST_TIMEOUT_MS, agent: false, headers: {
        ...(cookie && { cookie }), ...(csrf && { [adminRequest ? 'x-pocket-admin' : 'x-pocket-dev']: '1' }),
        ...(payload !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }), ...tunnel, ...headers,
      } }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          let data; try { data = JSON.parse(text); } catch { data = text; }
          resolve({ status: res.statusCode, data, headers: new Headers(res.headers), cookie: res.headers['set-cookie']?.[0].split(';')[0] });
        });
      });
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('request timed out')));
      req.end(payload);
    });
  }
  const local = (method, endpoint, body) => request(method, endpoint, { adminRequest: true, body });
  const login = (options) => request('POST', '/api/login', { body: { password: 'test-password' }, ...options });
  const current = () => local('GET', '/api/state').then((r) => r.data);
  // Each look is an Admin state read, which takes seconds on Windows when the suite runs in parallel.
  const tunnelStatus = (status) => until(async () => (await current()).network.tunnel.status === status, STARTUP_MS);
  const recorded = (name) => fs.readFileSync(path.join(record, name), 'utf8');
  // Startup output alone is not an HTTP readiness check. Wait for the public status route
  // before tests open their first connection, including on slower hosted runners.
  await until(async () => {
    assert.equal(proc.exitCode, null, `server exited before accepting requests:\n${logs}`);
    try { const response = await request('GET', '/api/status'); return response.status === 200 && response.data.status === 'none'; }
    catch { return false; }
  }, STARTUP_MS);
  return { root, home, stateDir: state, port, adminPort, base, admin, proc, logs: () => logs, request, local, login, status: current, tunnelStatus, recorded, record, config, lanIp };
}
