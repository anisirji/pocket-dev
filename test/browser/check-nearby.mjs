// Nearby discovery end to end on real servers that find each other through a test relay: the Nearby tab (01), the
// Discoverable switch and its info, Connect (03), the request on the other computer (04, on Admin), the code on both
// (05), waiting and connecting (23), the ownership question after the join, the empty state (36) and already
// connected (39). Every screen at 390 px dark and 1280 px light in SCREENSHOT_DIR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, pause, until, REPO } from '../helpers/server.mjs';
import { startRelay } from '../helpers/nearby-bus.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
const dir = process.env.SCREENSHOT_DIR;
if (dir) fs.mkdirSync(dir, { recursive: true });
const lightTokens = /:root\[data-theme=light\]\s*{([^}]*)}/.exec(fs.readFileSync(path.join(REPO, 'public/workspace.css'), 'utf8'))[1]
  .split(';').map((part) => part.split(':').map((s) => s.trim())).filter(([key, value]) => key && value);
const MODES = [{ label: '390-dark', width: 390, height: 844, theme: 'dark' }, { label: '1280-light', width: 1280, height: 860, theme: 'light' }];
const errors = [], shots = [];
let browser;

async function setMode(page, m) {
  await page.setViewportSize({ width: m.width, height: m.height });
  await page.emulateMedia({ colorScheme: m.theme });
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
    if (dir) { const file = path.join(dir, `${name}-${m.label}.png`); await page.screenshot({ path: file }); shots.push(file); }
  }
  await setMode(page, MODES[0]);
}
async function newPage() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => { try { localStorage.setItem('pd-welcome-shown', '1'); } catch {} });
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(String(err)));
  return page;
}
async function phone(s) {
  const page = await newPage();
  const [name, value] = (await s.login()).cookie.split('=');
  await page.context().addCookies([{ name, value, url: s.base }]);
  await page.goto(s.base);
  await page.locator('#settingsBtn').click();
  await page.locator('[data-category="computers"]').click();
  await page.getByRole('tab', { name: 'Nearby' }).waitFor();
  return page;
}
async function adminPage(s) {
  await s.local('POST', '/api/permissions/setup', { status: 'skipped' });
  const page = await newPage();
  await page.goto(`${s.admin}#devices`);
  await page.getByRole('button', { name: 'Connect or manage computers' }).click();
  await page.getByRole('tab', { name: 'Nearby' }).waitFor();
  return page;
}
const cc = (page) => page.locator('.cc');
const tap = (page, name) => cc(page).getByRole('button', { name, exact: true }).click();
const heading = (page, text) => cc(page).locator('.cc-title').filter({ hasText: new RegExp(`^${text}`) }).first().waitFor({ timeout: 15000 });
const available = (page) => cc(page).locator('.cc-row').filter({ has: page.getByRole('button', { name: /^Connect to / }) });
const nearbyOf = async (s) => (await s.local('GET', '/api/nearby')).data;
async function device(name, env) {
  const s = await startServer(t, { displayName: name, env: { POCKET_DEV_ROOM_PING_MS: '200', ...env } });
  s.id = (await s.local('GET', '/api/connections')).data.deviceId;
  return s;
}
async function linkJoin(host, joiner) {
  const invite = await host.local('POST', '/api/connections/invite', { route: 'wifi' });
  assert.equal((await joiner.local('POST', '/api/connections/join', { invitation: invite.data.link })).status, 200);
}

try {
  const relay = await startRelay(t);
  const env = { POCKET_DEV_NEARBY_RELAY: relay.address };
  const [ani, studio, lab, desk, lonely] = await Promise.all([device('Ani’s MacBook', env), device('Studio PC', env), device('Lab box', env), device('Desk', env), device('Lonely', {})]);
  browser = await chromium.launch();

  // 01: the Nearby tab lists the other computers, with Invite and Join below and the Discoverable switch.
  const page = await phone(ani);
  await until(async () => await available(page).count() === 3, 20000);
  assert.deepEqual(await available(page).locator('.cc-row-label').allInnerTexts(), ['Desk', 'Lab box', 'Studio PC']);
  assert.equal(await page.getByRole('tab', { name: 'Nearby' }).getAttribute('aria-selected'), 'true', 'Nearby is the default tab');
  assert.equal(await page.getByRole('tab', { name: 'Connected (0)' }).count(), 1);
  await cc(page).getByRole('button', { name: 'Invite a computer', exact: true }).waitFor();
  await cc(page).getByRole('button', { name: 'Join using an invite', exact: true }).waitFor();
  const discoverable = cc(page).getByRole('switch', { name: 'Discoverable on local network' });
  assert.equal(await discoverable.isChecked(), true);
  await capture(page, '01-nearby');
  await cc(page).getByRole('button', { name: 'About Discoverable on local network' }).click();
  assert.match(await cc(page).locator('#cc-info-discoverable-on-local-network').innerText(), /name, what kind of computer it is .* grants nothing/);
  await capture(page, '01-discoverable-info');
  console.log('PASS 01 Nearby tab, Discoverable switch and info');

  // Off: the others stop seeing this computer at once (a goodbye), and it can still look. On again: it is back.
  await discoverable.click();
  await until(async () => (await ani.local('GET', '/api/nearby')).data.discoverable === false);
  await until(async () => !(await nearbyOf(studio)).devices.some((d) => d.deviceId === ani.id), 15000);
  assert.equal(JSON.parse(fs.readFileSync(ani.config, 'utf8')).discoverable, false, 'the choice is saved');
  assert.equal(await available(page).count(), 3, 'a hidden computer still sees the others');
  await capture(page, '01-discoverable-off');
  await discoverable.click();
  await until(async () => (await nearbyOf(studio)).devices.some((d) => d.deviceId === ani.id), 15000);
  console.log('PASS Discoverable off hides this computer from the others, on shows it again');

  // 03, then the request on Studio's Admin page (04), the code on both (05), and the join.
  const studioAdmin = await adminPage(studio);
  await available(page).filter({ hasText: 'Studio PC' }).getByRole('button', { name: 'Connect to Studio PC' }).click();
  await cc(page).locator('.cc-hero h3', { hasText: 'Studio PC' }).waitFor();
  assert.match(await cc(page).locator('.cc-hero').innerText(), /CONNECT|Connect/);
  assert.match(await cc(page).locator('.cc-hero').innerText(), /macOS · Nearby[\s\S]*Connect to this computer\?/);
  await capture(page, '03-connect');
  await tap(page, 'Connect');
  await heading(page, 'Waiting for Studio PC');
  await capture(page, '23-waiting');

  await cc(studioAdmin).getByRole('region', { name: 'Ani’s MacBook wants to connect' }).waitFor({ timeout: 15000 });
  assert.match(await cc(studioAdmin).locator('.cc-ask').first().innerText(), /macOS · Nearby computer/);
  await capture(studioAdmin, '04-incoming-admin');
  await cc(studioAdmin).getByRole('region', { name: 'Ani’s MacBook wants to connect' }).getByRole('button', { name: 'Accept', exact: true }).click();
  await heading(studioAdmin, 'Verify connection');
  await heading(page, 'Verify connection');
  const codeA = await cc(page).locator('.cc-code').innerText(), codeB = await cc(studioAdmin).locator('.cc-code').innerText();
  assert.match(codeA, /^\d{3} \d{3}$/);
  assert.equal(codeA, codeB, 'both computers show the same code');
  assert.match(await cc(page).innerText(), /Connecting to Studio PC[\s\S]*Check that both computers show this code\./);
  await capture(page, '05-verify-requester');
  await capture(studioAdmin, '05-verify-admin');
  await tap(studioAdmin, 'Codes match');
  await cc(studioAdmin).getByText('Waiting for Ani’s MacBook to confirm…').waitFor();
  await capture(studioAdmin, '05-waiting-for-other');
  await tap(page, 'Codes match');
  await page.getByText('Studio PC connected.', { exact: true }).waitFor({ timeout: 20000 });
  await cc(page).getByRole('region', { name: 'Studio PC ownership' }).waitFor({ timeout: 15000 });
  assert.equal(await page.getByRole('tab', { name: 'Connected (1)' }).count(), 1);
  assert.ok(!(await available(page).locator('.cc-row-label').allInnerTexts()).includes('Studio PC'), 'a connected computer is no longer available');
  await capture(page, '23-after-join-ownership');
  await cc(studioAdmin).getByRole('region', { name: 'Ani’s MacBook ownership' }).waitFor({ timeout: 15000 });
  await capture(studioAdmin, '23-after-join-ownership-admin');
  assert.equal(JSON.parse(fs.readFileSync(path.join(ani.stateDir, 'room.json'), 'utf8')).room.hostId, studio.id, 'with no connections on either side, the requester joined');
  console.log('PASS 03 → 04 (Admin) → 05 on both → join, ownership questions on both');

  await page.getByRole('tab', { name: 'Connected (1)' }).click();
  await cc(page).locator('.cc-computer').filter({ hasText: 'Studio PC' }).waitFor();
  await capture(page, '01-connected-tab');
  await page.getByRole('tab', { name: 'Nearby' }).click();

  // Declined on the other side: the requester is told, and nothing was stored.
  const labPage = await phone(lab);
  await until(async () => await available(labPage).filter({ hasText: 'Desk' }).count() === 1, 15000);
  const deskPage = await phone(desk);
  await available(labPage).filter({ hasText: 'Desk' }).getByRole('button', { name: 'Connect to Desk' }).click();
  await tap(labPage, 'Connect');
  await cc(deskPage).getByRole('region', { name: 'Lab box wants to connect' }).getByRole('button', { name: 'Decline', exact: true }).click({ timeout: 15000 });
  await heading(labPage, 'Request declined');
  await capture(labPage, '23-declined');
  await tap(labPage, 'Done');
  assert.equal(JSON.parse(fs.readFileSync(path.join(lab.stateDir, 'room.json'), 'utf8')).room, null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(desk.stateDir, 'room.json'), 'utf8')).room, null);
  console.log('PASS a declined request tells the requester and stores nothing');

  // 39: Lab and Desk connect by link; then Ani (connected to Studio) asks Lab (connected to Desk).
  await linkJoin(lab, desk);
  await until(async () => (await nearbyOf(ani)).devices.find((d) => d.deviceId === lab.id)?.members === 1, 15000);
  await available(page).filter({ hasText: 'Lab box' }).getByRole('button', { name: 'Connect to Lab box' }).click();
  await tap(page, 'Connect');
  await heading(page, 'You’re already connected');
  assert.match(await cc(page).innerText(), /1 computer is currently connected to your network\. Joining another network will require leaving your existing one\./);
  await cc(page).getByRole('button', { name: 'Keep current connections' }).waitFor();
  await cc(page).getByRole('button', { name: 'Leave and continue' }).waitFor();
  await capture(page, '39-already-connected');
  assert.deepEqual((await lab.local('GET', '/api/nearby')).data.requests.incoming, [], 'nothing was sent');
  await tap(page, 'Keep current connections');
  await page.getByRole('tab', { name: 'Nearby' }).waitFor();
  console.log('PASS 39 before anything is sent; Keep current connections returns to the list');

  // 36: a computer that finds nobody.
  const lonelyPage = await phone(lonely);
  await heading(lonelyPage, 'No nearby computers found');
  assert.match(await cc(lonelyPage).innerText(), /Make sure Pocket Dev is running on another computer connected to the same network\./);
  for (const name of ['Search again', 'Invite using a link', 'Join using an invite']) await cc(lonelyPage).getByRole('button', { name, exact: true }).waitFor();
  await capture(lonelyPage, '36-empty');
  await tap(lonelyPage, 'Invite using a link');
  await heading(lonelyPage, 'Connect with someone');
  console.log('PASS 36 empty state and its actions');

  assert.deepEqual(errors, []);
  if (dir) console.log(`${shots.length} screenshots in ${dir}`);
} finally {
  await browser?.close();
  for (const cleanup of cleanups.reverse()) await cleanup();
}
