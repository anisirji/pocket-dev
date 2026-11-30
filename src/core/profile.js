import os from 'node:os';
import { firstName } from '../setup/greeting.js';

export const NAME_MAX = 40;
const OS_IDS = new Set(['macos', 'windows', 'linux']);

export function cleanName(value) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return name && name.length <= NAME_MAX ? name : null;
}

// Windows 11 still reports itself as version 10.0; build 22000 is the first Windows 11 build.
export function osLabel(platform = process.platform, release = os.release()) {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'win32') return Number(String(release).split('.')[2]) >= 22000 ? 'Windows 11' : 'Windows 10';
  return 'Linux';
}

export function deviceInfo({ platform = process.platform, release = os.release(), hostname = os.hostname() } = {}) {
  return { os: platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux', osLabel: osLabel(platform, release), hostname };
}

// Device details arrive from other computers, so only the three known fields survive, each bounded.
export function cleanDevice(value) {
  if (!value || typeof value !== 'object') return undefined;
  const short = (v, max) => typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined;
  const device = { os: OS_IDS.has(value.os) ? value.os : undefined, osLabel: short(value.osLabel, 40), hostname: short(value.hostname, 100) };
  return device.os || device.osLabel || device.hostname ? device : undefined;
}

function accountName() {
  try { return firstName(os.userInfo().username); } catch { return null; }
}

// One display name per person, kept in config.json as displayName. It is a label only: it never proves who owns a computer.
export function createProfile({ config, device = deviceInfo(), suggested = accountName() }) {
  const name = () => cleanName(config.read().displayName);
  return {
    device,
    name,
    current: () => ({ name: name() || suggested || device.hostname, device }),
    view: () => ({ name: name(), suggested: suggested || '', device, needsName: !name() }),
    setName(value) {
      const next = cleanName(value);
      if (!next) throw Object.assign(new Error(`Give a name of 1 to ${NAME_MAX} characters.`), { status: 400 });
      config.update({ displayName: next });
      return next;
    },
  };
}
