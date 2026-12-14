import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startServer, pause } from '../helpers/server.mjs';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups = [], t = { after: (fn) => cleanups.push(fn) };
let browser;
try {
  const fake = fileURLToPath(new URL('../helpers/fake-claude.mjs', import.meta.url));
  const server = await startServer(t, { env: { POCKET_DEV_CLAUDE: fake } });
  await server.local('POST', '/api/permissions/setup', { status: 'skipped' });
  assert.equal((await server.local('GET', '/api/setup/status')).status, 200);
  assert.equal((await server.local('GET', '/api/setup/browser')).status, 200);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(server.admin + '#devices');
    await page.getByRole('button', { name: 'Connect or manage computers' }).click();
    const computer = page.locator('.cc-computer').first(); await computer.waitFor();
    const contrast = await computer.evaluate((node) => {
      const luminance = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number).map((n) => n / 255).map((n) => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
      const css = getComputedStyle(node), a = luminance(css.color), b = luminance(css.backgroundColor);
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    });
    assert.ok(contrast >= 4.5, `computer row text contrast is readable (${contrast})`);
    assert.equal(await page.locator('.cc-resources').count(), 0, 'Admin never leaves unsupported resource readings loading');
    await computer.click();
    await page.getByRole('button', { name: 'Manage AI Tools' }).click();
    await page.locator('.cc .sx-providers').waitFor();
    assert.equal(page.url(), server.admin + '/#devices', 'AI tools stays inside Admin');
    assert.equal(await page.locator('.cc .sx-tool input[role="switch"]').count(), 4, 'all AI switches are on one page');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.cc .sx-tool label')).display === 'flex');
    assert.equal(await page.locator('.cc .rs-head h2').innerText(), 'AI Tools');
    await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Manage AI Tools' }).waitFor();
    await pause(3200);
    assert.equal(await page.locator('.cc .sx-providers').count(), 0, 'closed AI Tools cannot reappear through polling');
    await page.screenshot({ path: `/tmp/pocket-admin-ai-tools-${width}.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS Admin AI Tools navigation, provider/back, dark rows and polling cleanup at ${width}px`);
  }
} finally { await browser?.close(); for (const cleanup of cleanups.reverse()) await cleanup(); }
