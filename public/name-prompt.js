// Asks once for the person's name, which connected computers show. New installs and upgraded ones both see it until a
// name is saved. The computer type and name are found automatically, so this is the only question.
function el(tag, style, text) {
  const node = document.createElement(tag);
  if (style) node.style.cssText = style;
  if (text) node.textContent = text;
  return node;
}

export function showNamePrompt({ suggested = '', device = {} } = {}, save) {
  const overlay = el('div', 'position:fixed;inset:0;z-index:1001;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.6)');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'pd-name-title');
  const form = el('form', 'display:flex;flex-direction:column;gap:12px;width:100%;max-width:380px;padding:20px;border-radius:14px;border:1px solid var(--line,#252d3c);background:var(--panel,#131823);color:var(--text,#e6e9ef);box-shadow:0 12px 40px rgba(0,0,0,.5)');
  const title = el('h2', 'margin:0;font-size:20px;font-weight:600', 'What should we call you?');
  title.id = 'pd-name-title';
  const where = [device.osLabel, device.hostname].filter(Boolean).join(' · ');
  const note = el('p', 'margin:0;font-size:14px;line-height:1.5;color:var(--muted,#7d8799)', 'Computers you connect to show this name. You can change it later in Connected computers.');
  const input = el('input', 'height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--line,#252d3c);background:var(--bg,#0b0e14);color:inherit;font-size:16px');
  Object.assign(input, { type: 'text', name: 'name', maxLength: 40, required: true, value: suggested, autocomplete: 'given-name', placeholder: 'Your name' });
  input.setAttribute('aria-label', 'Your name');
  const detail = el('p', 'margin:0;font-size:12.5px;color:var(--muted,#7d8799)', where ? `This computer: ${where}` : '');
  const error = el('p', 'margin:0;font-size:13px;color:var(--danger,#ff7b72)');
  error.setAttribute('role', 'alert');
  const button = el('button', 'height:44px;border-radius:10px;border:0;background:#e8964a;color:#1a1008;font-weight:600;font-size:15px', 'Save');
  button.type = 'submit';
  form.append(title, note, input, ...(where ? [detail] : []), error, button);
  overlay.append(form);
  document.body.append(overlay);
  input.focus();
  input.select();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    error.textContent = '';
    try { await save(input.value); overlay.remove(); } catch (err) { error.textContent = err.message; button.disabled = false; }
  });
  return overlay;
}

async function profileRequest(method, body) {
  const res = await fetch('/api/profile', { method, credentials: 'same-origin',
    headers: { 'x-pocket-dev': '1', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save the name. Try again.');
  return data;
}

if (!document.documentElement?.classList?.contains('workspace-panel')) {
  profileRequest('GET').then((profile) => {
    if (profile.needsName) showNamePrompt(profile, (name) => profileRequest('PUT', { name }));
  }, () => {});
}
