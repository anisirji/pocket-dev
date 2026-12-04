// Invitation links end to end on real servers: invite, ready, copy (granted and denied), share, QR, the public /join
// page, paste and accept, the host's ownership question, scan, expired, used, can't connect, already connected, Admin
// #join= and the Quick Link and custom domain routes. Every screen at 390 px dark and 1280 px light in SCREENSHOT_DIR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { startServer, pause, until, REPO, HOSTNAME, TOKEN } from '../helpers/server.mjs';
import { parseInvite, encodeInvitation } from '../../public/room-invite.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
const dir = process.env.SCREENSHOT_DIR;
if (dir) fs.mkdirSync(dir, { recursive: true });
{
  const mod = { exports: {} };
  new Function('module', 'exports', fs.readFileSync(path.join(REPO, 'public/vendor/jsqr/jsQR.js'), 'utf8')).call(mod.exports, mod, mod.exports);
  globalThis.jsQR = mod.exports;
}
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
async function capture(page, name, scroller = '.cc .rs-body') {
  for (const m of MODES) {
    await setMode(page, m);
    if (m.width === 390) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${name}: no page overflow at 390 px`);
      if (scroller) assert.equal(await page.locator(scroller).evaluate((n) => n.scrollWidth > n.clientWidth + 1), false, `${name}: no screen overflow at 390 px`);
    }
    if (dir) { const file = path.join(dir, `${name}-${m.label}.png`); await page.screenshot({ path: file }); shots.push(file); }
  }
  await setMode(page, MODES[0]);
}
async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  await context.addInitScript(() => { try { localStorage.setItem('pd-welcome-shown', '1'); } catch {} });
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(String(err)));
  return page;
}
async function phone(s, options) {
  const page = await newPage(options);
  const [name, value] = (await s.login()).cookie.split('=');
  await page.context().addCookies([{ name, value, url: s.base }]);
  await page.goto(s.base);
  await page.locator('#settingsBtn').click();
  await page.locator('[data-category="computers"]').click();
  await connectedTab(page);
  await page.locator('.cc-computer').first().waitFor();
  return page;
}
const cc = (page) => page.locator('.cc');
// The main page opens on Nearby; the computer lists are on the Connected tab, which stays chosen while the page lives.
const connectedTab = async (page) => { const tab = page.getByRole('tab', { name: /^Connected \(/ }); if (await tab.getAttribute('aria-selected') !== 'true') await tab.click(); };
const tap = (page, name) => cc(page).getByRole('button', { name, exact: true }).click();
const heading = (page, text) => cc(page).locator('.cc-title').filter({ hasText: new RegExp(`^${text}$`) }).waitFor();
const back = (page) => page.getByRole('button', { name: 'Back', exact: true }).click();
const summary = async (s) => (await s.local('GET', '/api/connections')).data;
async function qrText(page) {
  const png = PNG.sync.read(await page.locator('.cc-pair-qr svg').screenshot());
  return globalThis.jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
}
async function join(page, link) {
  await page.evaluate(() => window.pocketDev.overlays.closeAll());
  await page.locator('#settingsBtn').click(); await page.locator('[data-category="computers"]').click();
  await tap(page, 'Join using an invite');
  await cc(page).getByRole('textbox', { name: 'Invitation link' }).fill(link);
  await tap(page, 'Continue');
}

try {
  const env = { POCKET_DEV_ROOM_PING_MS: '200' };
  const a = await startServer(t, { env, displayName: 'Ani' }), b = await startServer(t, { env, displayName: 'Studio' });
  const c = await startServer(t, { env, displayName: 'Sam' });
  const d = await startServer(t, { env, displayName: 'Desk', network: { wifi: true, internet: { kind: 'domain', hostname: HOSTNAME } }, token: TOKEN });
  const [aId, bId] = await Promise.all([a, b].map(async (s) => (await summary(s)).deviceId));
  const os = (await summary(a)).computers[0].device.osLabel;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

  const host = await phone(a, { permissions: ['clipboard-read', 'clipboard-write'] });
  await tap(host, 'Invite a computer');
  await heading(host, 'Connect with someone');
  assert.deepEqual(await cc(host).locator('.cc-choice .cc-row-label').allInnerTexts(), ['Same Wi-Fi', 'Quick Link', 'Custom domain']);
  assert.deepEqual(await cc(host).locator('.cc-choice .cc-row-value').allInnerTexts(), ['Ready', 'Off', 'Not set up']);
  await cc(host).getByRole('button', { name: 'About Quick Link', exact: true }).click();
  assert.equal(await host.locator('.cc .st-primary').count(), 1, 'one primary action');
  await capture(host, '06-invite');
  await cc(host).locator('#cc-route-quick').check(); await tap(host, 'Create invite');
  await heading(host, 'Quick Link is off');
  assert.match(await cc(host).innerText(), /Turn on Quick Link from Admin on Ani\./);
  assert.equal(await cc(host).getByRole('button', { name: 'Enable Quick Link' }).count(), 0, 'a phone never turns Quick Link on');
  await capture(host, '08-quick-link-phone');
  await back(host); await cc(host).locator('#cc-route-domain').check(); await tap(host, 'Create invite');
  await heading(host, 'No custom domain yet');
  assert.equal(await cc(host).getByRole('button', { name: 'Set up domain' }).count(), 0, 'domain setup is Admin only');
  await capture(host, '12-domain-not-set-up');
  await back(host); await cc(host).locator('#cc-route-wifi').check(); await tap(host, 'Create invite');
  await heading(host, 'Invite ready');
  const link = await cc(host).getByRole('textbox', { name: 'Invitation link' }).inputValue();
  assert.ok(link.startsWith(`${a.base}/join#i=`), link);
  assert.equal(parseInvite(link).name, 'Ani');
  assert.match(await cc(host).innerText(), /Expires in 10 minutes · Single use/);
  await capture(host, '07-ready-wifi');
  console.log('PASS invite routes, phone Quick Link and domain guidance, ready link');

  await host.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('denied', 'NotAllowedError')); });
  await tap(host, 'Copy link');
  await host.getByText('Select and copy the link.', { exact: true }).waitFor();
  assert.deepEqual(await cc(host).getByRole('textbox', { name: 'Invitation link' }).evaluate((n) => [n === document.activeElement, n.selectionStart, n.selectionEnd === n.value.length]), [true, 0, true], 'the link is selected for copying');
  await capture(host, '07-copy-denied');
  await host.evaluate(() => { delete navigator.clipboard.writeText; });
  await tap(host, 'Show QR');
  assert.equal(await qrText(host), link, 'the QR holds the link');
  await capture(host, '19-show-qr');
  await back(host);
  await host.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  await tap(host, 'Share link');
  const whatsapp = await cc(host).getByRole('link', { name: 'WhatsApp' }).getAttribute('href');
  assert.ok(whatsapp.startsWith('https://wa.me/?text=') && decodeURIComponent(whatsapp).includes(link));
  assert.ok((await cc(host).getByRole('link', { name: 'Telegram' }).getAttribute('href')).startsWith(`https://t.me/share/url?url=${encodeURIComponent(link)}`));
  assert.match(await cc(host).getByRole('link', { name: 'Email' }).getAttribute('href'), /^mailto:\?subject=/);
  await capture(host, '14-share');
  await back(host);
  await tap(host, 'Copy link');
  await heading(host, 'Waiting for connection');
  assert.equal(await host.evaluate(() => navigator.clipboard.readText()), link, 'the clipboard holds the link');
  assert.match(await cc(host).locator('.cc-countdown').innerText(), /^Expires in\s+[0-9]:[0-5][0-9]$/);
  await capture(host, '15-waiting');
  console.log('PASS copy granted and denied, QR decodes to the link, share fallbacks, waiting countdown');

  const requests = [];
  const visitor = await newPage();
  visitor.on('request', (r) => requests.push(`${r.method()} ${new URL(r.url()).pathname}`));
  await visitor.goto(link);
  await visitor.getByRole('heading', { name: 'Ani invited you' }).waitFor();
  assert.equal(await visitor.locator('#lede').innerText(), `Connect your computer to Ani’s ${os} computer.`);
  assert.equal(await visitor.locator('#avatar').innerText(), 'A');
  assert.equal(await visitor.getByRole('link', { name: 'Open Pocket Dev' }).getAttribute('href'), `http://localhost:7778/#join=${new URL(link).hash.slice(3)}`);
  assert.equal(await visitor.getByRole('link', { name: 'View installation instructions.' }).getAttribute('href'), 'https://www.npmjs.com/package/@anisirji/pocket-dev');
  await capture(visitor, '16-join-page', null);
  await visitor.getByRole('button', { name: 'Copy invitation link' }).click();
  await visitor.getByText(/Select and copy|copied/).waitFor();
  assert.deepEqual(await visitor.context().cookies(), [], 'the /join page sets no cookie');
  assert.deepEqual(requests.filter((r) => !r.startsWith('GET ') || r.includes('/api/')), [], 'the /join page calls no API');
  const expiredLink = `${a.base}/join#i=${encodeInvitation({ ...parseInvite(link), token: parseInvite(link).code, expiresAt: Date.now() - 1000 })}`;
  await visitor.goto('about:blank'); await visitor.goto(expiredLink);
  await visitor.getByRole('heading', { name: 'Invitation expired' }).waitFor();
  await capture(visitor, '16-join-page-expired', null);
  console.log('PASS /join page: inviter, Open Pocket Dev, install link, no cookie, no API, expired');

  const studio = await phone(b);
  await tap(studio, 'Join using an invite');
  assert.equal(await cc(studio).getByRole('textbox').count(), 1, 'one paste field, no address, port or code fields');
  await capture(studio, '18-join');
  await cc(studio).getByRole('textbox', { name: 'Invitation link' }).fill('192.168.1.24');
  await tap(studio, 'Continue');
  await studio.getByText('That is not an invitation link. Paste the whole link you were sent.', { exact: true }).waitFor();
  await cc(studio).getByRole('textbox', { name: 'Invitation link' }).fill(link);
  await tap(studio, 'Continue');
  await heading(studio, 'Ani invited you');
  const rows = await cc(studio).locator('.cc-group .cc-row').allInnerTexts();
  assert.match(rows[0], new RegExp(`Ani[\\s\\S]*${os} · Inviting computer[\\s\\S]*127\\.0\\.0\\.1:${a.port}`));
  assert.match(rows[1], /Studio[\s\S]*Connecting from this computer/);
  await capture(studio, '17-join-computer');
  await studio.route('**/api/connections/join', async (route) => { await pause(1500); await route.continue(); });
  await tap(studio, 'Accept invitation');
  await heading(studio, 'Connecting…');
  await capture(studio, '23-connecting');
  await studio.getByText('Computer connected.', { exact: true }).waitFor({ timeout: 15000 });
  await studio.unroute('**/api/connections/join');
  await studio.locator('.cc-ask-title').filter({ hasText: 'Is this your computer?' }).waitFor();
  await host.getByText('Computer connected.', { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await host.locator('.cc-ask-title').innerText(), 'Is this your computer?', 'the host gets the ownership question');
  assert.match(await host.locator('.cc-ask-who').innerText(), /^Studio · /);
  await capture(host, '24-host-ownership-question');
  await capture(studio, '24-joiner-ownership-question');
  assert.ok((await summary(a)).computers.some((m) => m.deviceId === bId));
  console.log('PASS paste, Join computer, connecting, joined, ownership question on both computers');

  await join(studio, link);
  await tap(studio, 'Accept invitation');
  await heading(studio, 'You’re already connected');
  assert.equal(await cc(studio).getByRole('button', { name: 'Keep current connections' }).count(), 1);
  assert.equal(await cc(studio).getByRole('button', { name: 'Leave and continue' }).count(), 1);
  await capture(studio, '39-already-connected');
  await tap(studio, 'Keep current connections');
  assert.equal((await summary(b)).room.hostId, aId, 'kept');

  const sam = await phone(c);
  await join(sam, link);
  await tap(sam, 'Accept invitation');
  await heading(sam, 'Invitation already used');
  await capture(sam, '37-already-used');
  await join(sam, expiredLink);
  await heading(sam, 'Invitation expired');
  await capture(sam, '37-expired');
  const offline = `${a.base}/join#i=${encodeInvitation({ token: 'x'.repeat(43), hosts: ['http://127.0.0.1:9'], name: 'Ani', os, expiresAt: Date.now() + 60_000 })}`;
  await join(sam, offline);
  await tap(sam, 'Accept invitation');
  await heading(sam, 'Can’t connect');
  assert.match(await cc(sam).innerText(), /The other computer may be offline or on a different network\./);
  await capture(sam, '38-cant-connect');
  assert.equal((await summary(c)).room, null);
  console.log('PASS already connected, already used, expired, can’t connect');

  const fresh = (await a.local('POST', '/api/connections/invite', { route: 'wifi' })).data.link;
  await sam.evaluate(() => window.pocketDev.overlays.closeAll());
  await sam.locator('#settingsBtn').click(); await sam.locator('[data-category="computers"]').click();
  await tap(sam, 'Join using an invite');
  await sam.evaluate((text) => { window.BarcodeDetector = class { async detect() { return [{ rawValue: text }]; } }; }, fresh);
  await tap(sam, 'Scan QR code');
  await cc(sam).getByRole('heading', { name: 'Ani' }).waitFor();
  assert.match(await cc(sam).locator('.cc-hero').innerText(), new RegExp(`Computer found[\\s\\S]*Ani[\\s\\S]*${os} · Valid invitation`, 'i'));
  await capture(sam, '22-qr-detected');
  await sam.evaluate(() => { window.BarcodeDetector = class { async detect() { return []; } }; });
  await tap(sam, 'Cancel');
  await sam.locator('.rs-video').waitFor();
  await until(() => sam.locator('.rs-video').evaluate((v) => !!v.srcObject));
  assert.match(await cc(sam).innerText(), /Connecting on behalf of Sam/);
  await capture(sam, '20-scan');
  await back(sam);
  await sam.evaluate(() => Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true }));
  await tap(sam, 'Scan QR code');
  await heading(sam, 'Camera unavailable');
  assert.match(await cc(sam).innerText(), /Live scanning isn’t available on this connection\. You can still use a QR photo or invitation link\./);
  assert.equal(await cc(sam).getByRole('button', { name: 'Paste invitation link' }).count(), 1);
  await capture(sam, '21-camera-unavailable');
  console.log('PASS scan: QR detected, live camera, camera unavailable');

  await c.local('POST', '/api/permissions/setup', { status: 'skipped' });
  const admin = await newPage();
  await admin.goto(`${c.admin}#join=${new URL(fresh).hash.slice(3)}`);
  await heading(admin, 'Ani invited you');
  assert.equal(await admin.evaluate(() => location.hash), '#devices', 'the invitation leaves the address bar');
  await capture(admin, '17-admin-join');
  await tap(admin, 'Accept invitation');
  await admin.getByText('Computer connected.', { exact: true }).waitFor({ timeout: 15000 });
  assert.equal((await summary(c)).room.hostId, aId);
  console.log('PASS Admin #join= opens Join computer and joins');

  await connectedTab(admin);
  await tap(admin, 'Invite a computer');
  await cc(admin).locator('#cc-route-quick').check(); await tap(admin, 'Create invite');
  await heading(admin, 'Enable Quick Link');
  await capture(admin, '08-enable-quick-link');
  await admin.route('**/api/remote', async (route) => { await pause(1200); await route.continue(); });
  await tap(admin, 'Enable Quick Link');
  await heading(admin, 'Creating Quick Link…');
  await capture(admin, '09-creating-quick-link');
  await heading(admin, 'Invite ready');
  const quick = await cc(admin).getByRole('textbox', { name: 'Invitation link' }).inputValue();
  assert.match(quick, /^https:\/\/quick-fixture-\d+\.trycloudflare\.com\/join#i=/);
  assert.equal(parseInvite(quick).host, a.base, 'a member’s invitation carries the host address');
  await capture(admin, '10-ready-quick-link');
  console.log('PASS Admin Enable Quick Link, creating, member Quick Link invite');

  const desk = await phone(d, { permissions: ['clipboard-read', 'clipboard-write'] });
  await until(async () => (await summary(d)).routes.domain.ok, 15000);
  await tap(desk, 'Invite a computer');
  await cc(desk).locator('#cc-route-domain').check(); await tap(desk, 'Create invite');
  await cc(desk).getByText(HOSTNAME, { exact: true }).waitFor();
  assert.match(await cc(desk).innerText(), /Configured · Online/);
  await capture(desk, '11-custom-domain');
  await tap(desk, 'Create invite');
  await heading(desk, 'Invite ready');
  assert.ok((await cc(desk).getByRole('textbox', { name: 'Invitation link' }).inputValue()).startsWith(`https://${HOSTNAME}/join#i=`));
  await capture(desk, '13-ready-custom-domain');
  await tap(desk, 'Copy link');
  await heading(desk, 'Waiting for connection');
  await tap(desk, 'Cancel invitation');
  await desk.getByText('Invitation cancelled.', { exact: true }).waitFor();
  console.log('PASS custom domain configured, domain invite, cancel invitation');

  assert.deepEqual(errors, []);
  if (dir) console.log(`${shots.length} screenshots in ${dir}`);
} finally {
  await browser?.close();
  for (const cleanup of cleanups.reverse()) await cleanup();
}
