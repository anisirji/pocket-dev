export function sharingWith(state, computer) {
  return computer.sharing.filter((type) => {
    const provider = state.providers[type];
    return provider?.installed && provider.supported && provider.enabled;
  });
}

export function useSharedAi({ type, deviceId }) {
  if (!window.pocketDevChat?.newChat) throw new Error('Open Pocket Dev’s main page to use shared AI.');
  window.pocketDev?.overlays.closeAll();
  window.pocketDevChat.newChat({ tool: `${type}@${deviceId}` });
}
