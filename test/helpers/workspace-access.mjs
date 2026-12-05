// What the AI source computer may do on the workspace, as chat/index.js passes it, with a switch the test flips.
export function workspaceAccess({ trusted = false, terminal = false } = {}) {
  const state = { trusted, terminal }, listeners = new Set();
  return {
    terminal: () => state.trusted || state.terminal, trusted: () => state.trusted, terminalSwitch: () => state.terminal, scope: () => `laptop:${state.trusted ? 'mine' : 'switch'}-${state.epoch ?? 0}`,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    here: { name: 'Studio', osLabel: 'Test OS' }, provider: 'Laptop', providerOs: 'Laptop OS', ai: 'Claude', source: 'Claude on Laptop',
    set(patch) { Object.assign(state, patch); for (const fn of [...listeners]) fn(); },
    listeners: () => listeners.size,
  };
}
