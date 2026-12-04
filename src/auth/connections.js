import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { STATE_DIR } from '../core/paths.js';
import { peerJson } from '../network/peer-client.js';
import { svgQr } from '../network/qr.js';
import { encodeInvitation, parseInvite } from '../../public/room-invite.js';

export const PROVIDERS = ['claude', 'codex', 'antigravity', 'copilot'];
const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, ...(code && { code }) }); };
const none = () => ({ computerAccess: false, ai: [], terminal: false });
// How a new computer reaches this one, for each invitation route. `routes()` (from the server) says what is up:
// { wifi: { ok, address }, quick: { ok, configured, url, status, error }, domain: { ok, configured, hostname, url } }.
// The link opens on this computer's address for the route; the host addresses inside it put the same kind first.
const ROUTES = {
  wifi: { internet: false, base: (r) => r.wifi.ok ? r.wifi.address
    : fail(409, 'This computer has no Wi-Fi address. Connect it to Wi-Fi, or choose Quick Link.', 'no-wifi') },
  quick: { internet: true, base: (r) => r.quick.ok ? r.quick.url
    : fail(409, 'Quick Link is off. Turn it on from Admin on this computer, or choose Same Wi-Fi.', 'quick-off') },
  domain: { internet: true, base: (r) => r.domain.ok ? r.domain.url
    : r.domain.configured ? fail(409, `${r.domain.hostname} is offline. Check the tunnel in Admin on this computer, or choose Quick Link.`, 'domain-offline')
      : fail(409, 'No custom domain is set up. Set one up in Admin on this computer, or choose Quick Link.', 'domain-unset') },
};
const OFF_ROUTES = { wifi: { ok: false, address: null }, quick: { ok: false, configured: false, url: null }, domain: { ok: false, configured: false, hostname: null, url: null } };

// Only the target computer owns these grants. Network announcements are display hints, never authority.
export function createConnections({ room, profile = { current: () => ({ name: os.hostname() }) }, routes = () => OFF_ROUTES, stateDir = STATE_DIR, installed = () => ({}), schemas = async () => ({}), supported = () => ['claude', 'codex'], requestPeer = peerJson, nearby = () => null }) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = path.join(stateDir, 'connections.json');
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); if (data.version !== 1 || !data.grants || !data.providers) throw new Error('Invalid connection state'); }
  catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`Cannot load connection permissions safely: ${err.message}`);
    data = { version: 1, grants: {}, providers: {}, migration: { at: Date.now(), legacyDeviceIds: room.legacyMembers.map((m) => m.deviceId) } };
    // Legacy room access was implicitly granted to all members. Require fresh approval instead of trusting
    // identities that never had a public key. Existing collaborator project copies and history stay on disk.
  }
  // Both computers of a join ask their owner whether the other computer is theirs. Keyed by deviceId with the time of that
  // join (the later of the two joinedAt values), so an answer never applies to a later join of the same device.
  data.ownershipQuestions ??= {};
  // This is an explicit opt-in for current and future paired computers. Older
  // provider-wide gates must not silently broaden individually approved grants.
  data.sharingDefaults ??= {};
  const changes = new Set();
  const members = () => room.members();
  const member = (id) => members().find((m) => m.deviceId === id && id !== room.deviceId());
  const persist = () => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); };
  const connected = (id) => !!member(id) && data.grants[id]?.disconnected !== true;
  const grant = (id) => connected(id) ? data.grants[id] || none() : none();
  const pairedAt = (id) => { const at = member(id)?.joinedAt, mine = members().find((m) => m.deviceId === room.deviceId())?.joinedAt;
    return typeof at === 'number' ? Math.max(at, typeof mine === 'number' ? mine : 0) : null; };
  const asking = (id) => { const at = pairedAt(id); return at !== null && data.ownershipQuestions[id] === at; };
  // What the other computer announced about this one. It can only narrow access: nothing here grants without this side's own yes.
  const theirs = (id) => member(id)?.access?.[room.deviceId()] || {};
  // "My computer" holds only while both owners said yes for each other. Trust never passes through a third computer.
  const trusted = (id) => connected(id) && grant(id).computerAccess === true && theirs(id).computerAccess === true;
  const terminal = (id) => trusted(id) || (connected(id) && !!member(id)?.publicKey && grant(id).terminal === true);
  // Names the permission a command runs under. It changes when trust is given again or the switch is turned on again,
  // so "Allow this exact command in this chat" never outlives the permission it was given under.
  const terminalScope = (id) => trusted(id) ? `mine-${grant(id).trustedAt ?? 0}` : terminal(id) ? `switch-${grant(id).terminalAt ?? 0}` : null;
  function trustOf(id) {
    if (trusted(id)) return 'mine';
    if (grant(id).computerAccess) return 'waiting';
    const request = theirs(id);
    if (request.computerAccess === true && connected(id) && data.grants[id]?.declined !== (request.trustedAt ?? 0)) return 'asked';
    return asking(id) ? 'ask' : 'external';
  }
  const allowed = (id, type) => Boolean(member(id) && supported().includes(type) && installed()[type]
    && (trusted(id) || (data.providers[type] === true && grant(id).ai.includes(type))));
  const defaultAi = () => PROVIDERS.filter((type) => data.sharingDefaults[type] === true && data.providers[type] === true && installed()[type] && supported().includes(type));
  function grantNewPeers() {
    const ai = defaultAi();
    if (!ai.length) return false;
    let added = false;
    for (const peer of members()) {
      if (peer.deviceId === room.deviceId() || !peer.publicKey || data.grants[peer.deviceId]) continue;
      data.grants[peer.deviceId] = { ...none(), ai: [...ai], publicKey: peer.publicKey };
      added = true;
    }
    return added;
  }
  function announce() {
    room.setLocalAccess(Object.fromEntries(members().filter((m) => m.deviceId !== room.deviceId()).map((m) => [m.deviceId, {
      computerAccess: grant(m.deviceId).computerAccess, ...(grant(m.deviceId).computerAccess && { trustedAt: grant(m.deviceId).trustedAt ?? 0 }),
      ai: PROVIDERS.filter((type) => allowed(m.deviceId, type)),
    }])));
  }
  const changed = () => { persist(); announce(); for (const fn of changes) fn(); };
  room.setAccessResolver((id) => ({ ...grant(id), computerAccess: trusted(id) }), (id) => data.grants[id]?.publicKey);
  room.onPair(({ deviceId }) => {
    const peer = member(deviceId);
    if (peer?.publicKey) data.grants[deviceId] = { ...none(), ai: defaultAi(), publicKey: peer.publicKey };
    if (pairedAt(deviceId) !== null) data.ownershipQuestions[deviceId] = pairedAt(deviceId);
    changed();
  });
  room.onChange(() => {
    let removed = false;
    for (const id of Object.keys(data.grants)) if (!member(id)) { delete data.grants[id]; removed = true; }
    for (const id of Object.keys(data.ownershipQuestions)) if (!asking(id)) { delete data.ownershipQuestions[id]; removed = true; }
    if (grantNewPeers()) { persist(); announce(); }
    else if (removed) persist();
    for (const fn of changes) fn();
  });
  room.onDrop(() => { data.grants = {}; data.ownershipQuestions = {}; changed(); });
  grantNewPeers();
  persist();

  async function directory(origin) {
    const types = PROVIDERS.filter((type) => allowed(origin, type));
    const catalog = types.length ? await schemas(types) : {};
    return { deviceId: room.deviceId(), name: members().find((m) => m.deviceId === room.deviceId())?.name || os.hostname(),
      providers: types.map((type) => ({ type, deviceId: room.deviceId(), settings: (catalog[type] || []).filter((setting) => setting.key !== 'browser').map((setting) => type === 'claude' && setting.key === 'mode' ? { ...setting, choices: setting.choices.filter((choice) => choice.value !== 'auto') } : setting) })) };
  }
  async function available() {
    const results = await Promise.allSettled(members().filter((m) => m.deviceId !== room.deviceId() && connected(m.deviceId) && m.status === 'online')
      .map(async (m) => { const result = await requestPeer(room, m.deviceId, '/api/ai/providers'); return result.deviceId === m.deviceId ? { ...result, name: m.name } : { providers: [] }; }));
    return results.filter((r) => r.status === 'fulfilled' && Array.isArray(r.value.providers)).flatMap((r) =>
      r.value.providers.filter((p) => p && PROVIDERS.includes(p.type) && p.deviceId === r.value.deviceId && Array.isArray(p.settings)
        && p.settings.every((s) => s && typeof s.key === 'string' && Array.isArray(s.choices)))
        .map((p) => ({ type: p.type, deviceId: p.deviceId, settings: p.settings, name: r.value.name, online: true })));

  }
  async function summary() {
    const shared = await available();
    const network = room.view?.().room;
    return { deviceId: room.deviceId(), migration: data.migration,
      room: network ? { id: network.id, hostId: network.hostId, hostName: members().find((m) => m.deviceId === network.hostId)?.name || '',
        isHost: network.hostId === room.deviceId(), memberCount: members().length } : null,
      routes: routes(), nearby: nearby(),
      computers: (members().length ? members() : [{ deviceId: room.deviceId(), ...profile.current(), status: 'online', addresses: [] }]).map((m) => {
      const self = m.deviceId === room.deviceId(), local = grant(m.deviceId), trust = self ? 'mine' : trustOf(m.deviceId);
      let route = null;
      try { route = self ? null : room.routeStatus?.(m.deviceId).current?.kind ?? null; } catch { /* no route to it yet */ }
      return { deviceId: m.deviceId, name: m.name, device: m.device || null, self, online: m.status === 'online', transport: m.addresses?.some((a) => a.startsWith('https:')) ? 'internet' : 'wifi', route,
        trust, connectionType: trust === 'mine' ? 'personal' : 'external', terminal: !self && terminal(m.deviceId),
        computerAccess: local.computerAccess, disconnected: data.grants[m.deviceId]?.disconnected === true,
        pairedAt: self ? null : pairedAt(m.deviceId), canOpen: trust === 'mine',
        sharing: local.ai, receiving: shared.filter((p) => p.deviceId === m.deviceId).map((p) => p.type) };
    }), providers: Object.fromEntries(PROVIDERS.map((type) => [type, { installed: !!installed()[type], enabled: data.providers[type] === true, sharingAll: data.providers[type] === true && data.sharingDefaults[type] === true, supported: supported().includes(type) }])), shared };
  }
  // Every join from this side (a link, a QR, a nearby request) ends here, so the ownership question always follows it.
  async function join(body, req) {
    const result = await room.join(body, req);
    const peer = member(result.pairing.deviceId);
    if (peer?.publicKey) data.grants[peer.deviceId] = { ...none(), ai: defaultAi(), publicKey: peer.publicKey };
    if (peer && pairedAt(peer.deviceId) !== null) data.ownershipQuestions[peer.deviceId] = pairedAt(peer.deviceId);
    changed();
    return result;
  }
  // A nearby connection pairs two computers even when a third one hosts their network, so those two are asked about each other.
  function askOwnership(id) {
    const at = pairedAt(id);
    if (at === null || !connected(id) || data.ownershipQuestions[id] === at) return;
    data.ownershipQuestions[id] = at;
    changed();
  }
  async function handleApi(req, res, url, { readJson, sendJson, owner }) {
    try {
      if (url.pathname === '/api/ai/providers' && req.method === 'GET' && req.roomPeer) return sendJson(res, 200, await directory(req.roomPeer.origin));
      if (!owner || req.roomPeer) return sendJson(res, 403, { error: 'Connection permissions must be approved on this computer.' });
      const [, , , id, action, type] = url.pathname.split('/');
      if (req.method === 'POST' && id === 'create') return sendJson(res, 200, await room.create({}, req));
      if (req.method === 'POST' && id === 'invite' && !action) {
        const { route = 'wifi' } = await readJson(req);
        if (!Object.hasOwn(ROUTES, route)) fail(400, 'Choose Same Wi-Fi, Quick Link or Custom domain.');
        const base = ROUTES[route].base(routes());
        if (!room.view().room) await room.create({}, req);
        const { token, expiresAt, hosts } = await room.inviteLink();
        const internet = ROUTES[route].internet;
        const ordered = [...hosts].sort((x, y) => (x.startsWith('https:') !== internet) - (y.startsWith('https:') !== internet));
        const self = profile.current();
        const link = `${base}/join#i=${encodeInvitation({ token, hosts: ordered, name: self.name, os: self.device?.osLabel || '', expiresAt })}`;
        return sendJson(res, 200, { link, expiresAt, route, svg: await svgQr(link) });
      }
      if (req.method === 'POST' && id === 'invite' && action === 'cancel') {
        await room.cancelInvite(parseInvite((await readJson(req)).invitation).code);
        return sendJson(res, 200, { cancelled: true });
      }
      if (req.method === 'POST' && id === 'join') {
        const body = await readJson(req);
        // An invitation link, its payload, or an older computer's "address CODE" line. Older callers send code and host.
        const invitation = body.invitation === undefined ? null : parseInvite(body.invitation);
        if (invitation && (!invitation.code || !invitation.host)) fail(400, 'That is not a Pocket Dev invitation. Paste the whole link.', 'not-invitation');
        return sendJson(res, 200, await join(invitation ? { ...body, code: invitation.code, host: invitation.hosts ?? invitation.host } : body, req));
      }
      if (req.method === 'POST' && id === 'leave') {
        const body = await readJson(req);
        if (body.roomId !== undefined && body.roomId !== room.view().room?.id) fail(409, 'The room changed. Review the current room before leaving.');
        if (body.endRoom === true) {
          if (body.confirmed !== true) fail(400, 'Confirm that ending this room disconnects its computers and shared AI sessions.');
          if (room.view().room?.hostId !== room.deviceId()) fail(403, 'Only the room host can end this room.');
          return sendJson(res, 200, await room.end());
        } else if (body.handoverTo) {
          if (body.confirmed !== true) fail(400, 'Confirm the room transfer before leaving.');
          await room.handover({ deviceId: body.handoverTo });
        }
        return sendJson(res, 200, await room.leave());
      }
      if (req.method === 'POST' && id === 'handover') return sendJson(res, 200, await room.handover(await readJson(req)));
      if (req.method === 'GET' && !id) return sendJson(res, 200, await summary());
      if (req.method === 'PATCH' && action === 'ai' && PROVIDERS.includes(type)) {
        const peer = member(id), body = await readJson(req);
        if (!peer || !connected(id)) fail(409, 'Reconnect this computer before sharing AI.');
        if (typeof body.enabled !== 'boolean') fail(400, 'Choose whether to share this AI.');
        if (!peer.publicKey) fail(409, 'Reconnect this computer to verify its identity before sharing AI.');
        if (body.enabled && (!installed()[type] || !supported().includes(type))) fail(409, 'Sharing is not supported for this provider on this computer yet.');
        // A single recipient switch also enables the provider. A previous global stop must not
        // silently restore grants to other recipients when this one is switched on again.
        if (body.enabled && data.providers[type] !== true) {
          for (const saved of Object.values(data.grants)) saved.ai = saved.ai.filter((item) => item !== type);
          data.providers[type] = true;
        }
        const prev = grant(id);
        data.sharingDefaults[type] = false;
        data.grants[id] = { ...prev, publicKey: prev.publicKey || peer.publicKey,
          ai: body.enabled ? [...new Set([...prev.ai, type])] : prev.ai.filter((item) => item !== type) };
        changed();
        return sendJson(res, 200, { enabled: allowed(id, type) });
      }
      if (req.method === 'PATCH' && id === 'providers' && PROVIDERS.includes(action)) {
        const body = await readJson(req);
        if (typeof body.enabled !== 'boolean') fail(400, 'Choose whether sharing is enabled.');
        if (body.allComputers !== undefined && typeof body.allComputers !== 'boolean') fail(400, 'Choose whether to share with all connected computers.');
        if (body.enabled && (!installed()[action] || !supported().includes(action))) fail(409, 'Sharing is not supported for this provider on this computer yet.');
        if (body.allComputers === true) {
          data.sharingDefaults[action] = body.enabled;
          for (const peer of members()) {
            if (peer.deviceId === room.deviceId() || !connected(peer.deviceId) || !peer.publicKey) continue;
            const prev = grant(peer.deviceId);
            data.grants[peer.deviceId] = { ...prev, publicKey: prev.publicKey || peer.publicKey,
              ai: body.enabled ? [...new Set([...prev.ai, action])] : prev.ai.filter((type) => type !== action) };
          }
        } else if (!body.enabled) data.sharingDefaults[action] = false;
        data.providers[action] = body.enabled; changed();
        return sendJson(res, 200, { enabled: body.enabled, sharingAll: data.sharingDefaults[action] === true });
      }
      // Connection status (34, 35): GET reads the last tries, POST tests every route from this computer (Test connection, Retry now).
      if (action === 'routes' && member(id) && (req.method === 'GET' || req.method === 'POST')) {
        return sendJson(res, 200, req.method === 'GET' ? room.routeStatus(id) : await room.testRoutes(id));
      }
      if (req.method === 'POST' && action === 'reconnect' && member(id)) {
        data.grants[id] = { ...none(), publicKey: data.grants[id]?.publicKey || member(id).publicKey }; changed();
        return sendJson(res, 200, { connected: true });
      }
      if (req.method === 'PATCH' && id && !action) {
        if (!member(id)) fail(404, 'That computer is no longer connected.');
        const body = await readJson(req), peer = member(id), prev = grant(id);
        if (body.pairedAt !== undefined && body.pairedAt !== pairedAt(id)) fail(409, 'That computer connected again since this question. Review it again.');
        if (body.computerAccess !== undefined && typeof body.computerAccess !== 'boolean') fail(400, 'Invalid computer access.');
        if (body.computerAccess === true && body.confirmOwnership !== true) fail(400, 'Confirm that you own this computer before approving access.');
        if (body.terminal !== undefined && typeof body.terminal !== 'boolean') fail(400, 'Choose whether AI terminal access is on.');
        if (body.terminal === true && body.confirmTerminal !== true) fail(400, 'Confirm AI terminal access before turning it on.');
        if (body.ai !== undefined && (!Array.isArray(body.ai) || body.ai.some((type) => !PROVIDERS.includes(type)))) fail(400, 'Choose installed AI providers.');
        if (!peer.publicKey) fail(409, 'Reconnect this computer to verify its identity before granting access.');
        // A change here must never quietly undo a disconnect; Reconnect does that, without the old access.
        if (!connected(id)) fail(409, 'Reconnect this computer before changing its access.');
        if (body.ai !== undefined) for (const type of PROVIDERS) if (body.ai.includes(type) !== prev.ai.includes(type)) data.sharingDefaults[type] = false;
        const next = { ...prev, ai: [...new Set(body.ai ?? prev.ai)], terminal: body.terminal ?? prev.terminal === true, publicKey: prev.publicKey || peer.publicKey };
        if (next.terminal && prev.terminal !== true) next.terminalAt = Date.now();
        // Each Yes is a fresh request, so the other computer asks its owner again. A No also answers the other computer's current request.
        if (body.computerAccess === true) Object.assign(next, { computerAccess: true, trustedAt: Date.now() });
        if (body.computerAccess === false) { Object.assign(next, { computerAccess: false, declined: theirs(id).trustedAt ?? 0 }); delete next.trustedAt; }
        data.grants[id] = next;
        if (body.computerAccess !== undefined) delete data.ownershipQuestions[id];
        changed();
        return sendJson(res, 200, { computerAccess: next.computerAccess, ai: next.ai, terminal: next.terminal, trust: trustOf(id) });
      }
      if (req.method === 'DELETE' && member(id)) {
        data.grants[id] = { ...none(), disconnected: true, publicKey: data.grants[id]?.publicKey || member(id).publicKey };
        delete data.ownershipQuestions[id]; changed();
        return sendJson(res, 200, { disconnected: true });
      }
      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) { return sendJson(res, err.status || 400, { error: err.message, ...(err.status && typeof err.code === 'string' && { code: err.code }) }); }
  }
  return { grant, connected, trusted, terminal, terminalScope, allowed, directory, available, summary, handleApi, announce, join, askOwnership, self: () => profile.current(),
    onChange: (fn) => { changes.add(fn); return () => changes.delete(fn); } };
}
