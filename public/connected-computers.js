import { parseInvite, inviteLine, isCode, joinError } from './room-invite.js';
import { connectionEntry } from './code-boxes.js';
import { cameraSupport, cameraError, startCamera, decodePhoto } from './room-scan.js';
import { sharingWith, useSharedAi } from './ai-sharing.js';
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (text, action, cls = 'st-btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; };
const names = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', copilot: 'Copilot' };
const both = (items) => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] || '';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const LAPTOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="5" width="15" height="10.5" rx="1.5"/><path d="M2.5 18.5h19"/></svg>';
const FULL_ACCESS = ['Native AI tools', 'Terminal', 'Files & workspace', 'Computer access'];
// Screens that show server state; the 10 s refresh redraws them only when that state changed.
const LIVE = new Set(['list', 'computer', 'more', 'network', 'transfer']);
let screen;
export function openConnectedComputers({ request = window.api } = {}) {
  if (screen) return;
  const api = request;
  const previousFocus = document.activeElement;
  const root = el('div', 'rs cc'); screen = root;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Connected Computers');
  const head = el('header', 'rs-head'), title = el('h2', null, 'Connected Computers');
  const body = el('div', 'rs-body'), error = el('p', 'st-err'); error.setAttribute('role', 'alert');
  const message = el('p', 'cc-message'); message.setAttribute('role', 'status');
  let state, view = 'list', selected, working = false, generation = 0, handoverTo;
  let pairingGeneration = 0, scanner, cameraRequest;
  const pairingTimers = new Set(), openInfo = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { pairingTimers.delete(id); fn(); }, ms); pairingTimers.add(id); return id; };
  const stopScanner = () => { pairingGeneration++; cameraRequest?.abort(); cameraRequest = null; scanner?.stop(); scanner = null; for (const id of pairingTimers) clearTimeout(id); pairingTimers.clear(); };
  const draft = {};
  const back = button('←', () => goBack(), 'rs-back'); back.setAttribute('aria-label', 'Back');
  head.append(back, title); root.append(head, error, message, body); document.body.append(root);
  const overlays = window.pocketDev?.overlays;
  const hide = () => { stopScanner(); clearTimeout(ownerTimer); generation++; clearInterval(timer); document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', visibleAgain); root.remove(); screen = null; previousFocus?.focus?.(); };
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
      const waited = state?.computers.filter((m) => m.ownership === 'waiting').map((m) => m.deviceId) || [];
      // Re-rendering an unchanged screen would move keyboard and screen-reader focus on every poll.
      const same = JSON.stringify(fresh) === JSON.stringify(state);
      state = fresh;
      for (const computer of state.computers.filter((m) => waited.includes(m.deviceId) && !m.ownership)) {
        message.textContent = computer.canOpen ? `${computer.name} gave this computer full access.` : `${computer.name} chose AI sharing only.`;
      }
      window.dispatchEvent(new CustomEvent('pd-computers-changed', { detail: state.computers }));
      if (view === 'computer' && !state.computers.some((m) => m.deviceId === selected)) home();
      else if (LIVE.has(view) && !same) redraw();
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
    if (!state?.computers.some((m) => m.ownership === 'waiting')) { waitingSince = 0; return; }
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
    if (!item.online) return 'Offline';
    if (item.canOpen) return 'Full access';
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
  const connectionRow = (item) => row({ label: 'Connection', value: item.transport === 'internet' ? 'Internet' : 'Wi-Fi',
    about: info('Connection', item.transport === 'internet' ? 'Connected over the internet through a secure link.' : 'Connected over your local network.') });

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

  // Only the computer that showed the QR is asked; the joiner waits and its own owner answers the other direction.
  const answer = (item, yes) => run(async () => {
    // A stale question (the computer left or joined again) is refused; show the current state with the error.
    await api('PATCH', `/api/connections/${item.deviceId}`, { computerAccess: yes, confirmOwnership: yes, joinedAt: item.joinedAt }).catch(async (err) => { await refresh(); throw err; });
    await refresh(); current();
    message.textContent = yes ? `${item.name} can now use this computer.` : `${item.name} can use only the AI you share.`;
  });
  const markMine = (item) => run(async () => {
    if (!await ask({ title: `Mark ${item.name} as your computer?`, text: `Only do this if you own ${item.name}. It will be able to use this computer’s files, terminal and chats.`, action: 'Mark as mine' })) return;
    await api('PATCH', `/api/connections/${item.deviceId}`, { computerAccess: true, confirmOwnership: true });
    await refresh(); current();
  });
  function ownershipCard(item, inList = true) {
    const box = el('section', 'cc-ask'); box.setAttribute('aria-label', `${item.name} ownership`);
    if (item.ownership === 'ask') {
      const choice = (text, explain, yes, cls) => { const c = el('div', 'cc-ask-choice'); c.append(button(text, () => answer(item, yes), cls), el('small', null, explain)); return c; };
      const choices = el('div', 'cc-ask-choices');
      // Neither answer is highlighted: full access should be a deliberate choice, never the default-looking one.
      choices.append(choice('Yes, it’s mine', 'It can use this computer’s files, terminal and chats.', true, 'st-btn'),
        choice('Someone else’s', 'It can use only the AI you choose to share.', false, 'st-btn'));
      box.append(el('h3', 'cc-ask-title', 'Is this your computer?'));
      if (inList) box.append(el('p', 'cc-ask-who', line(item.name, item.device?.osLabel, 'just joined')));
      box.append(choices);
      return box;
    }
    if (item.ownership === 'waiting') { box.append(el('p', 'cc-ask-wait', `Waiting for ${item.name} to confirm`)); return box; }
    if (inList && item.canOpen && item.needsApproval) {
      box.append(el('p', null, `${item.name} gave you full access. Mark it as your computer to give it the same.`), button('Mark as my computer', () => markMine(item)));
      return box;
    }
    return null;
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
    const mine = state.computers.filter((m) => m.self || m.connectionType === 'personal').sort((a, b) => b.self - a.self);
    const rest = state.computers.filter((m) => !mine.includes(m));
    const cards = others().map((item) => ownershipCard(item)).filter(Boolean);
    body.replaceChildren(top, ...cards, ...heading('My computers'), group(...mine.map(computerRow)));
    if (rest.length) body.append(...heading('Other computers'), group(...rest.map(computerRow)));
    body.append(actions(button('Invite a computer', () => enter('computer-invite', 'Invite a computer', () => exchange('show')), 'st-primary'),
      button('Join using an invite', () => enter('computer-join', 'Join using an invite', () => exchange('scan')))));
    if (others().some((m) => !m.computerAccess && state.migration?.legacyDeviceIds?.includes(m.deviceId))) body.append(note('Computers connected before this update need to be marked again.'));
    watchOwner();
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
    const mine = item.connectionType === 'personal';
    const online = item.online ? 'Online' : 'Offline';
    body.replaceChildren(hero(item, line(item.device?.osLabel, online), mine ? 'My computer' : 'Connected member'));
    const card = ownershipCard(item, false); if (card) body.append(card);
    if (mine) mineDetails(item); else memberDetails(item);
    body.append(group(connectionRow(item)));
    body.append(actions(
      !mine && item.needsApproval && button('Mark as my computer', () => markMine(item)),
      mine && item.computerAccess && button('Change to restricted access', () => run(async () => {
        if (!await ask({ title: 'Change to restricted access?', text: 'This will remove full computer access and stop privileged shared AI sessions. You can still share Claude and Codex individually.', action: 'Change' })) return;
        await api('PATCH', `/api/connections/${id}`, { computerAccess: false }); await refresh(); current();
      })),
      button('Disconnect', () => run(async () => {
        if (!await ask({ title: `Disconnect ${item.name}?`, text: 'Shared AI access and active shared operations will be revoked.', action: 'Disconnect', danger: true })) return;
        await api('DELETE', `/api/connections/${id}`); await refresh(); current();
      }), 'st-btn st-danger')));
  }
  function mineDetails(item) {
    if (item.canOpen) {
      body.append(...heading('Full access', info('Full access', 'You can open this computer from here and use it as if you were sitting at it.')),
        group(...[...FULL_ACCESS, ...item.receiving.map((type) => names[type])].map((label) => row({ label, value: '✓' }))),
        actions(button('Open computer', () => { localStorage.setItem('pd.machine', item.deviceId); location.replace(location.pathname); }, 'st-primary')));
    } else body.append(note(`${item.name} has not given this computer full access yet.`));
    if (item.needsApproval && item.canOpen) body.append(note(`${item.name} gave you full access. Mark it as yours to give it the same.`));
    if (item.needsApproval) body.append(actions(button('Mark as my computer', () => markMine(item))));
  }
  function memberDetails(item) {
    const shareable = Object.keys(state.providers).filter((type) => state.providers[type].installed && state.providers[type].supported);
    const shared = sharingWith(state, item);
    const switches = shareable.map((type) => {
      const toggle = el('input', 'cc-switch'); toggle.type = 'checkbox'; toggle.setAttribute('role', 'switch'); toggle.id = `cc-share-${type}`;
      toggle.checked = shared.includes(type); toggle.setAttribute('aria-label', `Share ${names[type]} with ${item.name}`);
      toggle.onchange = () => run(async () => {
        const on = toggle.checked;
        try { await api('PATCH', `/api/connections/${item.deviceId}/ai/${type}`, { enabled: on }); } catch (err) { toggle.checked = !on; throw err; }
        await refresh();
      });
      const [node, panel] = row({ label: names[type], trail: toggle, about: info(`Sharing ${names[type]}`, `${item.name} can use your ${names[type]}. Its requests use your account on this computer.`) });
      node.querySelector('.cc-row-label').replaceWith(Object.assign(el('label', 'cc-row-label', names[type]), { htmlFor: toggle.id }));
      return [node, panel];
    });
    body.append(...heading(`Share with ${item.name}`),
      shareable.length ? group(...switches) : group(row({ label: 'Manage AI Tools', sub: 'No AI on this computer can be shared yet', onClick: manageAiTools })));
    const usable = Object.keys(state.providers).filter((type) => state.providers[type].supported);
    body.append(...heading('Shared with you', info('Shared with you', `AI that ${item.name} lets you use. Your requests use the account on ${item.name}.`)),
      group(...usable.map((type) => item.receiving.includes(type)
        ? row({ label: names[type], value: 'Available', trail: button('Use', () => run(() => useSharedAi({ type, deviceId: item.deviceId })), 'cc-use') })
        : row({ label: names[type], value: item.online ? 'Not shared' : 'Offline' }))));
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
      ['My computer', 'Choose this only for computers you own. A computer marked as yours can open this one: its files, terminal, chats and settings.'],
      ['Someone else’s', 'The computer stays connected but cannot open this one. You decide which AI it may use.'],
      ['AI sharing', 'Sharing Claude or Codex lets another computer use that AI with your account. When you use AI shared with you, the project content it needs goes to that computer and its AI service. Turn a switch off to stop at once.'],
      ['What goes over the network', 'Computers share their names, device details and whether they are online. Beyond that, only what you use travels: files you open, terminal output, chats and AI requests. Wi-Fi connections stay on your local network. Internet connections use a secure link.'],
      ['Names are labels', 'Anyone can choose any name. A name never proves who owns a computer. Check with the person before you mark a computer as yours.'],
    ];
    const page = el('div', 'cc-help');
    for (const [h, text] of topics) page.append(el('h3', null, h), el('p', null, text));
    body.replaceChildren(page);
  }

  // Invite and join: the existing QR and code exchange until invitation links replace it.
  function exchange(initialMode = '', label = initialMode === 'scan' ? 'Join using an invite' : 'Invite a computer') {
    stopScanner(); generation++;
    message.textContent = '';
    setView('connect', label);
    const room = network(); const needsLeave = !!room && room.memberCount > 1;
    const methods = el('div', 'cc-seg'); methods.setAttribute('role', 'group'); methods.setAttribute('aria-label', 'Invite or join');
    const panel = el('div', 'cc-pair-panel');
    const status = note('Show a QR here, or scan the one on the other computer.'); status.setAttribute('role', 'status');
    let invitationTimer;
    const valid = () => screen === root && view === 'connect' && panel.isConnected;
    const clear = () => { stopScanner(); clearTimeout(invitationTimer); panel.replaceChildren(); error.textContent = ''; };
    async function connect({ code, host }) {
      const result = await api('POST', '/api/connections/join', { code, host }).catch((err) => { throw new Error(joinError(err.message, { host })); });
      if (!valid()) return;
      clear(); await refresh();
      if (result.callback?.ok === false) {
        panel.append(note('Connected, but the other computer cannot reach this one yet. Check Wi-Fi and firewall access.'));
        status.textContent = 'Connection needs attention';
      } else { home(); message.textContent = 'Computer connected.'; }
    }
    const scanned = (text) => {
      const invite = parseInvite(text);
      if (!isCode(invite.code) || !invite.host) throw new Error('Scan a Pocket Dev invite QR, or paste its connection details.');
      return connect(invite);
    };
    async function showQr() {
      clear(); show.setAttribute('aria-pressed', 'true'); scan.setAttribute('aria-pressed', 'false');
      const ticket = pairingGeneration;
      const known = new Set(state.computers.map((item) => item.deviceId));
      status.textContent = 'Creating invite…';
      try {
        const result = await api('POST', '/api/connections/invite', {});
        if (!valid() || ticket !== pairingGeneration) return;
        if (typeof result.svg !== 'string') throw new Error('Restart Pocket Dev on this computer to use the updated QR pairing.');
        const qr = el('div', 'rs-qr cc-pair-qr'); qr.setAttribute('role', 'img'); qr.setAttribute('aria-label', 'One-time invite QR'); qr.innerHTML = result.svg;
        const expires = Date.now() + result.expiresInSeconds * 1000;
        const expiry = note(`One use · Expires at ${new Date(expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
        const text = el('code', 'rs-line', result.invite || inviteLine(result.address, result.code));
        text.hidden = true;
        panel.append(qr, expiry, actions(button('Copy invite', async () => {
          try {
            const ok = window.copyText ? await window.copyText(text.textContent) : await navigator.clipboard.writeText(text.textContent).then(() => true);
            if (!ok) throw new Error(); status.textContent = 'Invite copied.';
          } catch { text.hidden = false; status.textContent = 'Select the invite below and copy it.'; }
        }), button('New QR', () => run(showQr))), text);
        status.textContent = 'On the other computer, choose Join using an invite and scan this QR.';
        invitationTimer = later(() => {
          if (!valid() || ticket !== pairingGeneration) return;
          qr.replaceChildren(); expiry.textContent = 'QR expired. Choose New QR.';
        }, result.expiresInSeconds * 1000);
        // Poll only while this QR is visible, so pairing finishes on both screens.
        const watch = async () => {
          if (!valid() || document.hidden || ticket !== pairingGeneration || Date.now() >= expires) return;
          try {
            const fresh = await api('GET', '/api/connections');
            if (!valid() || ticket !== pairingGeneration) return;
            if (fresh.computers.some((item) => !known.has(item.deviceId))) { state = fresh; home(); message.textContent = 'Computer connected.'; return; }
          } catch { /* A temporary connection failure is retried while the QR is visible. */ }
          later(watch, 1500);
        };
        later(watch, 1500);
      } catch (err) { if (valid() && ticket === pairingGeneration) { status.textContent = ''; throw err; } }
    }
    function scanQr() {
      clear(); show.setAttribute('aria-pressed', 'false'); scan.setAttribute('aria-pressed', 'true');
      if (needsLeave) {
        status.textContent = 'This computer is already in a network. Leave it to join another one.';
        panel.append(button('Leave network and continue', () => run(() => leaveNetwork(() => exchange('scan')))));
        return;
      }
      const support = cameraSupport({ isSecureContext: window.isSecureContext, hasCamera: !!navigator.mediaDevices?.getUserMedia, port: location.port });
      status.textContent = 'Scan the QR on the other computer, or choose a photo of it.';
      const video = el('video', 'rs-video'); video.hidden = true; video.setAttribute('aria-label', 'Invite QR scanner');
      const camera = button('Use camera', () => run(async () => {
        stopScanner(); const ticket = pairingGeneration;
        cameraRequest = new AbortController();
        video.hidden = false;
        try {
          const active = await startCamera(video, (text) => {
            const finish = () => { if (!valid() || ticket !== pairingGeneration) return; if (working) later(finish, 50); else run(() => scanned(text)); };
            finish();
          }, { signal: cameraRequest.signal });
          if (!valid() || ticket !== pairingGeneration) { active.stop(); return; }
          scanner = active;
        } catch (err) { video.hidden = true; throw new Error(cameraError(err)); }
      }), 'st-primary');
      const captured = el('input'); captured.type = 'file'; captured.accept = 'image/*'; captured.setAttribute('capture', 'environment'); captured.hidden = true;
      const photo = el('input'); photo.type = 'file'; photo.accept = 'image/*'; photo.hidden = true;
      const readPhoto = (source) => run(async () => {
        const file = source.files?.[0]; if (!file) return;
        stopScanner(); video.hidden = true; const ticket = pairingGeneration;
        const text = await decodePhoto(file);
        if (!valid() || ticket !== pairingGeneration) return;
        if (!text) throw new Error('No QR found. Choose a clear photo showing the whole QR.');
        await scanned(text);
      }).finally(() => { source.value = ''; });
      photo.onchange = () => readPhoto(photo); captured.onchange = () => readPhoto(captured);
      if (support.ok) panel.append(video, camera);
      else {
        panel.append(note(window.isSecureContext ? support.text : 'Live camera scanning is blocked on this HTTP address. Take a photo of the QR or choose a screenshot.'),
          button('Take QR photo', () => captured.click(), 'st-primary'));
      }
      panel.append(button('Choose QR photo', () => photo.click()), photo, captured);
    }
    const show = button('Show QR', () => run(showQr));
    show.disabled = state.pairing?.canShowQr === false;
    if (show.disabled) status.textContent = `Only ${state.pairing.hostName || 'the host'} can invite computers to this network. Show the QR there.`;
    const scan = button('Scan QR', scanQr);
    methods.append(show, scan);
    const entry = connectionEntry({ draft, onSubmit: () => go.click() });
    const go = button('Connect', () => run(() => { const { problem, ...invite } = entry.read(); if (problem) throw new Error(problem); return connect(invite); }), 'st-primary');
    const manual = el('details', 'cc-manual'); manual.append(el('summary', null, 'Enter connection details instead'), entry.element, go);
    manual.ontoggle = () => { if (manual.open) entry.focus(); };
    if (needsLeave) {
      manual.prepend(note('Leave this network before joining another one.'));
      go.onclick = () => run(() => leaveNetwork(() => exchange('scan')));
      go.textContent = 'Leave network and continue';
    }
    body.replaceChildren(methods, status, panel, manual);
    if (initialMode === 'show' && !show.disabled) run(showQr);
    else if (initialMode === 'scan') scanQr();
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
  function visibleAgain() { if (document.hidden) stopScanner(); else if (root.getClientRects().length) { if (LIVE.has(view)) refresh(); else if (view === 'connect') exchange('', title.textContent); } }
  document.addEventListener('visibilitychange', visibleAgain);
  const timer = setInterval(() => { if (!working && !document.hidden && root.getClientRects().length && LIVE.has(view)) refresh(); }, 10000);
  if (hosted) {
    const resume = (name, label, render) => window.pocketDevSettings.registerRoute(name, (data) => { if (state) enter(name, label, () => render(data), data); });
    window.pocketDevSettings.registerRoute('computer-detail', (id) => { const item = state && computer(id); if (item) enter('computer-detail', item.name, () => details(id), id); });
    for (const [name, label] of [['computer-invite', 'Invite a computer'], ['computer-join', 'Join using an invite']]) resume(name, label, () => exchange('', label));
    resume('computer-more', 'More', showMore);
    resume('computer-name', 'Change name', showName);
    resume('computer-network', 'Manage network', showNetwork);
    resume('computer-transfer', 'Transfer hosting', showTransfer);
    resume('computer-help', 'Help & Permissions', showHelp);
  }
  showList(); const ready = refresh(); if (!hosted) back.focus();
  return ready;
}
