// Phone and desktop check of the one-time name question.
import assert from 'node:assert/strict';
import path from 'node:path';
import { startServer, pause } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
const shots = process.env.SCREENSHOT_DIR;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  for (const [width, scheme] of [[390, 'dark'], [1280, 'light']]) {
    const s = await startServer(t, { displayName: null });
    const { cookie } = await s.login();
    const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: scheme });
    const [name, value] = cookie.split('='); await context.addCookies([{ name, value, url: s.base }]);
    await context.addInitScript(() => localStorage.setItem('pd-welcome-shown', '1'));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.goto(s.base);
    const dialog = page.getByRole('dialog', { name: 'What should we call you?' });
    await dialog.waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, `name-prompt-${width}.png`) });
    const field = dialog.getByRole('textbox', { name: 'Your name' });
    await field.fill('   ');
    await dialog.getByRole('button', { name: 'Save' }).click();
    assert.ok(await dialog.isVisible(), 'a blank name is not accepted');
    await field.fill('Aniket');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await s.request('GET', '/api/profile', { cookie })).data.name, 'Aniket');
    await page.reload();
    await pause(800);
    assert.equal(await page.getByRole('dialog', { name: 'What should we call you?' }).count(), 0, 'asked only once');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('name prompt: ok');
} finally {
  await browser?.close();
  for (const fn of cleanups.reverse()) await fn();
}
