// The "Claude accounts" part of Settings, from GET /api/claude-accounts (owner only; a refusal removes the section).
const h = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

const POLL_MS = 3000;
const POLL_LIMIT_MS = 2 * 60 * 1000;

function status(account) {
  if (!account.loggedIn) return 'Signed out';
  if (account.limitedUntil && Date.parse(account.limitedUntil) > Date.now()) {
    return `At its limit, resets ${new Date(account.limitedUntil).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
  }
  return 'Signed in';
}

export async function renderClaudeAccounts(container, api = window.api) {
  if (!document.getElementById('ca-style')) {
    const style = h('link'); style.rel = 'stylesheet'; style.href = '/claude-accounts.css'; style.id = 'ca-style'; document.head.append(style);
  }
  const ticket = {}; container._accountsTicket = ticket;
  const current = () => container._accountsTicket === ticket && container.isConnected;
  let accounts;
  try { ({ accounts } = await api('GET', '/api/claude-accounts')); } catch (error) {
    if (!current()) return;
    if (error.status === 403) container.remove();
    else container.replaceChildren(h('h3', null, 'Claude accounts'), h('p', 'st-err', `Could not read Claude accounts: ${error.message}`));
    return;
  }
  if (!current()) return;
  let message = '', adding = false, waitingFor = null, pollTimer = null;
  const stopPolling = () => { clearTimeout(pollTimer); pollTimer = null; };

  function poll(value, startedAt = Date.now()) {
    stopPolling(); waitingFor = value;
    message = 'Finish signing in in the browser on this computer.';
    pollTimer = setTimeout(async () => {
      if (!current()) return;
      try {
        ({ accounts } = await api('GET', '/api/claude-accounts'));
        if (!current()) return;
        if (accounts.find((account) => account.value === value)?.loggedIn) { waitingFor = null; message = 'Signed in.'; return render(); }
      } catch { /* Keep waiting through a temporary disconnect. */ }
      if (Date.now() - startedAt > POLL_LIMIT_MS) { waitingFor = null; message = 'Sign-in did not finish. Try Sign in again.'; return render(); }
      poll(value, startedAt);
    }, POLL_MS);
    render();
  }

  async function run(action, value) {
    message = '';
    try { await action(); } catch (error) { message = error.message; return render(); }
    poll(value);
  }

  function row(account) {
    const li = h('li', 'ca-row');
    const text = h('div', 'ca-name', account.label || account.value);
    if (account.email) text.append(h('small', null, account.email));
    text.append(h('small', null, waitingFor === account.value ? 'Waiting for sign-in' : status(account)));
    li.append(text);
    if (!account.loggedIn && waitingFor !== account.value) {
      const button = h('button', 'st-btn', 'Sign in'); button.type = 'button';
      button.onclick = () => { button.disabled = true; run(() => api('POST', `/api/claude-accounts/${encodeURIComponent(account.value)}/login`), account.value); };
      li.append(button);
    }
    return li;
  }

  function render() {
    if (!current()) return;
    const list = h('ul', 'ca-list'); list.append(...accounts.map(row));
    const note = h('p', 'st-note', message); note.setAttribute('role', 'status');
    const help = h('p', 'st-note', "Chats can switch between accounts from the chat's Account setting, and switch automatically when one hits its limit. Accounts added with the Claude Accounts VS Code extension appear here automatically.");
    const parts = [h('h3', null, 'Claude accounts'), list];
    if (adding) {
      const form = h('form', 'ca-add');
      const input = h('input'); input.type = 'text'; input.maxLength = 40; input.required = true; input.placeholder = 'Account name'; input.setAttribute('aria-label', 'Account name');
      const save = h('button', 'st-primary', 'Add'); save.type = 'submit';
      const cancel = h('button', 'st-btn', 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { adding = false; render(); };
      form.append(input, save, cancel);
      form.onsubmit = (event) => {
        event.preventDefault(); save.disabled = true;
        const name = input.value.trim(); if (!name) { save.disabled = false; return; }
        adding = false;
        api('POST', '/api/claude-accounts', { name }).then(({ account }) => {
          if (!current()) return;
          accounts = [...accounts.filter((item) => item.value !== account.value), { loggedIn: false, ...account }];
          poll(account.value);
        }, (error) => { message = error.message; render(); });
      };
      parts.push(form);
      setTimeout(() => input.focus({ preventScroll: true }), 0);
    } else {
      const add = h('button', 'st-btn', 'Add account'); add.type = 'button'; add.onclick = () => { adding = true; message = ''; render(); };
      parts.push(add);
    }
    parts.push(note, help);
    container.replaceChildren(...parts);
  }
  render();
}
