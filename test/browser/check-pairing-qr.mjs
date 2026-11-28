// Real QR image decoding and pairing, using disposable servers and browser media.
import assert from 'node:assert/strict';
import { startServer, until } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanup = [], t = { after: (fn) => cleanup.push(fn) };
let browser;
async function openPhone(page, base) {
  await page.goto(base);
  await page.locator('#settingsBtn').click();
  await page.locator('.st-category[data-category="computers"]').click();
  await page.getByRole('button', { name: 'Connect another computer', exact: true }).click();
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
    await host.getByRole('button', { name: 'Connect another computer', exact: true }).click();
    assert.equal(await host.locator('.cc input[type=checkbox]').count(), 0, 'pairing asks no ownership question up front');
    await host.getByRole('button', { name: 'Show QR', exact: true }).click();
    await host.locator('.cc-pair-qr svg').waitFor();
    await host.screenshot({ path: `/tmp/pocket-pairing-show-${width}.png` });
    await noOverflow(host);
    // Photo QR: works on a phone using plain HTTP, with no browser camera permission.
    const image = await host.locator('.cc-pair-qr').screenshot();
    await openPhone(guest, b.base);
    assert.equal(await guest.locator('.cc input[type=checkbox]').count(), 0);
    await guest.getByRole('button', { name: 'Show QR', exact: true }).click();
    await guest.locator('.cc-pair-qr svg').waitFor();
    await guest.getByRole('button', { name: 'Scan QR', exact: true }).click();
    await guest.getByRole('button', { name: 'Use camera', exact: true }).click();
    await until(() => guest.locator('.rs-video').evaluate((v) => !!v.srcObject));
    await guest.evaluate(() => { window.pairTestTracks = document.querySelector('.rs-video').srcObject.getTracks(); });
    await guest.keyboard.press('Escape');
    assert.equal(await guest.evaluate(() => pairTestTracks.every((track) => track.readyState === 'ended')), true, 'Back stops camera tracks');
    await guest.getByRole('button', { name: 'Connect another computer', exact: true }).click();
    await guest.getByRole('button', { name: 'Scan QR', exact: true }).click();
    const blank = await guest.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 100; c.getContext('2d').fillRect(0, 0, 100, 100); return c.toDataURL().split(',')[1]; });
    await guest.locator('.cc input[type=file]:not([capture])').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') });
    await until(async () => (await guest.locator('.cc .st-err').innerText()).includes('No QR found'));
    await noOverflow(guest);
    if (width !== 1280) {
      const summary = guest.getByText('Enter connection details instead', { exact: true });
      await summary.click();
      const code = guest.getByRole('textbox', { name: 'Join code, 8 characters' });
      await until(() => code.evaluate((n) => n === document.activeElement), 3000);
      await guest.keyboard.type('abcdefgh');
      assert.equal(await code.inputValue(), 'ABCD EFGH');
      await noOverflow(guest);
      await guest.screenshot({ path: `/tmp/pocket-pairing-manual-${width}.png` });
      await summary.click();
    }
    const inviteText = await host.locator('.rs-line').textContent();
    if (width === 390) {
      await guest.evaluate((text) => { window.BarcodeDetector = class { async detect() { return [{ rawValue: text }]; } }; }, inviteText);
      await guest.getByRole('button', { name: 'Use camera', exact: true }).click();
    } else if (width === 1280) {
      // Manual entry with a real keyboard and clipboard: typing groups the code, a pasted invite line fills everything.
      await guest.getByText('Enter connection details instead', { exact: true }).click();
      const code = guest.getByRole('textbox', { name: 'Join code, 8 characters' }), address = guest.getByRole('textbox', { name: 'Computer address', exact: true });
      await until(() => code.evaluate((n) => n === document.activeElement), 3000);
      await guest.keyboard.type('abO');
      assert.equal(await code.inputValue(), 'AB');
      await guest.getByText('No 0, O, 1, I or L', { exact: true }).waitFor();
      await guest.keyboard.type('cdefgh');
      assert.equal(await code.inputValue(), 'ABCD EFGH');
      await guest.getByRole('button', { name: 'Connect', exact: true }).click();
      await guest.getByText('Type the address of the host too, like 192.168.1.24:7777.', { exact: true }).waitFor();
      await noOverflow(guest);
      await guest.screenshot({ path: `/tmp/pocket-pairing-manual-${width}.png` });
      await address.click();
      await guest.evaluate((text) => navigator.clipboard.writeText(text), inviteText);
      await guest.keyboard.press('ControlOrMeta+V');
      const [where, invited] = inviteText.trim().split(/\s+/);
      assert.equal(await code.inputValue(), invited.replace('-', ' '), 'the pasted invite replaces the typed code');
      assert.equal(await address.inputValue(), where, 'a host name switches to a web address');
      await guest.getByRole('button', { name: 'Use a Wi-Fi address instead', exact: true }).click();
      const port = guest.getByRole('textbox', { name: 'Port', exact: true });
      assert.equal(await port.inputValue(), new URL(`http://${where}`).port);
      await address.fill('');
      await guest.keyboard.type('127.0.0.1');
      assert.equal(await address.getAttribute('inputmode'), 'decimal');
      await noOverflow(guest);
      await guest.keyboard.press('Enter');
    } else {
      await guest.locator('.cc input[type=file]:not([capture])').setInputFiles({ name: 'connection.png', mimeType: 'image/png', buffer: image });
    }
    await until(async () => await guest.locator('.cc-computer').count() === 2);
    await until(async () => await host.locator('.cc-computer').count() === 2);
    assert.equal(await guest.locator('.cc-message').innerText(), 'Computer connected.');
    assert.equal(await host.locator('.cc-message').innerText(), 'Computer connected.');
    // Only the computer that showed the QR is asked; the joiner waits.
    const yes = host.getByRole('button', { name: 'Yes, it’s mine', exact: true });
    await yes.waitFor();
    assert.match(await host.locator('.cc-ask-title').innerText(), / joined\. Is this your computer\?$/);
    await guest.getByText(/^Waiting for .+ to confirm…$/).waitFor();
    assert.equal(await guest.locator('.cc-ask-title').count(), 0, 'the joiner is never asked');
    assert.equal(await guest.getByRole('button', { name: 'Yes, it’s mine' }).count(), 0);
    await guest.getByRole('button', { name: 'Connect another computer', exact: true }).focus();
    await guest.waitForTimeout(2000);
    assert.equal(await guest.evaluate(() => document.activeElement?.textContent), 'Connect another computer', 'polling while waiting keeps focus');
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
      await host.getByRole('button', { name: 'No, AI only', exact: true }).click();
      await guest.getByText(/kept this connection to AI sharing\.$/).waitFor();
      assert.equal(await access(a, bId), false);
      assert.equal(await host.locator('.cc-ask').count(), 0);
    } else {
      await yes.click();
      await host.getByText(/can now use this computer\./).waitFor();
      assert.equal(await access(a, bId), true);
      assert.equal(await access(b, aId), false, 'Yes on the host never grants the host access to the joiner');
      await guest.getByText(/says this is its owner’s computer\. Approve as my computer to let it use this one too\.$/).waitFor();
      await guest.getByRole('button', { name: 'Approve as my computer', exact: true }).click();
      await guest.locator('dialog.st-confirm').getByRole('button', { name: 'Approve', exact: true }).click();
      await until(async () => await access(b, aId));
      await until(async () => await guest.locator('.cc-ask').count() === 0);
    }
    await noOverflow(host); await noOverflow(guest);
    if (width === 320) {
      await host.getByRole('button', { name: 'Connect another computer', exact: true }).click();
      let invitations = 0;
      await host.route('**/api/connections/invite', async (route) => {
        invitations++; const response = await route.fetch();
        await route.fulfill({ json: { ...await response.json(), expiresInSeconds: 0.3 } });
      });
      await host.getByRole('button', { name: 'Show QR', exact: true }).click();
      await host.getByText('QR expired. Choose New QR.', { exact: true }).waitFor();
      assert.equal(await host.locator('.cc-pair-qr svg').count(), 0);
      assert.equal(invitations, 1, 'expiry never generates invitations without a user action');
      await host.keyboard.press('Escape');
    }
    await host.keyboard.press('Escape');
    await host.locator('.cc').waitFor({ state: 'detached' });
    assert.equal(await host.getByRole('button', { name: 'Connect or manage computers' }).evaluate((n) => n === document.activeElement), true);
    await guest.screenshot({ path: `/tmp/pocket-pairing-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS ${width === 1280 ? 'typed and pasted manual' : width === 390 ? 'camera' : 'QR photo'} pairing, boxed code entry, Admin, phone Settings, host-only ownership prompt${width === 390 ? ' after reload' : ''}, ${width === 320 ? 'No' : 'Yes and reverse approval'}, camera cleanup, errors and layout at ${width}px`);
  }
} finally {
  await browser?.close();
  for (const fn of cleanup.reverse()) await fn();
}
