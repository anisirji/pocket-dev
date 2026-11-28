// Guided entry of a connection code and computer address, one box per character or number.
// Pure functions own the typing rules so tests drive them without a DOM; connectionEntry is the thin DOM layer.
import { CODE_ALPHABET, CODE_LENGTH, normalizeCode, isCode, parseInvite, hostAddress, shortAddress, inviteProblem } from './room-invite.js';

const digit = (c) => (c >= '0' && c <= '9' ? c : '');
const codeChar = (c) => (CODE_ALPHABET.includes(c.toUpperCase()) ? c.toUpperCase() : '');

// `char` returns what a typed character stores ('' when not accepted); `advance` lists separators that move on;
// `other` says what a character that is neither does: 'reject' drops it, 'web' switches the address to a web address.
export const FIELDS = {
  code: Array.from({ length: CODE_LENGTH }, (_, i) => ({ max: 1, char: codeChar, advance: '', other: 'reject', label: `Code character ${i + 1} of ${CODE_LENGTH}`, inputMode: 'text', placeholder: '' })),
  address: [
    ...['192', '168', '1', '24'].map((placeholder, i) => ({ max: 3, char: digit, advance: i === 3 ? '.:' : '.', other: 'web', label: `Address number ${i + 1} of 4`, inputMode: 'decimal', placeholder })),
    { max: 5, char: digit, advance: '', other: 'web', label: 'Port', inputMode: 'numeric', placeholder: '7777' },
  ],
};

export const INCOMPLETE_ADDRESS = 'Type all four address numbers and the port, like 192.168.1.24 : 7777.';

export const emptyEntry = () => ({ mode: 'ipv4', code: FIELDS.code.map(() => ''), address: FIELDS.address.map(() => ''), web: '' });

const IPV4 = /^(?:http:\/\/)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?\/?$/i;
export const ipv4Parts = (text) => { const m = IPV4.exec(String(text).trim()); return m ? [m[1], m[2], m[3], m[4], m[5] || ''] : null; };

const addressText = (values) => {
  const octets = values.slice(0, 4);
  while (octets.length && !octets.at(-1)) octets.pop();
  return octets.join('.') + (values[4] ? `:${values[4]}` : '');
};

// Every focusable place in reading order: the code boxes, then the address boxes or the single web field.
export const slots = (state) => [
  ...FIELDS.code.map((_, index) => ({ group: 'code', index })),
  ...(state.mode === 'web' ? [{ group: 'web', index: 0 }] : FIELDS.address.map((_, index) => ({ group: 'address', index }))),
];
const slotIndex = (state, at) => slots(state).findIndex((s) => s.group === at.group && s.index === at.index);
const isEmpty = (state, s) => !(s.group === 'web' ? state.web.trim() : state[s.group][s.index]);

export function neighbor(state, at, step) {
  const all = slots(state);
  return all[Math.min(all.length - 1, Math.max(0, slotIndex(state, at) + step))];
}

function withAddress(state, text) {
  const parts = ipv4Parts(text);
  return parts ? { ...state, mode: 'ipv4', address: parts } : { ...state, mode: 'web', web: text };
}

// Writes `text` into a box group from `start`, as typing would: accepted characters fill a box and move on when it is
// full, a separator moves on from a filled box. The first write to each box replaces what it held.
function flow(state, group, start, text) {
  const specs = FIELDS[group], values = [...state[group]];
  let i = start, fresh = true;
  for (let pos = 0; pos < text.length && i < specs.length; pos++) {
    const c = text[pos], spec = specs[i], ch = spec.char(c);
    if (ch) {
      values[i] = fresh ? ch : values[i] + ch; fresh = false;
      if (values[i].length === spec.max) { i++; fresh = true; }
    } else if (spec.advance.includes(c)) {
      // A separator right after a box filled itself is the one people type out of habit, so it is swallowed.
      if (!fresh || (i === start && values[i])) { i++; fresh = true; }
    } else if (spec.other === 'web') {
      return { state: { ...state, mode: 'web', web: addressText([...values.slice(0, i), (fresh ? '' : values[i]) + text.slice(pos)]) }, web: true };
    }
  }
  return { state: { ...state, [group]: values }, end: i };
}

// After typing past the last box of a group, focus goes to the first empty place after it, else stays on that box.
function afterGroup(state, group) {
  const all = slots(state), last = all.findLastIndex((s) => s.group === group);
  return all.slice(last + 1).find((s) => isEmpty(state, s)) || { ...all[last], caret: 'end' };
}

// `raw` is the box's value after an input event. Mobile keyboards may not send cancelable beforeinput, so the typed
// characters are worked out from the value: a one-character box that grew lost its selection, so its old character is
// stripped. A longer box that overflows spills into the next boxes, like typing on.
export function typeInto(state, at, raw) {
  if (at.group === 'web') return { state: { ...state, web: raw }, focus: null };
  const { group, index } = at, old = state[group][index];
  let text = String(raw);
  const stay = { ...at, caret: 'end' };
  if (!text) return { state: { ...state, [group]: state[group].with(index, '') }, focus: stay };
  if (FIELDS[group][index].max === 1 && old && text.length > 1) {
    text = text.startsWith(old) ? text.slice(old.length) : text.endsWith(old) ? text.slice(0, -old.length) : text;
  }
  const result = flow(state, group, index, text);
  if (result.web) return { state: result.state, focus: { group: 'web', index: 0, caret: 'end' } };
  const focus = result.end === index ? stay : result.end < FIELDS[group].length ? { group, index: result.end } : afterGroup(result.state, group);
  return { state: result.state, focus };
}

// Backspace in an empty box: step back and remove the last character there.
export function eraseBack(state, at) {
  const prev = neighbor(state, at, -1);
  if (prev.group === at.group && prev.index === at.index) return { state, focus: at };
  return { state: { ...state, [prev.group]: state[prev.group].with(prev.index, state[prev.group][prev.index].slice(0, -1)) }, focus: { ...prev, caret: 'end' } };
}

// Focus after a paste: the next empty place after what was written, else any empty place, else the last written.
function pasteFocus(state, end) {
  const all = slots(state), from = Math.min(end, all.length);
  const s = all.slice(from).find((x) => isEmpty(state, x)) || all.find((x) => isEmpty(state, x)) || all[from - 1];
  return s.group === 'web' ? { ...s, caret: 'end' } : s;
}

// null means the browser's own paste is right: plain text pasted into the web field.
export function pasteInto(state, at, text) {
  const invite = parseInvite(text);
  if (invite.code) {
    let next = { ...state, code: [...invite.code] };
    if (invite.host) next = withAddress(next, shortAddress(invite.host));
    return { state: next, focus: pasteFocus(next, invite.host ? Infinity : CODE_LENGTH) };
  }
  if (at.group === 'web') return null;
  const chars = normalizeCode(text);
  if (at.group === 'code' && chars && [...chars].every((c) => CODE_ALPHABET.includes(c))) {
    const { state: next, end } = flow(state, 'code', at.index, chars);
    return { state: next, focus: pasteFocus(next, end) };
  }
  const trimmed = String(text).trim();
  if (!trimmed) return { state, focus: at };
  const next = withAddress(state, trimmed);
  return { state: next, focus: next.mode === 'web' ? { group: 'web', index: 0, caret: 'end' } : pasteFocus(next, Infinity) };
}

// Carries the typed address across: boxes to text, and a full IPv4 address in the web field back into boxes.
export function toggleMode(state) {
  const next = state.mode === 'web'
    ? { ...state, mode: 'ipv4', address: ipv4Parts(state.web) || state.address }
    : { ...state, mode: 'web', web: addressText(state.address) || state.web };
  const rest = slots(next).slice(CODE_LENGTH);
  return { state: next, focus: next.mode === 'web' ? { ...rest[0], caret: 'end' } : rest.find((s) => isEmpty(next, s)) || rest[0] };
}

export function readEntry(state) {
  const typed = state.code.join('');
  const code = isCode(typed) ? typed : '';
  const boxesFull = state.address.every(Boolean);
  const host = state.mode === 'web' ? hostAddress(state.web) : boxesFull ? hostAddress(addressText(state.address)) : '';
  const problem = code && state.mode === 'ipv4' && !boxesFull ? INCOMPLETE_ADDRESS : inviteProblem({ host, code, allowLoopback: true });
  return { code, host, problem };
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
let groups = 0;
function group(label, cls) {
  const id = `cc-entry-${++groups}`, wrap = el('div', 'cc-entry-group'), title = el('span', 'cc-entry-label', label), boxes = el('div', `cc-boxes ${cls}`);
  title.id = id; wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-labelledby', id);
  wrap.append(title, boxes);
  return { wrap, boxes };
}
function textInput(attrs) {
  const n = el('input');
  Object.assign(n, { type: 'text', autocomplete: 'off', spellcheck: false, ...attrs });
  n.setAttribute('autocorrect', 'off');
  return n;
}

export function connectionEntry({ draft, onSubmit }) {
  if (!Array.isArray(draft.code)) Object.assign(draft, emptyEntry());
  const element = el('div', 'cc-entry');
  const code = group('Code', 'cc-boxes-code'), address = group('Computer address', 'cc-boxes-ip');
  const inputs = { code: [], address: [] };
  for (const name of ['code', 'address']) {
    FIELDS[name].forEach((spec, index) => {
      const box = textInput({ inputMode: spec.inputMode, placeholder: spec.placeholder, autocapitalize: name === 'code' ? 'characters' : 'off' });
      box.setAttribute('aria-label', spec.label);
      box.dataset.group = name; box.dataset.index = index;
      inputs[name].push(box);
      if (name === 'address' && index) address.boxes.append(el('span', 'cc-boxes-sep', index === 4 ? ':' : '.'));
      (name === 'code' ? code : address).boxes.append(box);
    });
  }
  const web = textInput({ inputMode: 'url', autocapitalize: 'off', placeholder: 'laptop.example.com or https://…', className: 'cc-entry-web' });
  web.setAttribute('aria-label', 'Web address'); web.dataset.group = 'web'; web.dataset.index = 0;
  const toggle = el('button', 'cc-entry-toggle'); toggle.type = 'button';
  address.wrap.append(web, toggle);
  element.append(code.wrap, address.wrap);

  const at = (node) => ({ group: node.dataset.group, index: Number(node.dataset.index) });
  const nodeFor = (s) => (s.group === 'web' ? web : inputs[s.group][s.index]);
  function focusSlot(s) {
    const node = nodeFor(s);
    node.focus();
    if (s.caret === 'end') node.setSelectionRange(node.value.length, node.value.length); else node.select();
  }
  function render() {
    for (const name of ['code', 'address']) inputs[name].forEach((box, i) => { if (box.value !== draft[name][i]) box.value = draft[name][i]; });
    if (web.value !== draft.web) web.value = draft.web;
    address.boxes.hidden = draft.mode === 'web'; web.hidden = draft.mode !== 'web';
    toggle.textContent = draft.mode === 'web' ? 'Use a Wi-Fi address instead' : 'Use a web address instead';
  }
  const apply = ({ state, focus }) => { Object.assign(draft, state); render(); if (focus) focusSlot(focus); };

  element.addEventListener('focusin', (event) => { if (event.target.dataset.group && event.target !== web) event.target.select(); });
  element.addEventListener('input', (event) => {
    const node = event.target;
    if (!node.dataset.group) return;
    apply(typeInto(draft, at(node), node.value));
  });
  element.addEventListener('paste', (event) => {
    const node = event.target;
    if (!node.dataset?.group) return;
    const result = pasteInto(draft, at(node), event.clipboardData?.getData('text') ?? '');
    if (!result) return;
    event.preventDefault();
    apply(result);
  });
  element.addEventListener('keydown', (event) => {
    const node = event.target;
    if (!node.dataset?.group) return;
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); onSubmit?.(); return; }
    if (node === web) return;
    const here = at(node), whole = FIELDS[here.group][here.index].max === 1;
    const move = (s) => { event.preventDefault(); focusSlot(s); };
    if (event.key === 'Backspace' && !node.value) { event.preventDefault(); apply(eraseBack(draft, here)); }
    else if (event.key === 'ArrowLeft' && (whole || node.selectionStart === 0)) move(neighbor(draft, here, -1));
    else if (event.key === 'ArrowRight' && (whole || node.selectionEnd === node.value.length)) move(neighbor(draft, here, 1));
    else if (event.key === 'Home') move(slots(draft)[0]);
    else if (event.key === 'End') move(slots(draft).at(-1));
  });
  toggle.addEventListener('click', () => apply(toggleMode(draft)));
  render();

  return {
    element,
    read: () => readEntry(draft),
    focus: () => focusSlot(slots(draft).find((s) => isEmpty(draft, s)) || slots(draft)[0]),
  };
}
