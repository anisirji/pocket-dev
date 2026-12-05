// A shared chat between two of my computers on two real servers: Laptop shares Claude (a scripted stand-in) with Studio.
// The header says where the AI comes from and works, the approval card and tool card name the computer, and Laptop changing
// Studio to restricted shows the blocked card in the open chat. 390 px dark and 1280 px light. SCREENSHOT_DIR keeps pictures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, pause, until, REPO } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
const fake = fileURLToPath(new URL('../helpers/fake-remote-claude.mjs', import.meta.url));
const dir = process.env.SCREENSHOT_DIR;
if (dir) fs.mkdirSync(dir, { recursive: true });
const lightTokens = /:root\[data-theme=light\]\s*{([^}]*)}/.exec(fs.readFileSync(path.join(REPO, 'public/workspace.css'), 'utf8'))[1]
  .split(';').map((part) => part.split(':').map((s) => s.trim())).filter(([key, value]) => key && value);
const MODES = [{ label: '390-dark', width: 390, height: 844, theme: 'dark' }, { label: '1280-light', width: 1280, height: 860, theme: 'light' }];
const errors = [];
let browser;

async function setMode(page, m) {
  await page.setViewportSize({ width: m.width, height: m.height });
  await page.evaluate(({ theme, tokens }) => {
    const root = document.documentElement;
    for (const [key, value] of tokens) if (theme === 'light') root.style.setProperty(key, value); else root.style.removeProperty(key);
    if (theme === 'light') root.dataset.theme = 'light'; else delete root.dataset.theme;
  }, { theme: m.theme, tokens: lightTokens });
  await pause(150);
}
async function capture(page, name) {
  for (const m of MODES) {
    await setMode(page, m);
    if (m.width === 390) assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${name}: no page overflow at 390 px`);
    if (dir) await page.screenshot({ path: path.join(dir, `personal-${name}-${m.label}.png`) });
  }
  await setMode(page, MODES[0]);
}
async function device(name, env = {}) {
  const s = await startServer(t, { displayName: name, env: { POCKET_DEV_ROOM_PING_MS: '200', ...env } });
  s.cookie = (await s.login()).cookie;
  s.call = (method, url, body) => s.request(method, url, { cookie: s.cookie, body });
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  return s;
}

try {
  const laptop = await device('Laptop', { POCKET_DEV_CLAUDE: fake }), studio = await device('Studio');
  const invite = (await laptop.call('POST', '/api/connections/invite', {})).data;
  assert.equal((await studio.call('POST', '/api/connections/join', { invitation: invite.link, addresses: [studio.base] })).status, 200);
  assert.equal((await laptop.call('PATCH', `/api/connections/${studio.id}/ai/claude`, { enabled: true })).status, 200);
  for (const [x, y] of [[laptop, studio], [studio, laptop]]) assert.equal((await x.call('PATCH', `/api/connections/${y.id}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  await until(async () => (await studio.call('GET', '/api/connections')).data.computers.find((c) => c.deviceId === laptop.id).trust === 'mine');
  await until(async () => (await studio.call('GET', '/api/chat/options')).data.tools[`claude@${laptop.id}`]);
  const created = await studio.call('POST', '/api/chat', { tool: `claude@${laptop.id}`, cwd: studio.home, settings: { mode: 'default' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const os = (await laptop.call('GET', '/api/connections')).data.computers.find((c) => c.self).device.osLabel;

  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await context.addInitScript(() => localStorage.setItem('pd-welcome-shown', '1'));
  const [name, value] = studio.cookie.split('=');
  await context.addCookies([{ name, value, url: studio.base }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`${studio.base}/#chat=${created.data.id}`);

  const where = page.locator('.chat-convo-screen .chat-where');
  await where.waitFor();
  assert.deepEqual(await where.locator('.chat-where-item').allInnerTexts(), ['AI from Laptop', 'Working on Studio', 'Terminal on', 'Full access']);
  await capture(page, 'header');

  await page.locator('.chat-input').fill('builtin-bash');
  await page.locator('.chat-send').click();
  const card = page.locator('.chat-card .chat-card-inner');
  await card.waitFor();
  assert.equal(await card.locator('.chat-card-where').innerText(), `Runs on Laptop (${os})`);
  assert.match(await card.locator('.chat-card-title').innerText(), /^Bash printf provider > provider-ran\.txt$/);
  await capture(page, 'approval');

  await card.locator('[data-decision="allow"]').click();
  await page.waitForFunction(() => document.querySelector('.chat-log')?.textContent.includes('BASH RAN'));
  assert.equal(fs.existsSync(path.join(laptop.home, 'provider-ran.txt')), true, 'it ran on Laptop');
  const tool = page.locator('.chat-tool', { hasText: 'Bash' });
  assert.equal(await tool.locator('.chat-fold-where').innerText(), 'Laptop');
  await tool.locator('.chat-fold-head').click();
  assert.equal(await tool.locator('.chat-runs-on').innerText(), `Runs on Laptop (${os})`);
  await capture(page, 'tool');

  // Laptop changes Studio to restricted while the chat is open.
  assert.equal((await laptop.call('PATCH', `/api/connections/${studio.id}`, { computerAccess: false })).status, 200);
  const blocked = page.locator('.chat-blocked');
  await blocked.waitFor();
  assert.equal(await blocked.locator('.chat-blocked-title').innerText(), "Laptop's own tools are off");
  assert.match(await blocked.locator('.chat-blocked-fix').innerText(), /^Full access between Laptop and Studio ended\./);
  await page.waitForFunction(() => !document.querySelector('.chat-convo-screen .chat-where')?.textContent.includes('Full access'));
  assert.deepEqual(await where.locator('.chat-where-item').allInnerTexts(), ['AI from Laptop', 'Working on Studio', 'Terminal off']);
  await capture(page, 'blocked');

  assert.deepEqual(errors, []);
  console.log('PASS: a personal shared chat names the AI and workspace computers and terminal access in its header, the approval and tool cards say "Runs on Laptop", and lowering trust shows the blocked card and updates the header in the open chat, at 390 px dark and 1280 px light.');
} finally {
  await browser?.close();
  for (const cleanup of cleanups.reverse()) await cleanup();
}
