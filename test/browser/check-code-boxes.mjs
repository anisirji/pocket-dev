// Guided code and address boxes, typed and pasted with a real keyboard and clipboard, at phone and desktop widths.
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
    const box = (name) => tab.getByLabel(name, { exact: true });
    const codeBox = (n) => box(`Code character ${n} of 8`);
    const focused = () => tab.evaluate(() => document.activeElement.getAttribute('aria-label'));
    const values = (selector) => tab.locator(selector).evaluateAll((nodes) => nodes.map((n) => n.value));
    const codes = () => values('.cc-boxes-code input'), address = () => values('.cc-boxes-ip input');
    const read = () => tab.evaluate(() => window.entry.read());
    const paste = (label, text) => box(label).evaluate((node, value) => {
      const data = new DataTransfer(); data.setData('text/plain', value);
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
    await open();

    await codeBox(1).click();
    await tab.keyboard.type('ab0cd O2345');
    assert.deepEqual(await codes(), [...'ABCD2345'], 'typing fills and advances, characters outside the alphabet are dropped');
    assert.equal(await focused(), 'Address number 1 of 4', 'a full code moves on to the address');
    assert.match((await read()).problem, /all four address numbers/);
    await tab.keyboard.type('192.168.1.24:7777');
    assert.deepEqual(await address(), ['192', '168', '1', '24', '7777']);
    assert.equal(await focused(), 'Port');
    assert.deepEqual(await read(), { code: 'ABCD2345', host: 'http://192.168.1.24:7777', problem: '' });

    await codeBox(8).click();
    await tab.keyboard.press('Backspace');
    assert.equal((await codes())[7], '', 'Backspace clears a filled box');
    await tab.keyboard.press('Backspace');
    assert.deepEqual(await codes(), [...'ABCD23', '', ''], 'Backspace in an empty box clears the previous one');
    assert.equal(await focused(), 'Code character 7 of 8');
    await tab.keyboard.press('ArrowLeft'); await tab.keyboard.press('ArrowLeft');
    assert.equal(await focused(), 'Code character 5 of 8');
    await tab.keyboard.press('ArrowRight');
    assert.equal(await focused(), 'Code character 6 of 8');
    await tab.keyboard.type('W');
    assert.equal((await codes())[5], 'W', 'focus selects the box so typing replaces it');
    await box('Port').click();
    await tab.keyboard.press('Enter');
    assert.equal(await tab.evaluate(() => window.submits), 1, 'Enter submits');

    const ring = await box('Port').evaluate((n) => { const s = getComputedStyle(n); return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, accent: getComputedStyle(document.querySelector('.cc')).getPropertyValue('--accent').trim() }; });
    assert.equal(ring.style, 'solid'); assert.equal(ring.width, '2px');
    const sizes = await tab.locator('.cc-entry input:not([hidden])').evaluateAll((nodes) => nodes.map((n) => ({ h: n.getBoundingClientRect().height, f: parseFloat(getComputedStyle(n).fontSize) })));
    assert.ok(sizes.every((s) => s.h >= 44 && s.f >= 16), `boxes are tall and large enough: ${JSON.stringify(sizes)}`);
    const overflow = await tab.evaluate(() => ({
      page: document.documentElement.scrollWidth > innerWidth + 1,
      body: (() => { const b = document.querySelector('.rs-body'); return b.scrollWidth > b.clientWidth + 1; })(),
      boxes: [...document.querySelectorAll('.cc-boxes input')].some((n) => n.getBoundingClientRect().right > document.querySelector('.rs-body').getBoundingClientRect().right),
    }));
    assert.deepEqual(overflow, { page: false, body: false, boxes: false }, 'no horizontal overflow');
    await tab.screenshot({ path: `/tmp/pocket-code-boxes-${width}.png` });

    await tab.evaluate(() => window.mount());
    assert.deepEqual(await codes(), [...'ABCD2W', '', ''], 'the same draft restores what was typed');

    await open();
    await tab.evaluate(() => navigator.clipboard.writeText('192.168.1.24:58765  ABCD-EFGH'));
    await codeBox(3).click();
    await tab.keyboard.press('ControlOrMeta+V');
    assert.deepEqual(await codes(), [...'ABCDEFGH'], 'a real clipboard paste of an invite line fills the code');
    assert.deepEqual(await address(), ['192', '168', '1', '24', '58765'], 'and the address');
    assert.equal(await focused(), 'Port');

    await open();
    await paste('Code character 1 of 8', 'http://192.168.1.24:58765/abcdefgh');
    assert.deepEqual([await codes(), await address()], [[...'ABCDEFGH'], ['192', '168', '1', '24', '58765']]);
    await open();
    await paste('Code character 1 of 8', '10.0.0.5:7681');
    assert.deepEqual(await codes(), ['', '', '', '', '', '', '', ''], 'an address pasted into the code goes to the address');
    assert.deepEqual(await address(), ['10', '0', '0', '5', '7681']);
    assert.equal(await focused(), 'Code character 1 of 8', 'focus goes to the empty code');
    await paste('Code character 1 of 8', 'abc');
    assert.deepEqual(await codes(), [...'ABC', '', '', '', '', '']);
    assert.equal(await focused(), 'Code character 4 of 8');

    await open();
    await box('Address number 1 of 4').click();
    await tab.keyboard.type('laptop.local:7777');
    assert.equal(await box('Web address').inputValue(), 'laptop.local:7777', 'a letter in a number box switches to the web field with nothing lost');
    assert.equal(await focused(), 'Web address');
    assert.equal(await tab.locator('.cc-boxes-ip').isVisible(), false);
    assert.equal((await read()).host, 'http://laptop.local:7777', 'a host with a port is read as http, like hostAddress');
    await tab.getByRole('button', { name: 'Use a Wi-Fi address instead' }).click();
    assert.equal(await focused(), 'Address number 1 of 4');
    await tab.keyboard.type('10.0.0.5:7681');
    await tab.getByRole('button', { name: 'Use a web address instead' }).click();
    assert.equal(await box('Web address').inputValue(), '10.0.0.5:7681', 'the toggle carries the typed address into the web field');
    await box('Web address').fill('192.168.1.9:7777');
    await tab.getByRole('button', { name: 'Use a Wi-Fi address instead' }).click();
    assert.deepEqual(await address(), ['192', '168', '1', '9', '7777'], 'a full IPv4 web address goes back into the boxes');
    await paste('Address number 2 of 4', 'https://mac.example.com');
    assert.equal(await box('Web address').inputValue(), 'https://mac.example.com', 'non-IPv4 text pasted into a number box switches to the web field');
    assert.equal(await focused(), 'Web address');

    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS code boxes at ${width}px`);
  }
} finally {
  await browser?.close();
  for (const fn of cleanup.reverse()) await fn();
}
