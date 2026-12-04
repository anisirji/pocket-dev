// Real QR image decoding and pairing, using disposable servers and browser media.
import assert from 'node:assert/strict';
import { startServer, until } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanup = [], t = { after: (fn) => cleanup.push(fn) };
let browser;
// The main page opens on Nearby; the computer lists are on the Connected tab, which stays chosen while the page lives.
const connectedTab = async (page) => { const tab = page.getByRole('tab', { name: /^Connected \(/ }); if (await tab.getAttribute('aria-selected') !== 'true') await tab.click(); };
async function openPhone(page, base) {
  await page.goto(base);
  await page.locator('#settingsBtn').click();
  await page.locator('.st-category[data-category="computers"]').click();
  await connectedTab(page);
  await page.getByRole('button', { name: 'Join using an invite', exact: true }).click();
}
async function noOverflow(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
  assert.equal(await page.locator('.cc .rs-body').evaluate((n) => n.scrollWidth > n.clientWidth + 1), false);
}
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  for (const width of [320, 390, 1280]) {
    const a = await startServer(t, { env: { POCKET_DEV_ROOM_PING_MS: '200' } }), b = await startServer(t, { env: { POCKET_DEV_ROOM_PING_MS: '200' } });
    await a.local('POST', '/api/permissions/setup', { status: 'skipped' });
    const login = await b.login();
    const context = await browser.newContext({ viewport: { width, height: 844 }, permissions: ['camera', 'clipboard-read', 'clipboard-write'] });
    await context.addInitScript(() => localStorage.setItem('pd-welcome-shown', '1'));
    const [name, value] = login.cookie.split('='); await context.addCookies([{ name, value, url: b.base }]);
    const host = await context.newPage(), guest = await context.newPage(), errors = [];
    for (const page of [host, guest]) page.on('pageerror', (e) => errors.push(e.message));
    await host.goto(`${a.admin}#devices`);
    await host.getByRole('button', { name: 'Connect or manage computers' }).click();
    await connectedTab(host);
    await host.getByRole('button', { name: 'Invite a computer', exact: true }).click();
    await host.getByRole('button', { name: 'Create invite', exact: true }).click();
    const link = await host.getByRole('textbox', { name: 'Invitation link' }).inputValue();
    assert.equal(new URL(link).port, String(a.port), 'the link uses the public port, never local Admin');
    await host.getByRole('button', { name: 'Show QR', exact: true }).click();
    await host.locator('.cc-pair-qr svg').waitFor();
    assert.equal(await host.locator('.cc input[type=checkbox]').count(), 0, 'pairing asks no ownership question up front');
    await host.screenshot({ path: `/tmp/pocket-pairing-show-${width}.png` });
    await noOverflow(host);
    // Photo QR: works on a phone using plain HTTP, with no browser camera permission.
    const image = await host.locator('.cc-pair-qr').screenshot();
    await openPhone(guest, b.base);
    assert.equal(await guest.locator('.cc input[type=checkbox]').count(), 0);
    await guest.getByRole('button', { name: 'Scan QR code', exact: true }).click();
    await until(() => guest.locator('.rs-video').evaluate((v) => !!v.srcObject));
    await guest.evaluate(() => { window.pairTestTracks = document.querySelector('.rs-video').srcObject.getTracks(); });
    await guest.keyboard.press('Escape');
    await guest.getByRole('button', { name: 'Scan QR code', exact: true }).waitFor();
    assert.equal(await guest.evaluate(() => pairTestTracks.every((track) => track.readyState === 'ended')), true, 'Back stops camera tracks');
    const blank = await guest.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 100; c.getContext('2d').fillRect(0, 0, 100, 100); return c.toDataURL().split(',')[1]; });
    await guest.locator('.cc input[type=file]').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') });
    await until(async () => (await guest.locator('.cc .st-err').innerText()).includes('No QR found'));
    await noOverflow(guest);
    if (width === 390) {
      await guest.evaluate((text) => { window.BarcodeDetector = class { async detect() { return [{ rawValue: text }]; } }; }, link);
      await guest.getByRole('button', { name: 'Scan QR code', exact: true }).click();
      await guest.getByRole('button', { name: 'Connect', exact: true }).click();
    } else if (width === 1280) {
      // A real keyboard and clipboard: the pasted link fills the one field.
      const field = guest.getByRole('textbox', { name: 'Invitation link', exact: true });
      await field.click();
      await guest.evaluate((text) => navigator.clipboard.writeText(text), link);
      await guest.keyboard.press('ControlOrMeta+V');
      assert.equal(await field.inputValue(), link);
      await guest.keyboard.press('Enter');
      await guest.getByRole('button', { name: 'Accept invitation', exact: true }).click();
    } else {
      await guest.locator('.cc input[type=file]').setInputFiles({ name: 'connection.png', mimeType: 'image/png', buffer: image });
      await guest.getByRole('button', { name: 'Connect', exact: true }).click();
    }
    await until(async () => await guest.locator('.cc-computer').count() === 2);
    await until(async () => await host.locator('.cc-computer').count() === 2);
    assert.equal(await guest.locator('.cc-message').innerText(), 'Computer connected.');
    assert.equal(await host.locator('.cc-message').innerText(), 'Computer connected.');
    // Both computers are asked.
    const yes = host.getByRole('button', { name: 'Yes, it’s mine', exact: true });
    await yes.waitFor();
    assert.equal(await host.locator('.cc-ask-title').innerText(), 'Is this your computer?');
    assert.match(await host.locator('.cc-ask-who').innerText(), / just joined$/);
    await guest.locator('.cc-ask-title').filter({ hasText: 'Is this your computer?' }).waitFor();
    assert.match(await guest.locator('.cc-ask-who').innerText(), / just joined$/, 'the joiner is asked too');
    await guest.getByRole('button', { name: 'Invite a computer', exact: true }).focus();
    await guest.waitForTimeout(2000);
    assert.equal(await guest.evaluate(() => document.activeElement?.textContent), 'Invite a computer', 'polling while waiting keeps focus');
    await noOverflow(host); await noOverflow(guest);
    await host.screenshot({ path: `/tmp/pocket-pairing-ask-${width}.png` });
    await guest.screenshot({ path: `/tmp/pocket-pairing-waiting-${width}.png` });
    const aId = (await a.local('GET', '/api/connections')).data.deviceId, bId = (await b.local('GET', '/api/connections')).data.deviceId;
    const access = async (s, id) => (await s.local('GET', '/api/connections')).data.computers.find((c) => c.deviceId === id).computerAccess;
    assert.equal(await access(a, bId), false, 'unanswered means AI only');
    if (width === 390) {
      await host.reload();
      await host.getByRole('button', { name: 'Connect or manage computers' }).click();
      await yes.waitFor();
    }
    if (width === 320) {
      await host.getByRole('button', { name: 'Someone else’s', exact: true }).click();
      await host.getByText('Choose which AI resources you want to share.', { exact: true }).waitFor();
      assert.equal(await access(a, bId), false);
      await host.getByRole('button', { name: 'Not now', exact: true }).click();
      assert.equal(await host.locator('.cc-ask').count(), 0);
    } else {
      await yes.click();
      await host.getByRole('heading', { name: 'Waiting for approval', exact: true }).waitFor();
      assert.equal(await access(a, bId), true);
      assert.equal(await access(b, aId), false, 'Yes on the host never answers for the joiner');
      await guest.locator('.cc-ask-title').filter({ hasText: 'Trust this computer?' }).waitFor();
      await guest.getByRole('button', { name: 'Yes, it’s mine', exact: true }).click();
      await guest.getByText('Full trusted access enabled.', { exact: true }).waitFor();
      await until(async () => await access(b, aId));
      await host.getByText('Full trusted access enabled.', { exact: true }).waitFor();
      await host.getByRole('button', { name: 'Done', exact: true }).click();
      await guest.getByRole('button', { name: 'Done', exact: true }).click();
      await until(async () => await guest.locator('.cc-ask').count() === 0);
    }
    await noOverflow(host); await noOverflow(guest);
    if (width === 320) {
      let invitations = 0;
      await host.route('**/api/connections/invite', async (route) => {
        invitations++; const response = await route.fetch();
        await route.fulfill({ json: { ...await response.json(), expiresAt: Date.now() + 1500 } });
      });
      await host.getByRole('button', { name: 'Invite a computer', exact: true }).click();
      await host.getByRole('button', { name: 'Create invite', exact: true }).click();
      await host.getByRole('button', { name: 'Copy link', exact: true }).click();
      await host.getByRole('heading', { name: 'Invitation expired' }).waitFor();
      assert.equal(invitations, 1, 'expiry never creates invitations without a user action');
      for (let i = 0; i < 3; i++) await host.keyboard.press('Escape');
    }
    await host.keyboard.press('Escape');
    await host.locator('.cc').waitFor({ state: 'detached' });
    assert.equal(await host.getByRole('button', { name: 'Connect or manage computers' }).evaluate((n) => n === document.activeElement), true);
    await guest.screenshot({ path: `/tmp/pocket-pairing-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS ${width === 1280 ? 'pasted link' : width === 390 ? 'camera' : 'QR photo'} pairing, Admin, phone Settings, ownership prompt on both computers${width === 390 ? ' after reload' : ''}, ${width === 320 ? 'No and invitation expiry' : 'Yes on both'}, camera cleanup, errors and layout at ${width}px`);
  }
} finally {
  await browser?.close();
  for (const fn of cleanup.reverse()) await fn();
}
