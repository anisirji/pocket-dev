// Every Connected Computers screen on three real servers, at 390 px dark and 1280 px light, inside Settings and on Admin.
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
// The light theme is the one Workspace applies to the pages it embeds: data-theme plus its tokens on the root element.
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
async function openPage(base, cookie) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const [name, value] = cookie.split('='); await context.addCookies([{ name, value, url: base }]);
  await context.addInitScript(() => localStorage.setItem('pd-welcome-shown', '1'));
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto(base);
  return page;
}
async function openComputers(page) {
  await page.locator('#settingsBtn').click();
  await page.locator('[data-category="computers"]').click();
  await connectedTab(page);
  await page.locator('.cc-computer').first().waitFor();
}
const cc = (page) => page.locator('.cc');
// The main page opens on Nearby; the computer lists are on the Connected tab, which stays chosen while the page lives.
const connectedTab = async (page) => { const tab = page.getByRole('tab', { name: /^Connected \(/ }); if (await tab.getAttribute('aria-selected') !== 'true') await tab.click(); };
const tap = (page, name) => cc(page).getByRole('button', { name, exact: true }).click();
const rowOf = (page, name) => page.locator('.cc-computer').filter({ has: page.locator('.cc-row-label', { hasText: new RegExp(`^${name}$`) }) });
const dialog = (page) => page.locator('dialog.cc-confirm');
const backTo = async (page, name) => { await page.getByRole('button', { name: 'Back', exact: true }).click(); await until(async () => (await page.locator('.st-head h2, .cc .rs-head h2').first().innerText()) === name); };

try {
  const env = { POCKET_DEV_CLAUDE: fake, POCKET_DEV_ROOM_PING_MS: '200' };
  const a = await startServer(t, { env, displayName: 'Ani' }), b = await startServer(t, { env, displayName: 'Studio' }), c = await startServer(t, { env, displayName: 'Sam' });
  const summary = async (s) => (await s.local('GET', '/api/connections')).data;
  const [aId, bId, cId] = await Promise.all([a, b, c].map(async (s) => (await summary(s)).deviceId));
  for (const joiner of [b, c]) {
    const { link } = (await a.local('POST', '/api/connections/invite', {})).data;
    assert.equal((await joiner.local('POST', '/api/connections/join', { invitation: link })).status, 200);
  }
  // Studio is the owner's own computer, answered on both sides. Sam is someone else's and shares Claude with Ani.
  assert.equal((await a.local('PATCH', `/api/connections/${bId}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  assert.equal((await b.local('PATCH', `/api/connections/${aId}`, { computerAccess: true, confirmOwnership: true })).status, 200);
  assert.equal((await c.local('PATCH', `/api/connections/${aId}/ai/claude`, { enabled: true })).status, 200);
  const on = async (s, id) => (await summary(s)).computers.find((m) => m.deviceId === id);
  const os = (await on(a, aId)).device.osLabel;
  await until(async () => (await on(a, bId)).canOpen && (await on(a, cId)).receiving.includes('claude'), 15000);
  const [aLogin, bLogin, cLogin] = await Promise.all([a.login(), b.login(), c.login()]);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await openPage(a.base, aLogin.cookie), sam = await openPage(c.base, cLogin.cookie);
  await openComputers(page); await openComputers(sam);

  await until(async () => await page.locator('.cc-computer').count() === 3);
  const groups = page.locator('.cc-group');
  assert.deepEqual(await page.locator('.cc-section').allInnerTexts(), ['MY COMPUTERS', 'OTHER COMPUTERS']);
  assert.deepEqual(await groups.nth(0).locator('.cc-row-label').allInnerTexts(), ['Ani', 'Studio'], 'this computer first, then my computers');
  assert.deepEqual(await groups.nth(1).locator('.cc-row-label').allInnerTexts(), ['Sam']);
  assert.equal(await rowOf(page, 'Ani').locator('small').innerText(), `${os} · This computer`);
  assert.equal(await rowOf(page, 'Studio').locator('small').innerText(), `${os} · Full access`);
  assert.equal(await rowOf(page, 'Sam').locator('small').innerText(), `${os} · Claude shared`);
  assert.equal(await rowOf(page, 'Studio').locator('.cc-dot.cc-on').count(), 1, 'online dot');
  assert.equal(await cc(page).locator('.cc-context').innerText(), 'You host this network');
  assert.equal(await page.locator('.cc-ask-title').innerText(), 'Is this your computer?');
  assert.match(await page.locator('.cc-ask-who').innerText(), new RegExp(`^Sam · ${os} · just joined$`));
  assert.equal(await page.locator('.cc .st-primary').count(), 1, 'the accent marks only the primary action');
  assert.doesNotMatch(await cc(page).innerText(), /\broom\b/i, 'the screen says network, never room');
  await capture(page, '02-ownership-question');
  await sam.locator('.cc-ask-title').filter({ hasText: 'Is this your computer?' }).waitFor();
  assert.match(await sam.locator('.cc-ask-who').innerText(), /^Ani · .* · just joined$/, 'the joiner is asked too');
  assert.equal(await rowOf(sam, 'Ani').locator('small').innerText(), `${os} · Claude shared`);
  await capture(sam, '03-joiner-asked');
  await tap(page, 'Someone else’s');
  await page.locator('.cc-hero').getByText('Connected member', { exact: true }).waitFor();
  assert.equal((await on(a, cId)).computerAccess, false);
  await tap(page, 'Not now');
  await tap(sam, 'Someone else’s'); await tap(sam, 'Not now');
  assert.equal(await page.locator('.cc-ask').count(), 0);
  assert.equal(await sam.locator('.cc-ask').count(), 0);
  await capture(page, '01-main');
  console.log('PASS main page sections, rows, ownership question on both computers and answer');

  await rowOf(page, 'Studio').click();
  await page.locator('.cc-hero').getByText('My computer', { exact: true }).waitFor();
  assert.equal(await page.locator('.cc-hero p').innerText(), `${os} · Online`);
  assert.deepEqual(await page.locator('.cc-group').first().locator('.cc-row-label').allInnerTexts(), ['Shared AI', 'Terminal', 'Files & workspace', 'Computer access']);
  assert.equal(await page.locator('.cc-row').filter({ hasText: /^Terminal/ }).locator('.cc-row-value').innerText(), 'Included');
  assert.equal(await cc(page).getByRole('button', { name: 'Open computer', exact: true }).count(), 1);
  assert.match(await page.locator('.cc-row').filter({ hasText: 'Connection' }).innerText(), /Wi-Fi/);
  const about = cc(page).getByRole('button', { name: 'About Full access', exact: true });
  assert.equal(await about.getAttribute('aria-expanded'), 'false');
  await about.focus(); await page.keyboard.press('Enter');
  await until(async () => await about.getAttribute('aria-expanded') === 'true').catch(() => assert.fail('the info button opens by keyboard'));
  assert.equal(await page.locator(`#${await about.getAttribute('aria-controls')}`).isVisible(), true);
  await capture(page, '04-my-computer');
  await about.click(); assert.equal(await about.getAttribute('aria-expanded'), 'false', 'and closes by tap');
  await tap(page, 'Change to restricted access');
  await dialog(page).getByRole('heading', { name: 'Change to restricted access?' }).waitFor();
  assert.match(await dialog(page).innerText(), /Both computers lose full access to each other\. Studio’s shared AI can no longer run commands here unless AI terminal access is on\./);
  await capture(page, '05-restricted-access-confirm');
  await dialog(page).getByRole('button', { name: 'Change', exact: true }).click();
  await until(async () => !(await on(a, bId)).computerAccess);
  await tap(page, 'Mark as my computer');
  await dialog(page).getByRole('button', { name: 'Mark as mine', exact: true }).click();
  await until(async () => (await on(a, bId)).computerAccess);
  await page.getByText('Full trusted access enabled.', { exact: true }).waitFor();
  await tap(page, 'Done');
  await rowOf(page, 'Studio').click();
  await cc(page).getByRole('button', { name: 'Change to restricted access', exact: true }).waitFor();
  console.log('PASS my computer details, info button by keyboard and tap, restricted access and mark as mine');

  await backTo(page, 'Connected Computers');
  await rowOf(page, 'Sam').click();
  await page.locator('.cc-hero').getByText('Connected member', { exact: true }).waitFor();
  const share = cc(page).getByRole('switch', { name: 'Share Claude with Sam', exact: true });
  assert.equal(await share.isChecked(), false);
  await share.check();
  await until(async () => (await on(a, cId)).sharing.includes('claude'));
  await until(async () => (await on(c, aId)).receiving.includes('claude'));
  assert.equal(await cc(page).getByRole('button', { name: 'About Sharing Claude', exact: true }).count(), 1);
  assert.equal(await cc(page).getByRole('button', { name: 'About Shared with you', exact: true }).count(), 1);
  assert.match(await page.locator('.cc-row').filter({ hasText: /^Claude/ }).last().innerText(), /Available/);
  assert.equal(await cc(page).getByRole('button', { name: 'Mark as my computer', exact: true }).count(), 1);
  await cc(page).getByRole('button', { name: 'About Connection', exact: true }).click();
  await capture(page, '06-other-member');
  await page.locator('.cc-hero').evaluate((node) => { node.dataset.rendered = 'once'; });
  await share.focus();
  await pause(11000);
  assert.equal(await page.locator('.cc-hero[data-rendered=once]').count(), 1, 'the 10 s refresh leaves an unchanged screen alone');
  assert.equal(await share.evaluate((node) => node === document.activeElement), true, 'focus stays on the switch');
  await share.uncheck();
  await until(async () => !(await on(a, cId)).sharing.includes('claude'));
  await until(async () => await page.locator('.cc-hero[data-rendered=once]').count() === 0);
  assert.equal(await share.evaluate((node) => node === document.activeElement), true, 'a redraw keeps focus on the switch');
  await tap(page, 'Disconnect');
  await dialog(page).getByRole('heading', { name: 'Disconnect Sam?' }).waitFor();
  assert.match(await dialog(page).innerText(), /Shared AI access and active shared operations will be revoked\./);
  await capture(page, '07-disconnect-confirm');
  await dialog(page).getByRole('button', { name: 'Disconnect', exact: true }).click();
  await cc(page).getByRole('button', { name: 'Reconnect', exact: true }).waitFor();
  assert.equal(await page.locator('.cc-hero p').innerText(), `${os} · Disconnected`);
  await capture(page, '08-disconnected');
  await backTo(page, 'Connected Computers');
  assert.equal(await rowOf(page, 'Sam').locator('small').innerText(), `${os} · Disconnected`);
  await rowOf(page, 'Sam').click(); await tap(page, 'Reconnect');
  await page.locator('.cc-hero').getByText('Connected member', { exact: true }).waitFor();
  assert.equal((await on(a, cId)).disconnected, false);
  await tap(page, 'Use');
  await page.locator('.chat-new-wrap').waitFor({ state: 'visible' });
  await until(async () => /^Claude · /.test(await page.locator('.chat-seg-btn.on').innerText()));
  await page.evaluate(() => window.pocketDev.overlays.closeAll());
  console.log('PASS other member details, sharing switch, shared with you, unchanged refresh, disconnect, reconnect and Use');

  await openComputers(page);
  await rowOf(page, 'Ani').click();
  const hostname = (await on(a, aId)).device.hostname;
  assert.equal(await page.locator('.cc-hero p').innerText(), `${os} · ${hostname}`);
  assert.equal(await page.locator('.cc-row').filter({ hasText: /^Claude/ }).locator('.cc-row-value').innerText(), 'Not shared');
  assert.equal(await cc(page).getByRole('button', { name: 'Manage AI Tools', exact: true }).count(), 1);
  await capture(page, '09-this-computer');
  await tap(page, 'Change name');
  const nameField = cc(page).getByRole('textbox', { name: 'Display name' });
  await until(async () => await nameField.inputValue() === 'Ani');
  await nameField.fill('Aniket');
  await capture(page, '10-change-name');
  await tap(page, 'Save');
  await page.locator('.cc-hero h3').filter({ hasText: /^Aniket$/ }).waitFor();
  assert.equal((await a.request('GET', '/api/profile', { cookie: aLogin.cookie })).data.name, 'Aniket');
  await until(async () => (await on(c, aId)).name === 'Aniket', 5000);
  await backTo(page, 'Connected Computers');
  await tap(page, 'More');
  assert.deepEqual(await cc(page).locator('.cc-row-label').allInnerTexts(), ['Change display name', 'Manage network', 'Leave network', 'Help & Permissions']);
  await capture(page, '11-more');
  await cc(page).getByRole('button', { name: 'Help & Permissions' }).click();
  assert.deepEqual(await page.locator('.cc-help h3').allInnerTexts(), ['My computer', 'Someone else’s', 'AI terminal access', 'AI sharing', 'What goes over the network', 'Names are labels']);
  assert.doesNotMatch(await cc(page).innerText(), /sandbox/i);
  await capture(page, '12-help');
  await backTo(page, 'More');
  await cc(page).getByRole('button', { name: /^Manage network/ }).click();
  assert.equal(await page.locator('.cc-lede').innerText(), 'You are hosting · 3 computers');
  await capture(page, '13-manage-network');
  await tap(page, 'End network for everyone');
  await dialog(page).getByRole('heading', { name: 'End this network?' }).waitFor();
  await capture(page, '15-end-network-confirm');
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await summary(a)).room.memberCount, 3, 'Cancel keeps the network');
  await sam.locator('.cc').getByRole('button', { name: 'More', exact: true }).click();
  await sam.locator('.cc').getByRole('button', { name: 'Leave network' }).click();
  await dialog(sam).getByRole('heading', { name: 'Leave this network?' }).waitFor();
  await capture(sam, '16-leave-network-confirm');
  await dialog(sam).getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.notEqual((await summary(c)).room, null);
  await tap(page, 'Transfer hosting');
  assert.deepEqual(await page.locator('.cc-radios .cc-row-label').allInnerTexts(), ['Studio', 'Sam']);
  await capture(page, '14-transfer-hosting');
  await backTo(page, 'Manage network'); await backTo(page, 'More'); await backTo(page, 'Connected Computers');
  console.log('PASS this computer, change name with sync, More, Help, Manage network, end and leave confirmations, transfer list');

  await tap(page, 'Invite a computer');
  await page.locator('.cc-choice').first().waitFor();
  await capture(page, '17-invite');
  await backTo(page, 'Connected Computers');
  await b.request('PUT', '/api/profile', { cookie: bLogin.cookie, body: { name: 'Aniket' } });
  await until(async () => (await on(a, bId)).name === 'Aniket', 5000);
  await page.evaluate(() => window.pocketDev.overlays.closeAll()); await page.reload();
  await page.evaluate(() => window.pocketDev.overlays.closeAll()); await page.locator('#macStatus .ms-label').click();
  await until(async () => (await page.locator('.mc-row b').allInnerTexts()).filter((text) => text.startsWith('Aniket · ')).length === 2);
  await page.keyboard.press('Escape');
  await b.request('PUT', '/api/profile', { cookie: bLogin.cookie, body: { name: 'Studio' } });
  await until(async () => (await on(a, bId)).name === 'Studio', 5000);
  console.log('PASS invite screen and same-named computers in the machine switcher');

  await page.evaluate(() => window.pocketDev.overlays.closeAll());
  await openComputers(page);
  await tap(page, 'More'); await cc(page).getByRole('button', { name: /^Manage network/ }).click(); await tap(page, 'Transfer hosting');
  await page.locator('.cc-radios label').filter({ hasText: 'Studio' }).click();
  await tap(page, 'Transfer and leave');
  await dialog(page).getByRole('button', { name: 'Transfer and leave', exact: true }).click();
  await page.getByText('You left the network.', { exact: true }).waitFor();
  assert.equal(await cc(page).locator('.cc-context').innerText(), 'Not in a network');
  assert.equal((await summary(a)).room, null);
  await until(async () => (await summary(b)).room?.isHost && (await summary(b)).room.memberCount === 2, 20000).catch(async (err) => { console.log(JSON.stringify((await summary(b)).room), JSON.stringify((await summary(c)).room)); throw err; });
  await tap(page, 'Join using an invite');
  await cc(page).getByRole('button', { name: 'Choose QR photo', exact: true }).waitFor();
  await capture(page, '18-join');
  const studio = await openPage(b.base, bLogin.cookie); await openComputers(studio);
  await studio.locator('.cc').getByRole('button', { name: 'More', exact: true }).click();
  await studio.locator('.cc').getByRole('button', { name: /^Manage network/ }).click();
  await studio.getByText('You are hosting · 2 computers', { exact: true }).waitFor();
  await tap(studio, 'End network for everyone');
  await dialog(studio).getByRole('button', { name: 'End network', exact: true }).click();
  await studio.getByText('The network has ended.', { exact: true }).waitFor();
  assert.equal(await studio.locator('.cc-computer').count(), 1);
  await until(async () => (await summary(c)).room === null, 10000);
  console.log('PASS transfer and leave, join screen, end network for everyone');

  await b.local('POST', '/api/permissions/setup', { status: 'skipped' });
  const admin = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  admin.on('pageerror', (err) => errors.push(String(err)));
  await admin.goto(`${b.admin}#devices`);
  const opener = admin.getByRole('button', { name: 'Connect or manage computers' });
  await opener.click();
  await connectedTab(admin);
  await admin.locator('.cc-computer').first().waitFor();
  await tap(admin, 'More'); await cc(admin).getByRole('button', { name: 'Change display name' }).click();
  const adminName = cc(admin).getByRole('textbox', { name: 'Display name' });
  await until(async () => await adminName.inputValue() === 'Studio');
  await adminName.fill('Studio desk'); await tap(admin, 'Save');
  await admin.getByText('Name saved.', { exact: true }).waitFor();
  assert.equal(await cc(admin).locator('.rs-head h2').innerText(), 'More', 'saving returns to More');
  assert.equal((await b.request('GET', '/api/profile', { cookie: bLogin.cookie })).data.name, 'Studio desk');
  await capture(admin, '19-admin-more');
  for (let i = 0; i < 12; i++) await admin.keyboard.press('Tab');
  assert.equal(await admin.evaluate(() => document.querySelector('.cc').contains(document.activeElement)), true, 'focus stays inside the screen');
  await admin.keyboard.press('Escape');
  await cc(admin).locator('.cc-computer').first().waitFor();
  await admin.locator('.cc-computer').first().click();
  await tap(admin, 'Change name'); await admin.keyboard.press('Escape'); await admin.keyboard.press('Escape');
  await cc(admin).locator('.cc-computer').first().waitFor();
  await admin.keyboard.press('Escape');
  await admin.locator('.cc').waitFor({ state: 'detached' });
  assert.equal(await opener.evaluate((node) => node === document.activeElement), true, 'focus returns to the opener');
  console.log('PASS Admin standalone back stack, change name, focus trap, Escape and focus return');

  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const cleanup of cleanups.reverse()) await cleanup();
}
