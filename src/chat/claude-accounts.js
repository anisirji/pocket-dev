import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchCommand } from './env.js';

// Claude accounts are separate login folders (CLAUDE_CONFIG_DIR). The Claude Accounts VS Code extension lists them in
// ~/.claude-profiles/accounts.json; a folder there with a .claude.json is a login even if the list was lost. "default"
// means whatever login the server itself would use, so a computer with one account sees no change.
export function claudeAccounts(home = os.homedir()) {
  const root = path.join(home, '.claude-profiles');
  const found = new Map();
  let removed = [];
  try {
    const list = JSON.parse(fs.readFileSync(path.join(root, 'accounts.json'), 'utf8'));
    removed = Array.isArray(list?.removed) ? list.removed : [];
    for (const p of Array.isArray(list?.profiles) ? list.profiles : []) {
      if (typeof p?.id !== 'string' || p.id === 'default' || typeof p.directory !== 'string' || removed.includes(p.directory)) continue;
      found.set(path.resolve(p.directory), { value: p.id, label: p.name || p.id, description: p.email ?? '', dir: p.directory });
    }
  } catch {}
  try {
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      if (!found.has(dir) && !removed.includes(dir) && fs.existsSync(path.join(dir, '.claude.json'))) found.set(dir, { value: name, label: name, description: '', dir });
    }
  } catch {}
  return [...found.values()];
}

// The schema choices: Default first, then every other login.
export function accountChoices(home) {
  const others = claudeAccounts(home);
  return others.length ? [{ value: 'default', label: 'Default', description: 'The login this computer already uses' }, ...others.map(({ dir, ...c }) => c)] : [];
}

// Where an account's login lives; null for Default (and for an unknown or removed account, which falls back to Default).
export const accountDir = (value, home) => (value && value !== 'default' ? claudeAccounts(home).find((a) => a.value === value)?.dir ?? null : null);

// ---- Login state, adding accounts, and moving to the next account when one hits its limit ----

const profileEnv = (dir) => { const env = { ...process.env }; if (dir) env.CLAUDE_CONFIG_DIR = dir; else delete env.CLAUDE_CONFIG_DIR; return env; };
const statusCache = new Map();

// `claude auth status --json` exits 1 when signed out, so only its report is read. Cached briefly: it spawns a process.
export function accountStatus(bin, value, { home, run = execFile, now = Date.now() } = {}) {
  const key = accountDir(value, home) ?? 'default';
  const hit = statusCache.get(key);
  if (hit && now - hit.at < 60000) return hit.promise;
  const promise = new Promise((resolve) => {
    let command;
    try { command = launchCommand(bin, ['auth', 'status', '--json']); } catch { return resolve({ loggedIn: false, email: null }); }
    run(...command, { env: profileEnv(accountDir(value, home)), timeout: 10000, windowsHide: true }, (_e, stdout) => {
      try {
        const r = JSON.parse(stdout);
        resolve({ loggedIn: r.loggedIn === true, email: r.email ?? r.account?.email ?? null });
      } catch { resolve({ loggedIn: false, email: null }); }
    });
  });
  statusCache.set(key, { at: now, promise });
  return promise;
}

// The same file the Claude Accounts extension keeps, so an account added here shows up there and the other way round.
export function addAccount(name, home = os.homedir()) {
  const clean = String(name ?? '').trim();
  if (!clean || clean.length > 60 || /[\x00-\x1f\x7f]/.test(clean)) throw new Error('Enter an account name up to 60 characters.');
  if (claudeAccounts(home).some((a) => a.label.toLowerCase() === clean.toLowerCase())) throw new Error('An account with this name already exists.');
  const id = randomUUID();
  const root = path.join(home, '.claude-profiles');
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(root, 'accounts.json');
  let list = { version: 1, profiles: [], removed: [] };
  try { list = { ...list, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  list.profiles = [...(Array.isArray(list.profiles) ? list.profiles : []), { id, name: clean, directory: dir, configDirOverride: dir }];
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  return { value: id, label: clean, dir };
}

// Claude does its own sign-in and opens the browser on this computer. Its output is never kept.
export function signIn(bin, value, home, run = execFile) {
  const dir = accountDir(value, home);
  return new Promise((resolve, reject) => {
    const child = run(...launchCommand(bin, ['auth', 'login', '--claudeai']), { env: profileEnv(dir), timeout: 300000, windowsHide: true }, (error) => {
      statusCache.delete(dir ?? 'default');
      return error ? reject(new Error('Sign-in did not finish. Try again.')) : resolve();
    });
    child.stdin?.end();
  });
}

const limitedUntil = new Map();
export const markLimited = (value, until) => limitedUntil.set(value || 'default', Number.isFinite(until) ? until : Date.now() + 3600000);

// The next account that is not at its limit and is signed in; null when there is none.
export async function nextAccount(bin, current, { home } = {}) {
  const now = Date.now();
  const all = [{ value: 'default', label: 'Default' }, ...claudeAccounts(home)];
  const from = Math.max(0, all.findIndex((a) => a.value === (current || 'default')));
  for (let i = 1; i < all.length; i++) {
    const a = all[(from + i) % all.length];
    if ((limitedUntil.get(a.value) ?? 0) > now) continue;
    if ((await accountStatus(bin, a.value, { home })).loggedIn) return a;
  }
  return null;
}

export async function listWithStatus(bin, home) {
  const all = [{ value: 'default', label: 'Default' }, ...claudeAccounts(home)];
  return Promise.all(all.map(async ({ dir, ...a }) => ({ ...a, ...(await accountStatus(bin, a.value, { home })), limitedUntil: (limitedUntil.get(a.value) ?? 0) > Date.now() ? limitedUntil.get(a.value) : null })));
}
