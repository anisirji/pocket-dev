import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE_HINT, INCOMPLETE_ADDRESS, MISSING_PORT, emptyEntry, codeInput, addressInput, portInput, pasteInto, toggleMode, readEntry } from '../public/code-boxes.js';

// Types each character at the end, as a keyboard would, feeding back the shown value and caret.
const typeCode = (text, start = { code: '', value: '' }) => {
  let r = { ...start, caret: start.value.length };
  for (const c of text) {
    const raw = r.value.slice(0, r.caret) + c + r.value.slice(r.caret);
    r = codeInput(raw, r.caret + 1, { prev: r.code, inputType: 'insertText' });
  }
  return r;
};
const filled = () => ({ ...emptyEntry(), code: 'ABCDEFGH', address: '192.168.1.24', port: '7777' });

test('a full invite line pasted into any field fills the code, the address and the port', () => {
  for (const field of ['code', 'address', 'port']) {
    for (const text of ['192.168.1.24:58765  ABCD-EFGH', 'http://192.168.1.24:58765/abcdefgh', '192.168.1.24:58765 abcd efgh']) {
      assert.deepEqual(pasteInto(emptyEntry(), field, text), { code: 'ABCDEFGH', address: '192.168.1.24', port: '58765', mode: 'wifi' }, `${field}: ${text}`);
    }
  }
});

test('an invite with a web address fills the code and switches to a web address', () => {
  assert.deepEqual(pasteInto(emptyEntry(), 'code', 'https://mac.example.com/ABCD-EFGH'), { code: 'ABCDEFGH', address: 'https://mac.example.com', port: '', mode: 'web' });
});

test('a whole code pasted alone fills the code and leaves the address as it was', () => {
  const start = { ...emptyEntry(), address: '10.0.0.5', port: '7681' };
  for (const field of ['code', 'address']) assert.deepEqual(pasteInto(start, field, ' abcd-efgh '), { ...start, code: 'ABCDEFGH' }, field);
});

test('address text pasted into the code goes to the address, never into code characters', () => {
  assert.deepEqual(pasteInto(emptyEntry(), 'code', '192.168.1.24:7777'), { code: '', address: '192.168.1.24', port: '7777', mode: 'wifi' });
  assert.deepEqual(pasteInto(emptyEntry(), 'code', 'laptop.example.com'), { code: '', address: 'laptop.example.com', port: '', mode: 'web' });
  assert.deepEqual(pasteInto(emptyEntry(), 'port', '10.0.0.5:7681'), { code: '', address: '10.0.0.5', port: '7681', mode: 'wifi' });
});

test('anything else pasted is left to the browser and the input rules', () => {
  assert.equal(pasteInto(emptyEntry(), 'code', 'abc'), null);
  assert.equal(pasteInto(emptyEntry(), 'address', '192.168.1.24:7777'), null);
  assert.equal(pasteInto(emptyEntry(), 'port', '7777'), null);
});

test('typing groups the code 4 + 4 with a display-only space and the caret after the typed character', () => {
  assert.deepEqual(typeCode('abcd'), { code: 'ABCD', value: 'ABCD', caret: 4, refused: false });
  assert.deepEqual(typeCode('abcde'), { code: 'ABCDE', value: 'ABCD E', caret: 6, refused: false });
  assert.deepEqual(typeCode('abcdefgh'), { code: 'ABCDEFGH', value: 'ABCD EFGH', caret: 9, refused: false });
  assert.equal(typeCode('abcdefghjk').code, 'ABCDEFGH', 'a ninth character is dropped');
});

test('typing in the middle keeps the caret right after the new character across the regrouping', () => {
  // "ABCE FGH" with the caret after C; typing D pushes E across the group space.
  assert.deepEqual(codeInput('ABCDE FGH', 4, { prev: 'ABCEFGH', inputType: 'insertText' }), { code: 'ABCDEFGH', value: 'ABCD EFGH', caret: 5, refused: false });
  assert.deepEqual(codeInput('AXBCD EFG', 2, { prev: 'ABCDEFG', inputType: 'insertText' }), { code: 'AXBCDEFG', value: 'AXBC DEFG', caret: 2, refused: false });
});

test('Backspace and Delete across the group space remove the character beyond it', () => {
  // The browser deleted only the space from "ABCD EFGH": caret was after it.
  assert.deepEqual(codeInput('ABCDEFGH', 4, { prev: 'ABCDEFGH', inputType: 'deleteContentBackward' }), { code: 'ABCEFGH', value: 'ABCE FGH', caret: 3, refused: false });
  assert.deepEqual(codeInput('ABCDEFGH', 4, { prev: 'ABCDEFGH', inputType: 'deleteContentForward' }), { code: 'ABCDFGH', value: 'ABCD FGH', caret: 5, refused: false });
  assert.deepEqual(codeInput('ABCD ', 5, { prev: 'ABCDE', inputType: 'deleteContentBackward' }), { code: 'ABCD', value: 'ABCD', caret: 4, refused: false }, 'an ordinary Backspace');
});

test('characters outside the code alphabet are dropped and flag the hint; separators are dropped quietly', () => {
  for (const c of ['0', 'O', 'o', '1', 'I', 'i', 'L', 'l', '.', '!', ':', '_']) {
    const r = codeInput(`AB${c}`, 3, { prev: 'AB', inputType: 'insertText' });
    assert.deepEqual([r.code, r.caret, r.refused], ['AB', 2, true], JSON.stringify(c));
  }
  for (const c of ['-', ' ']) assert.equal(codeInput(`AB${c}`, 3, { prev: 'AB' }).refused, false, JSON.stringify(c));
  assert.equal(CODE_HINT, 'No 0, O, 1, I or L');
});

test('an IPv4 address with a port splits into the address and the port', () => {
  assert.deepEqual(addressInput(emptyEntry(), '192.168.1.24:7777'), { ...emptyEntry(), address: '192.168.1.24', port: '7777' });
  assert.deepEqual(addressInput({ ...emptyEntry(), port: '7777' }, '192.168.1.24:'), { ...emptyEntry(), address: '192.168.1.24', port: '7777' }, 'a bare colon keeps the port');
  assert.deepEqual(addressInput(emptyEntry(), '192,168,1,24'), { ...emptyEntry(), address: '192.168.1.24' }, 'a decimal comma is a dot');
  assert.equal(portInput(emptyEntry(), '77a77777').port, '77777');
});

test('a hostname or https address switches to web mode, keeps the text, and is read as given', () => {
  for (const [text, host] of [['laptop.example.com', 'https://laptop.example.com'], ['https://abc.trycloudflare.com', 'https://abc.trycloudflare.com'], ['mac.local:7777', 'http://mac.local:7777']]) {
    const draft = addressInput({ ...emptyEntry(), code: 'ABCDEFGH', port: '7777' }, text);
    assert.deepEqual([draft.mode, draft.address], ['web', text], text);
    assert.deepEqual(readEntry(draft), { code: 'ABCDEFGH', host, problem: '' }, text);
  }
  assert.equal(addressInput({ ...emptyEntry(), mode: 'web' }, '10.0.0.5:7681').address, '10.0.0.5:7681', 'web mode never splits');
});

test('the toggle carries the address and port across both ways', () => {
  let draft = toggleMode(filled());
  assert.deepEqual(draft, { ...filled(), mode: 'web', address: '192.168.1.24:7777', port: '' });
  draft = toggleMode(draft);
  assert.deepEqual(draft, filled());
  draft = toggleMode({ ...filled(), mode: 'web', address: 'https://laptop.example.com' });
  assert.deepEqual([draft.mode, draft.address, draft.port], ['wifi', 'https://laptop.example.com', '7777'], 'text that is not an address and port stays whole');
});

test('read gives the code, a full address and a plain problem sentence', () => {
  assert.deepEqual(readEntry(filled()), { code: 'ABCDEFGH', host: 'http://192.168.1.24:7777', problem: '' });
  assert.deepEqual(readEntry({ ...filled(), address: '127.0.0.1' }).problem, '', 'loopback is allowed for test setups');
  const short = readEntry({ ...filled(), code: 'ABCDEFG' });
  assert.equal(short.code, '');
  assert.match(short.problem, /8-character code/);
  assert.match(readEntry({ ...filled(), address: '' }).problem, /address of the host/);
  assert.deepEqual(readEntry({ ...filled(), port: '' }), { code: 'ABCDEFGH', host: '', problem: MISSING_PORT });
  assert.deepEqual(readEntry({ ...filled(), address: '192.168.1' }), { code: 'ABCDEFGH', host: '', problem: INCOMPLETE_ADDRESS });
  assert.match(readEntry({ ...filled(), address: '999.1.1.1' }).problem, /does not look right/);
  assert.match(readEntry({ ...filled(), code: '', port: '' }).problem, /8-character code/, 'the code comes first');
});
