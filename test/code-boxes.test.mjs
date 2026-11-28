import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS, INCOMPLETE_ADDRESS, emptyEntry, typeInto, eraseBack, pasteInto, toggleMode, readEntry, ipv4Parts } from '../public/code-boxes.js';

const code = (i) => ({ group: 'code', index: i }), octet = (i) => ({ group: 'address', index: i }), web = { group: 'web', index: 0 };
const typeAll = (state, at, text) => {
  let focus = at;
  for (const c of text) {
    const value = focus.group === 'web' ? state.web + c : focus.caret === 'end' ? state[focus.group][focus.index] + c : c;
    ({ state, focus } = typeInto(state, focus, value)); focus ??= web;
  }
  return { state, focus };
};
const filled = () => ({ ...emptyEntry(), code: [...'ABCDEFGH'], address: ['192', '168', '1', '24', '7777'] });

test('the boxes describe an 8-character code and a four-number address with a port', () => {
  assert.equal(FIELDS.code.length, 8);
  assert.deepEqual(FIELDS.address.map((s) => s.label), ['Address number 1 of 4', 'Address number 2 of 4', 'Address number 3 of 4', 'Address number 4 of 4', 'Port']);
  assert.deepEqual(FIELDS.address.map((s) => s.inputMode), ['decimal', 'decimal', 'decimal', 'decimal', 'numeric']);
  assert.equal(FIELDS.code[2].label, 'Code character 3 of 8');
});

test('a full invite line pasted anywhere fills the code boxes and the address boxes', () => {
  for (const [text, at] of [['192.168.1.24:58765  ABCD-EFGH', code(3)], ['http://192.168.1.24:58765/abcdefgh', octet(0)], ['192.168.1.24:58765 abcd efgh', code(0)]]) {
    const { state, focus } = pasteInto(emptyEntry(), at, text);
    assert.deepEqual(state.code, [...'ABCDEFGH'], text);
    assert.deepEqual(state.address, ['192', '168', '1', '24', '58765'], text);
    assert.equal(state.mode, 'ipv4');
    assert.deepEqual(focus, octet(4), 'nothing is empty, so focus lands on the last box');
  }
});

test('an invite with a web address fills the code and switches the address to the web field', () => {
  const { state, focus } = pasteInto(emptyEntry(), code(0), 'https://mac.example.com/ABCD-EFGH');
  assert.deepEqual(state.code, [...'ABCDEFGH']);
  assert.equal(state.mode, 'web'); assert.equal(state.web, 'https://mac.example.com');
  assert.equal(focus.group, 'web');
});

test('a whole code pasted fills all eight boxes and moves focus to the empty address', () => {
  const { state, focus } = pasteInto(emptyEntry(), code(5), 'abcd-efgh');
  assert.deepEqual(state.code, [...'ABCDEFGH']);
  assert.deepEqual(state.address, ['', '', '', '', '']);
  assert.deepEqual(focus, octet(0));
});

test('a partial code pasted fills from the current box', () => {
  const start = { ...emptyEntry(), code: ['A', 'B', '', '', '', '', '', ''] };
  const { state, focus } = pasteInto(start, code(2), 'cd e');
  assert.deepEqual(state.code, ['A', 'B', 'C', 'D', 'E', '', '', '']);
  assert.deepEqual(focus, code(5));
  assert.deepEqual(pasteInto(emptyEntry(), code(6), 'WXYZ').state.code, ['', '', '', '', '', '', 'W', 'X'], 'stops at the last box');
});

test('an address pasted into the code boxes goes to the address, not into code characters', () => {
  const { state, focus } = pasteInto(emptyEntry(), code(0), '192.168.1.24:7777');
  assert.deepEqual(state.code, ['', '', '', '', '', '', '', '']);
  assert.deepEqual(state.address, ['192', '168', '1', '24', '7777']);
  assert.deepEqual(focus, code(0), 'the code is still empty');
});

test('an IPv4 address pasted into an address box fills the four numbers and the port', () => {
  assert.deepEqual(pasteInto(emptyEntry(), octet(2), ' 10.0.0.5:7681 ').state.address, ['10', '0', '0', '5', '7681']);
  assert.deepEqual(pasteInto(emptyEntry(), octet(0), 'http://10.0.0.5:7681/').state.address, ['10', '0', '0', '5', '7681']);
});

test('non-IPv4 text pasted into an address box switches to the web field', () => {
  for (const text of ['laptop.example.com', 'https://192.168.1.24:7777', 'mac.local:7777']) {
    const { state, focus } = pasteInto(emptyEntry(), octet(1), text);
    assert.equal(state.mode, 'web', text); assert.equal(state.web, text);
    assert.deepEqual(focus, { ...web, caret: 'end' });
  }
  assert.equal(pasteInto({ ...emptyEntry(), mode: 'web' }, web, 'laptop.example.com'), null, 'plain text in the web field pastes natively');
});

test('typing a code character uppercases it and moves to the next box, across into the address', () => {
  let { state, focus } = typeInto(emptyEntry(), code(0), 'a');
  assert.equal(state.code[0], 'A'); assert.deepEqual(focus, code(1));
  ({ state, focus } = typeAll(emptyEntry(), code(0), 'abcdefgh'));
  assert.deepEqual(state.code, [...'ABCDEFGH']);
  assert.deepEqual(focus, octet(0));
});

test('characters outside the code alphabet are not inserted and the box keeps its value', () => {
  for (const c of ['0', 'O', 'o', '1', 'I', 'L', 'l', '-', '.', ' ', '!']) {
    const { state, focus } = typeInto(emptyEntry(), code(0), c);
    assert.equal(state.code[0], '', JSON.stringify(c)); assert.equal(focus.index, 0);
  }
  const start = { ...emptyEntry(), code: ['A', '', '', '', '', '', '', ''] };
  assert.equal(typeInto(start, code(0), '0').state.code[0], 'A', 'replacing a selected character with a rejected one keeps it');
  assert.equal(typeInto(start, code(0), 'A0').state.code[0], 'A');
});

test('typing into a filled box replaces it, wherever the caret was', () => {
  const start = { ...emptyEntry(), code: ['A', '', '', '', '', '', '', ''] };
  assert.equal(typeInto(start, code(0), 'AB').state.code[0], 'B');
  assert.equal(typeInto(start, code(0), 'BA').state.code[0], 'B');
});

test('backspace in an empty box moves back and clears the previous one', () => {
  const start = { ...emptyEntry(), code: ['A', 'B', '', '', '', '', '', ''] };
  const { state, focus } = eraseBack(start, code(2));
  assert.deepEqual(state.code.slice(0, 3), ['A', '', '']);
  assert.deepEqual(focus, { ...code(1), caret: 'end' });
  assert.deepEqual(eraseBack(filled(), octet(0)).state.code[7], '', 'from the first address box back into the code');
  assert.deepEqual(eraseBack({ ...emptyEntry(), address: ['192', '', '', '', ''] }, octet(1)).state.address[0], '19', 'a number loses its last digit');
  assert.deepEqual(eraseBack(emptyEntry(), code(0)).focus, code(0));
});

test('IPv4 typing advances on a dot, on three digits, and on a colon after the fourth number', () => {
  const { state, focus } = typeAll(emptyEntry(), octet(0), '192.168.1.24:7777');
  assert.deepEqual(state.address, ['192', '168', '1', '24', '7777']);
  assert.equal(state.mode, 'ipv4'); assert.equal(focus.index, 4);
  assert.deepEqual(typeAll(emptyEntry(), octet(0), '10002003').state.address, ['100', '020', '03', '', '']);
  assert.deepEqual(typeAll(emptyEntry(), octet(0), '.').state.address[0], '', 'a dot in an empty box does nothing');
  assert.deepEqual(typeInto({ ...emptyEntry(), address: ['', '168', '1', '24', '7777'] }, octet(0), '192.5').state.address, ['192', '5', '1', '24', '7777'], 'the dot after three digits is not a second advance');
  assert.deepEqual(typeAll(emptyEntry(), octet(4), '1234567').state.address[4], '12345', 'the port takes five digits');
});

test('a letter typed in a number box switches to the web field with nothing lost', () => {
  let { state, focus } = typeInto(emptyEntry(), octet(0), 'l');
  assert.equal(state.mode, 'web'); assert.equal(state.web, 'l');
  assert.deepEqual(focus, { ...web, caret: 'end' });
  ({ state } = typeAll(emptyEntry(), octet(0), '192.m'));
  assert.equal(state.web, '192.m');
  ({ state } = typeAll(emptyEntry(), octet(0), 'laptop.local'));
  assert.equal(state.web, 'laptop.local');
});

test('the web address toggle carries what was typed across', () => {
  let { state, focus } = toggleMode({ ...emptyEntry(), address: ['192', '168', '1', '24', '7777'] });
  assert.equal(state.mode, 'web'); assert.equal(state.web, '192.168.1.24:7777'); assert.equal(focus.group, 'web');
  ({ state, focus } = toggleMode(state));
  assert.equal(state.mode, 'ipv4'); assert.deepEqual(state.address, ['192', '168', '1', '24', '7777']);
  ({ state, focus } = toggleMode({ ...emptyEntry(), mode: 'web', web: 'laptop.example.com' }));
  assert.equal(state.mode, 'ipv4'); assert.deepEqual(state.address, ['', '', '', '', '']); assert.deepEqual(focus, octet(0));
  assert.equal(toggleMode(state).state.web, 'laptop.example.com', 'switching back keeps the web text');
});

test('read gives the code, a full address and a plain problem sentence', () => {
  assert.deepEqual(readEntry(filled()), { code: 'ABCDEFGH', host: 'http://192.168.1.24:7777', problem: '' });
  assert.deepEqual(readEntry({ ...filled(), address: ['127', '0', '0', '1', '7777'] }).problem, '', 'loopback is left to the server');
  assert.match(readEntry({ ...filled(), code: [...'ABCDEFG', ''] }).problem, /8-character code/);
  assert.equal(readEntry({ ...filled(), code: [...'ABCDEFG', ''] }).code, '');
  const partial = readEntry({ ...filled(), address: ['192', '168', '', '24', '7777'] });
  assert.deepEqual(partial, { code: 'ABCDEFGH', host: '', problem: INCOMPLETE_ADDRESS });
  assert.equal(readEntry({ ...filled(), address: ['192', '168', '1', '24', ''] }).problem, INCOMPLETE_ADDRESS);
  assert.deepEqual(readEntry({ ...filled(), mode: 'web', web: 'laptop.example.com' }), { code: 'ABCDEFGH', host: 'https://laptop.example.com', problem: '' });
  assert.match(readEntry({ ...filled(), mode: 'web', web: '' }).problem, /address of the host/);
  assert.match(readEntry({ ...filled(), address: ['999', '1', '1', '1', '7777'] }).problem, /does not look right/);
});

test('ipv4Parts reads only a plain or http IPv4 address', () => {
  assert.deepEqual(ipv4Parts('192.168.1.24'), ['192', '168', '1', '24', '']);
  for (const t of ['https://192.168.1.24', '192.168.1', 'laptop.local', '1.2.3.4.5']) assert.equal(ipv4Parts(t), null, t);
});
