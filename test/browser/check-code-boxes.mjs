// The connection entry, typed and pasted with a real keyboard and clipboard, at phone and desktop widths.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, REPO } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanup = [], t = { after: (fn) => cleanup.push(fn) };
const tokens = /<style>\s*(:root\s*{[^}]*})/.exec(fs.readFileSync(path.join(REPO, 'public/index.html'), 'utf8'))[1];
const page = (base) => `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<style>${tokens} * { box-sizing: border-box; } body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.3 system-ui, sans-serif; }</style>
<link rel="stylesheet" href="${base}/room.css"><link rel="stylesheet" href="${base}/settings.css"><link rel="stylesheet" href="${base}/connected-computers.css">
</head><body><div class="rs cc"><div class="rs-body"><details class="cc-manual" open><summary>Enter connection details instead</summary><div id="mount"></div></details></div></div>
<script type="module">
import { connectionEntry } from '${base}/code-boxes.js';
window.draft = {}; window.submits = 0;
window.mount = () => { const entry = connectionEntry({ draft: window.draft, onSubmit: () => window.submits++ }); document.getElementById('mount').replaceChildren(entry.element); window.entry = entry; };
window.mount(); window.ready = true;
</script></body></html>`;
let browser;
try {
  const server = await startServer(t);
  const login = await server.login();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const [name, value] = login.cookie.split('='); await context.addCookies([{ name, value, url: server.base }]);
    const tab = await context.newPage(), errors = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    const url = `${server.base}/code-boxes-check.html`;
    await tab.route(url, (route) => route.fulfill({ contentType: 'text/html', body: page(server.base) }));
    const open = async () => { await tab.goto(url); await tab.waitForFunction(() => window.ready); };
    const code = tab.getByRole('textbox', { name: 'Join code, 8 characters' });
    const address = tab.getByRole('textbox', { name: 'Computer address' });
    const port = tab.getByRole('textbox', { name: 'Port' });
    const hint = tab.locator('.cc-entry-hint');
    const toWeb = tab.getByRole('button', { name: 'Use a web address instead' }), toWifi = tab.getByRole('button', { name: 'Use a Wi-Fi address instead' });
    const caret = () => code.evaluate((n) => [n.selectionStart, n.selectionEnd]);
    const focused = () => tab.evaluate(() => document.activeElement.id);
    const idOf = (locator) => locator.evaluate((n) => n.id);
    const read = () => tab.evaluate(() => window.entry.read());
    const clipboardPaste = async (locator, text) => {
      await tab.evaluate((v) => navigator.clipboard.writeText(v), text);
      await locator.click();
      await tab.keyboard.press('ControlOrMeta+V');
    };
    await open();

    assert.equal(await tab.getByText('Code', { exact: true }).count(), 1, 'the code has a visible label');
    await code.click();
    await tab.keyboard.type('ab');
    await tab.keyboard.type('0');
    assert.equal(await code.inputValue(), 'AB', 'a refused character is not inserted');
    assert.equal(await hint.textContent(), 'No 0, O, 1, I or L');
    assert.ok(await hint.isVisible(), 'the hint shows near the field');
    assert.equal(await code.getAttribute('aria-describedby'), await idOf(hint));
    await tab.keyboard.type('cdO');
    assert.equal(await code.inputValue(), 'ABCD');
    await tab.keyboard.type('efgh');
    assert.equal(await code.inputValue(), 'ABCD EFGH', 'typing groups 4 + 4');
    assert.equal(await hint.isVisible(), false, 'the hint clears on the next accepted character');
    assert.equal(await code.evaluate((n) => n.scrollLeft), 0, 'the full code fits its cells without scrolling');

    for (let i = 0; i < 4; i++) await tab.keyboard.press('ArrowLeft');
    assert.deepEqual(await caret(), [5, 5], 'caret sits just after the group space');
    await tab.keyboard.press('Backspace');
    assert.equal(await code.inputValue(), 'ABCE FGH', 'Backspace across the space removes the character before it');
    assert.deepEqual(await caret(), [3, 3]);
    await tab.keyboard.type('D');
    assert.equal(await code.inputValue(), 'ABCD EFGH');
    assert.deepEqual(await caret(), [5, 5], 'the caret follows the typed character across the regrouping');
    await tab.keyboard.press('Enter');
    assert.equal(await tab.evaluate(() => window.submits), 1, 'Enter submits');

    await address.click();
    assert.equal(await address.getAttribute('inputmode'), 'decimal');
    await tab.keyboard.type('192.168.1.24:7777');
    assert.deepEqual([await address.inputValue(), await port.inputValue()], ['192.168.1.24', '7777'], 'a typed colon moves on to the port');
    assert.equal(await focused(), await idOf(port));
    assert.deepEqual(await read(), { code: 'ABCDEFGH', host: 'http://192.168.1.24:7777', problem: '' });
    for (let i = 0; i < 5; i++) await tab.keyboard.press('Backspace');
    assert.equal(await focused(), await idOf(address), 'Backspace in an empty port goes back to the address');
    assert.equal((await read()).problem, 'Type the port too, like 7777.');
    await tab.keyboard.press('Enter');
    assert.equal(await tab.evaluate(() => window.submits), 2, 'Enter submits from the address too');

    await code.focus();
    const ring = await code.evaluate((n) => { const s = getComputedStyle(n); return [s.outlineStyle, s.outlineWidth]; });
    assert.deepEqual(ring, ['solid', '2px'], 'focus ring is visible');
    const sizes = await tab.locator('.cc-entry input:visible, .cc-entry button').evaluateAll((nodes) => nodes.map((n) => ({ h: n.getBoundingClientRect().height, f: parseFloat(getComputedStyle(n).fontSize) })));
    assert.ok(sizes.every((s) => s.h >= 44 && s.f >= 16), `controls are tall and large enough: ${JSON.stringify(sizes)}`);
    const overflow = await tab.evaluate(() => {
      const body = document.querySelector('.rs-body'), right = body.getBoundingClientRect().right;
      return { page: document.documentElement.scrollWidth > innerWidth + 1, body: body.scrollWidth > body.clientWidth + 1, controls: [...document.querySelectorAll('.cc-entry input, .cc-entry button')].some((n) => n.getBoundingClientRect().right > right) };
    });
    assert.deepEqual(overflow, { page: false, body: false, controls: false }, 'no horizontal overflow');
    await tab.screenshot({ path: `/tmp/pocket-code-boxes-${width}.png` });

    await tab.evaluate(() => window.mount());
    assert.deepEqual([await code.inputValue(), await address.inputValue(), await port.inputValue()], ['ABCD EFGH', '192.168.1.24', ''], 'the same draft restores what was typed');

    for (const target of [code, address, port]) {
      await open();
      await clipboardPaste(target, '192.168.1.24:58765  ABCD-EFGH');
      assert.deepEqual([await code.inputValue(), await address.inputValue(), await port.inputValue()], ['ABCD EFGH', '192.168.1.24', '58765'], 'a real clipboard paste of an invite line fills everything');
    }
    await open();
    await clipboardPaste(code, 'http://192.168.1.24:58765/abcdefgh');
    assert.deepEqual(await read(), { code: 'ABCDEFGH', host: 'http://192.168.1.24:58765', problem: '' });
    await open();
    await clipboardPaste(code, '10.0.0.5:7681');
    assert.deepEqual([await code.inputValue(), await address.inputValue(), await port.inputValue()], ['', '10.0.0.5', '7681'], 'an address pasted into the code goes to the address');
    assert.equal(await focused(), await idOf(code), 'focus stays on the empty code');
    await clipboardPaste(code, 'abcd-efgh');
    assert.equal(await code.inputValue(), 'ABCD EFGH', 'a whole code pasted alone fills the code');

    await open();
    await code.fill('ABCDEFGH');
    await address.click();
    await tab.keyboard.type('laptop.example.com');
    assert.equal(await port.isVisible(), false, 'a web address hides the port');
    assert.equal(await address.getAttribute('inputmode'), 'url');
    assert.equal(await address.getAttribute('placeholder'), 'laptop.example.com or https://…');
    assert.deepEqual(await read(), { code: 'ABCDEFGH', host: 'https://laptop.example.com', problem: '' });
    await toWifi.click();
    assert.equal(await port.isVisible(), true);
    assert.equal(await address.getAttribute('inputmode'), 'decimal');
    assert.equal(await address.inputValue(), 'laptop.example.com', 'switching back keeps the typed text');
    await address.fill('10.0.0.5');
    await port.fill('7681');
    await toWeb.click();
    assert.equal(await address.inputValue(), '10.0.0.5:7681', 'the port joins the web address');
    assert.equal(await focused(), await idOf(address));
    await toWifi.click();
    assert.deepEqual([await address.inputValue(), await port.inputValue()], ['10.0.0.5', '7681'], 'and comes back out of it');
    assert.deepEqual(await read(), { code: 'ABCDEFGH', host: 'http://10.0.0.5:7681', problem: '' });
    await tab.screenshot({ path: `/tmp/pocket-code-boxes-${width}-wifi.png` });
    await toWeb.click();
    await tab.screenshot({ path: `/tmp/pocket-code-boxes-${width}-web.png` });

    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS code entry at ${width}px`);
  }
} finally {
  await browser?.close();
  for (const fn of cleanup.reverse()) await fn();
}
