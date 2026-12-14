import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer } from 'ws';
import { createGitApi } from './workspace/git.js';
import { createHistoryApi } from './conversations/history.js';
import { createAuth, QR_TTL_MIN } from './auth/auth.js';
import { terminalQr, qrNote } from './network/qr.js';
import { openConfig } from './core/config.js';
import { PACKAGE_ROOT, resolveConfigPath, STATE_DIR } from './core/paths.js';
import { openTerminalHost } from './terminals/terminals.js';
import { startPower, handlePowerApi, powerStatus } from './machine/power.js';
import { createAppsApi, snapshot as appsSnapshot } from './machine/apps.js';
import { startAdmin } from './auth/admin.js';
import { createVersionCheck, installKind, readInstalledVersion, cachedUpdateLine } from './setup/update.js';
import { createNotifier, createUpdateReminder } from './machine/desktop-notify.js';
import { createPhoneAccess } from './auth/access.js';
import { createNotifications, notificationSettings, updateNotificationSettings } from './core/notifications.js';
import { createBrowserPush } from './core/browser-push.js';
import { createFeatures, featureError } from './core/features.js';
import { browserAutomationStatus } from './chat/browser-tools.js';
import { createChatApi } from './chat/index.js';
import { createFilesApi } from './workspace/files.js';
import { platform } from './core/platform.js';
import { createCollaborators } from './auth/collaborators.js';
import { captureScreen, screenSupport } from './machine/screen.js';
import { createScreenInputAdapter } from './machine/screen-input.js';
import { createScreenControl } from './machine/screen-control.js';
import { createCamera } from './machine/camera.js';
import { createBrowserCamera, localCameraHost } from './machine/browser-camera.js';
import { createCameraSupport } from './setup/camera-support.js';
import { collectHealth } from './machine/health.js';
import { getPty, terminalsError } from './core/pty-loader.js';
import { collectPerformance } from './machine/performance.js';
import { createTunnel } from './network/tunnel.js';
import { createMessages } from './rooms/messages.js';
import { createRoom } from './rooms/room.js';
import { createProfile } from './core/profile.js';
import { createForward } from './network/forward.js';
import { createRemotePorts } from './network/remote-ports.js';
import { createConnections } from './auth/connections.js';
import { createNearbyRequests } from './auth/nearby-requests.js';
import { createNearby } from './network/nearby.js';
import { createRemoteProviders } from './chat/remote.js';
import * as claudeProvider from './chat/claude.js';
import * as codexProvider from './chat/codex.js';
import * as antigravityProvider from './chat/antigravity.js';
import * as copilotProvider from './chat/copilot.js';
import { createPeerGuard } from './auth/peer-guard.js';
import { createFolderBrowser } from './workspace/folder-browser.js';
import { readNetwork, readToken, createSameNetwork } from './network/network.js';
import { sameOrigin, fromConnector, clientIp, cookieHost } from './network/transport.js';

const SCROLLBACK_MAX = 500_000;
const BODY_MAX = 64_000;
const UPLOAD_MAX = 25 * 1024 * 1024;

const config = openConfig(resolveConfigPath());
let screenAccessGeneration = 0;
const cameraSupport = createCameraSupport();
const PORT = Number(process.env.PORT) || config.read().port || 7777;
const browserCapture = config.read().cameraBackend !== 'ffmpeg';
const camera = browserCapture
  ? createBrowserCamera({ origin: () => `http://127.0.0.1:${PORT}`, openUrl: (url, options) => {
    if (process.env.POCKET_DEV_CAMERA_HOST_RECORD) { fs.writeFileSync(process.env.POCKET_DEV_CAMERA_HOST_RECORD, url, { mode: 0o600 }); return true; }
    if (process.env.NODE_TEST_CONTEXT) return false;
    return platform.openUrl(url, options);
  }, enabled: () => config.read().cameraView !== false || config.read().microphoneView !== false,
    videoEnabled: () => config.read().cameraView !== false, audioEnabled: () => config.read().microphoneView !== false,
    authorized: (id) => id === 'local-camera-setup' || (id.startsWith('room-') ? connections.trusted(id.slice(5)) : auth.isActiveDevice(id)),
    verifiedAt: () => config.read().cameraSetup?.origin === `http://127.0.0.1:${PORT}` ? config.read().cameraSetup?.verifiedAt : 0,
    onVerified: (verifiedAt) => config.update({ cameraSetup: { ...config.read().cameraSetup, verifiedAt, origin: `http://127.0.0.1:${PORT}` } }),
    microphoneVerifiedAt: () => config.read().cameraSetup?.origin === `http://127.0.0.1:${PORT}` ? config.read().cameraSetup?.microphoneVerifiedAt : 0,
    onMicrophoneVerified: (microphoneVerifiedAt) => config.update({ cameraSetup: { ...config.read().cameraSetup, microphoneVerifiedAt, origin: `http://127.0.0.1:${PORT}` } }),
    iceServers: () => Array.isArray(config.read().cameraIceServers) ? config.read().cameraIceServers : [{ urls: 'stun:stun.cloudflare.com:3478' }] })
  : createCamera({ enabled: () => config.read().cameraView !== false, binary: cameraSupport.binary });
const network = () => readNetwork(config);
const internetOn = () => network().internet.kind !== 'off';
// Wi-Fi access is read once: the listener's bind address only changes with a restart.
const WIFI = network().wifi;
const sameNetwork = createSameNetwork();

const lanIps = () => platform.lanIps();
const lanIp = () => lanIps()[0] ?? null;
const localName = () => platform.localName();
let tunnel;
// With Wi-Fi access off the listener is on loopback, so the LAN and .local addresses reach nothing.
const urls = () => ({
  lan: WIFI && lanIp() ? `http://${lanIp()}:${PORT}` : null,
  local: WIFI && localName() ? `http://${localName()}:${PORT}` : null,
  remote: tunnel?.view().url ?? null,
});
const LOCAL_NOTE = 'same Wi-Fi only; some Android phones cannot open .local names';
const browseFolders = createFolderBrowser({ config });

// A DNS-rebinding page reaches this port under its own name, so only names that mean this Mac are served: its
// addresses and .local name on PORT, loopback, the tunnel's hostname on https, and config.json "allowedHosts" (any
// port). The addresses are read per request because the network can change.
const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'];
function parseHost(host) {
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec((host ?? '').toLowerCase());
  return m && { name: m[1].replace(/\.$/, ''), port: m[2] === undefined ? null : Number(m[2]) };
}
// The link's hostname while it is up, and the domain hostname from the setting even while the link is down.
const remoteNames = () => [urls().remote && new URL(urls().remote).hostname, network().internet.hostname].filter(Boolean);
function hostAllowed(host) {
  const parsed = parseHost(host);
  if (!parsed) return false;
  const { name, port } = parsed;
  if (remoteNames().includes(name) && (port === null || port === 443)) return true;
  const extra = config.read().allowedHosts;
  if (Array.isArray(extra) && extra.some((h) => typeof h === 'string' && h.toLowerCase() === name)) return true;
  return (port ?? 80) === PORT && [...LOOPBACK_NAMES, ...platform.hostNames(), ...lanIps()].includes(name);
}
// The internet hostname is served only through the connector on https. Anything else naming it (Cloudflare relaying a
// plain-http visit, a LAN client choosing that Host) would otherwise run as a Wi-Fi request and get a Wi-Fi cookie.
const insecureRemote = (req) => !fromConnector(req) && remoteNames().includes(parseHost(req.headers.host)?.name);
const HSTS = 'max-age=31536000';
// How a handoff token arrived: through the tunnel on its hostname, directly on the Mac's own Wi-Fi address or .local
// name, or neither.
function handoffArrival(req) {
  if (fromConnector(req)) return { direction: 'to-remote', host: cookieHost(req) };
  const parsed = parseHost(req.headers.host);
  const lan = Boolean(parsed) && parsed.port === PORT && [...platform.hostNames(), ...lanIps()].includes(parsed.name);
  return lan ? { direction: 'to-lan', host: 'lan' } : null;
}
const remoteHost = () => (urls().remote ? new URL(urls().remote).hostname : null);
const MISDIRECTED = 'Misdirected Request: this server answers only to its own addresses.';

let collaborators, screenControl, admin;
const auth = createAuth({ config, port: PORT, urls, localNote: LOCAL_NOTE,
  extraActiveCount: () => collaborators?.sessionCount() || 0,
  onLockdown: () => { collaborators?.lockdown(); screenControl?.stop('Desktop control ended during lockdown.'); camera.revokeAll('Remote media ended during lockdown.'); },
});
collaborators = createCollaborators({ config, auth, urls });
collaborators.revokeRoom(null); // Retain project copies while retiring inherited room grants.
const profile = createProfile({ config });
// Saves the display name and sends it to the network now instead of at the next ping.
const renameProfile = (name) => { profile.setName(name); room.refreshProfile().catch(() => {}); nearby.announce(); return profile.view(); };
const room = createRoom({ config, urls, profile, intervalMs: Number(process.env.POCKET_DEV_ROOM_PING_MS) || undefined });
const providerModules = { claude: claudeProvider, codex: codexProvider, antigravity: antigravityProvider, copilot: copilotProvider };
// What an invitation can use. Quick Link and a custom domain count only while the link is up; nothing here starts one.
function inviteRoutes() {
  const { internet } = network(), link = tunnel?.view() ?? { status: 'off' };
  const up = link.status === 'connected' && link.kind === internet.kind;
  return {
    wifi: { ok: Boolean(urls().lan), address: urls().lan },
    quick: { ok: internet.kind === 'quick' && up, configured: internet.kind === 'quick', url: internet.kind === 'quick' && up ? link.url : null,
      status: link.kind === 'quick' ? link.status : 'off', error: link.kind === 'quick' ? link.error : null },
    domain: { ok: internet.kind === 'domain' && up, configured: internet.kind === 'domain', hostname: internet.hostname,
      url: internet.kind === 'domain' ? `https://${internet.hostname}` : null },
  };
}
const connections = createConnections({ room, profile, routes: inviteRoutes, nearby: () => nearbyRequests.view(),
  installed: () => Object.fromEntries(Object.entries(providerModules).map(([type, provider]) => [type, provider.isInstalled()])),
  schemas: async (types) => Object.fromEntries(await Promise.all(types.map(async (type) => [type, await providerModules[type].settingsSchema()]))),
});
const remoteProviders = createRemoteProviders({ room, connections });
// How many other computers are in this computer's network. Nearby computers see it, and it decides who joins whom.
const otherComputers = () => room.view().room ? Math.max(0, room.members().length - 1) : 0;
// With Wi-Fi access off nobody on the network could reach this computer, so it does not advertise itself.
const discoverable = () => Boolean(WIFI) && config.read().discoverable !== false;
const nearby = createNearby({ discoverable, log: (line) => console.error(line), self: () => {
  const me = profile.current();
  return { deviceId: room.deviceId(), name: me.name, os: me.device.os, osLabel: me.device.osLabel, members: otherComputers(), port: PORT, ips: WIFI ? lanIps() : [] };
} });
const nearbyRequests = createNearbyRequests({ room, connections, nearby, profile, otherComputers, discoverable,
  setDiscoverable: (on) => { config.update({ discoverable: on }); nearby.announce(); } });
room.onChange(() => nearby.announce());
const peerGuard = createPeerGuard();

const HOME = os.homedir();
const RECENT_MAX = 5;
const PROJECT_ROOTS = [path.join(HOME, 'Desktop'), path.join(HOME, 'Desktop', 'Projects')];

const expandHome = (p) => (p === '~' || p.startsWith('~/') ? HOME + p.slice(1) : p);
const absDir = (p) => path.resolve(HOME, expandHome(p.trim()));
const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
const resolveDir = (p) => (typeof p === 'string' && p.trim() && isDir(absDir(p)) ? absDir(p) : null);

const folderName = (dir) => (dir === HOME ? '~' : path.basename(dir) || dir);
const folderView = (dir) => ({ name: folderName(dir), path: dir });

function listProjects() {
  const found = [];
  for (const root of PROJECT_ROOTS) {
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const dir = path.join(root, e.name);
      if (fs.existsSync(path.join(dir, '.git')) || fs.existsSync(path.join(dir, 'package.json'))) found.push(dir);
    }
  }
  return found.sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { sensitivity: 'base' }));
}

const DEFAULT_SHORTCUTS = ['claude', 'codex', 'copilot', 'npm run dev', 'git status', 'git pull'];
const isShortcut = (s) => typeof s === 'string' && s.trim() !== '' && s.length <= 200 && !/[\x00-\x1f\x7f]/.test(s);
const isShortcutList = (v) => Array.isArray(v) && v.length <= 30 && v.every(isShortcut);
const stringsIn = (v) => (Array.isArray(v) ? v.filter((p) => typeof p === 'string') : undefined);
// Each parser returns what it can use from a hand-edited value, or undefined when nothing is usable.
const LISTS = {
  folders: { parse: stringsIn, fallback: [] },
  recentFolders: { parse: stringsIn, fallback: [] },
  shortcuts: { parse: (v) => (isShortcutList(v) ? v : undefined), fallback: DEFAULT_SHORTCUTS },
};
// The fallback is for this read only; the malformed value stays in config.json until the user fixes it or edits that list.
function readList(key) {
  const value = config.read()[key];
  return (value === undefined ? undefined : LISTS[key].parse(value)) ?? LISTS[key].fallback;
}
for (const [key, { parse }] of Object.entries(LISTS)) {
  const value = config.read()[key];
  if (value !== undefined && parse(value)?.length !== value.length) {
    console.warn(`config.json: ${key} is malformed. Pocket Dev ignores what it cannot use and leaves the file as it is.`);
  }
}

function listFolders() {
  const existing = (list) => [...new Set(list.map(resolveDir).filter(Boolean))].map(folderView);
  return { home: HOME, pinned: existing(readList('folders')), recent: existing(readList('recentFolders')), projects: listProjects().map(folderView) };
}

// Hand-written entries such as "~/app" name the same folder as the resolved path the page sends back. Edits start
// from the raw list so entries Pocket Dev cannot read stay in the file.
const isEntryFor = (dir) => (p) => typeof p === 'string' && absDir(p) === dir;
const rawList = (key) => {
  const value = config.read()[key];
  return Array.isArray(value) ? value : [];
};

function setPinned(dir, pinned) {
  const list = rawList('folders');
  if (list.some(isEntryFor(dir)) === pinned) return;
  config.update({ folders: pinned ? [...list, dir] : list.filter((p) => !isEntryFor(dir)(p)) });
}

// Home is always the sheet's first row, so keeping it out of recent leaves all five slots for real projects.
function rememberRecent(dir) {
  if (dir === HOME) return;
  config.update({ recentFolders: [dir, ...rawList('recentFolders').filter((p) => !isEntryFor(dir)(p))].slice(0, RECENT_MAX) });
}

const UPLOAD_DIR = path.join(HOME, '.pocket-dev', 'uploads');

function uploadName(header) {
  let name = '';
  try { name = decodeURIComponent(header ?? ''); } catch {}
  name = name.split(/[\\/]/).pop()
    .replace(/[\x00-\x1f\x7f:]/g, '')
    .replace(/\s+/g, '-')
    .slice(-100)
    .replace(/^[.-]+/, '');
  return name || 'upload';
}

function timestamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function openUploadFile(name) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  const stamp = timestamp();
  for (let n = 1; ; n++) {
    const file = path.join(UPLOAD_DIR, `${stamp}-${n === 1 ? '' : `${n}-`}${name}`);
    try {
      return { file, fd: fs.openSync(file, 'wx', 0o600) };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// Past the limit the body is read and dropped instead of cut off: a server that answers and closes mid-upload makes the
// client's next write fail with EPIPE/ECONNRESET, and browsers then report a network error instead of the 413.
// DRAIN_MAX caps how much a client can make the Mac read for nothing.
const DRAIN_MAX = 2 * UPLOAD_MAX;

function tooLarge(res) {
  res.setHeader('connection', 'close');
  sendJson(res, 413, { error: 'File is larger than 25 MB' });
}

async function upload(req, res) {
  const declared = Number(req.headers['content-length']);
  if (declared > DRAIN_MAX) return tooLarge(res);
  const { file, fd } = openUploadFile(uploadName(req.headers['x-filename']));
  let size = 0;
  const over = () => size > UPLOAD_MAX || declared > UPLOAD_MAX;
  try {
    await pipeline(req, async function* (chunks) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > DRAIN_MAX) throw new Error('File is larger than 25 MB');
        if (!over()) yield chunk;
      }
    }, fs.createWriteStream(null, { fd }));
  } catch (err) {
    fs.rmSync(file, { force: true });
    if (over()) return tooLarge(res);
    throw err;
  }
  if (over()) {
    fs.rmSync(file, { force: true });
    return tooLarge(res);
  }
  sendJson(res, 201, { path: file });
}

const sessions = new Map();

// Tabs are named after their folder (or "claude · app" for a resumed conversation); a taken name gets the lowest free
// number, so closing "app 2" makes the next one "app 2" again.
function nextTitle(base) {
  const taken = new Set([...sessions.values()].map((s) => s.title));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

const broadcast = (session, msg) => {
  const data = JSON.stringify(msg);
  for (const ws of session.clients) if (ws.readyState === ws.OPEN) ws.send(data);
};

function appendScrollback(session, chunk) {
  let buf = session.scrollback + chunk;
  if (buf.length > SCROLLBACK_MAX) {
    // Cut at a line boundary so the replay rarely starts inside an escape sequence.
    const start = buf.length - SCROLLBACK_MAX;
    const nl = buf.indexOf('\n', start);
    buf = buf.slice(nl === -1 ? start : nl + 1);
  }
  session.scrollback = buf;
}

// Waits for the login shell to print its prompt and go quiet, so the command is not typed into
// a half-initialised shell (slow .zshrc, compinit questions).
function typeWhenIdle(proc, text) {
  let timer = null;
  const done = () => {
    clearTimeout(timer);
    clearTimeout(cap);
    sub.dispose();
    try { proc.write(text); } catch {}
  };
  const sub = proc.onData(() => {
    clearTimeout(timer);
    timer = setTimeout(done, 300);
  });
  const cap = setTimeout(done, 5000);
}

// Shells live in the terminal host, a small process of their own, so they keep running while Pocket Dev restarts for an
// update. If the host cannot start, terminals are plain child processes of this server and end with it.
let terminalHost = null;

// node-pty is optional. Without it the server runs and everything but terminals works (see pty-loader.js).
const ptyStatus = await getPty();
const terminalsView = () => ({ available: ptyStatus.available, reason: ptyStatus.reason, ...(!ptyStatus.available && { hint: ptyStatus.hint, command: ptyStatus.command }) });
if (!ptyStatus.available) console.warn(`Warning: terminals are off: ${ptyStatus.reason}. Fix: ${ptyStatus.command} (then restart Pocket Dev). Everything else works.`);
const ptyUnavailable = () => httpError(503, terminalsError(ptyStatus));

function wireSession(session) {
  session.pty.onData((d) => {
    session.activeAt = Date.now();
    appendScrollback(session, d);
    broadcast(session, { t: 'out', d });
  });
  session.pty.onExit(({ exitCode }) => {
    if (session.exitCode !== null) return;
    session.exitCode = exitCode;
    broadcast(session, { t: 'exit', code: exitCode });
    if (session.monitor) notifications.publish({ id: `command:${session.id}:exit`, category: 'builds', title: exitCode === 0 ? 'Monitored command completed' : 'Monitored command stopped', body: `${folderName(session.cwd)} · Exit code ${exitCode}`, audience: [session.monitor], action: { kind: 'terminal', id: session.id } });
  });
}

async function connectTerminalHost() {
  if (process.env.POCKET_DEV_TERMINAL_HOST === 'off' || !ptyStatus.available) return null;
  try {
    const host = await openTerminalHost(STATE_DIR);
    // A host that stops answering took its shells with it; their tabs show as exited instead of hanging.
    host.onClose(() => {
      for (const session of sessions.values()) {
        if (!session.remote || session.exitCode !== null) continue;
        session.exitCode = 1;
        broadcast(session, { t: 'exit', code: 1 });
      }
    });
    return host;
  } catch (err) {
    console.warn(`Terminals will end when Pocket Dev restarts: ${err.message}`);
    return null;
  }
}

// Shells that were already running when this server started (an update, a crash) come back as the same tabs, with
// their recent output.
async function adoptTerminals() {
  terminalHost = await connectTerminalHost();
  if (!terminalHost) return;
  for (const meta of await terminalHost.list()) {
    const { pty: proc, scrollback } = await terminalHost.adopt(meta);
    const session = {
      id: meta.id, title: meta.title, cwd: meta.cwd, pty: proc, remote: true, scrollback, clients: new Set(),
      exitCode: meta.exitCode, startedAt: meta.startedAt, activeAt: meta.activeAt,
    };
    wireSession(session);
    sessions.set(session.id, session);
  }
  if (sessions.size) console.log(`Reconnected ${sessions.size} terminal${sessions.size === 1 ? '' : 's'} that kept running.`);
}

// `command`, when given, is typed into the new shell once its prompt is up.
async function createSession(cwd, base = folderName(cwd), command, monitor = null) {
  if (!ptyStatus.available) throw ptyUnavailable();
  const shell = platform.defaultShell();
  if (monitor && (platform.platform !== 'darwin' || !['zsh', 'bash', 'sh'].includes(path.basename(shell)))) throw httpError(409, 'Monitored commands need a supported Mac shell (zsh, bash or sh).');
  const args = monitor ? ['-lc', command] : platform.shellArgs(shell);
  // launchd and nohup start node without LANG, which makes ls print non-ASCII filenames as ???.
  const env = { ...process.env, LANG: 'en_US.UTF-8', LC_CTYPE: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', TERM: 'xterm-256color' };
  const id = crypto.randomBytes(6).toString('hex');
  const title = nextTitle(base);
  if (terminalHost?.closed) terminalHost = await connectTerminalHost();
  let proc = null;
  if (terminalHost) {
    try {
      proc = await terminalHost.create({ id, title, cwd, shell, args, env, cols: 80, rows: 24 });
    } catch (err) {
      console.warn(`Could not start the terminal in the host, starting it here instead: ${err.message}`);
    }
  }
  const remote = proc !== null;
  proc ??= ptyStatus.pty.spawn(shell, args, { name: 'xterm-256color', cols: 80, rows: 24, cwd, env });
  const session = {
    id, title, cwd, pty: proc, remote, scrollback: '', clients: new Set(), exitCode: null, startedAt: Date.now(), activeAt: Date.now(), monitor,
  };
  wireSession(session);
  sessions.set(session.id, session);
  if (command && !monitor) typeWhenIdle(proc, `${command}\r`);
  return session;
}

function killShell(session) {
  if (session.remote) return session.pty.kill();
  try {
    process.kill(-session.pty.pid, 'SIGHUP');
  } catch {
    try { session.pty.kill(); } catch {}
  }
}

function destroySession(session) {
  killShell(session);
  if (session.remote) terminalHost?.forget(session.id);
  for (const ws of session.clients) ws.close(1000, 'session closed');
  sessions.delete(session.id);
}

// Resume's take over moved this terminal's conversation elsewhere. The shell ends and the tab stays, saying why.
function endSession(id, note) {
  const session = sessions.get(id);
  if (!session || session.exitCode !== null) return false;
  const line = `\r\n\x1b[2m[${note}]\x1b[0m\r\n`;
  appendScrollback(session, line);
  broadcast(session, { t: 'out', d: line });
  killShell(session);
  return true;
}

// `persistent` tells the phone whether this terminal keeps running through an update.
const sessionView = ({ id, title, exitCode, cwd, startedAt, activeAt, remote, monitor }) => ({ id, title, exitCode, cwd, startedAt, activeAt, persistent: remote === true, ...(monitor && { monitored: true }) });
// Only action receipts live here, never command output or replay instructions. A reconnect
// cannot rerun a monitored command, including while its first shell is still being created.
const monitoredStarts = new Map();

const isDim = (n) => Number.isInteger(n) && n >= 10 && n <= 500;

function attachClient(session, ws) {
  session.clients.add(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  if (session.scrollback) ws.send(JSON.stringify({ t: 'out', d: session.scrollback }));
  if (session.exitCode !== null) ws.send(JSON.stringify({ t: 'exit', code: session.exitCode }));
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'ping') { ws.send(JSON.stringify({ t: 'pong' })); return; }
    if (session.exitCode !== null) return;
    if (msg.t === 'in' && typeof msg.d === 'string') {
      // Several pages can share a session (another browser tab, the desktop); the one typing owns the size.
      const { pty: proc } = session;
      if (ws.size && (proc.cols !== ws.size.cols || proc.rows !== ws.size.rows)) proc.resize(ws.size.cols, ws.size.rows);
      proc.write(msg.d);
    } else if (msg.t === 'resize' && isDim(msg.cols) && isDim(msg.rows)) {
      ws.size = { cols: msg.cols, rows: msg.rows };
      session.pty.resize(msg.cols, msg.rows);
    }
  });
  ws.on('close', () => session.clients.delete(ws));
}

const forwards = new Map();
const remotePorts = createRemotePorts({ isActive: (id) => auth.isActiveDevice(id), allowed: () => internetOn(), log: (type, e) => auth.admin.log(type, e) });

// A forward listens on the Mac's LAN address, which changes with the network. Each one is open (listening on host),
// waiting (no network), or error (the bind on host failed); watchLanIp moves every forward when the address changes.
const forwardView = (port, { state, host, error }) => ({ port, state, url: state === 'open' ? `http://${host}:${port}` : null, error });
const listForwards = () => [...forwards].map(([port, fwd]) => forwardView(port, fwd));

// Dev servers bind 127.0.0.1 or ::1 depending on the tool, so try both before giving up.
function pipeToLocalhost(client, port, sockets, hosts = ['127.0.0.1', '::1']) {
  const [host, ...fallbacks] = hosts;
  const upstream = net.connect({ port, host, allowHalfOpen: true });
  upstream.once('error', () => {
    if (fallbacks.length && !client.destroyed) pipeToLocalhost(client, port, sockets, fallbacks);
    else client.destroy();
  });
  upstream.once('connect', () => {
    upstream.removeAllListeners('error');
    upstream.on('error', () => client.destroy());
    sockets.add(upstream);
    upstream.on('close', () => { sockets.delete(upstream); client.destroy(); });
    client.on('close', () => upstream.destroy());
    client.pipe(upstream);
    upstream.pipe(client);
  });
}

function stopListening(fwd) {
  fwd.server?.close();
  for (const s of fwd.sockets) s.destroy();
  fwd.server = null;
}

async function listenOn(fwd, port, host) {
  stopListening(fwd);
  Object.assign(fwd, { host, state: 'waiting', error: null });
  if (!host || fwd.closed) return;
  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    fwd.sockets.add(client);
    client.on('error', () => client.destroy());
    client.on('close', () => fwd.sockets.delete(client));
    pipeToLocalhost(client, port, fwd.sockets);
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, resolve);
    });
  } catch (err) {
    Object.assign(fwd, { state: 'error', error: forwardError(err, port, host) });
    return;
  }
  if (fwd.closed) return server.close();
  Object.assign(fwd, { server, state: 'open' });
}

// Moves are chained per forward so an address change during a bind cannot leave two listeners.
function moveForward(fwd, port, host) {
  fwd.moving = fwd.moving.then(() => listenOn(fwd, port, host));
  return fwd.moving;
}

async function openForward(port) {
  if (!WIFI) throw new Error(`Wi-Fi access is off, so nothing on the network could reach a forwarded port. Turn Wi-Fi access on in Admin on ${platform.host.the} first.`);
  const existing = forwards.get(port);
  if (existing) return forwardView(port, existing);
  const fwd = { server: null, host: null, sockets: new Set(), state: 'waiting', error: null, closed: false, moving: Promise.resolve() };
  await moveForward(fwd, port, lanIp());
  if (fwd.state === 'error') throw new Error(fwd.error);
  forwards.set(port, fwd);
  return forwardView(port, fwd);
}

function closeForward(port) {
  const fwd = forwards.get(port);
  if (!fwd) return false;
  fwd.closed = true;
  stopListening(fwd);
  remotePorts.close(port);
  forwards.delete(port);
  return true;
}

function forwardError(err, port, host) {
  if (err.code === 'EADDRINUSE') {
    return `Port ${port} is already in use on ${host}. If your dev server listens on all interfaces (0.0.0.0), it is already reachable at http://${host}:${port} without a forward.`;
  }
  if (err.code === 'EACCES') return `Not allowed to listen on port ${port} (ports below 1024 need root).`;
  return `Could not open port ${port} on ${host}: ${err.message}`;
}

const IP_POLL_MS = Number(process.env.POCKET_DEV_IP_POLL_MS) || 10_000;
// The room record follows this computer's addresses: a new Wi-Fi address, or a Quick Link or domain link that came up, went down or
// got a new URL. Once at start too, for a computer that restarted on another network. Nothing here turns a link on.
function watchLanIp() {
  let current = lanIp(), remote = urls().remote;
  room.addressesChanged();
  setInterval(() => {
    const ip = lanIp(), link = urls().remote;
    if (link !== remote) { remote = link; room.addressesChanged(); }
    if (ip === current) return;
    room.addressesChanged();
    console.log(`LAN address changed from ${current ?? 'none'} to ${ip ?? 'none'}.${ip ? ` Pocket Dev is now at http://${ip}:${PORT}` : ' Port forwards wait for a network.'}`);
    current = ip;
    for (const [port, fwd] of forwards) moveForward(fwd, port, ip);
    nearby.announce();
    if (internetOn()) sameNetwork.refresh();
  }, IP_POLL_MS).unref();
}

const sendJson = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
};

const httpError = (status, message) => Object.assign(new Error(message), { status });

// A room request is read once by the mode gate, so the handler that follows gets the same parsed body.
const readJson = (req) => (req.jsonBody ??= readJsonOnce(req));
function readJsonOnce(req) {
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    return Promise.reject(httpError(415, 'Send the body as JSON with content-type: application/json.'));
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) {
        // The rest is read and thrown away (Node's request timeout bounds it) so the reply reaches the sender and the connection stays usable.
        reject(httpError(413, 'body too large')); req.removeAllListeners('data'); req.resume(); return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try { resolve(text ? JSON.parse(text) : {}); } catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function parsePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Port must be a whole number from 1 to 65535.' };
  if (port === PORT) return { error: `Port ${port} is Pocket Dev itself.` };
  // A forward connects from loopback with any Host the client chooses, which is all the Admin page checks.
  if (port === admin.port) return { error: `Port ${port} is Pocket Dev’s Admin page, which only ${platform.host.this} may open.` };
  return { port };
}

// Forwarded dev servers on other ports of this IP are same-site, so their pages can send simple cross-origin requests
// (form posts, text/plain fetches) that carry the cookie. A custom header makes the browser ask first with a CORS
// preflight, which Pocket Dev never grants, so only Pocket Dev's own pages can change anything.
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CSRF_HEADER = 'x-pocket-dev';

async function handleApi(req, res, url) {
  const [, , resource, key] = url.pathname.split('/');
  const route = `${req.method} ${resource}${key ? '/:key' : ''}`;
  if (MUTATING.has(req.method) && req.headers[CSRF_HEADER] !== '1') {
    return sendJson(res, 403, { error: 'This page is older than the server. Reload Pocket Dev and try again.' });
  }
  if (MUTATING.has(req.method) && !sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-origin request refused.' });
  if (resource === 'claude-accounts') {
    if (collaborators.guest(req) || !auth.deviceFor(req)) return sendJson(res, 403, { error: 'Only the owner can manage Claude accounts.' });
    if (req.method === 'GET' && !key) return sendJson(res, 200, { accounts: await claudeProvider.accounts.list() });
    if (req.method === 'POST' && !key) {
      try { return sendJson(res, 200, { account: claudeProvider.accounts.add((await readJson(req)).name) }); }
      catch (error) { return sendJson(res, 400, { error: error.message }); }
    }
    if (req.method === 'POST' && key && url.pathname.endsWith('/login')) {
      if (!(await claudeProvider.accounts.list()).some((a) => a.value === key)) return sendJson(res, 404, { error: 'Unknown account.' });
      claudeProvider.accounts.login(key);
      return sendJson(res, 200, { started: true });
    }
    return sendJson(res, 404, { error: 'Not found.' });
  }
  if (resource === 'connections' || url.pathname === '/api/ai/providers') {
    return connections.handleApi(req, res, url, { readJson, sendJson, owner: !collaborators.guest(req) && Boolean(auth.deviceFor(req)) });
  }
  if (resource === 'room' && ['sync', 'tasks', 'chats', 'approvals', 'modes', 'assigned'].includes(key)) {
    return sendJson(res, 410, { error: 'Room collaboration has been retired. Use Connected computers and AI Tools.' });
  }
  if (req.roomPeer && req.roomPeer.level !== 'admin') return sendJson(res, 403, { error: 'Computer access is not shared with this device.' });
  if (req.roomPeer && resource === 'room') return sendJson(res, 403, { error: 'Room settings are changed on the device itself.' });
  if (req.roomDevice && req.method === 'GET' && url.pathname === '/api/status') return sendJson(res, 200, { status: 'active', name: req.roomDevice.name, code: 'room' });

  if (url.pathname === '/api/invitations/accept' && req.method === 'POST') {
    const r = collaborators.accept(req, await readJson(req));
    return sendJson(res, r.status, r.body, r.headers);
  }
  // This policy runs before auth-owned settings and phone-admin routes too.
  // Even an expired guest cookie must not fall through into an owner session.
  const guest = collaborators.guest(req);
  if (guest) {
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      const r = collaborators.logout(req);
      return sendJson(res, r.status, r.body, r.headers);
    }
    if (req.method === 'GET' && url.pathname === '/api/status') return sendJson(res, 200, { status: guest.active ? 'active' : 'expired', role: guest.grant?.role || 'guest' });
    if (req.method === 'GET' && url.pathname === '/api/current-access') return sendJson(res, 200, collaborators.currentAccess(req));
    if (/^\/api\/files\/(places|list|download|zip|search|upload|send|mkdir|rename|trash)$/.test(url.pathname)) return handleFiles(req, res, url, collaborators.scope(req, res));
    if (resource === 'messages') return messages.handleApi(req, res);
    return sendJson(res, 403, { error: 'Your role does not allow this action.' });
  }

  // Join codes and room secrets are the credentials for the three peer routes, so another device can use them without a login.
  if (resource === 'room' && ['ping', 'accept', 'notify'].includes(key) && req.method === 'POST') return room.handleApi(req, res, url, { readJson, sendJson, guard: peerGuard });
  // A nearby computer's connection request and its signed follow-ups. Each one is checked against the sender's own key.
  if (resource === 'nearby' && ['request', 'update'].includes(key) && req.method === 'POST' && url.pathname.split('/').length === 4) return nearbyRequests.handleApi(req, res, url, { readJson, sendJson, guard: peerGuard });


  const authReply = await auth.handleApi(req, url.pathname, () => readJson(req));
  if (authReply) return sendJson(res, authReply.status, authReply.body, authReply.headers);
  if (resource === 'local' && key === 'power') {
    if (req.roomPeer || !auth.isLocalRequest(req)) return sendJson(res, 403, { error: `Only a script run on ${platform.host.the} can use this.` });
    if (['lid', 'shutdown-force'].includes(url.pathname.split('/')[4])) return sendJson(res, 403, { error: 'Use an authenticated power request for administrator actions.' });
    return handlePowerApi(req, res, url.pathname.split('/')[4], { readJson, sendJson, wss, sessions });
  }
  if (!auth.deviceFor(req)) return sendJson(res, 401, { error: 'Not logged in' });
  if (resource === 'nearby') return nearbyRequests.handleApi(req, res, url, { readJson, sendJson, owner: !req.roomPeer && !collaborators.guest(req) });
  if (resource === 'profile' && !key) {
    // A computer opened from another one asks for its name on its own screen, never through the visitor.
    if (req.method === 'GET') return sendJson(res, 200, { ...profile.view(), ...(req.roomPeer && { needsName: false }) });
    if (req.method !== 'PUT') return sendJson(res, 405, { error: 'Method not allowed' });
    if (req.roomPeer) return sendJson(res, 403, { error: 'Change the name on that computer itself.' });
    try { return sendJson(res, 200, renameProfile((await readJson(req)).name)); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
  }
  if (resource === 'features' && req.method === 'GET') return sendJson(res, 200, await features.check(key, { fresh: url.searchParams.get('fresh') === '1' }));
  if (url.pathname === '/api/screen/control/support' && req.method === 'GET') {
    if (config.read().screenView === false) return sendJson(res, 403, { error: 'Screen access is turned off.' });
    return sendJson(res, 200, await features.check('screen-control', { fresh: true }));
  }
  if (url.pathname === '/api/screen/control') {
    const device = auth.deviceFor(req);
    if (req.method === 'GET') return sendJson(res, 200, screenControl.status(device.id));
    if (req.method === 'POST') { const body = await readJson(req); return sendJson(res, 200, await screenControl.request(device, body.display)); }
    if (req.method === 'DELETE') { const body = await readJson(req); screenControl.cancel(device.id, body.requestId); return sendJson(res, 200, { state: 'off' }); }
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  if (req.method === 'GET' && url.pathname === '/api/setup/browser') return sendJson(res, 200, await features.check('browser'));
  if (resource === 'notifications') {
    if (key === 'push' && url.pathname === '/api/notifications/push') {
      if (req.roomPeer) return sendJson(res, 403, { error: 'Open this computer directly to enable its browser notifications.' });
      try {
        if (req.method === 'GET') return sendJson(res, 200, push.status(auth.deviceFor(req).id));
        if (req.method === 'POST') return sendJson(res, 200, push.subscribe(auth.deviceFor(req).id, await readJson(req)));
        if (req.method === 'DELETE') return sendJson(res, 200, push.unsubscribe(auth.deviceFor(req).id, (await readJson(req)).endpoint));
      } catch (error) { return sendJson(res, error.status || 400, { error: error.message }); }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }
    if (key) return sendJson(res, 404, { error: 'Not found' });
    if (req.method === 'GET') return sendJson(res, 200, { ...notificationSettings(config), scope: `${room.deviceId() || 'local'}:${auth.deviceFor(req).id}` });
    if (req.method === 'PUT') {
      try { const settings = updateNotificationSettings(config, await readJson(req)); notifications.preferencesChanged(); return sendJson(res, 200, settings); }
      catch (error) { return sendJson(res, error.status || 400, { error: error.message }); }
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  if (req.method === 'GET' && url.pathname === '/api/local/workspace') {
    if (req.roomPeer) return sendJson(res, 403, { error: 'Workspace login identity is local to this device.' });
    return sendJson(res, 200, { owner: auth.deviceFor(req).id, deviceId: room.deviceId() });
  }
  if (resource === 'camera') {
    const owner = auth.deviceFor(req).id;
    try {
      const permissions = { camera: config.read().cameraView !== false, microphone: browserCapture && config.read().microphoneView !== false };
      if (['/api/camera', '/api/camera/support', '/api/camera/install', '/api/camera/start', '/api/camera/frame'].includes(url.pathname) && (!permissions.camera && (!permissions.microphone || ['/api/camera/frame', '/api/camera/install'].includes(url.pathname)))) return sendJson(res, 403, { error: 'Camera access is disabled in Admin.' });
      if (req.method === 'GET' && url.pathname === '/api/camera/support') return sendJson(res, 200, browserCapture
        ? { state: 'ready', available: true, canInstall: false, captureMethod: 'browser', permissions, setup: camera.setupStatus(), message: 'Uses the computer browser. Permissions are saved for this computer until revoked.' }
        : await cameraSupport.status());
      if (req.method === 'POST' && url.pathname === '/api/camera/install') {
        await readJson(req);
        if (browserCapture) return sendJson(res, 200, { state: 'ready', available: true, canInstall: false, captureMethod: 'browser' });
        return sendJson(res, 200, cameraSupport.startInstall());
      }
      if (!browserCapture && ((req.method === 'GET' && url.pathname === '/api/camera') || (req.method === 'POST' && url.pathname === '/api/camera/start'))) await cameraSupport.status();
      if (req.method === 'GET' && url.pathname === '/api/camera') return sendJson(res, 200, { cameras: permissions.camera ? await camera.devices() : [], permissions });
      if (req.method === 'POST' && url.pathname === '/api/camera/start') {
        const body = await readJson(req);
        if (!browserCapture && body.media && (body.media.listen || body.media.talk || body.media.video === false)) return sendJson(res, 400, { error: 'Camera audio requires the browser capture backend.' });
        return sendJson(res, 200, await camera.start(owner, body.camera, body.media));
      }
      if (req.method === 'POST' && url.pathname === '/api/camera/stop') {
        const body = await readJson(req);
        camera.stop(owner, body.id);
        return sendJson(res, 200, { stopped: true });
      }
      if (req.method === 'GET' && url.pathname === '/api/camera/frame') {
        const cancelled = new AbortController();
        const abort = () => { if (!res.writableEnded) cancelled.abort(); };
        res.once('close', abort);
        let jpeg;
        try { jpeg = await camera.frame(owner, url.searchParams.get('id'), { signal: cancelled.signal }); }
        finally { res.removeListener('close', abort); }
        if (res.destroyed) return;
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        return res.end(jpeg);
      }
      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) { return sendJson(res, err.status || 503, { error: err.message }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/folders/browse') return sendJson(res, 200, await browseFolders(url));
  if (req.method === 'POST' && url.pathname === '/api/folders/create') return sendJson(res, 200, await browseFolders.create(await readJson(req)));
  // Switching between addresses exists only once internet access is on; before that these routes are not there.
  if ((resource === 'handoff' || resource === 'connection') && !internetOn()) return sendJson(res, 404, { error: 'Not found' });
  if (resource === 'collaborators') {
    if (!auth.isTrustedAdmin(req) && !(req.method === 'GET' && url.pathname === '/api/collaborators' && config.read().roleAccessEnabled !== true)) return sendJson(res, 403, { error: `Only a reviewed Admin device may manage collaborators. Enable access from Admin on ${platform.host.the}.` });
    const r = await collaborators.ownerApi(req.method, url.pathname, ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : {});
    return sendJson(res, r.status, r.body);
  }
  const adminReply = await admin.phoneApi(req, url.pathname, () => readJson(req));
  if (adminReply) return sendJson(res, adminReply.status, adminReply.body);
  if (resource === 'git') {
    const { status, body } = await handleGit(req.method, url, () => readJson(req));
    return sendJson(res, status, body);
  }
  if (resource === 'history') return handleHistory(req, res, url.pathname);
  if (resource === 'apps') return handleApps(req, res, url);
  if (resource === 'power') return handlePowerApi(req, res, key, { readJson, sendJson, wss, sessions });
  if (resource === 'chat') return chatApi.handleApi(req, res, url.pathname);
  if (resource === 'files') return handleFiles(req, res, url);
  if (resource === 'messages') return messages.handleApi(req, res);
  if (resource === 'room' && key === 'devices' && req.method === 'GET') {
    const result = await room.devices(url.searchParams.get('live'));
    result.devices = result.devices.filter((device) => device.self || connections.connected(device.deviceId));
    return sendJson(res, 200, result);
  }
  if (resource === 'room') return room.handleApi(req, res, url, { readJson, sendJson, loggedIn: true });

  switch (route) {
    case 'GET performance':
      return sendJson(res, 200, await collectPerformance());
    case 'GET health':
      return sendJson(res, 200, { ...(await collectHealth()), terminals: { available: ptyStatus.available, reason: ptyStatus.reason } });
    case 'GET screen': {
      if (config.read().screenView === false) return sendJson(res, 403, { error: 'Screen viewing is disabled in Admin.' });
      try {
        const generation = screenAccessGeneration;
        const jpeg = await captureScreen({ quality: url.searchParams.get('quality') || 'balanced', ...(url.searchParams.has('display') && { display: url.searchParams.get('display') }) });
        if (config.read().screenView === false || generation !== screenAccessGeneration) return sendJson(res, 403, { error: 'Screen viewing was disabled in Admin.' });
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length, 'cache-control': 'no-store' });
        return res.end(jpeg);
      } catch (err) {
        return sendJson(res, err.status || 503, featureError('screen', err));
      }
    }
    case 'GET screen/support':
      if (config.read().screenView === false) return sendJson(res, 403, { error: 'Screen viewing is turned off on this computer.' });
      return sendJson(res, 200, await features.check('screen'));
    case 'GET terminals':
      return sendJson(res, 200, terminalsView());
    case 'GET sessions':
      return sendJson(res, 200, [...sessions.values()].map(sessionView));
    case 'POST sessions': {
      const { cwd = HOME, command, monitor = false, requestId } = await readJson(req);
      const dir = resolveDir(cwd);
      if (!dir) return sendJson(res, 400, { error: `Not a folder: ${cwd}` });
      if (command !== undefined && !isShortcut(command)) return sendJson(res, 400, { error: 'command must be one line of 1 to 200 characters.' });
      if (typeof monitor !== 'boolean' || (monitor && (!command || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId)))) return sendJson(res, 400, { error: 'Monitoring needs an explicit command and a valid action ID.' });
      let session;
      if (monitor) {
        const deviceId = auth.deviceFor(req).id, receipt = `${deviceId}:${requestId}`, fingerprint = crypto.createHash('sha256').update(JSON.stringify([dir, command])).digest('hex');
        const existing = monitoredStarts.get(receipt);
        if (existing && existing.fingerprint !== fingerprint) return sendJson(res, 409, { error: 'This action ID belongs to another command.' });
        if (!existing) {
          if (monitoredStarts.size >= 1024) return sendJson(res, 409, { error: 'This server has reached its monitored command limit. Use an ordinary terminal or restart Pocket Dev after active tasks finish.' });
          monitoredStarts.set(receipt, { fingerprint, work: createSession(dir, undefined, command, deviceId).then((started) => started.id) });
        }
        session = sessions.get(await monitoredStarts.get(receipt).work);
        if (!session) return sendJson(res, 409, { error: 'This command was already started and its terminal was closed. It has not been run again.' });
      } else session = await createSession(dir, undefined, command);
      rememberRecent(dir);
      return sendJson(res, 201, sessionView(session));
    }
    case 'DELETE sessions/:key': {
      const session = sessions.get(key);
      if (!session) return sendJson(res, 404, { error: 'No such session' });
      destroySession(session);
      return sendJson(res, 204);
    }
    case 'PATCH sessions/:key': {
      const session = sessions.get(key), { title } = await readJson(req);
      if (!session) return sendJson(res, 404, { error: 'No such session' });
      if (typeof title !== 'string' || !title.trim() || title.length > 100 || /[\x00-\x1f\x7f]/.test(title)) return sendJson(res, 400, { error: 'Use a terminal name of 1 to 100 characters.' });
      session.title = title.trim();
      return sendJson(res, 200, sessionView(session));
    }
    case 'GET folders':
      return sendJson(res, 200, listFolders());
    case 'PUT folders/:key': {
      if (key !== 'pinned') return sendJson(res, 404, { error: 'Not found' });
      const { path: given, pinned } = await readJson(req);
      if (typeof pinned !== 'boolean') return sendJson(res, 400, { error: 'Expected { path, pinned }' });
      const dir = resolveDir(given);
      if (!dir) return sendJson(res, 400, { error: `Not a folder: ${given}` });
      setPinned(dir, pinned);
      return sendJson(res, 200, listFolders());
    }
    case 'POST upload':
      return upload(req, res);
    case 'GET shortcuts':
      return sendJson(res, 200, readList('shortcuts'));
    case 'PUT shortcuts': {
      const list = await readJson(req);
      if (!isShortcutList(list)) {
        return sendJson(res, 400, { error: 'Shortcuts must be a list of up to 30 one-line commands, each 1 to 200 characters.' });
      }
      config.update({ shortcuts: list });
      return sendJson(res, 200, list);
    }
    case 'GET forwards':
      return sendJson(res, 200, listForwards());
    case 'POST forwards': {
      const { port, error } = parsePort((await readJson(req)).port);
      if (error) return sendJson(res, 400, { error });
      try {
        return sendJson(res, 201, await openForward(port));
      } catch (err) {
        return sendJson(res, 409, { error: err.message });
      }
    }
    case 'POST forwards/:key': {
      if (url.pathname !== `/api/forwards/${key}/remote`) return sendJson(res, 404, { error: 'Not found' });
      if (req.roomPeer) return sendJson(res, 403, { error: 'Open the port on that device itself.' });
      const port = Number(key);
      if (!forwards.has(port)) return sendJson(res, 404, { error: 'Not forwarded' });
      try {
        return sendJson(res, 200, { url: await remotePorts.open(port, auth.deviceFor(req).id) });
      } catch (err) {
        return sendJson(res, 409, { error: err.message });
      }
    }
    case 'DELETE forwards/:key':
      return closeForward(Number(key)) ? sendJson(res, 204) : sendJson(res, 404, { error: 'Not forwarded' });
    case 'GET info':
      return sendJson(res, 200, { lanIp: lanIp(), forwards: listForwards(), remote: fromConnector(req), persistentTerminals: Boolean(terminalHost && !terminalHost.closed) });
    // How this request reached the Mac, both addresses, whether this device already has a cookie for the current
    // internet hostname, and whether a phone on the internet link is on the Mac's own network. The page decides
    // nothing by itself from the hint; it only offers the switch.
    case 'GET connection': {
      const remote = fromConnector(req);
      const ip = clientIp(req);
      return sendJson(res, 200, {
        route: remote ? 'remote' : 'local',
        sameNetwork: remote ? await sameNetwork.hint(ip) : null,
        networkKey: remote ? sameNetwork.key(ip) : null,
        linked: remoteHost() ? auth.hasCookieFor(auth.deviceFor(req), remoteHost()) : null,
        lanUrl: urls().lan,
        remoteUrl: urls().remote,
        wifi: network().wifi,
        internet: network().internet.kind,
      });
    }
    // 'to-lan' is asked for through the tunnel and gives a link to the Wi-Fi address; 'to-remote' is asked for on
    // the Wi-Fi address and gives a link to the internet hostname, so the phone never meets the password there.
    case 'POST handoff': {
      const { direction = 'to-lan' } = await readJson(req);
      const device = auth.deviceFor(req);
      if (direction === 'to-lan') {
        if (!network().wifi) return sendJson(res, 403, { error: 'Wi-Fi access is off, so there is no local address to switch to.' });
        if (!fromConnector(req)) return sendJson(res, 403, { error: 'Switch to local is only offered on the internet address.' });
        if (!lanIp()) return sendJson(res, 409, { error: `${platform.host.The} has no Wi-Fi address right now.` });
        return sendJson(res, 200, { url: `http://${lanIp()}:${PORT}/?h=${auth.mintHandoff(device, { direction, host: 'lan' })}` });
      }
      if (direction === 'to-remote') {
        if (fromConnector(req)) return sendJson(res, 403, { error: 'Link this phone from the Wi-Fi address.' });
        if (!remoteHost()) return sendJson(res, 409, { error: 'The internet link is not connected right now.' });
        return sendJson(res, 200, { url: `${urls().remote}/?h=${auth.mintHandoff(device, { direction, host: remoteHost() })}` });
      }
      return sendJson(res, 400, { error: 'direction must be to-lan or to-remote.' });
    }
    default:
      return sendJson(res, 404, { error: 'Not found' });
  }
}

const handleGit = createGitApi({ config });
const handleHistory = createHistoryApi({
  createSession, sessionView, sendJson, readJson, deviceFor: auth.deviceFor, log: auth.admin.log,
  listChats: () => chatApi.list(),
  resumeChat: (conversation) => chatApi.resumeSession(conversation),
  mirrorChat: (id, messages, activity) => chatApi.mirrorNative(id, messages, activity),
  endChatHold: (id, hold) => chatApi.endHold(id, hold),
  isOwner: (req) => !req.roomPeer && !collaborators.guest(req) && Boolean(auth.deviceFor(req)),
  own: {
    terminals: () => [...sessions.values()].filter((s) => s.exitCode === null).map((s) => ({ id: s.id, title: s.title, cwd: s.cwd, pid: s.pty.pid, activeAt: s.activeAt })),
    endTerminal: endSession,
    chats: () => chatApi.bound(),
    releaseChat: (id, note) => chatApi.release(id, note),
  },
});
const handleApps = createAppsApi({ sendJson, readJson });
const handleFiles = createFilesApi({ sendJson, readJson, config, sendToMessages: (req, file, name) => messages.adopt(req, file, name),
  workspaceIdentity: (req) => ({ owner: auth.deviceFor(req)?.id, deviceId: room.deviceId() }),
  workspaceActive: (req) => Boolean(auth.deviceFor(req)) && !collaborators.guest(req) && (!req.roomPeer || connections.connected(req.roomPeer.origin)),
});

const PAGES = {
  '/': 'index.html', '/index.html': 'index.html', '/login.html': 'login.html',
  '/vendor/xterm/xterm.js': 'vendor/xterm/xterm.js', '/vendor/xterm/xterm.css': 'vendor/xterm/xterm.css',
  '/vendor/xterm/addon-fit.js': 'vendor/xterm/addon-fit.js',
  '/git.js': 'git.js', '/graph.js': 'graph.js', '/git.css': 'git.css',
  '/history.js': 'history.js', '/history.css': 'history.css', '/term-agents.js': 'term-agents.js',
  '/settings.js': 'settings.js', '/settings.css': 'settings.css',
  '/apps.js': 'apps.js', '/apps.css': 'apps.css', '/screen.js': 'screen.js', '/screen.css': 'screen.css', '/camera.js': 'camera.js', '/camera.css': 'camera.css', '/health.js': 'health.js', '/health.css': 'health.css', '/macstatus.js': 'macstatus.js', '/macstatus.css': 'macstatus.css', '/power.js': 'power.js', '/service.js': 'service.js', '/setup-tools.js': 'setup-tools.js',
  '/camera-host.html': 'camera-host.html', '/camera-host.js': 'camera-host.js', '/camera-host.css': 'camera-host.css',
  '/chat-activity.js': 'chat-activity.js', '/notifications.js': 'notifications.js', '/notifications.css': 'notifications.css', '/notification-preferences.js': 'notification-preferences.js',
  '/notification-store.js': 'notification-store.js', '/notifications-worker.js': 'notifications-worker.js',
  '/feature-guides.js': 'feature-guides.js', '/feature-guides.css': 'feature-guides.css',
  '/screen-control.js': 'screen-control.js',
  '/chat.js': 'chat.js', '/chat.css': 'chat.css', '/files.js': 'files.js', '/files.css': 'files.css',
  '/workspace.html': 'workspace.html', '/workspace.js': 'workspace.js', '/workspace.css': 'workspace.css',
  '/workspace-core.js': 'workspace-core.js',
  '/workspace-cleanup.js': 'workspace-cleanup.js',
  '/vendor/workspace-editor.js': 'vendor/workspace-editor.js',
  '/connection.js': 'connection.js', '/machine.js': 'machine.js', '/machine.css': 'machine.css', '/network.js': 'network.js',
  '/folder-picker.js': 'folder-picker.js', '/folder-picker.css': 'folder-picker.css',
  '/messages.js': 'messages.js', '/messages.css': 'messages.css',
  '/collaborators.js': 'collaborators.js', '/collaborators.css': 'collaborators.css',
  '/connected-computers.js': 'connected-computers.js', '/connected-computers.css': 'connected-computers.css',
  '/ai-sharing.js': 'ai-sharing.js',
  '/setup-tools.css': 'setup-tools.css',
  '/room-invite.js': 'room-invite.js', '/room.css': 'room.css', '/room-scan.js': 'room-scan.js',
  '/connection-qr.js': 'connection-qr.js', '/connection-qr.css': 'connection-qr.css',
  '/vendor/qrcode/qrcode.js': 'vendor/qrcode/qrcode.js', '/vendor/jsqr/jsQR.js': 'vendor/jsqr/jsQR.js', '/terminals-off.js': 'terminals-off.js',
  '/invite': 'invite.html', '/invite.js': 'invite.js', '/join': 'join.html', '/join.js': 'join.js', '/join.css': 'join.css', '/guest.js': 'guest.js', '/guest.css': 'guest.css',
  '/welcome.js': 'welcome.js', '/name-prompt.js': 'name-prompt.js', '/greeting-copy.js': 'greeting-copy.js', '/favicon.svg': 'favicon.svg', '/keep-caret.js': 'keep-caret.js', '/file-choice.js': 'file-choice.js', '/update-notice.js': 'update-notice.js', '/update-notice.css': 'update-notice.css',
};
// The /join page shows a computer invitation to anyone with the link. It reads only the URL fragment and calls no API.
const JOIN_PAGES = ['join.html', 'join.js', 'join.css', 'room-invite.js'];
const PUBLIC_PAGES = new Set(['login.html', 'invite.html', 'invite.js', 'guest.css', 'favicon.svg', 'workspace-cleanup.js', ...JOIN_PAGES]);
const CAMERA_HOST_PAGES = new Set(['camera-host.html', 'camera-host.js', 'camera-host.css']);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function servePage(req, res, pathname) {
  const guest = collaborators.guest(req);
  const file = guest && pathname === '/' ? 'guest.html' : PAGES[pathname];
  if (!file || req.method !== 'GET') return sendJson(res, 404, { error: 'Not found' });
  if (CAMERA_HOST_PAGES.has(file) && (!browserCapture || !localCameraHost(req))) return sendJson(res, 403, { error: 'The camera helper only opens on this computer.' });
  if (guest && !CAMERA_HOST_PAGES.has(file) && !new Set(['guest.html', 'guest.js', 'guest.css', 'files.js', 'file-choice.js', 'files.css', 'invite.html', 'invite.js', 'connection.js', 'messages.js', 'messages.css', 'favicon.svg', ...JOIN_PAGES]).has(file)) return sendJson(res, 403, { error: 'Your role does not allow this page.' });
  if (!guest && !PUBLIC_PAGES.has(file) && !CAMERA_HOST_PAGES.has(file) && !auth.deviceFor(req)) {
    if (!file.endsWith('.html')) return sendJson(res, 401, { error: 'Not logged in' });
    res.writeHead(302, { location: '/login.html' });
    return res.end();
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
    'x-frame-options': file === 'index.html' && ['1', 'chat'].includes(new URL(req.url, 'http://localhost').searchParams.get('workspacePanel')) ? 'SAMEORIGIN' : 'DENY',
    ...(CAMERA_HOST_PAGES.has(file) && { 'permissions-policy': 'camera=(self), microphone=(self)' }) });
  fs.createReadStream(path.join(PACKAGE_ROOT, 'public', file)).pipe(res);
}

const forward = createForward({ room, auth, collaborators, sendJson, canConnect: connections.connected, guard: peerGuard, answerMs: Number(process.env.POCKET_DEV_FORWARD_ANSWER_MS) || undefined, writeAnswerMs: Number(process.env.POCKET_DEV_FORWARD_WRITE_MS) || undefined });

const server = http.createServer(async (req, res) => {
  if (insecureRemote(req)) {
    res.writeHead(308, { location: `https://${parseHost(req.headers.host).name}${req.url}`, 'cache-control': 'no-store', connection: 'close' });
    return res.end();
  }
  if (!hostAllowed(req.headers.host)) {
    res.writeHead(421, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
    return res.end(MISDIRECTED);
  }
  if (fromConnector(req)) res.setHeader('strict-transport-security', HSTS);
  const url = new URL(req.url, 'http://localhost');
  const refused = forward.identify(req);
  if (refused) return sendJson(res, refused.status, { error: refused.error });
  forward.watchHttp(req, res);
  try {
    if (forward.isForward(url.pathname)) await forward.http(req, res, url);
    else if (url.pathname === '/' && url.searchParams.has('k')) {
      if (collaborators.guest(req)) return sendJson(res, 403, { error: `Log out collaborator access before pairing an Admin device on ${platform.host.the}.` });
      const { status, headers, body } = auth.redeemQrKey(req, url.searchParams.get('k'));
      res.writeHead(status, { 'cache-control': 'no-store', ...headers });
      res.end(body);
    } else if (url.pathname === '/' && url.searchParams.has('h')) {
      // Not gated on internet access: the phone that turns it off from the internet address arrives here with a switch
      // link minted a moment earlier, and the token's own direction, host and 60 seconds already bind it.
      if (collaborators.guest(req)) return sendJson(res, 403, { error: 'Log out collaborator access before switching an owner device.' });
      const { status, headers, body } = auth.redeemHandoff(req, url.searchParams.get('h'), handoffArrival(req));
      res.writeHead(status, { 'cache-control': 'no-store', ...headers });
      res.end(body);
    } else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else servePage(req, res, url.pathname);
  } catch (err) {
    if (!res.headersSent) sendJson(res, err.status ?? 400, err.feature ? featureError(err.feature, err) : { error: err.message });
  }
});

// Terminal and chat sockets share this server, so a disconnect, sleep or shutdown that closes wss.clients closes both.
const wss = new WebSocketServer({ noServer: true });
const cameraWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
const push = createBrowserPush({ stateDir: STATE_DIR, authorized: auth.isActiveDevice, online: (id) => notifications.online(id), computerId: () => room.deviceId(), preferences: () => notifications.preferences() });
screenControl = createScreenControl({ adapter: createScreenInputAdapter(), enabled: () => config.read().screenView !== false && config.read().screenControl !== false,
  approval: {
    has: () => config.read().screenControlApproved === true,
    grant: () => config.update({ screenControlApproved: true }),
    revoke: () => config.update({ screenControlApproved: false }),
  },
  authorized: (id) => id.startsWith('room-') ? connections.trusted(id.slice(5)) : auth.isActiveDevice(id) });
const features = createFeatures({ browser: browserAutomationStatus, screen: screenSupport, 'screen-control': screenControl.support,
    camera: async () => browserCapture ? { state: config.read().cameraView === false ? 'permission-required' : 'ready', available: config.read().cameraView !== false, captureMethod: 'browser', setup: camera.setupStatus(), message: 'Camera and audio use the computer browser with separate permissions.' } : cameraSupport.status(),
  terminals: () => ({ state: ptyStatus.available ? 'ready' : 'setup-required', ...ptyStatus }) });
const notifications = createNotifications({ config, computerId: () => room.deviceId(), deliverPush: push.deliver });
const chatApi = createChatApi({ sendJson, readJson, config, wss, room, connections, onActivity: notifications.chatEvent });

const rejectUpgrade = (socket, status, text) => {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};
const messages = createMessages({ auth, collaborators, config, wss, rejectUpgrade, onNotification: notifications.publish });

server.on('upgrade', async (req, socket, head) => {
  if (insecureRemote(req) || !hostAllowed(req.headers.host)) return rejectUpgrade(socket, 421, 'Misdirected Request');
  const refused = forward.identify(req);
  if (refused) return rejectUpgrade(socket, refused.status, 'Forbidden');
  const target = new URL(req.url, 'http://localhost');
  forward.watch(req, socket);
  if (forward.isForward(target.pathname)) return forward.upgrade(req, socket, head, target, rejectUpgrade);
  if (target.pathname === '/ws/camera-host') {
    if (!browserCapture || !sameOrigin(req) || !camera.acceptsHost(req, target.searchParams.get('token'))) return rejectUpgrade(socket, 403, 'Forbidden');
    return cameraWss.handleUpgrade(req, socket, head, (ws) => {
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      wss.clients.add(ws);
      ws.on('close', () => wss.clients.delete(ws));
      camera.attachHost(ws);
    });
  }
  if (target.pathname === '/ws/messages' && (!req.roomPeer || req.roomPeer.level === 'admin')) return messages.handleUpgrade(req, socket, head);
  if (remoteProviders.isPath(target.pathname)) return remoteProviders.handleUpgrade(req, socket, head, rejectUpgrade);
  if (req.roomPeer && req.roomPeer.level !== 'admin') return rejectUpgrade(socket, 403, 'Forbidden');
  if (collaborators.guest(req)) return rejectUpgrade(socket, 403, 'Forbidden');
  const { pathname } = new URL(req.url, 'http://localhost');
  const match = /^\/ws\/([0-9a-f]+)$/.exec(pathname);
  const device = auth.deviceFor(req);
  if (!device) return rejectUpgrade(socket, 401, 'Unauthorized');
  // SameSite=Strict should already block cross-site upgrades; the Origin check is the backstop.
  if (!sameOrigin(req)) return rejectUpgrade(socket, 403, 'Forbidden');
  if (pathname === '/ws/screen-control') {
    const token = target.searchParams.get('token');
    if (!screenControl.acceptsOwner(device.id, token)) return rejectUpgrade(socket, 403, 'Forbidden');
    return wss.handleUpgrade(req, socket, head, (ws) => { ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); auth.trackSocket(device, ws); screenControl.attachOwner(device.id, token, ws); });
  }
  if (pathname === '/ws/notifications') {
    return wss.handleUpgrade(req, socket, head, (ws) => {
      ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
      auth.trackSocket(device, ws); notifications.attach(ws, device, chatApi.list());
    });
  }
  if (pathname === '/ws/camera-view') {
    const id = target.searchParams.get('id');
    if (!browserCapture || !camera.acceptsViewer(device.id, id)) return rejectUpgrade(socket, 403, 'Forbidden');
    return cameraWss.handleUpgrade(req, socket, head, (ws) => {
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      wss.clients.add(ws);
      ws.on('close', () => wss.clients.delete(ws));
      auth.trackSocket(device, ws);
      camera.attachViewer(device.id, id, ws);
    });
  }
  const chatMatch = /^\/ws\/chat\/([0-9a-f]{12})$/.exec(pathname);
  if (chatMatch) return chatApi.handleUpgrade(req, socket, head, chatMatch[1], (ws) => auth.trackSocket(device, ws));
  if (match && !ptyStatus.available) return rejectUpgrade(socket, 503, 'Terminals Not Available');
  const session = match && sessions.get(match[1]);
  if (!session) return rejectUpgrade(socket, 404, 'Not Found');
  wss.handleUpgrade(req, socket, head, (ws) => {
    auth.trackSocket(device, ws);
    attachClient(session, ws);
  });
});

// A phone that sleeps can leave a dead socket behind; without pings it would buffer output forever.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000).unref();

await adoptTerminals();
startPower(config);
connections.announce();
watchLanIp();
if (internetOn()) sameNetwork.refresh();

const CHAT_STATUS = { running: 'running', 'waiting-permission': 'waiting for you (permission)', 'waiting-answer': 'waiting for you (question)' };
const AWAKE_LABELS = { off: 'Off', plugged: 'While plugged in', always: 'Always' };
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
// Listing apps runs osascript; the admin page polls, so one listing serves every poll for a few seconds.
const APPS_CACHE_MS = 10_000;
let appsCache = { at: 0, value: null };
async function cachedApps() {
  if (!appsCache.value || Date.now() - appsCache.at > APPS_CACHE_MS) appsCache = { at: Date.now(), value: appsSnapshot() };
  return appsCache.value;
}

// The admin page's live overview. A feature adds an entry here to show up there; see startAdmin in admin.js.
// A section without act() is read-only: it shows what is happening and points to the phone for changes.
const adminSections = {
  terminals: {
    title: 'Terminals',
    empty: 'No terminals open.',
    action: 'Close',
    warning: 'Anything running in it is killed.',
    lockdown: 'optional',
    list: () => [...sessions.values()].map((s) => ({
      id: s.id,
      label: s.title,
      details: [s.cwd, plural(s.clients.size, 'client'), ...(s.exitCode !== null ? [`exited ${s.exitCode}`] : [])],
      startedAt: s.startedAt,
      running: s.exitCode === null,
      persistent: s.remote === true,
    })),
    act: (id) => {
      const session = sessions.get(id);
      if (session) destroySession(session);
      return Boolean(session);
    },
  },
  ports: {
    title: 'Port forwards',
    empty: 'No ports forwarded.',
    action: 'Stop',
    warning: 'Phones lose access to it until you open the port again.',
    lockdown: 'always',
    list: () => listForwards().map((f) => ({ id: String(f.port), label: `:${f.port}`, details: [f.url ?? f.error ?? 'waiting for a network'] })),
    act: (id) => closeForward(Number(id)),
  },
  power: {
    title: 'Power',
    empty: 'No power information.',
    async list() {
      const p = await powerStatus();
      const battery = p.battery === null ? (p.onAC ? 'On power adapter' : 'No battery') : `Battery ${p.battery}%${p.charging ? ', charging' : p.onAC ? ', plugged in' : ''}`;
      return [{
        id: 'awake',
        label: `Keep awake: ${AWAKE_LABELS[p.awake]}${p.stayingAwake ? ` (holding ${platform.host.the} awake)` : ''}`,
        details: [battery, p.lidClosed ? 'Lid closed' : 'Lid open', `Lid sleep ${p.lidSleepDisabled ? 'off' : 'on'}`],
      }];
    },
  },
  apps: {
    title: 'Open apps',
    empty: 'No open apps.',
    async list() {
      const { apps, unsupported } = await cachedApps();
      if (unsupported) return [{ id: 'count', label: 'Not available on this system', details: [unsupported] }];
      return [{ id: 'count', label: plural(apps.length, 'app') + ' open', details: ['Quit or force quit them from the phone: Settings, Open apps'] }];
    },
  },
  chats: {
    title: 'Chats',
    empty: 'No chat is running or waiting.',
    action: 'Stop',
    warning: 'The turn stops; the chat stays and you can send the next message from the phone.',
    lockdown: 'optional',
    list: () => chatApi.active().map((c) => ({
      id: c.id,
      label: c.title || 'New chat',
      details: [{ codex: 'Codex', antigravity: 'Antigravity', copilot: 'Copilot' }[c.tool] ?? 'Claude', CHAT_STATUS[c.status], c.cwd],
      startedAt: c.runningSince ?? undefined,
    })),
    act: (id) => chatApi.stop(id),
  },
  conversations: handleHistory.openHere,
};

// The domain link is the permanent address, so it comes up with phone access; a Quick link is turned on by hand.
const publishDomain = async () => {
  if (network().internet.kind === 'domain' && readToken()) await tunnel.start();
};
const access = createPhoneAccess({
  server, wss, port: PORT, host: WIFI ? '::' : '127.0.0.1', config, log: auth.admin.log,
  onOpen: publishDomain,
  onClose: () => tunnel.stop(),
  forwards: { ports: () => [...forwards.keys()], open: openForward, close: closeForward },
});
tunnel = createTunnel({ port: PORT, isConnected: () => access.view().connected, network, token: readToken, log: auth.admin.log });
process.once('exit', () => { cameraSupport.dispose(); camera.dispose(); tunnel.dispose(); remotePorts.closeAll(); });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  tunnel.dispose(); room.close(); nearby.close(); notifications.close(); push.close(); screenControl.close(); admin?.close();
  const forced = setTimeout(() => process.exit(0), 2000);
  Promise.allSettled([remoteProviders.close(), chatApi.close()]).finally(() => { clearTimeout(forced); process.exit(0); });
});
// A quiet look at the npm registry, at most every six hours, so the Admin page and the phone can say a newer version exists.
const versionCheck = createVersionCheck({ version: readInstalledVersion(), config, kind: installKind() === 'global' ? 'global' : 'other', log: (line) => console.error(line) });
versionCheck.start();
{
  // One line in the terminal when the last look-up already found a newer version, or when the first look-up does.
  const known = cachedUpdateLine({ config });
  if (known) console.log(known);
  else void versionCheck.refresh().then((v) => { if (v?.available) console.log(`Pocket Dev ${v.latest} is available (you have ${v.current}). Update with: ${v.command ?? 'npm install -g @anisirji/pocket-dev@latest'}`); });
}
{
  // A desktop notification on this computer while an update waits: once at start, then at most every six hours.
  const reminder = createUpdateReminder({ versionCheck, notifier: createNotifier(), config });
  const remind = () => void versionCheck.refresh().then(() => reminder.tick()).catch(() => {});
  remind();
  setInterval(remind, 30 * 60_000).unref();
}
admin = await startAdmin({ auth, collaborators, messages, access, tunnel, config, mainPort: PORT, urls, connections, nearby: nearbyRequests, profile: { view: profile.view, rename: renameProfile }, camera: browserCapture ? camera : null, media: camera, screenControl, sections: adminSections,
  onRemotePermissionsChange: (changes) => { if (changes.screenView === false) screenAccessGeneration++; },
  onNotificationSettingsChange: notifications.preferencesChanged, onSetupChanged: () => features.invalidate(), update: versionCheck, updateMeta: { version: readInstalledVersion(), kind: process.env.POCKET_DEV_INSTALL_KIND || installKind() } }).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
const opened = await access.start();
if (opened.error) {
  console.error(`${opened.error} Phone access stays off until then.`);
} else if (access.view().connected) {
  const { lan, local } = urls();
  const { internet } = network();
  if (lan ?? local) {
    console.log(await terminalQr(auth.mintQrUrl()));
    console.log(`Pocket Dev running at ${lan ?? local}`);
    if (lan && local) console.log(`Also at ${local} (${LOCAL_NOTE})`);
  }
  if (internet.kind === 'domain') console.log(`Internet link: https://${internet.hostname} (${tunnel.view().status})`);
  if (internet.kind === 'quick') console.log('Internet link: Quick link, turn it on in Admin.');
} else {
  console.log('Phone access is off. Press Connect on the admin page to let your phone in.');
}
console.log(auth.passwordLine);
if (access.view().connected && (urls().lan ?? urls().local)) console.log(qrNote(QR_TTL_MIN));
console.log(admin.line);
if (!access.view().connected || !access.view().keepOpen) admin.openPage();
