// The "Tools on this computer" part of the phone's Settings sheet: what Pocket Dev's helpers need, from GET /api/setup/status.
// A missing or logged-out tool shows the exact command to run on that computer, with a Copy button.
import { sharingWith, useSharedAi } from './ai-sharing.js';


const h = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const input = h('textarea');
  input.value = text;
  document.body.append(input);
  input.select();
  const copied = document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('Copy failed. Select the command and copy it.');
}

function describe(t) {
  if (t.status === 'ok') return [t.version ? `${t.id === 'node' ? 'Node ' : ''}${t.version}` : 'installed', t.loggedIn ? 'logged in' : ''].filter(Boolean).join(', ');
  if (t.status === 'logged-out') return 'installed, not logged in';
  if (t.status === 'unknown') return 'installed, login not checked';
  if (t.status === 'outdated') return `needs Node 22 or newer (${t.version})`;
  return 'not installed';
}

function row(t) {
  const li = h('li', 'sx-row');
  const good = t.status === 'ok';
  const mark = h('span', `sx-mark ${good ? 'sx-ok' : t.level === 'required' ? 'sx-bad' : 'sx-no'}`, good ? '✓' : '✗');
  mark.setAttribute('aria-label', good ? 'ready' : 'not ready');
  const name = h('div', 'sx-name', t.title);
  name.append(h('small', null, describe(t)));
  li.append(mark, name);
  if (t.fix?.command) {
    const code = h('code', null, t.fix.command);
    const copy = h('button', 'st-btn', 'Copy');
    copy.type = 'button';
    copy.onclick = async () => {
      try { await copyText(t.fix.command); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it'; }
      setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
    };
    const fix = h('div', 'sx-fix');
    fix.append(code, copy);
    li.append(fix);
  }
  if (t.fix?.note) li.append(h('p', 'sx-note', t.fix.note));
  return li;
}

const names = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', copilot: 'Copilot' };
export async function renderToolsSection(container, api = window.api) {
  if (!document.getElementById('sx-style')) {
    const style = h('link'); style.rel = 'stylesheet'; style.href = '/setup-tools.css'; style.id = 'sx-style'; document.head.append(style);
  }
  const ticket = {}; container._toolsTicket = ticket;
  const current = () => container._toolsTicket === ticket && container.isConnected;
  const err = h('p', 'st-err'); err.setAttribute('role', 'alert');
  container.replaceChildren(h('p', 'st-note', 'Checking AI tools…'), err);
  try {
    let state = await api('GET', '/api/connections');
    const { tools } = await api('GET', '/api/setup/status');
    if (!current()) return;
    let recipient, saving = false, revision = 0;
    function render() {
      if (!current()) return;
      const focused = container.querySelector('input:focus')?.getAttribute('aria-label');
      const setupOpen = container.querySelector('.sx-helpers')?.open;
      const self = state.computers.find((computer) => computer.self);
      const scope = h('p', 'st-note', `AI on ${self?.name || 'this PC'}`);
      const peers = state.computers.filter((computer) => !computer.self && !computer.disconnected);
      if (!peers.some((computer) => computer.deviceId === recipient)) recipient = peers[0]?.deviceId;
      const computer = peers.find((peer) => peer.deviceId === recipient);
      const target = h('div', 'sx-target');
      if (peers.length > 1) {
        const label = h('label', 'st-note', 'Share with'); const select = h('select'); select.setAttribute('aria-label', 'Share with computer'); select.disabled = saving;
        for (const peer of peers) { const option = h('option', null, peer.name); option.value = peer.deviceId; select.append(option); }
        select.value = recipient; select.onchange = () => { recipient = select.value; render(); }; label.append(select); target.append(label);
      } else target.append(h('p', 'st-note', computer ? `Share with ${computer.name}` : 'Connect another computer to share AI.'));
      const providers = h('div', 'sx-providers sx-sharing');
      for (const [type, name] of Object.entries(names)) {
        const provider = state.providers[type], tool = tools.find((item) => item.id === type);
        const section = h('section', 'sx-tool'), label = h('label', 'st-check sx-share');
        const text = h('span'); text.append(h('strong', null, name), h('small', 'st-note', tool ? describe(tool) : provider.installed ? 'Installed' : 'Not installed'));
        const input = h('input'); input.type = 'checkbox'; input.setAttribute('role', 'switch'); input.setAttribute('aria-label', `Share ${name}${computer ? ` with ${computer.name}` : ''}`);
        input.checked = !!computer && sharingWith(state, computer).includes(type);
        input.disabled = saving || !computer || !provider.installed || !provider.supported;
        const status = !provider.supported ? 'Sharing not available yet' : !provider.installed ? 'Install to share' : input.checked ? computer.online ? 'On · Available to use' : 'On · Waiting for this PC to come online' : 'Off';
        const note = h('small', 'st-note sx-share-status', status); note.setAttribute('role', 'status'); text.append(note);
        label.append(text, input); section.append(label); providers.append(section);
        input.onchange = async () => {
          if (saving) return;
          const enabled = input.checked; saving = true; revision++; err.textContent = '';
          for (const control of container.querySelectorAll('input, select')) control.disabled = true;
          try {
            await api('PATCH', `/api/connections/${computer.deviceId}/ai/${type}`, { enabled });
            if (enabled && !provider.enabled) for (const peer of peers) peer.sharing = peer.sharing.filter((item) => item !== type);
            if (enabled) provider.enabled = true;
            computer.sharing = enabled ? [...new Set([...computer.sharing, type])] : computer.sharing.filter((item) => item !== type);
          } catch (error) { err.textContent = error.message; }
          finally { saving = false; revision++; render(); }
        };
      }
      const shared = h('div', 'sx-shared'); shared.append(h('h3', null, 'AI you can use from other computers'));
      for (const provider of state.shared) {
        const use = h('button', 'st-link sx-provider'); use.type = 'button';
        const text = h('span'); text.append(h('span', null, `${names[provider.type] || provider.type} from ${provider.name}`), h('small', 'st-note', 'Available · Use in Chat'));
        use.append(text, h('span', 'st-chev', '›')); use.onclick = () => { try { useSharedAi(provider); } catch (error) { err.textContent = error.message; } }; shared.append(use);
      }
      if (!state.shared.length) shared.append(h('p', 'st-note', 'No shared AI is available from other computers.'));
      const setup = h('details', 'sx-helpers'); setup.open = setupOpen || false;
      setup.append(h('summary', null, 'Setup and login')); const list = h('ul', 'sx-list'); list.append(...tools.map(row)); setup.append(list);
      const privacy = h('p', 'st-note', 'Shared AI processes project content on its source PC and AI service.');
      container.replaceChildren(scope, target, providers, shared, setup, privacy, err);
      if (focused) [...providers.querySelectorAll('input')].find((input) => input.getAttribute('aria-label') === focused)?.focus({ preventScroll: true });
    }
    render();
    async function refresh() {
      if (!current() || container.closest('[hidden]')) return;
      if (!document.hidden && !saving) {
        try {
          const before = revision, fresh = await api('GET', '/api/connections');
          if (!current() || container.closest('[hidden]')) return;
          if (!saving && before === revision && JSON.stringify(fresh) !== JSON.stringify(state)) { state = fresh; render(); }
        } catch { /* Retry availability after a temporary disconnect. */ }
      }
      if (current()) setTimeout(refresh, 3000);
    }
    setTimeout(refresh, 3000);
  } catch (error) {
    if (!current()) return;
    const retry = h('button', 'st-btn', 'Retry'); retry.type = 'button'; retry.onclick = () => renderToolsSection(container, api);
    err.textContent = `Could not check the tools: ${error.message}`; container.replaceChildren(err, retry);
  }
}
