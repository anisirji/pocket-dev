// Two trust levels on three real servers, at 390 px dark and 1280 px light. Ani hosts. Studio answers "mine" on both
// sides; Sam says mine while Ani keeps it restricted. Covers screens 24 to 31 and the terminal switch.
// SCREENSHOT_DIR saves one picture of each screen in both modes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, pause, until, REPO } from '../helpers/server.mjs';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
const fake = fileURLToPath(new URL('../helpers/fake-claude.mjs', import.meta.url));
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
// The main page opens on Nearby; the computer lists are on the Connected tab, which stays chosen while the page lives.
const connectedTab = async (page) => { const tab = page.getByRole('tab', { name: /^Connected \(/ }); if (await tab.getAttribute('aria-selected') !== 'true') await tab.click(); };
async function openPage(base, cookie) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const [name, value] = cookie.split('='); await context.addCookies([{ name, value, url: base }]);
  await context.addInitScript(() => localStorage.setItem('pd-welcome-shown', '1'));
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto(base);
  await page.locator('#settingsBtn').click();
  await page.locator('[data-category="computers"]').click();
  await connectedTab(page);
  await page.locator('.cc-computer').first().waitFor();
  return page;
}
const cc = (page) => page.locator('.cc');
const tap = (page, name) => cc(page).getByRole('button', { name, exact: true }).click();
const rowOf = (page, name) => page.locator('.cc-computer').filter({ has: page.locator('.cc-row-label', { hasText: new RegExp(`^${name}$`) }) });
const card = (page, name) => page.locator('section.cc-ask').filter({ has: page.locator('.cc-ask-title', { hasText: name }) });
const dialog = (page) => page.locator('dialog.cc-confirm');
const sub = (page, name) => rowOf(page, name).locator('small').innerText();

try {
  const env = { POCKET_DEV_CLAUDE: fake, POCKET_DEV_ROOM_PING_MS: '200' };
  const a = await startServer(t, { env, displayName: 'Ani' }), b = await startServer(t, { env, displayName: 'Studio' }), c = await startServer(t, { env, displayName: 'Sam' });
  const summary = async (s) => (await s.local('GET', '/api/connections')).data;
  const [aId, bId, cId] = await Promise.all([a, b, c].map(async (s) => (await summary(s)).deviceId));
  const on = async (s, id) => (await summary(s)).computers.find((m) => m.deviceId === id);
  const join = async (joiner) => {
    const { link } = (await a.local('POST', '/api/connections/invite', {})).data;
    assert.equal((await joiner.local('POST', '/api/connections/join', { invitation: link })).status, 200);
  };
  await join(b);
  const [aLogin, bLogin, cLogin] = await Promise.all([a.login(), b.login(), c.login()]);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const ani = await openPage(a.base, aLogin.cookie), studio = await openPage(b.base, bLogin.cookie);
  const filesOnStudio = async () => (await a.request('GET', `/m/${bId}/api/files/places`, { cookie: aLogin.cookie })).status;

  // 24 on both computers.
  for (const [page, other] of [[ani, 'Studio'], [studio, 'Ani']]) {
    await card(page, 'Is this your computer?').waitFor();
    assert.match(await page.locator('.cc-ask-who').innerText(), new RegExp(`^${other} · .+ · just joined$`));
    assert.deepEqual(await card(page, 'Is this your computer?').getByRole('button').allInnerTexts(), ['Yes, it’s mine', 'Someone else’s']);
  }
  await capture(ani, '24-question-host'); await capture(studio, '24-question-joiner');

  // 25: one yes, and nothing opens yet.
  await tap(ani, 'Yes, it’s mine');
  await ani.getByText('Waiting for approval', { exact: true }).waitFor();
  assert.deepEqual(await cc(ani).locator('.cc-row-value').allInnerTexts(), ['Approved', 'Waiting']);
  assert.equal(await cc(ani).getByRole('button', { name: 'Continue with restricted access', exact: true }).count(), 1);
  assert.equal(await filesOnStudio(), 403, 'one yes opens nothing');
  await capture(ani, '25-waiting');

  // 26 on the other computer, then 27 on both: the waiting screen follows the answer.
  const trust = card(studio, 'Trust this computer?');
  await trust.waitFor();
  assert.equal(await trust.locator('p').innerText(), 'Ani has marked this as a personal computer. Both computers will have access to each other’s supported AI tools, terminals, files and computer controls.');
  assert.deepEqual(await trust.getByRole('button').allInnerTexts(), ['Yes, it’s mine', 'Keep restricted']);
  await capture(studio, '26-trust-this-computer');
  await tap(studio, 'Yes, it’s mine');
  await studio.getByText('Full trusted access enabled.', { exact: true }).waitFor();
  assert.equal(await studio.locator('.cc-hero p').first().innerText(), 'You’re connected');
  assert.equal(await studio.locator('.cc-badge').innerText(), 'My computer');
  await capture(studio, '27-connected-mine');
  await ani.getByText('Full trusted access enabled.', { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await filesOnStudio(), 200, 'both yes opens it');
  await tap(ani, 'Done'); await tap(studio, 'Done');
  assert.equal(await sub(ani, 'Studio'), `${(await on(a, bId)).device.osLabel} · Full access`);
  console.log('PASS mine/mine: 24 on both, 25, 26, 27 on both, and access only after both answers');

  // 29, change to restricted (32), and the request sent again.
  await rowOf(ani, 'Studio').click();
  await ani.locator('.cc-hero').getByText('My computer', { exact: true }).waitFor();
  assert.deepEqual(await ani.locator('.cc-group').first().locator('.cc-row-label').allInnerTexts(), ['Shared AI', 'Terminal', 'Files & workspace', 'Computer access']);
  assert.doesNotMatch(await cc(ani).innerText(), /Native AI tools|sandbox/i);
  await capture(ani, '29-my-computer');
  await tap(ani, 'Change to restricted access');
  await dialog(ani).getByRole('button', { name: 'Change', exact: true }).click();
  await ani.locator('.cc-hero').getByText('Connected member', { exact: true }).waitFor();
  assert.equal(await filesOnStudio(), 403, 'restricted at once');
  await until(async () => (await on(b, aId)).trust === 'waiting');
  await until(async () => await sub(studio, 'Ani') === `${(await on(b, aId)).device.osLabel} · Waiting for approval`, 15000);
  await rowOf(studio, 'Ani').click();
  await studio.getByText('Waiting for Ani to approve. Until then both computers keep restricted access.', { exact: true }).waitFor();
  await capture(studio, '30-waiting-details');
  await tap(studio, 'Ask again');
  await dialog(studio).getByRole('button', { name: 'Mark as mine', exact: true }).click();
  await studio.getByText('Waiting for approval', { exact: true }).waitFor();
  await card(ani, 'Trust this computer?').waitFor({ timeout: 15000 });
  await tap(ani, 'Yes, it’s mine');
  await ani.getByText('Full trusted access enabled.', { exact: true }).waitFor();
  await studio.getByText('Full trusted access enabled.', { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await filesOnStudio(), 200);
  await tap(ani, 'Done'); await tap(studio, 'Done');
  console.log('PASS 29, change to restricted, ask again shows 26 on the other computer, mine again');

  // Sam: mine on Sam's side, restricted on Ani's. 28 on Ani, 25 then restricted on Sam.
  await join(c);
  const sam = await openPage(c.base, cLogin.cookie);
  await card(ani, 'Is this your computer?').waitFor();
  await card(sam, 'Is this your computer?').waitFor();
  await tap(ani, 'Someone else’s');
  await ani.locator('.cc-hero').getByText('Connected member', { exact: true }).waitFor();
  assert.equal(await ani.locator('.cc-hero-note').innerText(), 'Choose which AI resources you want to share.');
  assert.deepEqual(await cc(ani).locator('.cc-actions button').allInnerTexts(), ['Manage sharing', 'Not now']);
  await capture(ani, '28-connected-member');
  await tap(sam, 'Yes, it’s mine');
  await sam.getByText('Waiting for approval', { exact: true }).waitFor();
  // Screen 28 follows Sam's answer and turns into the question.
  await card(ani, 'Trust this computer?').waitFor({ timeout: 15000 });
  await tap(ani, 'Keep restricted');
  await until(async () => (await on(a, cId)).trust === 'external');
  await cc(ani).getByRole('button', { name: 'Manage sharing', exact: true }).waitFor();
  await tap(sam, 'Continue with restricted access');
  await until(async () => await sub(sam, 'Ani') === `${(await on(c, aId)).device.osLabel} · Waiting for approval`, 15000);
  assert.equal((await c.request('GET', `/m/${aId}/api/files/places`, { cookie: cLogin.cookie })).status, 403, 'Sam\'s yes alone opens nothing');
  await capture(sam, '25-restricted-list');
  console.log('PASS mine/restricted: 24 on both, 28, 25, Keep restricted and Continue with restricted access');

  // 30 and 31: the terminal switch is owned by the computer whose workspace is used.
  await tap(ani, 'Manage sharing');
  const terminal = cc(ani).getByRole('switch', { name: 'Allow Sam’s shared AI to run commands on this computer', exact: true });
  assert.equal(await terminal.isChecked(), false, 'off by default');
  assert.match(await ani.locator('.cc-row').filter({ hasText: 'AI terminal access' }).innerText(), /Allow Sam’s shared AI to run commands on your computer\./);
  await cc(ani).getByRole('button', { name: 'About AI terminal access', exact: true }).click();
  await capture(ani, '30-member-terminal-switch');
  await terminal.click();
  await dialog(ani).getByRole('heading', { name: 'Allow AI terminal access?' }).waitFor();
  assert.equal(await dialog(ani).locator('p').innerText(), 'Shared AI from Sam will be able to request commands on this computer, including installing packages, running applications and modifying files. Commands use your local user permissions and may access files outside the selected project.');
  await capture(ani, '31-terminal-confirm');
  await dialog(ani).getByRole('button', { name: 'Cancel', exact: true }).click();
  await until(async () => !(await terminal.isChecked()));
  assert.equal((await on(a, cId)).terminal, false, 'Cancel leaves it off');
  await terminal.click();
  await dialog(ani).getByRole('button', { name: 'Allow with approval', exact: true }).click();
  await until(async () => (await on(a, cId)).terminal === true);
  await until(async () => await terminal.isChecked());
  await capture(ani, '30-terminal-on');
  await terminal.click();
  await until(async () => (await on(a, cId)).terminal === false);
  assert.equal(await dialog(ani).count(), 0, 'turning it off needs no confirmation');
  console.log('PASS 30 terminal switch, 31 confirmation, cancel, allow with approval and off');

  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const cleanup of cleanups.reverse()) await cleanup();
}
