import { parseInvite, inviteLine, isCode, joinError } from './room-invite.js';
import { connectionEntry } from './code-boxes.js';
import { cameraSupport, cameraError, startCamera, decodePhoto } from './room-scan.js';
import { sharingWith, useSharedAi } from './ai-sharing.js';
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (text, action, cls = 'st-btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; };
const api = (...args) => window.api(...args);
const names = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', copilot: 'Copilot' };
const field = (label, input) => { const wrapper = el('label', 'cc-field', label); wrapper.append(input); return wrapper; };
let screen;
export async function connectionSummary() {
  const state = await api('GET', '/api/connections');
  return window.PocketMachine.computerSummary(state.computers);
}
export function openConnectedComputers({ request = window.api } = {}) {
  if (screen) return;
  const api = request;
  const previousFocus = document.activeElement;
  const root = el('div', 'rs cc'); screen = root;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Connected computers');
  const head = el('header', 'rs-head'), title = el('h2', null, 'Connected computers');
  const body = el('div', 'rs-body'), error = el('p', 'st-err'); error.setAttribute('role', 'alert');
  const message = el('p', 'cc-message'); message.setAttribute('role', 'status');
  let state, view = 'list', selected, filter = 'all', working = false, generation = 0;
  let pairingGeneration = 0, scanner, cameraRequest;
  const pairingTimers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { pairingTimers.delete(id); fn(); }, ms); pairingTimers.add(id); return id; };
  const stopScanner = () => { pairingGeneration++; cameraRequest?.abort(); cameraRequest = null; scanner?.stop(); scanner = null; for (const id of pairingTimers) clearTimeout(id); pairingTimers.clear(); };
  let resourceController;
  const resources = new Map();
  const draft = {};
  let leaveForm, toolsBack;
  const goBack = () => view === 'list' ? close() : view === 'tools' ? toolsBack?.() : showList();
  const back = button('←', goBack, 'rs-back'); back.setAttribute('aria-label', 'Back');
  head.append(back, title); root.append(head, error, message, body); document.body.append(root);
  const overlays = window.pocketDev?.overlays;
  const hide = () => { stopScanner(); clearTimeout(ownerTimer); generation++; resourceController?.abort(); clearInterval(timer); document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', visibleAgain); root.remove(); screen = null; previousFocus?.focus?.(); };
  const close = () => overlays ? overlays.close('computers') : hide();
  const hosted = window.pocketDevSettings?.presentPanel(root, 'computers', hide);
  if (!hosted) overlays?.open('computers', hide);
  const ask = (...args) => window.pocketDevSettings?.confirm(...args) ?? Promise.resolve(confirm(args[0]));
  const enter = (name, label, restore, render, data) => {
    if (hosted) window.pocketDevSettings.pushView(name, label, restore, render, data); else render();
  };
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
        message.textContent = computer.canOpen ? `${computer.name} confirmed this is its owner’s computer.` : `${computer.name} kept this connection to AI sharing.`;
      }
      window.dispatchEvent(new CustomEvent('pd-computers-changed', { detail: state.computers }));
      if (view === 'list' && !same) { const scroll = body.scrollTop; showList(); body.scrollTop = scroll; }
      else if (view === 'details' && !state.computers.some((m) => m.deviceId === selected)) showList();
      else if (view === 'details' && !same) details(selected);
      watchOwner();
    } catch (err) { if (screen === root) error.textContent = err.message; }
  }
  // The joiner checks often for two minutes while the other computer's owner decides; the 10 s refresh covers longer waits.
  let ownerTimer, waitingSince = 0;
  function watchOwner() {
    clearTimeout(ownerTimer);
    if (!state?.computers.some((m) => m.ownership === 'waiting')) { waitingSince = 0; return; }
    waitingSince ||= Date.now();
    if (!document.hidden && Date.now() - waitingSince < 120_000) ownerTimer = setTimeout(refresh, 1500);
  }
  function note(text) { return el('p', 'st-note', text); }
  async function manageAiTools() {
    if (!window.pocketDevSettings) {
      const parent = selected;
      view = 'tools'; title.textContent = 'AI Tools'; resourceController?.abort();
      toolsBack = () => details(parent);
      try {
        const { renderToolsSection } = await import('./setup-tools.js');
        if (screen !== root || view !== 'tools') return;
        await renderToolsSection(body, api);
      } catch (err) { if (screen === root) error.textContent = err.message; }
      return;
    }
    if (hosted) window.pocketDevSettings.show('tools');
    else { close(); window.pocketDevSettings?.open('tools'); }
  }
  function currentRoom() {
    if (state.room !== undefined) return state.room;
    return state.pairing?.hostName ? { hostName: state.pairing.hostName, isHost: state.pairing.canShowQr, memberCount: state.computers.length } : null;
  }
  async function leaveRoom(continueJoining = false) {
    stopScanner(); leaveForm?.remove();
    const room = currentRoom();
    if (!room) return;
    const done = async () => { await refresh(); if (continueJoining) exchange('scan'); else showList(); };
    if (room.isHost && room.memberCount > 1) {
      leaveForm = el('section', 'cc-room'); leaveForm.setAttribute('aria-label', 'Leave this room');
      const next = el('select'); next.setAttribute('aria-label', 'Next room host');
      for (const computer of state.computers.filter((c) => !c.self && c.online)) {
        const option = el('option', null, computer.name); option.value = computer.deviceId; next.append(option);
      }
      leaveForm.append(el('h3', 'cc-title', 'Leave this room'), note('You host this room. Transfer it to another computer to keep the remaining connections, or end the room for everyone.'));
      if (next.options.length) leaveForm.append(field('Keep the room on', next), button('Transfer and leave', () => run(async () => {
        if (!await ask('Transfer the room to the selected computer and leave? This computer’s room access and shared AI sessions will stop.', 'Transfer and leave')) return;
        await api('POST', '/api/connections/leave', { roomId: room.id, handoverTo: next.value, confirmed: true }); await done();
      })));
      else leaveForm.append(note('No other computer is online to take over the room.'));
      leaveForm.append(button('End room and leave', () => run(async () => {
        if (!await ask('End this room for all its computers? Their room connections and shared AI sessions will stop. Local files and personal chats stay on their computers.', 'End room')) return;
        await api('POST', '/api/connections/leave', { roomId: room.id, endRoom: true, confirmed: true }); await done();
      }), 'st-btn st-danger'), button('Cancel', () => leaveForm?.remove()));
      body.prepend(leaveForm); leaveForm.scrollIntoView({ block: 'nearest' }); next.options.length ? next.focus() : leaveForm.querySelector('button')?.focus();
      return;
    }
    if (!await ask('Leave this room? This computer’s room access and shared AI sessions will stop. Local files and personal chats stay on this computer.', 'Leave room')) return;
    await api('POST', '/api/connections/leave', { roomId: room.id }); await done();
  }
  function roomPanel({ compact = false } = {}) {
    const room = currentRoom(), panel = el('section', 'cc-room'); panel.setAttribute('aria-label', 'Computer room');
    const openPairing = (mode) => enter('computer-connect', 'Connect computer', showList, () => exchange(mode));
    if (!room) {
      panel.append(el('h3', 'cc-label', 'Not in a room'), note('Rooms connect computers. Logging in from a phone does not join a room.'));
      if (!compact) panel.append(button('Create room', () => run(async () => { await api('POST', '/api/connections/create', {}); await refresh(); })), button('Join room', () => openPairing('scan')));
    } else {
      panel.append(el('h3', 'cc-label', `${room.hostName || 'This computer'}’s room`), note(`${room.isHost ? 'You host this room' : 'You joined this room'} · ${room.memberCount} ${room.memberCount === 1 ? 'computer' : 'computers'}`));
      const actions = el('div', 'rs-row');
      if (!compact) {
        if (room.isHost) actions.append(button('Show room QR', () => openPairing('show')));
        actions.append(button('Join another room', () => openPairing('scan')));
      }
      actions.append(button('Leave room', () => run(() => leaveRoom(compact)), 'st-btn st-danger'));
      panel.append(actions, note('Room members are computers. Phones are logged-in devices.'));
    }
    return panel;
  }
  function resourceRow(computer) {
    if (!computer.online || !computer.canOpen || !window.PocketMachine?.readPerformance) return null;
    const row = el('small', 'cc-resources'); row.dataset.computerResources = computer.deviceId;
    row.textContent = resources.get(computer.deviceId) || 'Reading CPU and RAM…'; return row;
  }
  async function refreshResources() {
    resourceController?.abort();
    if (document.hidden || !root.getClientRects().length || !['list', 'details'].includes(view) || !window.PocketMachine?.readPerformance) return;
    const controller = resourceController = new AbortController();
    const wanted = state.computers.filter((computer) => computer.online && computer.canOpen && (view === 'details' ? computer.deviceId === selected : filter === 'all' || computer.connectionType === filter));
    // Small batches keep opening Settings inexpensive on larger computer networks.
    for (let index = 0; index < wanted.length && !controller.signal.aborted; index += 3) await Promise.allSettled(wanted.slice(index, index + 3).map(async (computer) => {
      let text;
      try {
        const sample = await window.PocketMachine.readPerformance(computer, controller.signal);
        const cpu = sample.cpu?.usedPercent, free = sample.memory?.freePercent;
        const valid = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
        text = `${valid(cpu) ? `CPU ${Math.round(cpu)}%` : 'CPU checking'} · ${valid(free) ? `RAM ${Math.round(100 - free)}%` : 'RAM unavailable'}`;
      } catch { text = 'Resource information unavailable'; }
      if (controller.signal.aborted || screen !== root || document.hidden || !root.getClientRects().length) return;
      resources.set(computer.deviceId, text);
      for (const row of body.querySelectorAll('[data-computer-resources]')) if (row.dataset.computerResources === computer.deviceId) row.textContent = text;
    }));
  }
  const approve = (computer) => run(async () => {
    if (!await ask('I own this computer and approve this connection to access its files, terminals and conversations.', 'Approve')) return;
    await api('PATCH', `/api/connections/${computer.deviceId}`, { computerAccess: true, confirmOwnership: true });
    await refresh(); if (view === 'details') details(computer.deviceId);
  });
  const answer = (computer, yes) => run(async () => {
    // A stale question (the computer left or joined again) is refused; show the current state with the error.
    await api('PATCH', `/api/connections/${computer.deviceId}`, { computerAccess: yes, confirmOwnership: yes, joinedAt: computer.joinedAt }).catch(async (err) => { await refresh(); throw err; });
    await refresh(); if (view === 'details') details(computer.deviceId);
    message.textContent = yes ? `${computer.name} can now use this computer. To use ${computer.name} from here, approve this computer on ${computer.name} too.` : `${computer.name} stays connected for AI sharing only.`;
  });
  // Only the computer that showed the QR is asked; the joiner's own owner approves the other direction on the joiner.
  function ownershipNotice(computer, inList) {
    const box = el('section', 'cc-ask'); box.setAttribute('aria-label', `${computer.name} ownership`);
    if (computer.ownership === 'ask') {
      const actions = el('div', 'cc-ask-actions');
      actions.append(button('Yes, it’s mine', () => answer(computer, true), 'st-primary'), button('No, AI only', () => answer(computer, false)));
      box.append(el('h3', 'cc-ask-title', `${computer.name} joined. Is this your computer?`), note('Yes lets it use this computer’s files, terminals and conversations. No, or no answer, keeps it to AI sharing.'), actions);
      return box;
    }
    const text = computer.ownership === 'waiting' ? `Waiting for ${computer.name} to confirm…`
      : computer.canOpen && computer.needsApproval ? `${computer.name} says this is its owner’s computer. Approve as my computer to let it use this one too.` : '';
    if (text) box.append(note(text));
    if (computer.needsApproval && (!inList || computer.canOpen)) box.append(button('Approve as my computer', () => approve(computer)));
    return box.childElementCount ? box : null;
  }
  function showList() {
    delete body._toolsTicket;
    stopScanner();
    view = 'list'; title.textContent = 'Connected computers';
    if (!state) { body.replaceChildren(note('Loading connected computers…')); return; }
    const count = el('p', 'cc-summary', window.PocketMachine?.computerSummary(state.computers) || `${state.computers.length} computers`);
    const filters = el('div', 'cc-filters'); filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Filter computers');
    for (const [key, label] of [['all', 'All'], ['personal', 'Mine'], ['external', 'Others']]) {
      const b = button(label, () => { filter = key; showList(); }); b.setAttribute('aria-pressed', String(key === filter)); filters.append(b);
    }
    const list = el('div', 'cc-list');
    for (const computer of state.computers.filter((m) => filter === 'all' || m.connectionType === filter)) {
      const row = button('', () => enter('computer-detail', computer.name, showList, () => details(computer.deviceId), computer.deviceId), 'cc-computer');
      const text = el('span', 'cc-computer-text');
      text.append(el('strong', null, computer.name), el('small', null, computer.self ? 'This computer · Online' : `${computer.connectionType === 'personal' ? 'My computer' : 'AI only'} · ${computer.disconnected ? 'Disconnected' : computer.online ? computer.transport === 'internet' ? 'Internet' : 'Wi-Fi' : 'Offline'}`));
      const sharing = computer.self ? Object.keys(state.providers).filter((type) => state.computers.some((peer) => !peer.self && !peer.disconnected && sharingWith(state, peer).includes(type))) : sharingWith(state, computer);
      const shares = [sharing.length && `Sharing ${sharing.map((p) => names[p]).join(', ')} from this PC`, computer.receiving.length && `${computer.receiving.map((p) => names[p]).join(', ')} available from ${computer.name}`].filter(Boolean).join(' · ');
      if (shares) text.append(el('small', null, shares));
      const resource = resourceRow(computer); if (resource) text.append(resource);
      row.append(el('i', `rm-dot ${computer.online ? 'rm-online' : 'rm-offline'}`), text, el('span', null, '›')); list.append(row);
    }
    if (!list.childElementCount) list.append(note(filter === 'all' ? 'Connect another computer to work across your devices or share AI.' : 'No computers in this group.'));
    const connect = button('Connect another computer', () => enter('computer-connect', 'Connect computer', showList, connectStep), 'st-primary');
    const notices = state.computers.filter((computer) => !computer.self).map((computer) => ownershipNotice(computer, true)).filter(Boolean);
    body.replaceChildren(count, ...notices, roomPanel(), filters, list, connect);
    if (state.computers.some((computer) => !computer.self && !computer.computerAccess && state.migration?.legacyDeviceIds?.includes(computer.deviceId))) body.append(note('Existing connections need approval again to verify their identity. Saved chats and project copies remain on their original computers.'));
    watchOwner();
    refreshResources();
  }
  function details(id) {
    delete body._toolsTicket;
    selected = id; view = 'details';
    const computer = state.computers.find((m) => m.deviceId === id);
    title.textContent = computer.name;
    body.replaceChildren(el('h3', 'cc-title', computer.name), note(computer.self ? 'This computer' : `${computer.online ? 'Online' : 'Offline'} · ${computer.transport === 'internet' ? 'Internet' : 'Wi-Fi'}`));
    const resource = resourceRow(computer); if (resource) body.append(resource);
    refreshResources();
    if (computer.self) {
      body.append(el('h3', 'cc-label', 'Access type'), note('My computer · This computer'),
        el('h3', 'cc-label', 'Sharing from this computer'));
      for (const [type, provider] of Object.entries(state.providers)) {
        const recipients = state.computers.filter((peer) => !peer.self && !peer.disconnected && sharingWith(state, peer).includes(type));
        body.append(note(`${names[type]} · ${recipients.length ? `Sharing with ${recipients.map((peer) => peer.name).join(', ')}` : provider.installed ? 'Not shared' : 'Not installed'}`));
      }
      body.append(button('Manage AI Tools', manageAiTools),
        el('h3', 'cc-label', 'Shared with you'), note(state.shared.length ? state.shared.map((provider) => `${names[provider.type]} · ${provider.name}`).join(' · ') : 'No AI providers are shared with you.'),
        el('h3', 'cc-label', 'Computer identity'), note(id));
      return;
    }
    if (computer.disconnected) {
      body.append(note('This connection is revoked. Reconnecting restores membership without restoring previous access.'),
        button('Reconnect computer', () => run(async () => {
          await api('POST', `/api/connections/${id}/reconnect`); await refresh(); details(id);
        }), 'st-primary'));
      return;
    }
    const notice = ownershipNotice(computer, false); if (notice) body.append(notice);
    body.append(el('h3', 'cc-label', 'Access type'), el('p', null, computer.connectionType === 'personal' ? 'My computer' : 'AI only'));
    if (computer.computerAccess) {
      const access = el('input'); access.type = 'checkbox'; access.checked = computer.computerAccess;
      const label = field('Allow this computer to access my files, terminal and settings', access);
      access.onchange = () => run(async () => {
        const on = access.checked;
        if (on && !await ask('I own this computer and approve access to its files, terminals, settings and conversations.')) { access.checked = false; return; }
        try { await api('PATCH', `/api/connections/${id}`, { computerAccess: on, confirmOwnership: on }); await refresh(); details(id); } catch (err) { access.checked = !on; throw err; }
      });
      body.append(label);
    } else if (!computer.canOpen) body.append(note('Computer access is not shared.'));
    if (computer.canOpen) body.append(button('Open computer', () => { localStorage.setItem('pd.machine', id); location.replace(location.pathname); }, 'st-primary'));
    body.append(el('h3', 'cc-label', 'Sharing with this computer'));
    const sharing = sharingWith(state, computer);
    body.append(note(sharing.length ? `This PC is sharing ${sharing.map((type) => names[type]).join(' and ')} with ${computer.name}.` : 'This PC is not sharing AI with this computer.'),
      button('Manage AI Tools', manageAiTools));
    body.append(el('h3', 'cc-label', 'AI you can use'));
    for (const type of computer.receiving) {
      body.append(button(`Use ${names[type]} from ${computer.name}`, () => run(() => useSharedAi({ type, deviceId: id }))));
    }
    if (!computer.receiving.length) body.append(note(computer.online ? `${computer.name} is not sharing AI with this PC.` : `${computer.name} is offline. Shared AI will appear when it reconnects.`));
    body.append(note('Relevant project content is sent to the AI source computer and its AI service. Its administrator may be able to inspect that content.'));
    body.append(button('Disconnect computer', () => run(async () => {
      if (!await ask(`Disconnect ${computer.name}? Its access and shared AI sessions will stop.`)) return;
      await api('DELETE', `/api/connections/${id}`); await refresh();
      if (hosted) window.pocketDevSettings.back(); else showList();
    }), 'st-btn st-danger'));
  }
  function connectStep() { exchange(); }
  function exchange(initialMode = '') {
    stopScanner(); generation++; resourceController?.abort();
    message.textContent = ''; error.textContent = '';
    view = 'connect'; title.textContent = 'Connect computer';
    const room = currentRoom(); let needsLeave = !!room && room.memberCount > 1, roomSummary;
    const methods = el('div', 'cc-filters'); methods.setAttribute('role', 'group'); methods.setAttribute('aria-label', 'Pair computers');
    const panel = el('div', 'cc-pair-panel');
    const status = note('Show a QR here and scan it from the other computer’s Admin or phone Settings.'); status.setAttribute('role', 'status');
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
      } else {
        showList(); message.textContent = 'Computer connected.';
      }
    }
    const scanned = (text) => {
      const invite = parseInvite(text);
      if (!isCode(invite.code) || !invite.host) throw new Error('Scan a Pocket Dev computer QR, or paste its connection details.');
      return connect(invite);
    };
    async function showQr() {
      clear(); show.setAttribute('aria-pressed', 'true'); scan.setAttribute('aria-pressed', 'false');
      const ticket = pairingGeneration;
      const known = new Set(state.computers.map((computer) => computer.deviceId));
      status.textContent = 'Creating connection QR…';
      try {
        const result = await api('POST', '/api/connections/invite', {});
        if (!valid() || ticket !== pairingGeneration) return;
        if (typeof result.svg !== 'string') throw new Error('Restart Pocket Dev on this computer to use the updated QR pairing.');
        const fresh = await api('GET', '/api/connections');
        if (!valid() || ticket !== pairingGeneration) return;
        state = fresh; needsLeave = !!currentRoom() && currentRoom().memberCount > 1;
        const nextRoom = roomPanel({ compact: true }); roomSummary.replaceWith(nextRoom); roomSummary = nextRoom;
        const qr = el('div', 'rs-qr cc-pair-qr'); qr.setAttribute('role', 'img'); qr.setAttribute('aria-label', 'One-time computer connection QR'); qr.innerHTML = result.svg;
        const expires = Date.now() + result.expiresInSeconds * 1000;
        const expiry = note(`One use · Expires at ${new Date(expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
        const line = el('code', 'rs-line', result.invite || inviteLine(result.address, result.code));
        line.hidden = true;
        panel.append(qr, expiry, button('Copy connection details', async () => {
          try {
            const ok = window.copyText ? await window.copyText(line.textContent) : await navigator.clipboard.writeText(line.textContent).then(() => true);
            if (!ok) throw new Error(); status.textContent = 'Connection details copied.';
          } catch { line.hidden = false; status.textContent = 'Select the connection details below and copy them.'; }
        }), line, button('New QR', () => run(showQr)));
        status.textContent = 'On the other computer, choose Scan QR. A phone can scan on behalf of the computer whose Settings it has open.';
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
            if (fresh.computers.some((computer) => !known.has(computer.deviceId))) {
              state = fresh; showList(); message.textContent = 'Computer connected.'; return;
            }
          } catch { /* A temporary connection failure is retried while the QR is visible. */ }
          later(watch, 1500);
        };
        later(watch, 1500);
      } catch (err) { if (valid() && ticket === pairingGeneration) { status.textContent = ''; throw err; } }
    }
    function scanQr() {
      clear(); show.setAttribute('aria-pressed', 'false'); scan.setAttribute('aria-pressed', 'true');
      if (needsLeave) {
        status.textContent = 'This computer is already in the room shown above. To join a different room, leave this one first. To add a computer to this room, show its room QR instead.';
        panel.append(button('Leave room and continue', () => run(() => leaveRoom(true))));
        return;
      }
      const support = cameraSupport({ isSecureContext: window.isSecureContext, hasCamera: !!navigator.mediaDevices?.getUserMedia, port: location.port });
      status.textContent = 'Scan the QR shown by the other computer. You can also choose a photo or screenshot.';
      const video = el('video', 'rs-video'); video.hidden = true; video.setAttribute('aria-label', 'Connection QR scanner');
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
        panel.append(note(window.isSecureContext ? support.text : 'Live camera scanning is blocked on this HTTP address. Take a QR photo, choose a screenshot, or use local Admin on the computer.'),
          button('Take QR photo', () => captured.click(), 'st-primary'));
      }
      panel.append(button('Choose QR photo', () => photo.click()), photo, captured);
    }
    const show = button('Show QR', () => run(showQr), 'st-primary');
    show.disabled = state.pairing?.canShowQr === false;
    if (show.disabled) status.textContent = `To add another computer, show the QR from ${state.pairing.hostName || 'your network’s first computer'} and scan it on the new computer. Your existing connections stay connected.`;
    const scan = button('Scan QR', scanQr);
    methods.append(show, scan);
    const entry = connectionEntry({ draft, onSubmit: () => go.click() });
    const go = button('Connect', () => run(() => { const { problem, ...invite } = entry.read(); if (problem) throw new Error(problem); return connect(invite); }), 'st-primary');
    const manual = el('details', 'cc-manual'); manual.append(el('summary', null, 'Enter connection details instead'), entry.element, go);
    manual.ontoggle = () => { if (manual.open) entry.focus(); };
    if (needsLeave) {
      manual.prepend(note('Leave the current room before connecting to a different room.'));
      go.onclick = () => run(() => leaveRoom(true));
      go.textContent = 'Leave room and continue';
    }
    roomSummary = roomPanel({ compact: true });
    body.replaceChildren(roomSummary, methods, status, panel, manual);
    if (initialMode === 'show') run(showQr);
    else if (initialMode === 'scan') scanQr();
  }
  function onKey(event) {
    if (hosted || screen !== root) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); goBack(); }
    if (event.key === 'Tab') {
      const controls = [...root.querySelectorAll('button:not(:disabled), input:not(:disabled), summary, a[href]')].filter((n) => n.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    }
  }
  document.addEventListener('keydown', onKey);
  function visibleAgain() { if (document.hidden) { resourceController?.abort(); stopScanner(); } else if (root.getClientRects().length) { if (view === 'list') refresh(); else if (view === 'connect') connectStep(); else refreshResources(); } }
  document.addEventListener('visibilitychange', visibleAgain);
  const timer = setInterval(() => { if (!working && !document.hidden && root.getClientRects().length) { if (view === 'list' || view === 'details') refresh(); if (view === 'details') refreshResources(); } }, 10000);
  if (hosted) {
    window.pocketDevSettings.registerRoute('computer-detail', (id) => {
      const computer = state?.computers.find((item) => item.deviceId === id);
      if (computer) enter('computer-detail', computer.name, showList, () => details(id), id);
    });
    window.pocketDevSettings.registerRoute('computer-connect', () => enter('computer-connect', 'Connect computer', showList, connectStep));
  }
  showList(); const ready = refresh(); if (!hosted) back.focus();
  return ready;
}
