import { parseInvite, joinError } from './room-invite.js';
import { cameraSupport, cameraError, startCamera, decodePhoto } from './room-scan.js';
import { sharingWith, useSharedAi } from './ai-sharing.js';
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (text, action, cls = 'st-btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; };
const names = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', copilot: 'Copilot' };
const both = (items) => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] || '';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const LAPTOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="5" width="15" height="10.5" rx="1.5"/><path d="M2.5 18.5h19"/></svg>';
// Screens that show server state; the 10 s refresh redraws them only when that state changed.
const LIVE = new Set(['list', 'computer', 'connection', 'trust', 'more', 'network', 'transfer', 'invite', 'quick', 'domain']);
// The ways one computer reaches another (34 and 35), and what each route's state says.
const ROUTE_NAMES = { lan: 'Local network', quick: 'Quick Link', domain: 'Custom domain' };
const ROUTE_STATE = { ok: 'Available', down: 'Unavailable', off: 'Not enabled' };
const TRUST_TEXT = (name) => `${name} has marked this as a personal computer. Both computers will have access to each other’s supported AI tools, terminals, files and computer controls.`;
// Screens about the invitation this computer is sharing. When the new computer arrives they give way to the list.
const SHARING = new Set(['ready', 'share', 'qr', 'waiting']);
// How a new computer can reach this one. The text for the Invite screen (06) and the Ready screen (07, 10, 13).
const ROUTES = {
  wifi: { label: 'Same Wi-Fi', sub: 'For a computer on this Wi-Fi network', ready: 'Send this link to someone on the same Wi-Fi.',
    about: 'The other computer connects over your local network. Nothing goes over the internet.' },
  quick: { label: 'Quick Link', sub: 'For a computer anywhere, through a temporary link', ready: 'Send this link to anyone. It works from any network while Quick Link is on.',
    about: 'Quick Link gives this computer a temporary internet address through Cloudflare. Only this computer can turn it on, from Admin.' },
  domain: { label: 'Custom domain', sub: 'For a computer anywhere, through your own domain', ready: 'Send this link to anyone. It works from any network through your domain.',
    about: 'Uses the internet address you set up with your own Cloudflare tunnel in Admin.' },
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hostPart = (address) => { try { return new URL(address).host; } catch { return address; } };
// Screens that follow GET /api/nearby: every 3 s on the list, every second during a request.
const NEARBY_VIEWS = new Set(['list', 'request']);
const FINISHED = new Set(['done', 'declined', 'cancelled', 'expired', 'failed']);
// What a nearby request that ended without a connection says. Nothing was stored in any of these cases.
const ENDED = {
  declined: (r) => ['Request declined', r.direction === 'outgoing' ? `${r.name} declined the request. Nothing was connected.` : 'You declined the request. Nothing was connected.'],
  cancelled: () => ['Connection cancelled', 'Nothing was connected. You can try again.'],
  expired: () => ['Request expired', 'Nobody confirmed in time. Nothing was connected.'],
  failed: (r) => ['Can’t connect', r.error || 'The connection did not complete. Nothing was changed.'],
};
const REQUEST_STATUS = { waiting: 'Waiting for them to accept', asked: 'Wants to connect', verify: 'Check the code', joining: 'Connecting…',
  declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired', failed: 'Could not connect', done: 'Connected' };
const formatCode = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;
let screen;
// The main page's tab. It outlives one opening of the screen, so coming back shows the tab the person left.
let tab = 'nearby';
// `join` is an invitation payload the Admin page was opened with (#join=…): the screen starts on Join computer (17).
export function openConnectedComputers({ request = window.api, join } = {}) {
  if (screen) return;
  const api = request;
  const previousFocus = document.activeElement;
  const root = el('div', 'rs cc'); screen = root;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Connected Computers');
  const head = el('header', 'rs-head'), title = el('h2', null, 'Connected Computers');
  const body = el('div', 'rs-body'), error = el('p', 'st-err'); error.setAttribute('role', 'alert');
  const message = el('p', 'cc-message'); message.setAttribute('role', 'status');
  let state, view = 'list', selected, working = false, generation = 0, handoverTo;
  // `flow` invalidates the answer of a step the person left (a join, a scan, starting Quick Link).
  let flow = 0, scanner, cameraRequest;
  const pairingTimers = new Set(), openInfo = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { pairingTimers.delete(id); fn(); }, ms); pairingTimers.add(id); return id; };
  const stopCamera = () => { flow++; cameraRequest?.abort(); cameraRequest = null; scanner?.stop(); scanner = null; };
  const stopScanner = () => { stopCamera(); for (const id of pairingTimers) clearTimeout(id); pairingTimers.clear(); };
  // Admin is the computer itself: only there can Quick Link be turned on (Decision 9).
  const atComputer = !window.pocketDevSettings;
  // The invitation this computer is sharing: { link, expiresAt, route, svg, known: ids of the computers before it }.
  let sharing = null, route = 'wifi';
  const draft = {};
  const back = button('←', () => goBack(), 'rs-back'); back.setAttribute('aria-label', 'Back');
  head.append(back, title); root.append(head, error, message, body); document.body.append(root);
  const overlays = window.pocketDev?.overlays;
  const hide = () => { stopScanner(); clearTimeout(ownerTimer); clearTimeout(nearbyTimer); generation++; clearInterval(timer); document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', visibleAgain); root.remove(); screen = null; previousFocus?.focus?.(); };
  const close = () => overlays ? overlays.close('computers') : hide();
  const hosted = window.pocketDevSettings?.presentPanel(root, 'computers', hide);
  if (!hosted) overlays?.open('computers', hide);

  // Navigation. Inside Settings each screen is a Settings view, so the shared header, back stack and reload restore work;
  // standalone (Admin) keeps its own stack. `current` redraws the visible screen.
  let current = showList;
  const stack = [];
  function enter(name, label, render, data) {
    const previous = current;
    const entry = { name, exit: () => { const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1); current = previous; message.textContent = ''; previous(); } };
    stack.push(entry); current = render; message.textContent = '';
    if (hosted) window.pocketDevSettings.pushView(name, label, entry.exit, render, data); else render();
  }
  function goBack() { if (stack.length) stack.at(-1).exit(); else close(); }
  const stepBack = () => hosted ? window.pocketDevSettings.back() : goBack();
  function home() {
    if (!stack.length) return showList();
    if (hosted && overlays) return overlays.close(stack[0].name);
    stack.length = 0; current = showList; showList();
  }
  function setView(name, label) { delete body._toolsTicket; view = name; title.textContent = label; error.textContent = ''; }

  // One confirmation for Settings and Admin. Inside Settings it owns a history entry, so the back gesture cancels it.
  function ask({ title: heading, text, action, danger = false }) {
    return new Promise((resolve) => {
      const dialog = el('dialog', 'cc-confirm'), h = el('h2', null, heading); h.id = 'cc-confirm-title';
      dialog.setAttribute('aria-labelledby', h.id);
      const choices = el('div', 'cc-confirm-actions'), key = 'computer-confirm';
      let settled = false;
      const finish = (answer) => { if (settled) return; settled = true; dialog.close(); dialog.remove(); resolve(answer); };
      const answer = (value) => { finish(value); overlays?.close(key); };
      choices.append(button('Cancel', () => answer(false)), button(action, () => answer(true), danger ? 'st-primary cc-destructive' : 'st-primary'));
      dialog.oncancel = (event) => { event.preventDefault(); answer(false); };
      overlays?.open(key, () => finish(false));
      dialog.append(h, el('p', null, text), choices); root.append(dialog); dialog.showModal(); choices.firstChild.focus();
    });
  }

  async function run(action) {
    if (working) return; working = true; error.textContent = '';
    root.setAttribute('aria-busy', 'true');
    try { await action(); } catch (err) { error.textContent = err.message; }
    finally { working = false; root.removeAttribute('aria-busy'); }
  }
  async function refresh() {
    const ticket = ++generation;
    try {
      const fresh = await api('GET', '/api/connections');
      if (screen !== root || ticket !== generation) return;
      const waited = state?.computers.filter((m) => m.trust === 'waiting').map((m) => m.deviceId) || [];
      // Re-rendering an unchanged screen would move keyboard and screen-reader focus on every poll.
      const same = JSON.stringify(fresh) === JSON.stringify(state);
      state = fresh;
      for (const computer of state.computers.filter((m) => waited.includes(m.deviceId) && m.trust === 'mine')) {
        if (view !== 'trust') message.textContent = `${computer.name} approved. Full trusted access is on.`;
      }
      window.dispatchEvent(new CustomEvent('pd-computers-changed', { detail: state.computers }));
      if (['computer', 'connection'].includes(view) && !state.computers.some((m) => m.deviceId === selected)) home();
      else if (LIVE.has(view) && !same) redraw();
      if (view === 'connection' || (view === 'computer' && !computer(selected)?.online)) loadRoutes(selected);
      watchOwner();
    } catch (err) { if (screen === root) error.textContent = err.message; }
  }
  // A redraw replaces the nodes, so keyboard focus moves to the control that took the place of the focused one.
  function redraw() {
    const active = document.activeElement, scroll = body.scrollTop;
    const label = root.contains(active) && active.getAttribute('aria-label');
    const key = root.contains(active) && (active.id ? `#${CSS.escape(active.id)}` : label && `[aria-label="${CSS.escape(label)}"]`);
    current(); body.scrollTop = scroll;
    if (key) root.querySelector(key)?.focus({ preventScroll: true });
  }
  // The joiner checks often for two minutes while the other computer's owner decides; the 10 s refresh covers longer waits.
  let ownerTimer, waitingSince = 0;
  function watchOwner() {
    clearTimeout(ownerTimer);
    if (!state?.computers.some((m) => m.trust === 'waiting')) { waitingSince = 0; return; }
    waitingSince ||= Date.now();
    if (!document.hidden && Date.now() - waitingSince < 120_000) ownerTimer = setTimeout(refresh, 1500);
  }

  const note = (text) => el('p', 'st-note', text);
  const network = () => state.room;
  const computer = (id) => state.computers.find((m) => m.deviceId === id);
  const others = () => state.computers.filter((m) => !m.self);
  function icon(item, large = false) {
    const box = el('span', `cc-icon${large ? ' cc-icon-lg' : ''}`); box.innerHTML = LAPTOP;
    const dot = el('i', `cc-dot${item.online && !item.disconnected ? ' cc-on' : ''}`); dot.setAttribute('aria-hidden', 'true');
    box.append(dot); return box;
  }
  function status(item) {
    if (item.self) return 'This computer';
    if (item.disconnected) return 'Disconnected';
    if (!item.online) return 'Connection interrupted';
    if (item.trust === 'mine') return 'Full access';
    if (item.trust === 'waiting') return 'Waiting for approval';
    if (item.trust === 'asked') return 'Asks to be trusted';
    const ai = [...new Set([...item.receiving, ...sharingWith(state, item)])].map((type) => names[type]);
    return ai.length ? `${both(ai)} shared` : 'Connected';
  }
  const line = (...parts) => parts.filter(Boolean).join(' · ');
  // A small (i) button that shows a short explanation in place; it stays open across refreshes.
  function info(topic, text) {
    const panel = el('p', 'cc-info-text', text); panel.id = `cc-info-${topic.replace(/\W+/g, '-').toLowerCase()}`;
    const toggle = button('', () => {
      panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden));
      if (panel.hidden) openInfo.delete(topic); else openInfo.add(topic);
    }, 'cc-info');
    toggle.append(el('span', null, 'i'));
    toggle.setAttribute('aria-label', `About ${topic}`); toggle.setAttribute('aria-controls', panel.id);
    panel.hidden = !openInfo.has(topic); toggle.setAttribute('aria-expanded', String(!panel.hidden));
    return { toggle, panel };
  }
  function heading(text, about) {
    const h = el('h3', 'cc-section'); h.append(el('span', null, text));
    if (!about) return [h];
    h.append(about.toggle); return [h, about.panel];
  }
  function row({ lead, label, sub, value, trail, onClick, about, cls = '' }) {
    const node = onClick ? button('', onClick, `cc-row ${cls}`) : el('div', `cc-row ${cls}`);
    const text = el('span', 'cc-row-text'); text.append(el('span', 'cc-row-label', label));
    if (sub) text.append(el('small', null, sub));
    if (lead) node.append(lead);
    node.append(text);
    if (about) node.append(about.toggle);
    if (value) node.append(el('span', 'cc-row-value', value));
    if (trail) node.append(trail);
    if (onClick && !trail) { const chev = el('span', 'cc-chev', '›'); chev.setAttribute('aria-hidden', 'true'); node.append(chev); }
    return about ? [node, about.panel] : [node];
  }
  const group = (...rows) => { const g = el('div', 'cc-group'); g.append(...rows.flat()); return g; };
  function hero(item, sub, badge) {
    const box = el('section', 'cc-hero'); box.setAttribute('aria-label', item.name);
    box.append(icon(item, true), el('h3', null, item.name), el('p', null, sub));
    if (badge) box.append(el('span', 'cc-badge', badge));
    return box;
  }
  const actions = (...nodes) => { const box = el('div', 'cc-actions'); box.append(...nodes.filter(Boolean)); return box; };
  const connectionRow = (item) => row({ label: 'Connection', value: !item.online ? 'Interrupted' : ROUTE_NAMES[item.route] || 'Checking…',
    onClick: () => enter('computer-connection', 'Connection', () => showConnection(item.deviceId), item.deviceId) });

  // Route states come from this computer's backend: GET reads the last tries, POST tries every route now (34, 35).
  const routeInfo = new Map();
  async function loadRoutes(id, test = false) {
    if (test) { routeInfo.set(id, { ...routeInfo.get(id), checking: true }); redraw(); }
    let fresh;
    try { fresh = await api(test ? 'POST' : 'GET', `/api/connections/${id}/routes`); }
    catch (err) { routeInfo.set(id, { ...routeInfo.get(id), checking: false }); if (test) throw err; return; }
    const same = JSON.stringify(fresh) === JSON.stringify(routeInfo.get(id));
    routeInfo.set(id, fresh);
    if (!same && screen === root && selected === id && ['computer', 'connection'].includes(view)) redraw();
  }
  function routeRows(id) {
    const known = routeInfo.get(id);
    if (!known) {
      // A route never tried since this computer started is tested at once rather than shown as unknown.
      routeInfo.set(id, { checking: true });
      loadRoutes(id).then(() => { if (Object.values(routeInfo.get(id)?.routes || {}).includes('unknown')) return run(() => loadRoutes(id, true)); });
    }
    return group(...Object.entries(ROUTE_NAMES).map(([kind, label]) => {
      const value = known?.routes?.[kind];
      return row({ label, value: value === 'off' ? ROUTE_STATE.off : !value || value === 'unknown' || known.checking ? 'Checking…' : ROUTE_STATE[value] });
    }));
  }
  const viaNote = (id) => routeInfo.get(id)?.via ? note(`Reached through ${routeInfo.get(id).via}, which hosts your network.`) : '';
  const retry = (item) => run(async () => {
    await loadRoutes(item.deviceId, true); await refresh();
    message.textContent = computer(item.deviceId)?.online ? `Reconnected to ${item.name}.` : `${item.name} is still not reachable. Pocket Dev keeps trying.`;
  });
  // 35, on the computer's details and on its Connection screen.
  function interrupted(item, card = false) {
    const parts = [card ? el('h3', 'cc-ask-title', 'Connection interrupted') : busy('Connection interrupted'), card ? el('p', null, `Trying to reconnect to ${item.name}.`) : lede(`Trying to reconnect to ${item.name}.`),
      routeRows(item.deviceId), actions(button('Retry now', () => retry(item), card ? 'st-btn' : 'st-primary')),
      note('It reconnects by itself as soon as any route works. You don’t need to connect again.')];
    if (!card) return parts;
    const box = el('section', 'cc-ask cc-interrupted'); box.setAttribute('aria-label', 'Connection interrupted'); box.append(...parts); return [box];
  }
  // 34: how this computer reaches the other one right now, and a test of every route from this computer.
  function showConnection(id) {
    selected = id;
    const item = computer(id);
    if (!item) return home();
    setView('connection', 'Connection');
    if (!item.online) { body.replaceChildren(...interrupted(item), viaNote(id)); return; }
    const now = routeInfo.get(id)?.current?.kind || item.route;
    const current = row({ label: ROUTE_NAMES[now] || 'Checking…', cls: 'cc-current' });
    body.replaceChildren(title3('Connected'), lede(line(item.name, item.device?.osLabel)), ...heading('Current connection'), group(current),
      ...heading('Routes'), routeRows(id), viaNote(id),
      actions(button('Test connection', () => run(async () => { await loadRoutes(id, true); await refresh(); }))), note('Pocket Dev automatically prefers a working local connection.'));
  }

  async function manageAiTools() {
    if (!window.pocketDevSettings) {
      enter('computer-tools', 'AI Tools', async () => {
        setView('tools', 'AI Tools'); body.replaceChildren();
        try {
          const { renderToolsSection } = await import('./setup-tools.js');
          if (screen !== root || view !== 'tools') return;
          await renderToolsSection(body, api);
        } catch (err) { if (screen === root) error.textContent = err.message; }
      });
      return;
    }
    if (hosted) window.pocketDevSettings.show('tools');
    else { close(); window.pocketDevSettings?.open('tools'); }
  }

  // Both computers of a join are asked. Full access needs both answers; until then each side stays restricted.
  const answer = (item, yes) => run(async () => {
    // A stale question (the computer left or joined again) is refused; show the current state with the error.
    await api('PATCH', `/api/connections/${item.deviceId}`, { computerAccess: yes, confirmOwnership: yes, pairedAt: item.pairedAt }).catch(async (err) => { await refresh(); throw err; });
    await refresh();
    if (yes || item.trust === 'ask') return trustScreen(item);
    current(); message.textContent = `${item.name} stays restricted.`;
  });
  // "Mark as my computer" also asks again: the other computer is shown "Trust this computer?".
  const markMine = (item) => run(async () => {
    if (!await ask({ title: `Mark ${item.name} as your computer?`, text: `Only do this if you own ${item.name}. Once ${item.name} says yes too, both computers get full access to each other.`, action: 'Mark as mine' })) return;
    await api('PATCH', `/api/connections/${item.deviceId}`, { computerAccess: true, confirmOwnership: true });
    await refresh(); trustScreen(item);
  });
  const trustScreen = (item) => enter('computer-trust', item.name, () => showTrust(item.deviceId), item.deviceId);
  // 24 and 26: the question, in the list and on the computer's details.
  function ownershipCard(item, inList = true) {
    const box = el('section', 'cc-ask'); box.setAttribute('aria-label', `${item.name} ownership`);
    const choice = (text, explain, yes) => { const c = el('div', 'cc-ask-choice'); c.append(button(text, () => answer(item, yes)), el('small', null, explain)); return c; };
    const choices = el('div', 'cc-ask-choices');
    if (item.trust === 'ask') {
      // Neither answer is highlighted: full access should be a deliberate choice, never the default-looking one.
      choices.append(choice('Yes, it’s mine', `Full access starts when ${item.name} says yes too.`, true),
        choice('Someone else’s', 'It can use only the AI you choose to share.', false));
      box.append(el('h3', 'cc-ask-title', 'Is this your computer?'));
      if (inList) box.append(el('p', 'cc-ask-who', line(item.name, item.device?.osLabel, 'just joined')));
      box.append(choices);
      return box;
    }
    if (item.trust === 'asked') {
      choices.append(choice('Yes, it’s mine', 'Both computers get full access to each other.', true),
        choice('Keep restricted', 'It can use only the AI you choose to share.', false));
      box.append(el('h3', 'cc-ask-title', 'Trust this computer?'), el('p', null, TRUST_TEXT(item.name)), choices);
      return box;
    }
    if (item.trust === 'waiting' && !inList) { box.append(el('p', 'cc-ask-wait', `Waiting for ${item.name} to approve. Until then both computers keep restricted access.`)); return box; }
    return null;
  }
  // 25, 27 and 28: what an answer led to. While the other computer decides, this screen follows its answer.
  function showTrust(id) {
    const item = computer(id);
    if (!item) return home();
    setView('trust', item.name);
    const done = button('Done', () => home(), 'st-primary');
    if (item.trust === 'ask' || item.trust === 'asked') { body.replaceChildren(ownershipCard(item, false)); return; }
    if (item.trust === 'waiting') {
      const me = thisComputer();
      body.replaceChildren(title3('Waiting for approval'), lede(`${item.name} needs to confirm too. Until then both computers keep restricted access.`),
        group(row({ lead: icon(me), label: me.name, sub: 'This computer', value: 'Approved' }), row({ lead: icon(item), label: item.name, sub: item.device?.osLabel, value: 'Waiting' })),
        actions(button('Continue with restricted access', () => home(), 'st-primary')));
      watchOwner();
      return;
    }
    const connected = (badge, text) => { const top = hero(item, 'You’re connected', badge); top.append(el('p', 'cc-hero-note', text)); return top; };
    if (item.trust === 'mine') {
      body.replaceChildren(connected('My computer', 'Full trusted access enabled.'), actions(done));
      return;
    }
    body.replaceChildren(connected('Connected member', 'Choose which AI resources you want to share.'),
      actions(button('Manage sharing', () => { home(); enter('computer-detail', item.name, () => details(id), id); }, 'st-primary'), button('Not now', () => home())));
  }

  function networkLine() {
    const room = network();
    return !room ? 'Not in a network' : room.isHost ? 'You host this network' : `${room.hostName || 'Another computer'} hosts this network`;
  }
  function computerRow(item) {
    return row({ lead: icon(item), label: item.name, sub: line(item.device?.osLabel, status(item)), cls: 'cc-computer',
      onClick: () => enter('computer-detail', item.name, () => details(item.deviceId), item.deviceId) });
  }
  function showList() {
    stopScanner();
    setView('list', 'Connected Computers');
    if (!state) { body.replaceChildren(note('Loading…')); return; }
    const more = button('⋯', () => enter('computer-more', 'More', showMore), 'cc-more'); more.setAttribute('aria-label', 'More');
    const top = el('div', 'cc-top'); top.append(el('p', 'cc-context', networkLine()), more);
    const cards = [...requests().incoming.filter((r) => r.state === 'asked').map(incomingCard), ...others().map((item) => ownershipCard(item)).filter(Boolean)];
    body.replaceChildren(top, ...cards, ...requestRows(), tabs(), ...(tab === 'nearby' ? nearbyTab() : connectedTab()));
    watchOwner();
    watchNearby();
  }
  function tabs() {
    const list = el('div', 'cc-tabs'); list.setAttribute('role', 'tablist'); list.setAttribute('aria-label', 'Computers');
    for (const [key, label] of [['nearby', 'Nearby'], ['connected', `Connected (${others().length})`]]) {
      const choice = button(label, () => { tab = key; showList(); document.getElementById(`cc-tab-${key}`)?.focus(); }, 'cc-tab');
      Object.assign(choice, { id: `cc-tab-${key}` }); choice.setAttribute('role', 'tab'); choice.setAttribute('aria-selected', String(tab === key));
      list.append(choice);
    }
    return list;
  }
  function connectedTab() {
    const mine = state.computers.filter((m) => m.self || m.connectionType === 'personal').sort((a, b) => b.self - a.self);
    const rest = state.computers.filter((m) => !mine.includes(m));
    const nodes = [...heading('My computers'), group(...mine.map(computerRow))];
    if (rest.length) nodes.push(...heading('Other computers'), group(...rest.map(computerRow)));
    nodes.push(actions(...inviteActions()));
    if (others().some((m) => !m.computerAccess && state.migration?.legacyDeviceIds?.includes(m.deviceId))) nodes.push(note('Computers connected before this update need to be marked again.'));
    return nodes;
  }
  const inviteActions = () => [button('Invite a computer', () => enter('computer-invite', 'Invite a computer', showInvite), 'st-primary'),
    button('Join using an invite', () => enter('computer-join', 'Join using an invite', showJoin))];
  // 01 and 36: computers on this network that Pocket Dev found, then the invitation routes, then whether others can find this one.
  function nearbyTab() {
    const found = nearbyState?.devices.filter((d) => !d.connected) ?? [];
    const nodes = [...heading('Available devices')];
    if (!nearbyState) nodes.push(note('Looking for nearby computers…'));
    else if (!found.length) {
      const empty = el('section', 'cc-empty'); empty.setAttribute('aria-label', 'No nearby computers found');
      empty.append(el('h3', 'cc-title', 'No nearby computers found'), lede('Make sure Pocket Dev is running on another computer connected to the same network.'));
      nodes.push(empty, actions(button('Search again', () => searchAgain(), 'st-primary'),
        button('Invite using a link', () => enter('computer-invite', 'Invite a computer', showInvite)), inviteActions()[1]));
    } else {
      nodes.push(group(...found.flatMap((device) => row({ lead: icon({ online: true }), label: device.name, sub: device.osLabel || 'Pocket Dev',
        trail: connectButton(device) }))),
      actions(...inviteActions()));
    }
    const discoverable = switchRow({ id: 'cc-discoverable', label: 'Discoverable on local network', checked: nearbyState?.discoverable !== false, aria: 'Discoverable on local network',
      about: info('Discoverable on local network', 'Pocket Dev on other computers on this network can see this computer’s name, what kind of computer it is (for example macOS) and that Pocket Dev runs on it. Being visible grants nothing: every connection still needs your approval and a code checked on both screens.'),
      change: async (on) => { const r = await api('PUT', '/api/nearby/discoverable', { on }); nearbyState = { ...nearbyState, discoverable: r.discoverable }; } });
    nodes.push(group(...discoverable));
    return nodes;
  }

  function connectButton(device) {
    const choice = button('Connect', () => enter('computer-nearby-connect', 'Connect', () => showConnect(device)), 'cc-use');
    choice.setAttribute('aria-label', `Connect to ${device.name}`);
    return choice;
  }
  // Nearby requests. GET /api/nearby carries the list and this computer's requests; the backend talks to the other computer.
  let nearbyState = null, nearbyTimer, nearbyLoop = false, nearbySeen = '';
  const requests = () => nearbyState?.requests || { incoming: [], outgoing: null };
  const requestById = (id) => [...requests().incoming, requests().outgoing].find((r) => r?.requestId === id);
  async function refreshNearby() {
    clearTimeout(nearbyTimer);
    try {
      const fresh = await api('GET', '/api/nearby');
      if (screen !== root) return;
      nearbyState = fresh;
      const done = [...fresh.requests.incoming, fresh.requests.outgoing].find((r) => r?.state === 'done');
      if (done) return await connected(done);
      const key = JSON.stringify({ ...fresh, devices: fresh.devices.map(({ lastSeen, ...rest }) => rest) });
      if (key !== nearbySeen) { nearbySeen = key; if (NEARBY_VIEWS.has(view)) redraw(); }
    } catch (err) { if (screen === root && view === 'request') error.textContent = err.message; }
    finally {
      if (screen === root && !document.hidden && NEARBY_VIEWS.has(view)) nearbyTimer = setTimeout(refreshNearby, view === 'request' ? 1000 : 3000);
      else nearbyLoop = false;
    }
  }
  function watchNearby() { if (!nearbyLoop) { nearbyLoop = true; refreshNearby(); } }
  function searchAgain() { nearbyState = null; nearbySeen = ''; showList(); clearTimeout(nearbyTimer); nearbyLoop = true; refreshNearby(); }
  // A finished join: the request is put away and the list shows the new computer with the ownership question.
  async function connected(request) {
    await api('POST', `/api/nearby/requests/${request.requestId}/dismiss`, {}).catch(() => {});
    await refresh();
    if (screen !== root) return;
    nearbyState = { ...nearbyState, requests: { incoming: requests().incoming.filter((r) => r !== request), outgoing: requests().outgoing === request ? null : requests().outgoing } };
    if (view === 'request' || view === 'connect') home(); else if (view === 'list') showList();
    message.textContent = `${request.name} connected.`;
  }
  const requestAction = (r, action) => run(async () => {
    const next = await api('POST', `/api/nearby/requests/${r.requestId}/${action}`, {});
    if (screen !== root) return;
    nearbyState = { ...nearbyState, requests: next };
    if (action === 'accept') openRequest(r.requestId);
    else if (action === 'decline' && view === 'list') { showList(); message.textContent = `You declined ${r.name}.`; }
    else if (action === 'dismiss') home();
    else current();
  });
  const openRequest = (id) => enter('computer-nearby-request', 'Connect', () => showRequest(id), id);
  // 04 on the list: a computer on this network asks to connect.
  function incomingCard(r) {
    const box = el('section', 'cc-ask'); box.setAttribute('aria-label', `${r.name} wants to connect`);
    const choices = el('div', 'cc-ask-choices');
    choices.append(button('Decline', () => requestAction(r, 'decline')), button('Accept', () => requestAction(r, 'accept'), 'st-primary'));
    box.append(el('h3', 'cc-ask-title', `${r.name} wants to connect`), el('p', null, line(r.osLabel, 'Nearby computer')), choices);
    return box;
  }
  // A request in progress (or one this computer sent that ended) stays reachable from the list.
  function requestRows() {
    const open = [...requests().incoming.filter((r) => ['verify', 'joining'].includes(r.state)), requests().outgoing].filter(Boolean);
    if (!open.length) return [];
    return [group(...open.flatMap((r) => row({ lead: icon({ online: true }), label: FINISHED.has(r.state) ? r.name : `Connecting to ${r.name}`, sub: REQUEST_STATUS[r.state], onClick: () => openRequest(r.requestId) })))];
  }
  // 03: the person picked a computer from the list.
  function showConnect(device) {
    setView('connect', 'Connect');
    const box = el('section', 'cc-hero'); box.setAttribute('aria-label', device.name);
    box.append(el('p', 'cc-eyebrow', 'Connect'), icon({ online: true }, true), el('h3', null, device.name), el('p', null, line(device.osLabel, 'Nearby')),
      el('p', 'cc-hero-note', 'Connect to this computer?'));
    body.replaceChildren(box, actions(button('Connect', () => run(() => sendRequest(device)), 'st-primary'), button('Cancel', () => stepBack())));
  }
  async function sendRequest(device) {
    try {
      const next = await api('POST', `/api/nearby/${device.deviceId}/connect`, {});
      if (screen !== root) return;
      nearbyState = { ...nearbyState, requests: next };
      openRequest(next.outgoing.requestId);
    } catch (err) {
      if (err.data?.code !== 'existing-connections') throw err;
      if (screen === root) alreadyConnected(device, err.message);
    }
  }
  // 39 before anything is sent: both computers have other connections, and this one would have to leave its network.
  function alreadyConnected(device, text) {
    setView('already', 'Connect');
    const again = () => sendRequest(device).catch((err) => { if (screen === root) error.textContent = err.message; });
    body.replaceChildren(title3('You’re already connected'), lede(text),
      actions(button('Keep current connections', () => home(), 'st-primary'), button('Leave and continue', () => run(() => leaveNetwork(again)), 'st-btn st-danger')));
  }
  // 04 (full screen), 05 (the code on both computers), 23 (connecting), and how a request ended.
  function showRequest(id) {
    setView('request', 'Connect');
    watchNearby();
    const r = requestById(id);
    if (!r) return home();
    const cancel = button('Cancel', () => requestAction(r, 'cancel'));
    if (r.state === 'done') { body.replaceChildren(busy('Connected')); return; }
    if (FINISHED.has(r.state)) {
      const [heading, text] = ENDED[r.state](r);
      body.replaceChildren(title3(heading), lede(text), actions(button('Done', () => requestAction(r, 'dismiss'), 'st-primary')));
      return;
    }
    if (r.state === 'asked') {
      body.replaceChildren(el('p', 'cc-eyebrow', 'Nearby computer'), title3(`${r.name} wants to connect`), lede(line(r.osLabel, 'Nearby computer')),
        actions(button('Accept', () => requestAction(r, 'accept'), 'st-primary'), button('Decline', () => requestAction(r, 'decline'))));
      return;
    }
    if (r.state === 'waiting') {
      body.replaceChildren(busy(`Waiting for ${r.name}`), lede(`Accept the request on ${r.name} to see the verification code.`), actions(cancel));
      return;
    }
    if (r.state === 'joining') {
      body.replaceChildren(busy('Connecting…'), lede(`Connecting to ${r.name}. This takes a few seconds.`));
      return;
    }
    const code = el('p', 'cc-code', formatCode(r.code)); code.setAttribute('aria-label', `Verification code ${r.code.split('').join(' ')}`);
    body.replaceChildren(title3('Verify connection'), lede(`Connecting to ${r.name}`), code, note('Check that both computers show this code.'),
      r.confirmed ? el('p', 'cc-ask-wait', `Waiting for ${r.name} to confirm…`) : '',
      r.confirmed ? actions(cancel) : actions(button('Codes match', () => requestAction(r, 'confirm'), 'st-primary'), cancel));
  }

  function details(id) {
    selected = id;
    const item = computer(id);
    if (!item) return home();
    setView('computer', item.name);
    if (item.self) return selfDetails(item);
    if (item.disconnected) {
      body.replaceChildren(hero(item, line(item.device?.osLabel, 'Disconnected')), note('Access and shared AI were removed. Reconnecting does not bring back the old access.'),
        actions(button('Reconnect', () => run(async () => { await api('POST', `/api/connections/${id}/reconnect`); await refresh(); current(); }), 'st-primary')));
      return;
    }
    const mine = item.trust === 'mine';
    const online = item.online ? 'Online' : 'Offline';
    body.replaceChildren(hero(item, line(item.device?.osLabel, online), mine ? 'My computer' : 'Connected member'));
    if (!item.online) body.append(...interrupted(item, true));
    const card = ownershipCard(item, false); if (card) body.append(card);
    if (mine) mineDetails(item); else memberDetails(item);
    body.append(group(connectionRow(item)));
    body.append(actions(
      ['external', 'waiting'].includes(item.trust) && button(item.trust === 'waiting' ? 'Ask again' : 'Mark as my computer', () => markMine(item)),
      item.computerAccess && button('Change to restricted access', () => run(async () => {
        if (!await ask({ title: 'Change to restricted access?', text: `Both computers lose full access to each other. ${item.name}’s shared AI can no longer run commands here unless AI terminal access is on. You can still share Claude and Codex individually.`, action: 'Change' })) return;
        await api('PATCH', `/api/connections/${id}`, { computerAccess: false }); await refresh(); current();
      })),
      button('Disconnect', () => run(async () => {
        if (!await ask({ title: `Disconnect ${item.name}?`, text: 'Shared AI access and active shared operations will be revoked.', action: 'Disconnect', danger: true })) return;
        await api('DELETE', `/api/connections/${id}`); await refresh(); current();
      }), 'st-btn st-danger')));
  }
  // 29: what a mutually trusted computer can do now, including a shared AI's own tools on the computer that provides it.
  function mineDetails(item) {
    const ai = item.receiving.map((type) => names[type]);
    body.append(...heading('Full access', info('Full access', 'You can open this computer from here and use it as if you were sitting at it. The same holds the other way.')),
      group(
        row({ label: 'Shared AI', value: ai.length ? both(ai) : 'None installed', about: info('Shared AI', `Every supported AI installed on ${item.name}, with no sharing switches. Its requests use the account on ${item.name}.`) }),
        row({ label: 'Terminal', value: 'Included', about: info('Terminal', `You can open ${item.name}’s terminals. Its shared AI can run commands on this computer, following each chat’s permission mode.`) }),
        row({ label: 'Files & workspace', value: 'Included' }), row({ label: 'Computer access', value: 'Included' })),
      actions(button('Open computer', () => { localStorage.setItem('pd.machine', item.deviceId); location.replace(location.pathname); }, 'st-primary')));
  }
  function switchRow({ id, label, sub, checked, aria, about, change }) {
    const toggle = el('input', 'cc-switch'); toggle.type = 'checkbox'; toggle.setAttribute('role', 'switch'); toggle.id = id;
    toggle.checked = checked; toggle.setAttribute('aria-label', aria);
    toggle.onchange = () => run(async () => {
      const on = toggle.checked;
      try { await change(on); } catch (err) { toggle.checked = !on; throw err; }
      await refresh();
    });
    const [node, panel] = row({ label, sub, trail: toggle, about });
    node.querySelector('.cc-row-label').replaceWith(Object.assign(el('label', 'cc-row-label', label), { htmlFor: toggle.id }));
    return [node, panel];
  }
  function memberDetails(item) {
    const shareable = Object.keys(state.providers).filter((type) => state.providers[type].installed && state.providers[type].supported);
    const shared = sharingWith(state, item);
    const switches = shareable.map((type) => switchRow({ id: `cc-share-${type}`, label: names[type], checked: shared.includes(type), aria: `Share ${names[type]} with ${item.name}`,
      about: info(`Sharing ${names[type]}`, `${item.name} can use your ${names[type]}. Its requests use your account on this computer.`),
      change: (on) => api('PATCH', `/api/connections/${item.deviceId}/ai/${type}`, { enabled: on }) }));
    // 31: turning it on is confirmed every time; turning it off stops running commands at once.
    const terminal = switchRow({ id: 'cc-terminal', label: 'AI terminal access', sub: `Allow ${item.name}’s shared AI to run commands on your computer.`, checked: item.terminal,
      aria: `Allow ${item.name}’s shared AI to run commands on this computer`,
      about: info('AI terminal access', 'Commands run in the chat’s project folder as your user account, with network access. You approve each command in the chat, even in Bypass. Turning this off stops running commands.'),
      change: async (on) => {
        if (on && !await ask({ title: 'Allow AI terminal access?', text: `Shared AI from ${item.name} will be able to request commands on this computer, including installing packages, running applications and modifying files. Commands use your local user permissions and may access files outside the selected project.`, action: 'Allow with approval' })) throw Object.assign(new Error(''), { cancelled: true });
        await api('PATCH', `/api/connections/${item.deviceId}`, on ? { terminal: true, confirmTerminal: true } : { terminal: false });
      } });
    body.append(...heading(`Share with ${item.name}`),
      group(...(shareable.length ? switches : [row({ label: 'Manage AI Tools', sub: 'No AI on this computer can be shared yet', onClick: manageAiTools })])));
    const usable = Object.keys(state.providers).filter((type) => state.providers[type].supported);
    body.append(...heading('Shared with you', info('Shared with you', `AI that ${item.name} lets you use. Your requests use the account on ${item.name}.`)),
      group(...usable.map((type) => item.receiving.includes(type)
        ? row({ label: names[type], value: 'Available', trail: button('Use', () => run(() => useSharedAi({ type, deviceId: item.deviceId })), 'cc-use') })
        : row({ label: names[type], value: item.online ? 'Not shared' : 'Offline' }))));
    // Terminal access is about what their AI may do here, so it stands apart from what this computer shares.
    body.append(group(terminal));
  }
  function selfDetails(item) {
    const rename = button('Change name', () => enter('computer-name', 'Change name', showName), 'cc-link');
    const top = hero(item, line(item.device?.osLabel, item.device?.hostname || 'This computer')); top.append(rename);
    const rows = Object.entries(state.providers).filter(([, provider]) => provider.installed || provider.supported).map(([type, provider]) => {
      const to = others().filter((peer) => !peer.disconnected && sharingWith(state, peer).includes(type)).map((peer) => peer.name);
      return row({ label: names[type], value: to.length ? `Shared with ${both(to)}` : provider.installed ? 'Not shared' : 'Not installed' });
    });
    body.replaceChildren(top, ...heading('Sharing from this computer'), group(...rows, row({ label: 'Manage AI Tools', onClick: manageAiTools })));
  }

  function showMore() {
    setView('more', 'More');
    const room = network();
    body.replaceChildren(group(...[
      row({ label: 'Change display name', onClick: () => enter('computer-name', 'Change name', showName) }),
      room && row({ label: 'Manage network', sub: networkLine(), onClick: () => enter('computer-network', 'Manage network', showNetwork) }),
      room && row({ label: 'Leave network', cls: 'cc-row-danger', onClick: () => run(() => leaveNetwork()) }),
      row({ label: 'Help & Permissions', onClick: () => enter('computer-help', 'Help & Permissions', showHelp) }),
    ].filter(Boolean)));
  }
  async function showName() {
    setView('name', 'Change name');
    const form = el('form', 'cc-form'), input = el('input'), save = el('button', 'st-primary', 'Save');
    Object.assign(input, { id: 'cc-name', type: 'text', maxLength: 40, required: true, autocomplete: 'given-name' });
    const label = el('label', 'cc-field-label', 'Display name'); label.htmlFor = input.id;
    save.type = 'submit'; save.disabled = true;
    form.append(label, input, el('p', 'st-note', 'Other computers show this name. It is a label, not proof of who owns a computer.'), save);
    form.onsubmit = (event) => { event.preventDefault(); run(async () => {
      await api('PUT', '/api/profile', { name: input.value });
      await refresh(); stepBack(); message.textContent = 'Name saved.';
    }); };
    body.replaceChildren(form);
    try {
      const profile = await api('GET', '/api/profile');
      if (screen !== root || view !== 'name') return;
      input.value = profile.name || profile.suggested || ''; save.disabled = false; input.focus();
    } catch (err) { error.textContent = err.message; }
  }
  function showNetwork() {
    const room = network();
    if (!room) return home();
    setView('network', 'Manage network');
    const count = plural(room.memberCount, 'computer');
    const online = others().filter((m) => m.online);
    body.replaceChildren(el('p', 'cc-lede', room.isHost ? `You are hosting · ${count}` : `${room.hostName || 'Another computer'} hosts this network · ${count}`),
      actions(room.isHost && online.length && button('Transfer hosting', () => enter('computer-transfer', 'Transfer hosting', showTransfer)),
        button('Leave network', () => run(() => leaveNetwork())),
        room.isHost && button('End network for everyone', () => run(() => endNetwork()), 'st-btn st-danger')));
  }
  function showTransfer() {
    const room = network();
    if (!room) return home();
    setView('transfer', 'Transfer hosting');
    const online = others().filter((m) => m.online && !m.disconnected);
    if (!online.some((m) => m.deviceId === handoverTo)) handoverTo = online[0]?.deviceId;
    if (!online.length) {
      body.replaceChildren(note('No other computer is online to take over.'), actions(button('End network for everyone', () => run(() => endNetwork()), 'st-btn st-danger')));
      return;
    }
    const list = el('fieldset', 'cc-group cc-radios'); list.append(el('legend', null, 'Next host'));
    for (const item of online) {
      const choice = el('label', 'cc-row'), radio = el('input');
      Object.assign(radio, { type: 'radio', name: 'cc-next-host', value: item.deviceId, checked: item.deviceId === handoverTo });
      radio.onchange = () => { handoverTo = item.deviceId; };
      const text = el('span', 'cc-row-text'); text.append(el('span', 'cc-row-label', item.name), el('small', null, item.device?.osLabel || 'Online'));
      choice.append(icon(item), text, radio); list.append(choice);
    }
    body.replaceChildren(el('p', 'cc-lede', 'Choose who hosts the network after you leave.'), list,
      actions(button('Transfer and leave', () => run(async () => {
        const next = computer(handoverTo);
        if (!next || !await ask({ title: 'Transfer hosting and leave?', text: `${next.name} will host the network. This computer’s access and shared AI sessions will stop.`, action: 'Transfer and leave' })) return;
        await api('POST', '/api/connections/leave', { roomId: room.id, handoverTo: next.deviceId, confirmed: true });
        await refresh(); home(); message.textContent = 'You left the network.';
      }), 'st-primary')));
  }
  // A host with other computers hands the network over first; everyone else just confirms.
  async function leaveNetwork(then = home) {
    const room = network();
    if (!room) return;
    if (room.isHost && room.memberCount > 1) return enter('computer-transfer', 'Transfer hosting', showTransfer);
    if (!await ask({ title: 'Leave this network?', text: 'This computer’s network access and shared AI sessions will stop. Files and chats stay on this computer.', action: 'Leave', danger: true })) return;
    await api('POST', '/api/connections/leave', { roomId: room.id });
    await refresh(); then(); message.textContent = 'You left the network.';
  }
  async function endNetwork() {
    const room = network();
    if (!await ask({ title: 'End this network?', text: 'Every computer is disconnected and shared AI sessions stop. Files and chats stay on each computer.', action: 'End network', danger: true })) return;
    await api('POST', '/api/connections/leave', { roomId: room.id, endRoom: true, confirmed: true });
    await refresh(); home(); message.textContent = 'The network has ended.';
  }
  function showHelp() {
    setView('help', 'Help & Permissions');
    const topics = [
      ['My computer', 'Choose this only for computers you own. It takes effect when both computers have said yes for each other. Then each can open the other: files, terminals, chats and settings, and every supported AI. In a chat, that AI can also use its own tools on the computer it comes from. Each tool card names the computer it runs on.'],
      ['Someone else’s', 'The computer stays connected but cannot open this one. You decide which AI it may use, and whether its AI may run commands here.'],
      ['AI terminal access', 'Off by default. When on, shared AI from that computer can ask to run commands here. Each command needs your approval, runs as your user account with network access, and can change files outside the project. Turning it off stops running commands.'],
      ['AI sharing', 'Sharing Claude or Codex lets another computer use that AI with your account. When you use AI shared with you, the project content it needs goes to that computer and its AI service. Turn a switch off to stop at once.'],
      ['What goes over the network', 'Computers share their names, device details and whether they are online. Beyond that, only what you use travels: files you open, terminal output, chats and AI requests. Wi-Fi connections stay on your local network. Internet connections use a secure link.'],
      ['Names are labels', 'Anyone can choose any name. A name never proves who owns a computer. Check with the person before you mark a computer as yours.'],
    ];
    const page = el('div', 'cc-help');
    for (const [h, text] of topics) page.append(el('h3', null, h), el('p', null, text));
    body.replaceChildren(page);
  }

  // Invitations. One invitation is a link with the host's addresses and a single-use secret; a QR shows the same link.
  const thisComputer = () => state.computers.find((m) => m.self) || { name: 'This computer', device: null, online: true };
  const title3 = (text) => el('h3', 'cc-title', text);
  const busy = (text) => el('h3', 'cc-title cc-busy', text);
  const lede = (text) => el('p', 'cc-lede', text);
  const minutesLeft = () => Math.max(1, Math.ceil((sharing.expiresAt - Date.now()) / 60_000));
  const expiry = () => `Expires in ${plural(minutesLeft(), 'minute')} · Single use`;

  // 06: choose how the other computer reaches this one.
  function showInvite() {
    setView('invite', 'Invite a computer');
    const routes = state.routes;
    const status = { wifi: routes.wifi.ok ? 'Ready' : 'Not on Wi-Fi', quick: routes.quick.ok ? 'On' : 'Off',
      domain: routes.domain.configured ? (routes.domain.ok ? 'Online' : 'Offline') : 'Not set up' };
    const list = el('fieldset', 'cc-group cc-radios'); list.append(el('legend', null, 'How they reach this computer'));
    for (const [key, text] of Object.entries(ROUTES)) {
      const choice = el('div', 'cc-row cc-choice'), radio = el('input'), label = el('label', 'cc-row-text');
      Object.assign(radio, { type: 'radio', name: 'cc-route', id: `cc-route-${key}`, value: key, checked: key === route });
      radio.onchange = () => { route = key; };
      label.htmlFor = radio.id; label.append(el('span', 'cc-row-label', text.label), el('small', null, text.sub));
      const about = info(text.label, text.about);
      choice.append(radio, label, el('span', 'cc-row-value', status[key]), about.toggle); list.append(choice, about.panel);
    }
    body.replaceChildren(title3('Connect with someone'), lede('Choose how they can reach your computer.'), list,
      actions(button('Create invite', () => run(() => createInvite(route)), 'st-primary')));
  }
  async function createInvite(key) {
    route = key;
    if (key === 'quick' && !state.routes.quick.ok) return enter('computer-invite-quick', 'Quick Link', showQuick);
    if (key === 'domain') return enter('computer-invite-domain', 'Custom domain', showDomain);
    await mint(key);
  }
  async function mint(key) {
    const known = new Set(state.computers.map((m) => m.deviceId));
    const result = await api('POST', '/api/connections/invite', { route: key });
    if (screen !== root) return;
    sharing = { ...result, known };
    watchInvitation(sharing);
    enter('computer-invite-ready', 'Invite ready', showReady);
  }
  const useWifi = () => run(async () => {
    if (!state.routes.wifi.ok) throw new Error('This computer is not on Wi-Fi either. Connect it to Wi-Fi and try again.');
    await mint('wifi');
  });

  // 08 and 09 on Admin: Quick Link starts only from this explicit tap. A phone is told where to turn it on.
  function showQuick() {
    setView('quick', 'Quick Link');
    const routes = state.routes;
    if (routes.quick.ok) {
      body.replaceChildren(title3('Quick Link is on'), lede(ROUTES.quick.ready), actions(button('Create invite', () => run(() => mint('quick')), 'st-primary')));
    } else if (!atComputer) {
      body.replaceChildren(title3('Quick Link is off'), lede(`Turn on Quick Link from Admin on ${thisComputer().name}. Only the computer itself can open it to the internet.`),
        actions(button('Use Same Wi-Fi instead', useWifi, 'st-primary')));
    } else if (routes.domain.configured) {
      body.replaceChildren(title3('This computer uses a custom domain'), lede(`Its internet address is ${routes.domain.hostname}. Invite through the custom domain instead.`),
        actions(button('Use Custom domain', () => enter('computer-invite-domain', 'Custom domain', showDomain), 'st-primary'), button('Use Same Wi-Fi instead', useWifi)));
    } else {
      body.replaceChildren(title3('Enable Quick Link'),
        lede('Quick Link gives this computer a temporary internet address, so a computer on another network can reach it. It stays on until you turn it off in Admin.'),
        actions(button('Enable Quick Link', startQuick, 'st-primary'), button('Use Same Wi-Fi instead', useWifi)));
    }
  }
  async function startQuick() {
    const step = ++flow, live = () => step === flow && screen === root && view === 'quick-starting';
    setView('quick-starting', 'Quick Link');
    body.replaceChildren(busy('Creating Quick Link…'), lede('This can take up to a minute.'),
      actions(button('Cancel', () => { flow++; api('PUT', '/api/remote', { on: false }).catch(() => {}); refresh(); showQuick(); })));
    try {
      if (!state.routes.quick.configured) await api('PUT', '/api/network', { internet: { kind: 'quick' } });
      await api('PUT', '/api/remote', { on: true });
      for (;;) {
        await wait(1000);
        if (!live()) return;
        state = await api('GET', '/api/connections');
        const quick = state.routes.quick;
        if (quick.ok) break;
        if (quick.status !== 'starting') throw new Error(quick.error || 'Quick Link did not start.');
      }
      if (live()) await mint('quick');
    } catch (err) {
      if (!live()) return;
      body.replaceChildren(title3('Couldn’t create Quick Link'), lede(err.message),
        actions(button('Try again', startQuick, 'st-primary'), button('Use Same Wi-Fi instead', useWifi)));
    }
  }

  // 11 and 12: a custom domain is set up in Admin, never here.
  function showDomain() {
    setView('domain', 'Custom domain');
    const domain = state.routes.domain;
    const settings = () => {
      if (!atComputer) { message.textContent = `Change it in Admin on ${thisComputer().name}, under Internet.`; return; }
      close(); location.hash = 'internet';
    };
    if (domain.configured) {
      body.replaceChildren(group(row({ label: domain.hostname, sub: `Configured · ${domain.ok ? 'Online' : 'Offline'}` })),
        actions(button('Create invite', () => run(() => mint('domain')), 'st-primary'), button('Change domain settings', settings)));
    } else {
      body.replaceChildren(title3('No custom domain yet'),
        lede(atComputer ? 'Set up your own domain in Admin, or use Quick Link.' : `A custom domain is set up in Admin on ${thisComputer().name}, under Internet. You can use Quick Link instead.`),
        actions(atComputer && button('Set up domain', settings, 'st-primary'), button('Use Quick Link instead', () => run(() => createInvite('quick')), atComputer ? 'st-btn' : 'st-primary')));
    }
  }

  // 07, 10 and 13: the link, ready to send.
  function linkField() {
    const field = el('input', 'cc-link-field');
    Object.assign(field, { readOnly: true, value: sharing.link, spellcheck: false });
    field.setAttribute('aria-label', 'Invitation link'); field.onfocus = () => field.select();
    return field;
  }
  function showReady() {
    if (!sharing) return home();
    setView('ready', 'Invite ready');
    const field = linkField();
    body.replaceChildren(title3('Invite ready'), lede(ROUTES[sharing.route].ready), field, note(expiry()),
      actions(button('Share link', () => shareLink(), 'st-primary'), button('Copy link', () => copyLink(field)),
        button('Show QR', () => enter('computer-invite-qr', 'Invite QR', showQr))));
  }
  async function copyLink(field) {
    try {
      await navigator.clipboard.writeText(sharing.link);
      message.textContent = 'Link copied.';
      toWaiting();
    } catch {
      field.focus(); field.select();
      message.textContent = 'Select and copy the link.';
    }
  }
  const shareText = () => `${thisComputer().name} invited you to connect computers in Pocket Dev. The link works once, within ${plural(minutesLeft(), 'minute')}.`;
  // 14: the system share sheet where there is one, otherwise the usual apps.
  async function shareLink() {
    if (!navigator.share) return enter('computer-invite-share', 'Share link', showShare);
    try { await navigator.share({ title: 'Pocket Dev invitation', text: shareText(), url: sharing.link }); toWaiting(); }
    catch (err) { if (err?.name !== 'AbortError') enter('computer-invite-share', 'Share link', showShare); }
  }
  function showShare() {
    if (!sharing) return home();
    setView('share', 'Share link');
    const text = encodeURIComponent(shareText()), link = encodeURIComponent(sharing.link);
    const app = (label, href) => {
      const a = el('a', 'cc-row'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.append(el('span', 'cc-row-label', label)); a.onclick = () => setTimeout(toWaiting);
      return a;
    };
    const field = linkField();
    body.replaceChildren(title3('Share link'), group(
      app('WhatsApp', `https://wa.me/?text=${text}%20${link}`),
      app('Telegram', `https://t.me/share/url?url=${link}&text=${text}`),
      app('Email', `mailto:?subject=${encodeURIComponent('Pocket Dev invitation')}&body=${text}%0A%0A${link}`),
      row({ label: 'Copy link', onClick: () => copyLink(field) })), field);
  }
  const toWaiting = () => { if (view !== 'waiting' && sharing) enter('computer-invite-waiting', 'Waiting', showWaiting); };
  // 19: the QR holds the same link.
  function showQr() {
    if (!sharing) return home();
    setView('qr', 'Invite QR');
    const qr = el('div', 'rs-qr cc-pair-qr'); qr.setAttribute('role', 'img'); qr.setAttribute('aria-label', 'Invitation QR'); qr.innerHTML = sharing.svg;
    const page = el('div', 'cc-qr-page');
    page.append(qr, note(expiry()), note('On the other computer, open Connected Computers, choose Join using an invite and scan this QR.'));
    body.replaceChildren(page);
  }
  // 15: the countdown runs until someone accepts, the invitation expires, or it is cancelled.
  function showWaiting() {
    if (!sharing) return home();
    setView('waiting', 'Waiting');
    const clock = el('p', 'cc-countdown'), mine = sharing;
    const tick = () => {
      if (view !== 'waiting' || sharing !== mine || screen !== root) return;
      const left = Math.max(0, Math.ceil((mine.expiresAt - Date.now()) / 1000));
      if (!left) {
        body.replaceChildren(title3('Invitation expired'), lede('Nobody accepted it in time. Create a new one to try again.'),
          actions(button('Create new invite', () => run(() => mint(mine.route)), 'st-primary')));
        return;
      }
      clock.replaceChildren('Expires in ', el('b', null, `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`));
      later(tick, 1000);
    };
    body.replaceChildren(title3('Waiting for connection'), lede('You’ll be notified when someone accepts.'), clock,
      actions(button('Share again', () => shareLink(), 'st-primary'), button('Cancel invitation', () => run(async () => {
        await api('POST', '/api/connections/invite/cancel', { invitation: mine.link });
        sharing = null; home(); message.textContent = 'Invitation cancelled.';
      }), 'st-btn st-danger')));
    tick();
  }
  // While this computer shares an invitation, it looks for the new computer. Then the list shows the ownership question.
  function watchInvitation(mine) {
    const look = async () => {
      if (sharing !== mine || screen !== root || Date.now() >= mine.expiresAt) return;
      if (!document.hidden) {
        try {
          const fresh = await api('GET', '/api/connections');
          if (sharing !== mine || screen !== root) return;
          if (fresh.computers.some((m) => !mine.known.has(m.deviceId))) {
            state = fresh; sharing = null;
            if (SHARING.has(view)) home(); else if (LIVE.has(view)) redraw();
            message.textContent = 'Computer connected.';
            return;
          }
        } catch { /* Retried while the invitation lasts. */ }
      }
      later(look, 1500);
    };
    later(look, 1500);
  }

  // 18: paste a link, scan its QR, or choose a photo of it. No address, port or code fields.
  function photoPicker() {
    const photo = el('input'); photo.type = 'file'; photo.accept = 'image/*'; photo.hidden = true;
    photo.onchange = () => run(async () => {
      const file = photo.files?.[0]; if (!file) return;
      stopCamera(); const step = flow;
      const text = await decodePhoto(file);
      if (step !== flow || screen !== root) return;
      if (!text) throw new Error('No QR found. Choose a clear photo showing the whole QR.');
      found(text, 'scan');
    }).finally(() => { photo.value = ''; });
    return photo;
  }
  function found(text, via) {
    const invitation = parseInvite(text);
    if (!invitation.code || !invitation.host) throw new Error(via === 'scan' ? 'That QR is not a Pocket Dev invitation.' : 'That is not an invitation link. Paste the whole link you were sent.');
    review({ ...invitation, text: String(text).trim() }, via);
  }
  function showJoin() {
    stopCamera();
    setView('join', 'Join using an invite');
    const form = el('form', 'cc-form'), field = el('input'), go = el('button', 'st-primary', 'Continue');
    Object.assign(field, { id: 'cc-invitation', type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'Paste the link here' });
    field.setAttribute('autocapitalize', 'off');
    const label = el('label', 'cc-field-label', 'Invitation link'); label.htmlFor = field.id;
    go.type = 'submit';
    form.onsubmit = (event) => { event.preventDefault(); run(async () => found(field.value, 'paste')); };
    form.append(label, field, go);
    const photo = photoPicker();
    body.replaceChildren(form, el('p', 'cc-or', 'or'), actions(button('Scan QR code', () => enter('computer-join-scan', 'Scan QR code', showScan)), button('Choose QR photo', () => photo.click())), photo);
  }
  // 20 and 21: the camera where this page may use one, otherwise a photo or the pasted link.
  function showScan() {
    stopCamera();
    setView('scan', 'Scan QR code');
    const step = flow, photo = photoPicker();
    const behalf = !atComputer && note(`Connecting on behalf of ${thisComputer().name}`);
    const unavailable = (detail) => body.replaceChildren(title3('Camera unavailable'),
      lede('Live scanning isn’t available on this connection. You can still use a QR photo or invitation link.'), ...[detail && note(detail), behalf].filter(Boolean),
      actions(button('Choose QR photo', () => photo.click(), 'st-primary'), button('Paste invitation link', () => stepBack())), photo);
    const support = cameraSupport({ isSecureContext: window.isSecureContext, hasCamera: !!navigator.mediaDevices?.getUserMedia, port: location.port });
    if (!support.ok) return unavailable('');
    const video = el('video', 'rs-video'); video.setAttribute('aria-label', 'Invitation QR scanner');
    body.replaceChildren(video, ...[note('Point the camera at the QR on the other computer.'), behalf].filter(Boolean), actions(button('Choose QR photo', () => photo.click())), photo);
    cameraRequest = new AbortController();
    startCamera(video, (text) => {
      if (step !== flow || screen !== root) return;
      const finish = () => { if (working) later(finish, 50); else run(async () => found(text, 'scan')); };
      finish();
    }, { signal: cameraRequest.signal }).then((active) => {
      if (step !== flow || screen !== root) active.stop(); else scanner = active;
    }, (err) => { if (step === flow && screen === root) unavailable(cameraError(err)); });
  }

  // 17 (pasted or opened link) and 22 (scanned QR): who invites, and which computer joins.
  function review(invitation, via) {
    enter('computer-join-review', via === 'scan' ? 'Computer found' : 'Join computer', () => showReview(invitation, via));
  }
  function showReview(invitation, via) {
    stopCamera();
    setView('review', via === 'scan' ? 'Computer found' : 'Join computer');
    if (invitation.expiresAt !== null && invitation.expiresAt !== undefined && invitation.expiresAt <= Date.now()) return outcome(invitation, { code: 'expired-code' });
    const who = invitation.name || hostPart(invitation.host), me = thisComputer();
    const cancel = button('Cancel', () => stepBack());
    if (via === 'scan') {
      const box = el('section', 'cc-hero'); box.setAttribute('aria-label', who);
      box.append(el('p', 'cc-eyebrow', 'Computer found'), icon({ online: false }, true), el('h3', null, who), el('p', null, line(invitation.os, 'Valid invitation')));
      body.replaceChildren(box, actions(button('Connect', () => connect(invitation), 'st-primary'), cancel));
      return;
    }
    const inviter = row({ lead: icon({ online: false }), label: who, sub: line(invitation.os, 'Inviting computer'), value: hostPart(invitation.host) });
    const joiner = row({ lead: icon(me), label: me.name, sub: line(me.device?.osLabel, 'Connecting from this computer') });
    body.replaceChildren(title3(invitation.name ? `${invitation.name} invited you` : 'Join computer'), group(inviter, joiner),
      actions(button('Accept invitation', () => connect(invitation), 'st-primary'), cancel));
  }
  // 23: joining always goes through the host's accept, then the existing ownership screens.
  async function connect(invitation) {
    const step = ++flow, who = invitation.name || hostPart(invitation.host);
    setView('connecting', 'Connecting');
    body.replaceChildren(busy('Connecting…'), lede(`Joining ${who}’s network.`), actions(button('Cancel', () => { flow++; stepBack(); })));
    try {
      const result = await api('POST', '/api/connections/join', { invitation: invitation.text });
      if (step !== flow || screen !== root) return;
      await refresh(); home();
      message.textContent = result.callback?.ok === false ? 'Connected, but the other computer cannot reach this one yet. Check Wi-Fi and firewall access.' : 'Computer connected.';
    } catch (err) {
      if (step === flow && screen === root) outcome(invitation, { code: err.data?.code, text: err.message });
    }
  }
  // 37, 38 and 39, or the plain error on the review screen.
  function outcome(invitation, { code, text }) {
    const who = invitation.name || 'the person who sent it';
    const another = button('Use another invitation', () => stack.some((entry) => entry.name === 'computer-join') ? stepBack() : enter('computer-join', 'Join using an invite', showJoin), 'st-primary');
    const spent = { 'used-code': ['Invitation already used', `Each invitation works once. Ask ${who} for a new one.`],
      'expired-code': ['Invitation expired', `Invitations last 10 minutes. Ask ${who} for a new one.`],
      'wrong-code': ['Invitation not valid', `It may have been cancelled. Ask ${who} for a new one.`] }[code];
    setView('outcome', spent ? spent[0] : 'Join computer');
    if (spent) return body.replaceChildren(title3(spent[0]), lede(spent[1]), actions(another));
    if (code === 'unreachable' || code === 'host-unreachable') {
      return body.replaceChildren(title3('Can’t connect'), lede('The other computer may be offline or on a different network.'),
        actions(button('Try again', () => connect(invitation), 'st-primary'), button('Use another link', () => another.click())));
    }
    if (code === 'existing-connections') {
      return body.replaceChildren(title3('You’re already connected'),
        lede(`${thisComputer().name} is already connected to other computers. Leave that network to join ${invitation.name ? `${invitation.name}’s` : 'this one'}, or keep your current connections.`),
        actions(button('Keep current connections', () => home(), 'st-primary'), button('Leave and continue', () => run(() => leaveNetwork(() => connect(invitation))), 'st-btn st-danger')));
    }
    showReview(invitation, 'paste');
    error.textContent = joinError(text, { host: invitation.host });
  }
  function onKey(event) {
    if (hosted || screen !== root || root.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); goBack(); }
    if (event.key === 'Tab') {
      const controls = [...root.querySelectorAll('button:not(:disabled), input:not(:disabled), summary, a[href]')].filter((n) => n.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    }
  }
  document.addEventListener('keydown', onKey);
  function visibleAgain() { if (document.hidden) stopCamera(); else if (root.getClientRects().length) { if (LIVE.has(view)) refresh(); else if (view === 'scan') current(); if (NEARBY_VIEWS.has(view)) watchNearby(); } }
  document.addEventListener('visibilitychange', visibleAgain);
  const timer = setInterval(() => { if (!working && !document.hidden && root.getClientRects().length && LIVE.has(view)) refresh(); }, 10000);
  if (hosted) {
    const resume = (name, label, render) => window.pocketDevSettings.registerRoute(name, (data) => { if (state) enter(name, label, () => render(data), data); });
    window.pocketDevSettings.registerRoute('computer-detail', (id) => { const item = state && computer(id); if (item) enter('computer-detail', item.name, () => details(id), id); });
    window.pocketDevSettings.registerRoute('computer-connection', (id) => { if (state && computer(id)) enter('computer-connection', 'Connection', () => showConnection(id), id); });
    resume('computer-invite', 'Invite a computer', showInvite);
    resume('computer-join', 'Join using an invite', showJoin);
    resume('computer-more', 'More', showMore);
    resume('computer-name', 'Change name', showName);
    resume('computer-network', 'Manage network', showNetwork);
    resume('computer-transfer', 'Transfer hosting', showTransfer);
    resume('computer-help', 'Help & Permissions', showHelp);
    resume('computer-nearby-request', 'Connect', showRequest);
  }
  showList(); const ready = refresh(); if (!hosted) back.focus();
  if (join) ready.then(() => { if (screen === root && state) review({ ...parseInvite(join), text: join }, 'link'); });
  return ready;
}
