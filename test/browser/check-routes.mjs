// Connection status (34) and Connection interrupted (35) on two real servers, at 390 px dark and 1280 px light. Ani hosts and
// Studio joins. Test connection checks every route from Ani's backend; Studio then stops, Ani shows it interrupted, Studio starts
// again and Retry now brings it back without pairing again. SCREENSHOT_DIR saves one picture of each screen in both modes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { startServer, pause, until, REPO } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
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
  await pause(120);
}
async function capture(page, name) {
  for (const m of MODES) {
    await setMode(page, m);
    if (m.width === 390) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${name}: no page overflow at 390 px`);
      assert.equal(await page.locator('.cc .rs-body').evaluate((n) => n.scrollWidth > n.clientWidth + 1), false, `${name}: no screen overflow at 390 px`);
    }
    if (dir) await page.screenshot({ path: path.join(dir, `${name}-${m.label}.png`) });
  }
  await setMode(page, MODES[0]);
}
const cc = (page) => page.locator('.cc');
const tap = (page, name) => cc(page).getByRole('button', { name, exact: true }).click();
const rowOf = (page, name) => page.locator('.cc-computer').filter({ has: page.locator('.cc-row-label', { hasText: new RegExp(`^${name}$`) }) });
const value = (scope, label) => scope.locator('.cc-row').filter({ has: scope.page().locator('.cc-row-label', { hasText: new RegExp(`^${label}$`) }) }).locator('.cc-row-value').innerText();
const routes = async (scope) => [await value(scope, 'Local network'), await value(scope, 'Quick Link'), await value(scope, 'Custom domain')];

try {
  const env = { POCKET_DEV_ROOM_PING_MS: '200', POCKET_DEV_ADDRESS_SETTLE_MS: '200' };
  const a = await startServer(t, { env, displayName: 'Ani' });
  let b = await startServer(t, { env, displayName: 'Studio' });
  const summary = async (s) => (await s.local('GET', '/api/connections')).data;
  const bId = (await summary(b)).deviceId;
  const { link } = (await a.local('POST', '/api/connections/invite', {})).data;
  assert.equal((await b.local('POST', '/api/connections/join', { invitation: link })).status, 200);
  const before = JSON.parse(fs.readFileSync(path.join(b.stateDir, 'room.json'), 'utf8')).room;

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const [name, cookieValue] = (await a.login()).cookie.split('='); await context.addCookies([{ name, value: cookieValue, url: a.base }]);
  await context.addInitScript(() => localStorage.setItem('pd-welcome-shown', '1'));
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(String(err)));
  const tests = [];
  page.on('request', (req) => { if (req.method() === 'POST' && req.url().endsWith(`/api/connections/${bId}/routes`)) tests.push(req.url()); });
  await page.goto(a.base);
  await page.locator('#settingsBtn').click();
  await page.locator('[data-category="computers"]').click();
  await page.getByRole('tab', { name: /^Connected \(/ }).click();
  await rowOf(page, 'Studio').click();
  await page.locator('.cc-hero').getByText('Connected member', { exact: true }).waitFor();
  const connection = page.locator('.cc-row').filter({ hasText: /^Connection/ });
  await until(async () => await connection.locator('.cc-row-value').innerText() === 'Local network');

  // 34: the current route, each route's state, the test and the line about preferring the local network.
  await connection.click();
  await cc(page).getByRole('heading', { name: 'Connected', exact: true }).waitFor();
  assert.match(await page.locator('.cc-lede').innerText(), /^Studio( · .+)?$/);
  assert.equal(await page.locator('.cc-current .cc-row-label').innerText(), 'Local network');
  await until(async () => (await routes(cc(page))).join() === 'Available,Not enabled,Not enabled');
  assert.equal(await cc(page).getByText('Pocket Dev automatically prefers a working local connection.', { exact: true }).count(), 1);
  assert.doesNotMatch(await cc(page).innerText(), /sandbox|127\.0\.0\.1|secret/i, 'no addresses or jargon on the screen');
  await capture(page, '34-connection');
  const asked = tests.length;
  await tap(page, 'Test connection');
  await until(() => tests.length === asked + 1);
  await until(async () => (await routes(cc(page))).join() === 'Available,Not enabled,Not enabled');
  const state = await a.status();
  assert.deepEqual([state.network.internet.kind, state.network.tunnel.status], ['off', 'off'], 'the test turns no route on');
  console.log('PASS 34 connection status and Test connection from the backend');

  // 35: Studio stops. Test connection finds every route down and the screen says so.
  b.proc.kill('SIGTERM'); await once(b.proc, 'exit');
  await tap(page, 'Test connection');
  await cc(page).getByRole('heading', { name: 'Connection interrupted', exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.cc-lede').innerText(), 'Trying to reconnect to Studio.');
  await until(async () => (await routes(cc(page))).join() === 'Unavailable,Not enabled,Not enabled');
  assert.equal(await cc(page).getByRole('button', { name: 'Retry now', exact: true }).count(), 1);
  await capture(page, '35-interrupted');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const card = page.locator('section.cc-interrupted');
  await card.waitFor();
  assert.match(await card.innerText(), /Connection interrupted\s+Trying to reconnect to Studio\./);
  assert.equal(await connection.locator('.cc-row-value').innerText(), 'Interrupted');
  await capture(page, '35-details');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await until(async () => await rowOf(page, 'Studio').locator('small').innerText().then((t) => t.endsWith('Connection interrupted')));
  await capture(page, '35-list-row');

  // Retry now while it is still off says so; once Studio is back, Retry now reconnects with the same pairing.
  await rowOf(page, 'Studio').click();
  await connection.click();
  await cc(page).getByRole('heading', { name: 'Connection interrupted', exact: true }).waitFor();
  await tap(page, 'Retry now');
  await cc(page).getByText('Studio is still not reachable. Pocket Dev keeps trying.', { exact: true }).waitFor();
  b = await startServer(t, { reuse: b, env, displayName: 'Studio' });
  await tap(page, 'Retry now');
  await cc(page).getByRole('heading', { name: 'Connected', exact: true }).waitFor({ timeout: 15000 });
  await cc(page).getByText('Reconnected to Studio.', { exact: true }).waitFor();
  await until(async () => (await routes(cc(page))).join() === 'Available,Not enabled,Not enabled');
  await capture(page, '34-reconnected');
  const after = JSON.parse(fs.readFileSync(path.join(b.stateDir, 'room.json'), 'utf8')).room;
  assert.deepEqual([after.id, after.memberSecret], [before.id, before.memberSecret], 'no pairing again');
  console.log('PASS 35 interrupted on the screen, details and row; Retry now while off and after Studio is back');

  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const cleanup of cleanups.reverse()) await cleanup();
}
