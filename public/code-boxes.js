// Entry of a join code and a computer address, typed or pasted. Each part is one real input, so autofill, paste and
// screen readers work; the code field only looks boxed. Pure functions own the rules; connectionEntry is the DOM layer.
import { CODE_ALPHABET, CODE_LENGTH, isCode, parseInvite, hostAddress, shortAddress, inviteProblem } from './room-invite.js';

export const CODE_HINT = 'No 0, O, 1, I or L';
export const INCOMPLETE_ADDRESS = 'Type all four numbers of the address, like 192.168.1.24.';
export const MISSING_PORT = 'Type the port too, like 7777.';

// mode 'wifi' shows the address on a decimal keypad with a separate port; 'web' takes any address, port included.
export const emptyEntry = () => ({ code: '', address: '', port: '', mode: 'wifi' });

const HALF = CODE_LENGTH / 2;
const codeChars = (text) => [...text.toUpperCase()].filter((c) => CODE_ALPHABET.includes(c)).join('');
const groupCode = (code) => (code.length > HALF ? `${code.slice(0, HALF)} ${code.slice(HALF)}` : code);

// `raw` and `caret` are the code field's value and caret after an input event. Returns the code, the text to show,
// where the caret goes in it, and whether a character other than a separator was dropped.
export function codeInput(raw, caret, { prev = '', inputType = '' } = {}) {
  let before = codeChars(raw.slice(0, caret)), after = codeChars(raw.slice(caret));
  // Deleting only the display space would change nothing, so the key takes the character beyond the space.
  if (before + after === prev && inputType === 'deleteContentBackward') before = before.slice(0, -1);
  if (before + after === prev && inputType === 'deleteContentForward') after = after.slice(1);
  const code = (before + after).slice(0, CODE_LENGTH), at = Math.min(before.length, code.length);
  return {
    code,
    value: groupCode(code),
    caret: at + (at >= HALF && code.length > HALF ? 1 : 0),
    refused: [...raw.toUpperCase()].some((c) => !CODE_ALPHABET.includes(c) && !/[\s-]/.test(c)),
  };
}

// A letter, scheme or slash means a web address. On the Wi-Fi keypad a colon starts the port, and a comma is the
// decimal key in some regions.
export function addressInput(draft, text) {
  if (draft.mode === 'web' || /[a-z/]/i.test(text)) return { ...draft, mode: 'web', address: text };
  const t = text.replace(/,/g, '.'), colon = t.indexOf(':');
  if (colon < 0) return { ...draft, address: t };
  return { ...draft, address: t.slice(0, colon), port: t.slice(colon + 1).replace(/\D/g, '').slice(0, 5) || draft.port };
}

export const portInput = (draft, text) => ({ ...draft, port: text.replace(/\D/g, '').slice(0, 5) });

// null leaves the paste to the browser. An invite line or a whole code fills the code wherever it lands.
export function pasteInto(draft, field, text) {
  const invite = parseInvite(text);
  if (invite.code && (invite.host || isCode(text))) {
    return { ...(invite.host ? addressInput({ ...draft, mode: 'wifi' }, shortAddress(invite.host)) : draft), code: invite.code };
  }
  // Digits 2-9 are code characters and the port keeps only digits, so address text pasted there would be mangled.
  const misplaced = field === 'code' ? /[.:/]/.test(text) : field === 'port' && /\D/.test(text.trim());
  return misplaced ? addressInput({ ...draft, mode: 'wifi' }, text.trim()) : null;
}

// The port joins the web address, and a trailing port goes back to its own field, so nothing typed is lost.
export function toggleMode(draft) {
  if (draft.mode === 'wifi') return draft.address && draft.port ? { ...draft, mode: 'web', address: `${draft.address}:${draft.port}`, port: '' } : { ...draft, mode: 'web' };
  const split = /^([^/]*):(\d{1,5})$/.exec(draft.address);
  return split ? { ...draft, mode: 'wifi', address: split[1], port: split[2] } : { ...draft, mode: 'wifi' };
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
export function readEntry(draft) {
  const code = isCode(draft.code) ? draft.code : '';
  const address = draft.address.trim(), wifi = draft.mode === 'wifi';
  // The URL parser reads a short "192.168.1" as 192.168.0.1, so an unfinished address is caught here.
  const gap = !address ? '' : wifi && /^[\d.]+$/.test(address) && !IPV4.test(address) ? INCOMPLETE_ADDRESS : wifi && !draft.port ? MISSING_PORT : '';
  const host = !address || gap ? '' : hostAddress(wifi ? `${address}:${draft.port}` : address);
  return { code, host, problem: code && gap ? gap : inviteProblem({ host, code, allowLoopback: true }) };
}

const firstEmpty = (draft) => (!isCode(draft.code) ? 'code' : !draft.address.trim() ? 'address' : draft.mode === 'wifi' && !draft.port ? 'port' : null);

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
let ids = 0;
function input(attrs) {
  const n = el('input');
  for (const [k, v] of Object.entries({ type: 'text', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', ...attrs })) n.setAttribute(k, v);
  n.id = `cc-entry-${++ids}`;
  return n;
}
function field(cls, label, ...controls) {
  const wrap = el('div', cls), title = el('label', 'cc-entry-label', label);
  title.htmlFor = controls[0].id;
  wrap.append(title, ...controls);
  return wrap;
}
function setValue(node, value) {
  if (node.value === value) return;
  const at = node.selectionStart;
  node.value = value;
  if (document.activeElement === node) node.setSelectionRange(at, at);
}
const focusEnd = (node) => { node.focus(); node.setSelectionRange(node.value.length, node.value.length); };

export function connectionEntry({ draft, onSubmit }) {
  if (!draft.mode) Object.assign(draft, emptyEntry());
  // one-time-code would offer unrelated codes from Messages; this code comes from another screen, not an SMS.
  const code = input({ class: 'cc-entry-code', inputmode: 'text', autocapitalize: 'characters', maxlength: '120', 'aria-label': `Join code, ${CODE_LENGTH} characters` });
  const hint = el('p', 'cc-entry-hint');
  hint.id = `cc-entry-${++ids}`; hint.setAttribute('aria-live', 'polite');
  code.setAttribute('aria-describedby', hint.id);
  const address = input({}), port = input({ inputmode: 'numeric', placeholder: '7777' });
  const portField = field('cc-entry-field cc-entry-port', 'Port', port);
  const toggle = el('button', 'cc-entry-toggle'); toggle.type = 'button';
  const element = el('div', 'cc-entry');
  const where = el('div', 'cc-entry-where');
  where.append(field('cc-entry-field', 'Computer address', address), portField);
  element.append(field('cc-entry-field', 'Code', code, hint), where, toggle);
  const nodes = { code, address, port };

  function render() {
    const web = draft.mode === 'web';
    setValue(code, groupCode(draft.code)); setValue(address, draft.address); setValue(port, draft.port);
    address.inputMode = web ? 'url' : 'decimal';
    address.placeholder = web ? 'laptop.example.com or https://…' : '192.168.1.24';
    portField.hidden = web;
    toggle.textContent = web ? 'Use a Wi-Fi address instead' : 'Use a web address instead';
  }
  function typeCode(inputType) {
    const r = codeInput(code.value, code.selectionEnd, { prev: draft.code, inputType });
    draft.code = r.code;
    code.value = r.value;
    code.setSelectionRange(r.caret, r.caret);
    hint.textContent = r.refused ? CODE_HINT : '';
  }

  // Rewriting the value mid-composition duplicates letters on Android keyboards, so the code settles on compositionend.
  code.addEventListener('input', (event) => { if (!event.isComposing) typeCode(event.inputType); });
  code.addEventListener('compositionend', () => typeCode(''));
  address.addEventListener('input', () => {
    const typed = address.value;
    Object.assign(draft, addressInput(draft, typed));
    render();
    if (draft.mode === 'wifi' && typed.includes(':')) focusEnd(port);
  });
  port.addEventListener('input', () => { Object.assign(draft, portInput(draft, port.value)); render(); });
  port.addEventListener('keydown', (event) => { if (event.key === 'Backspace' && !port.value) { event.preventDefault(); focusEnd(address); } });
  element.addEventListener('paste', (event) => {
    const name = Object.keys(nodes).find((k) => nodes[k] === event.target);
    const next = name && pasteInto(draft, name, event.clipboardData?.getData('text') ?? '');
    if (!next) return;
    event.preventDefault();
    Object.assign(draft, next);
    hint.textContent = '';
    render();
    focusEnd(nodes[firstEmpty(draft)] ?? event.target);
  });
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && event.target.tagName === 'INPUT') { event.preventDefault(); onSubmit?.(); }
  });
  toggle.addEventListener('click', () => { Object.assign(draft, toggleMode(draft)); render(); focusEnd(address); });
  render();

  return {
    element,
    read: () => readEntry(draft),
    focus: () => focusEnd(nodes[firstEmpty(draft) ?? 'code']),
  };
}
