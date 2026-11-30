import { spawn } from 'node:child_process';
import { PACKAGE_ROOT } from '../core/paths.js';
import { platform } from '../core/platform.js';
import { encryptedLink, fromThisComputer } from '../network/transport.js';

export { parseBatteryC, parseThermal } from '../core/platform.js';

// Still running this long after asking macOS to shut down means an app (usually "Save changes?") stopped it.
const SHUTDOWN_BLOCKED_MS = Number(process.env.POCKET_DEV_SHUTDOWN_BLOCKED_MS) || 45_000;
const SESSION_EXIT_MS = 5000;
const RESPAWN_MS = 1000;
const SLEEP_DELAY_MS = 2000;
// A power request this long after a sleep request means the Mac woke up, or never slept.
const WAKE_GRACE_MS = 10_000;

// The program that holds the system awake exits with the server (platform.keepAwakeCommand), so it can never outlive Pocket Dev.
const AWAKE_MODES = ['off', 'plugged', 'always'];
const DEFAULT_MODE = 'plugged';

let config;
let mode = DEFAULT_MODE;
let child = null;
let sleepRequestedAt = null;
// null, or { state: 'pending' | 'blocked' | 'error', at, apps?, error? }
let shutdown = null;
let privilegedAction = null;

// Wrong Mac passwords typed on another device: after PASSWORD_TRIES in a row, every password is refused for
// PASSWORD_LOCK_MS, so the power routes cannot be used to guess the account password. Kept in memory only.
const PASSWORD_TRIES = 5;
const PASSWORD_LOCK_MS = 5 * 60_000;
let passwordFailures = 0;
let passwordLockedUntil = 0;

// caffeinate is held off from a sleep request until the Mac is back, so it cannot block the sleep.
const wantedMode = () => (sleepRequestedAt ? 'off' : mode);

function spawnChild(target) {
  const command = platform.keepAwakeCommand(target, process.pid);
  if (!command) return;
  const proc = spawn(command.cmd, command.args, { stdio: 'ignore' });
  const own = { proc, mode: target };
  child = own;
  proc.on('error', (err) => {
    console.error(`keep-awake program failed to start: ${err.message}`);
    if (child === own) child = null;
  });
  proc.on('exit', (code, signal) => {
    if (child !== own) return;
    console.error(`keep-awake program exited unexpectedly (${signal ?? code}); restarting it`);
    child = null;
    setTimeout(converge, RESPAWN_MS);
  });
}

// A system without a way to hold itself awake runs nothing and says so in powerStatus().unsupported.
function converge() {
  if (!platform.capabilities().keepAwake.available) return;
  const target = wantedMode();
  if ((child?.mode ?? 'off') === target) return;
  if (child) {
    const { proc } = child;
    child = null;
    proc.kill();
  }
  spawnChild(target);
}

export function startPower(openedConfig) {
  config = openedConfig;
  const saved = config.read().awake;
  mode = AWAKE_MODES.includes(saved) ? saved : DEFAULT_MODE;
  converge();
}

// update() throws when config.json is malformed; the mode then stays as it was.
function setAwake(next) {
  if (config.read().awake !== next) config.update({ awake: next });
  mode = next;
  converge();
}

const updateRefusal = (doing) => `A macOS update is being installed. ${doing} now could interrupt it. Try again after it finishes.`;

const BATTERY_ALERT_DEFAULT = 20;
const BATTERY_CRITICAL = 10;
const TEMPERATURE_ALERT_DEFAULT = 40;
const TEMPERATURE_CRITICAL_MARGIN = 5;
const wholeNumber = (value, min, max, fallback) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback);

// What deserves an alert on the phone, most urgent first. Pure, so the thresholds are easy to test.
export function alertsFor({ onAC, charging, battery, temperature }, limits) {
  const alerts = [];
  if (battery !== null && !(onAC || charging) && battery <= limits.batteryPercent) {
    const critical = battery <= BATTERY_CRITICAL;
    alerts.push({
      key: 'battery',
      level: critical ? 'critical' : 'warning',
      text: critical
        ? `${platform.host.Mac} battery is critically low (${battery}%). It may shut down and you could lose open work. Plug it in now.`
        : `${platform.host.Mac} battery is ${battery}% and not charging. Save your work and plug it in.`,
    });
  }
  const { batteryC, thermal } = temperature;
  const hotThermal = thermal === 'serious' || thermal === 'critical';
  const hotBattery = batteryC !== null && batteryC >= limits.temperatureC;
  if (hotThermal || hotBattery) {
    const critical = thermal === 'critical' || (batteryC !== null && batteryC >= limits.temperatureC + TEMPERATURE_CRITICAL_MARGIN);
    const detail = [batteryC !== null && `battery ${batteryC.toFixed(1)} °C`, thermal && thermal !== 'nominal' && `thermal ${thermal}`].filter(Boolean).join(', ');
    alerts.push({
      key: 'hot',
      level: critical ? 'critical' : 'warning',
      text: `${platform.host.Mac} is ${critical ? 'very hot' : 'hot'} (${detail}). Close heavy apps or let it cool.`,
    });
  }
  return alerts.sort((a, b) => (a.level === 'critical' ? 0 : 1) - (b.level === 'critical' ? 0 : 1));
}

// The small, cheap reading the phone polls every 30 s: battery, temperature, and any alerts. powerStatus is heavier.
export async function vitals() {
  const [power, temperature] = await Promise.all([platform.battery(), platform.temperatures()]);
  const saved = config.read();
  const limits = {
    batteryPercent: wholeNumber(saved.batteryAlertPercent, 5, 90, BATTERY_ALERT_DEFAULT),
    temperatureC: wholeNumber(saved.temperatureAlertC, 30, 70, TEMPERATURE_ALERT_DEFAULT),
  };
  return { ...power, temperature, limits, alerts: alertsFor({ ...power, temperature }, limits) };
}

// What the phone's power screen offers; any of these this system cannot do is listed in powerStatus().unsupported.
const POWER_FEATURES = ['keepAwake', 'sleepNow', 'shutDown', 'forceShutDown', 'temperature', 'lid', 'lidSleep'];

export async function powerStatus() {
  const caffeinatePid = child?.proc.pid ?? null;
  const [power, lid, assertions, updating, temperature] = await Promise.all([
    platform.battery(), platform.lid(), platform.sleepHolds(caffeinatePid), platform.updateInProgress(), platform.temperatures(),
  ]);
  return {
    awake: mode,
    caffeinatePid,
    ...power,
    stayingAwake: caffeinatePid !== null && (mode === 'always' || power.onAC),
    lidSleepDisabled: lid.sleepDisabled ?? false,
    lidClosed: lid.closed ?? false,
    repoDir: PACKAGE_ROOT,
    shutdown,
    authorizationPending: privilegedAction,
    updateInProgress: updating,
    temperature,
    assertions,
    unsupported: platform.unsupported(POWER_FEATURES),
  };
}

function sleepNow(wss) {
  if (sleepRequestedAt && Date.now() - sleepRequestedAt < SLEEP_DELAY_MS) return;
  sleepRequestedAt = Date.now();
  converge();
  setTimeout(() => {
    for (const ws of wss.clients) ws.close(1001, 'mac-sleeping');
    platform.sleepNow().catch((err) => console.error(`Sleep failed: ${err.message}`));
  }, SLEEP_DELAY_MS);
}

function restoreAfterSleep() {
  if (!sleepRequestedAt || Date.now() - sleepRequestedAt < WAKE_GRACE_MS) return;
  sleepRequestedAt = null;
  converge();
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function endSessions(sessions) {
  const pids = [...sessions.values()].map((s) => s.pty.pid);
  const signalGroup = (pid, signal) => { try { process.kill(-pid, signal); } catch {} };
  for (const pid of pids) signalGroup(pid, 'SIGHUP');
  const deadline = Date.now() + SESSION_EXIT_MS;
  while (pids.some(alive) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  for (const pid of pids.filter(alive)) signalGroup(pid, 'SIGKILL');
}

async function shutDown({ wss, sessions }) {
  const at = Date.now();
  shutdown = { state: 'pending', at };
  await endSessions(sessions);
  for (const ws of wss.clients) ws.close(1001, 'mac-shutting-down');
  try {
    await platform.shutDown();
  } catch (err) {
    shutdown = { state: 'error', at, error: err.message };
    return;
  }
  watchShutdown(at);
}

function watchShutdown(at) {
  setTimeout(async () => {
    if (shutdown?.at !== at) return;
    let apps = [];
    try {
      apps = await platform.openAppNames();
    } catch {}
    shutdown = { state: 'blocked', at, apps };
  }, SHUTDOWN_BLOCKED_MS).unref();
}

// How an administrator power action is approved for this request. On a Mac, its own browser gets macOS's native
// prompt; any other device (phone, tunnel, a computer passing the request on) types the Mac account password, because
// nobody is at the Mac to answer a prompt. `encrypted` is this request's own hop; the page adds its own.
async function adminAuthFor(req) {
  if (platform.platform !== 'darwin') return { method: 'none' };
  if (fromThisComputer(req)) return { method: 'native' };
  return { method: 'password', user: platform.user, computer: await platform.computerName(), encrypted: encryptedLink(req) };
}

const statusFor = async (req) => ({ ...await powerStatus(), adminAuth: await adminAuthFor(req) });

const minutes = (ms) => Math.max(1, Math.ceil(ms / 60_000));
const lockedText = (ms) => `Too many wrong passwords. Try again in ${minutes(ms)} minute${minutes(ms) === 1 ? '' : 's'}. Nothing was changed.`;

// `action` is the path segment after /power: undefined, 'sleep', or 'shutdown'.
export async function handlePowerApi(req, res, action, { readJson, sendJson, wss, sessions }) {
  restoreAfterSleep();
  const route = `${req.method} ${action ?? ''}`;
  const feature = { 'POST sleep': 'sleepNow', 'POST shutdown': 'shutDown', 'POST shutdown-force': 'forceShutDown', 'POST lid': 'lidSleep', 'PUT ': 'keepAwake' }[route];
  const cap = feature && platform.capabilities()[feature];
  if (cap && !cap.available) return sendJson(res, 501, { error: `Not available on this system: ${cap.reason}`, unsupported: true });
  if (privilegedAction && feature) return sendJson(res, 409, { error: 'Another power action is awaiting approval. Finish or cancel it first.' });
  if (['POST sleep', 'POST shutdown', 'POST shutdown-force'].includes(route) && await platform.updateInProgress()) {
    return sendJson(res, 409, { error: updateRefusal(action === 'sleep' ? 'Sleeping' : 'Shutting down'), updateInProgress: true });
  }
  if (route === 'POST lid' || route === 'POST shutdown-force' || (route === 'POST sleep' && (await platform.lid()).sleepDisabled)) {
    const body = await readJson(req);
    if (body.confirmed !== true) return sendJson(res, 400, { error: 'Confirm this power action before continuing.' });
    if (route === 'POST lid' && typeof body.disabled !== 'boolean') return sendJson(res, 400, { error: 'disabled must be true or false.' });
    // The password is taken off the body at once and lives only in `elevate` until sudo has it.
    let password = body.password;
    delete body.password;
    const adminAuth = await adminAuthFor(req);
    if (adminAuth.method !== 'password') password = undefined;
    else {
      const lockLeft = passwordLockedUntil - Date.now();
      if (lockLeft > 0) return sendJson(res, 429, { error: lockedText(lockLeft), locked: true, retryAfterSeconds: Math.ceil(lockLeft / 1000) });
      if (typeof password !== 'string' || !password) return sendJson(res, 400, { error: `Enter the password for ${adminAuth.user} on ${adminAuth.computer}.`, passwordRequired: true });
    }
    if (privilegedAction) return sendJson(res, 409, { error: 'Another power action is awaiting approval. Finish or cancel it first.' });
    privilegedAction = action;
    const elevate = async (work) => {
      const given = password;
      password = null;
      if (await work({ password: given }) === true) passwordFailures = 0;
    };
    try {
      if (route === 'POST lid') {
        await elevate((options) => platform.setLidSleepDisabled(body.disabled, options));
        const status = await statusFor(req);
        if (status.lidSleepDisabled !== body.disabled) return sendJson(res, 503, { error: 'The lid setting did not change. Check administrator approval and try again.' });
        return sendJson(res, 200, { ...status, authorizationPending: null });
      }
      if (route === 'POST shutdown-force') {
        await elevate((options) => platform.forceShutDown(options));
        shutdown = { state: 'pending', at: Date.now() };
        watchShutdown(shutdown.at);
        return sendJson(res, 202, { shutdown });
      }
      await elevate((options) => platform.prepareSleep(options));
      if (await platform.updateInProgress()) return sendJson(res, 409, { error: updateRefusal('Sleeping'), updateInProgress: true });
    } catch (error) {
      let message = error.message, locked = false;
      if (error.passwordRejected && ++passwordFailures >= PASSWORD_TRIES) {
        passwordFailures = 0;
        passwordLockedUntil = Date.now() + PASSWORD_LOCK_MS;
        message = `${message} ${lockedText(PASSWORD_LOCK_MS).replace(' Nothing was changed.', '')}`;
        locked = true;
      }
      return sendJson(res, error.status || 503, { error: message, ...(error.cancelled && { cancelled: true }),
        ...(error.passwordRejected && { passwordRejected: true }), ...(error.notAdmin && { notAdmin: true }),
        ...(error.passwordRequired && { passwordRequired: true }), ...(locked && { locked: true }) });
    } finally { privilegedAction = null; }
  }
  // A native prompt may have opened while an update/lid check above was awaiting the OS.
  if (privilegedAction && feature) return sendJson(res, 409, { error: 'Another power action is awaiting approval. Finish or cancel it first.' });
  if (route === 'POST sleep') {
    sleepNow(wss);
    return sendJson(res, 202, { sleepingInMs: SLEEP_DELAY_MS });
  }
  if (route === 'POST shutdown') {
    if (shutdown?.state !== 'pending') shutDown({ wss, sessions });
    return sendJson(res, 202, { shutdown });
  }
  if (route === 'DELETE shutdown') {
    shutdown = null;
    return sendJson(res, 204);
  }
  if (action === 'vitals' && req.method === 'GET') return sendJson(res, 200, await vitals());
  if (action !== undefined) return sendJson(res, 404, { error: 'Not found' });
  if (req.method === 'GET') return sendJson(res, 200, await statusFor(req));
  if (req.method !== 'PUT') return sendJson(res, 405, { error: 'Use GET or PUT' });
  const { awake } = await readJson(req);
  if (privilegedAction) return sendJson(res, 409, { error: 'Another power action is awaiting approval. Finish or cancel it first.' });
  if (!AWAKE_MODES.includes(awake)) return sendJson(res, 400, { error: `awake must be one of: ${AWAKE_MODES.join(', ')}` });
  setAwake(awake);
  return sendJson(res, 200, await statusFor(req));
}
