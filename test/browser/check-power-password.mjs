// The Mac password sheet a phone sees for administrator power actions, against a throwaway server whose sudo, pmset,
// ioreg, osascript and shutdown are the fixture stub. No real authorization, sleep or shutdown happens.
// POWER_SHOTS=<folder> saves screenshots there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, until } from '../helpers/server.mjs';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const PASSWORD = 'fixture password';
// A phone on Wi-Fi: not this Mac's own browser and not the encrypted tunnel.
const PHONE = { 'x-forwarded-for': '192.168.1.50' };
const shots = process.env.POWER_SHOTS;
const cleanups = []; let browser;
try {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-power-password-'));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'power.json');
  const fixture = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const log = () => (fs.existsSync(`${file}.log`) ? fs.readFileSync(`${file}.log`, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
  fs.writeFileSync(file, JSON.stringify({ disabled: false, closed: false, password: PASSWORD }));
  const stub = fileURLToPath(new URL('../helpers/fake-power.mjs', import.meta.url));
  const server = await startServer({ after: (fn) => cleanups.unshift(fn) }, { env: { POCKET_DEV_PLATFORM: 'darwin', POCKET_DEV_POWER_FIXTURE: file,
    POCKET_DEV_PMSET: stub, POCKET_DEV_IOREG: stub, POCKET_DEV_OSASCRIPT: stub, POCKET_DEV_UPDATE_CHECK: stub, POCKET_DEV_SUDO: stub,
    POCKET_DEV_SCUTIL: stub, USER: 'fixture-user', POCKET_DEV_SHUTDOWN_BLOCKED_MS: '60000' } });
  const login = await server.login({ headers: PHONE });
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce', extraHTTPHeaders: PHONE });
    const [name, value] = login.cookie.split('='); await context.addCookies([{ name, value, url: server.base }]);
    await context.addInitScript(() => {
      localStorage.setItem('pd-welcome-shown', '1');
      const timeout = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => timeout(fn, delay === 15000 ? 50 : delay, ...args);
    });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(server.base); await page.evaluate(() => window.pocketDev.navigation.ready);
    const sheet = page.locator('.st-sheet');
    await page.locator('#settingsBtn').click(); await sheet.locator('[data-category="controls"]').click();
    const power = sheet.locator('.st-power .pw'), toggle = power.getByRole('switch', { name: 'Stay awake with the lid closed', exact: true });
    await toggle.waitFor(); await until(async () => !await toggle.isDisabled());
    await power.locator('.pw-row .pw-sub').filter({ hasText: 'asks for confirmation and the Mac password' }).waitFor();

    await toggle.click();
    const confirmation = power.locator('.pw-row .pw-confirm');
    const field = confirmation.getByLabel('Enter the password for fixture-user on Fixture Mac', { exact: true });
    await field.waitFor();
    assert.equal(await field.getAttribute('type'), 'password');
    assert.equal(await field.getAttribute('autocomplete'), 'current-password');
    assert.equal(await field.evaluate((node) => node === document.activeElement), true);
    assert.doesNotMatch(await confirmation.innerText(), /may ask for an administrator password on the Mac/);
    await confirmation.locator('.pw-pass-warn').filter({ hasText: 'crosses this Wi-Fi unencrypted' }).waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, `power-password-${width}.png`) });

    const runs = log().length;
    await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
    await confirmation.getByText('Enter the password to continue.', { exact: true }).waitFor();
    assert.equal(log().length, runs, 'an empty password is not sent');

    await field.fill('wrong guess');
    await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
    await confirmation.getByText("That password didn't work. Nothing was changed.", { exact: true }).waitFor();
    assert.equal(await confirmation.isVisible(), true); assert.equal(await field.inputValue(), '');
    assert.equal(await toggle.getAttribute('aria-checked'), 'false'); assert.equal(fixture().disabled, false);
    if (shots) await page.screenshot({ path: path.join(shots, `power-password-wrong-${width}.png`) });

    await field.fill(PASSWORD); await field.press('Enter');
    await until(async () => await toggle.getAttribute('aria-checked') === 'true');
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(fixture().disabled, true);
    const sudo = log().filter((item) => item.sudo);
    assert.equal(sudo.at(-1).stdin, `${PASSWORD}\n`); assert.equal(sudo.some((item) => item.sudo.join(' ').includes(PASSWORD)), false);
    assert.equal(log().some((item) => item.script), false, 'no prompt on the Mac');

    // Sleep with lid sleep off restores it first, so it asks for the password too.
    await power.getByRole('button', { name: /Put .* to sleep/ }).click();
    const sleep = power.locator('.pw-actions .pw-confirm');
    await sleep.getByLabel('Enter the password for fixture-user on Fixture Mac', { exact: true }).waitFor();
    await sleep.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Force shutdown from the blocked screen: only the GET is shaped into "blocked"; the POST reaches the server.
    await page.route('**/api/power', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...await response.json(), shutdown: { state: 'blocked', apps: ['Fixture app'] } } });
    });
    await page.evaluate(async () => (await window.pocketDev.power).showPowerScreen('mac-shutting-down', window.api, window.pocketDev.powerOptions));
    const screen = page.locator('.pw-screen');
    await screen.getByRole('button', { name: 'Force shut down…', exact: true }).click();
    const force = screen.locator('.pw-confirm').filter({ hasText: 'Force shut down?' });
    const forceField = force.getByLabel('Enter the password for fixture-user on Fixture Mac', { exact: true });
    await forceField.waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, `power-password-force-${width}.png`) });
    await forceField.fill('wrong guess'); await force.getByRole('button', { name: 'Yes, force it', exact: true }).click();
    await force.getByText("That password didn't work. Nothing was changed.", { exact: true }).waitFor();
    assert.equal(log().some((item) => item.forceShutdown), false, 'a wrong password shuts nothing down');
    await force.getByRole('button', { name: 'Cancel', exact: true }).click();
    await screen.getByRole('button', { name: /^Keep .* on$/ }).click(); await screen.waitFor({ state: 'detached' });
    await page.unroute('**/api/power');

    // Back to normal lid sleep for the next width.
    await toggle.click(); await field.fill(PASSWORD);
    await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
    await until(async () => await toggle.getAttribute('aria-checked') === 'false');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    await context.close(); console.log(`PASS phone Mac password sheet for lid, sleep and force shutdown; wrong password stays open; HTTP warning at ${width}px`);
  }
} finally { await browser?.close(); for (const cleanup of cleanups) await cleanup(); }
