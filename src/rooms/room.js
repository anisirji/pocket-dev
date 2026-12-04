import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { STATE_DIR } from '../core/paths.js';
import { cleanDevice } from '../core/profile.js';
import { CODE_ALPHABET, CODE_LENGTH, normalizeCode, formatCode, isLoopbackHost, inviteLine, isLinkToken } from '../../public/room-invite.js';

// An invitation lasts 10 minutes. Tests shorten it with POCKET_DEV_INVITE_MS instead of waiting.
const inviteMs = () => Number(process.env.POCKET_DEV_INVITE_MS) || 10 * 60_000;
// Spent and expired invitations are remembered this long after expiry, so the joiner is told which it was.
const REMEMBER_MS = 60 * 60_000;
const PEER_TIMEOUT_MS = 5000;
const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const secret = () => crypto.randomBytes(32).toString('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, ...(code && { code }) }); };
// Errors raised once the room secret was accepted. The caller already knows the secret, so these are a clock or signature
// fault, not a guess, and must not count toward the wrong-attempts lockout.
const afterSecret = (fn) => { try { return fn(); } catch (err) { throw Object.assign(err, { secretAccepted: true }); } };
const text = (v, max = 80) => typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null;
const newCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
const newToken = () => crypto.randomBytes(32).toString('base64url');
// A link carries a 32-byte token; an older computer's invite carries an 8-character code, typed in any case or grouping.
const secretKey = (secret) => hash(isLinkToken(secret) ? secret : normalizeCode(secret));
// Loopback addresses name the device they are used on, so another device can never reach them. Tests run every server on
// 127.0.0.1 and opt in with POCKET_DEV_ROOM_ALLOW_LOOPBACK=1.
const loopbackAllowed = () => process.env.POCKET_DEV_ROOM_ALLOW_LOOPBACK === '1';
const loopbackIn = (address) => { try { return isLoopbackHost(new URL(address).hostname); } catch { return false; } };
// An Ed25519 public key in one spelling, or null. A nearby invitation is bound to the key of the computer it is for.
export const edKey = (pem) => { try { const key = crypto.createPublicKey(pem); return key.asymmetricKeyType === 'ed25519' ? key.export({ type: 'spki', format: 'pem' }) : null; } catch { return null; } };
// What a joiner signs to show it holds the key a bound invitation names. The hostSecret it chose makes the proof single-purpose.
const acceptProof = (code, deviceId, hostSecret) => JSON.stringify(['pocketdev-accept-v1', secretKey(code), deviceId, hash(hostSecret)]);

// The addresses other devices can use to reach this one, best first: the address this request came in on (when it is not
// loopback), then the Wi-Fi address, the internet address, the .local name. Loopback never appears unless allowed.
export function reachableAddresses({ req, urls = {}, allowLoopback = loopbackAllowed() } = {}) {
  const host = req?.headers?.host;
  const proto = String(req?.headers?.['x-forwarded-proto'] || 'http').split(',')[0].trim() === 'https' ? 'https' : 'http';
  let asked = null;
  try { asked = host ? new URL(`${proto}://${host}`).origin : null; } catch { /* a bad Host header names nothing */ }
  const list = [asked, urls.lan, urls.remote, urls.local].filter(Boolean).map((a) => { try { return new URL(a).origin; } catch { return null; } }).filter(Boolean);
  return [...new Set(list)].filter((a) => allowLoopback || !loopbackIn(a));
}

// Which way an address reaches a computer: its local network, Quick Link (a trycloudflare.com address) or a custom domain.
export function routeKind(address) {
  try { const url = new URL(address); return url.protocol !== 'https:' ? 'lan' : url.hostname.endsWith('.trycloudflare.com') ? 'quick' : 'domain'; } catch { return null; }
}
const localFirst = (list) => [...list].sort((a, b) => (routeKind(a) !== 'lan') - (routeKind(b) !== 'lan'));

// A room is a permanent group of devices with one host. Every device stores room.json in its own state folder.
// Control flows host to member only: the host keeps one secret per member (hostSecret) and presents it when it tells
// a member something. A member keeps only the secret the host minted for it at join (memberSecret), which lets it
// report liveness or leave. Leaving or being kicked deletes the room from room.json, secrets included.
// Stand-in for core/profile.js when a room runs without config (unit tests): the name lives in memory.
function memoryProfile() {
  let name = os.hostname();
  return { current: () => ({ name }), setName: (next) => { name = next; } };
}

// A name given while pairing is the person's display name, so the name the room syncs agrees with it.
const nameFrom = (body, profile) => { const name = text(body.name, 40); if (name) profile.setName(name); return profile.current(); };

// `settleMs`: how long this computer's own addresses must stay put before the network hears of them, so a flapping network sends one update.
export function createRoom({ stateDir = STATE_DIR, config, urls = () => ({}), profile = memoryProfile(), fetchImpl = fetch, now = Date.now, intervalMs = 30_000, allowLoopback = loopbackAllowed,
  settleMs = Number(process.env.POCKET_DEV_ADDRESS_SETTLE_MS) || 5000,
  every = (fn, ms) => { const timer = setInterval(fn, ms); timer.unref?.(); return () => clearInterval(timer); } }) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = path.join(stateDir, 'room.json');
  // invitations: { [hash of the secret]: { expiresAt, usedAt?, boundKey? } }, only on the host, since accept runs there.
  let data = { deviceId: crypto.randomBytes(8).toString('hex'), room: null, outbox: [], invitations: {} };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof saved.deviceId !== 'string') throw new Error('Invalid room state');
    data = { deviceId: saved.deviceId, room: saved.room ?? null, identity: saved.identity, outbox: Array.isArray(saved.outbox) ? saved.outbox : [],
      invitations: saved.invitations && typeof saved.invitations === 'object' ? saved.invitations : {} };
  } catch (err) { if (err.code !== 'ENOENT') throw new Error(`Cannot load room state safely: ${err.message}`); }
  const legacyMembers = data.room ? JSON.parse(JSON.stringify(data.room.members)) : [];
  if (!data.identity) {
    const keys = crypto.generateKeyPairSync('ed25519');
    data.identity = { publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }), privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  }
  if (data.room) {
    const self = data.room.members.find((m) => m.deviceId === data.deviceId);
    if (self) self.publicKey = data.identity.publicKey;
  }
  let accessResolver = null, keyResolver = null;
  const nonces = new Map();
  let joining = false, ending = false;
  // Peers this device could not reach on its last try. Local only; the lastSeen age covers a device that stays silent.
  const unreachable = new Set();
  // A peer that has not answered for two intervals (plus a little slack for a slow answer) counts as offline.
  const offlineAfter = () => 2 * intervalMs + Math.min(intervalMs, PEER_TIMEOUT_MS);
  // Routes. `worked` is the address that last answered, per computer this one talks to directly (the host, or on the host each
  // member); calls try it first. The ping timer tries the local network first again, so a LAN that comes back takes over
  // within one interval. `tries` is what each address did last, for the Connection screen only.
  const worked = new Map(), tries = new Map();
  let addressDue = false, addressFailed = false, settling = null;
  // An address list with no computer behind it yet (a join) keeps the order it was given in.
  function ordered(peer, fresh = false) {
    const list = peer.deviceId ? localFirst(peer.addresses || []) : peer.addresses || [], last = !fresh && peer.deviceId && worked.get(peer.deviceId);
    return last && list.includes(last) ? [last, ...list.filter((a) => a !== last)] : list;
  }
  function noteTry(peerId, address, ok) {
    tries.set(address, { ok, at: now() });
    if (ok && peerId) worked.set(peerId, address);
    else if (peerId && worked.get(peerId) === address) worked.delete(peerId);
  }

  function persist() {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  persist();

  const me = () => data.room?.members.find((m) => m.deviceId === data.deviceId);
  const isHost = () => data.room?.hostId === data.deviceId;
  const need = () => data.room || fail(409, 'This device is not in a room.');
  const needHost = () => { need(); if (!isHost()) fail(403, 'Only the host can do this.'); };
  const myAddresses = (req) => reachableAddresses({ req, urls: urls(), allowLoopback: allowLoopback() });
  const publicMember = ({ deviceId, name, device, addresses, role, joinedAt, level, folders, grantRole, lastSeen, publicKey, access }) => ({ deviceId, name, ...(device && { device }), addresses, role, joinedAt, level, folders, publicKey, access, ...(grantRole && { grantRole }), ...(lastSeen && { lastSeen }) });
  // A member's name and device details travel on its ping, so a rename reaches the host within one interval and needs no extra message.
  function applyProfile(member, { name, device }) {
    const nextName = text(name, 40), nextDevice = cleanDevice(device);
    let moved = false;
    if (nextName && nextName !== member.name) { member.name = nextName; moved = true; }
    if (nextDevice && JSON.stringify(nextDevice) !== JSON.stringify(member.device)) { member.device = nextDevice; moved = true; }
    return moved;
  }
  // A member only reaches the other members through the host, so while the host is out of reach they all count as offline.
  const statusOf = (m) => {
    if (m.deviceId === data.deviceId) return 'online';
    if (!isHost() && m.deviceId !== data.room.hostId && statusOf(hostName()) !== 'online') return 'offline';
    return !unreachable.has(m.deviceId) && m.lastSeen && now() - m.lastSeen <= offlineAfter() ? 'online' : 'offline';
  };
  const publicMembers = () => data.room.members.map((m) => {
    const entry = publicMember(m);
    return { ...entry, ...(m.deviceId === data.deviceId && { lastSeen: now() }), status: statusOf(m) };
  });
  // Target-owned grants are authoritative; membership never grants computer access.
  const trustedAdmins = () => (data.room?.members || []).filter((m) => m.deviceId !== data.deviceId && accessResolver?.(m.deviceId).computerAccess).map((m) => m.deviceId);
  const view = () => data.room
    ? { deviceId: data.deviceId, room: { id: data.room.id, hostId: data.room.hostId, role: me().role, members: publicMembers(), revoked: data.room.revoked,
      trustedAdmins: trustedAdmins() } }
    : { deviceId: data.deviceId, room: null };

  const access = () => ({ level: 'external', folders: [] });
  const NO_ADDRESS = 'This device has no address that other devices can reach. Connect it to Wi-Fi (or turn on internet access) and try again.';
  function addresses(list, { host = false } = {}) {
    if (Array.isArray(list) && !list.length && !host) fail(400, NO_ADDRESS, 'no-address');
    const urlsOk = Array.isArray(list) && list.length && list.every((a) => { try { return /^https?:$/.test(new URL(a).protocol); } catch { return false; } });
    if (!urlsOk) fail(400, 'Give this device at least one http or https address.');
    const clean = list.map((a) => new URL(a).origin);
    const bad = clean.find(loopbackIn);
    if (bad && !allowLoopback()) {
      fail(400, host ? `${bad} means the device you are on, not the host. Use the host's Wi-Fi address, like 192.168.1.24:7777.`
        : `${bad} means this device itself, so no other device can reach it. Use this device's Wi-Fi address, like 192.168.1.24:7777.`, 'loopback');
    }
    return clean;
  }

  // `fresh` ignores the remembered address and tries the local network first.
  async function send(member, route, body, { fresh = false } = {}) {
    let last;
    for (const address of ordered(member, fresh)) {
      try {
        const res = await fetchImpl(`${address}/api/room/${route}`, { method: 'POST', signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
          headers: { 'content-type': 'application/json', 'x-pocket-dev': '1' }, body: JSON.stringify(body) });
        const answer = await res.json().catch(() => null);
        // A gateway answering for a computer that is not there (a stopped tunnel) is no answer from the computer.
        if (!answer && res.status >= 500) throw new Error(`No answer from ${address} (${res.status}).`);
        noteTry(member.deviceId, address, true);
        return { status: res.status, body: answer ?? {} };
      } catch (err) { last = err; noteTry(member.deviceId, address, false); }
    }
    return { status: 0, body: { error: last?.message || 'unreachable' } };
  }
  // The host tells one member something. The room id and the member's own secret travel with it.
  const tell = (member, type, extra = {}) => send(member, 'notify', { roomId: data.room.id, from: data.deviceId, secret: member.hostSecret, type, ...extra });

  // Anything that gets an answer is done, even a refusal: the device decided. No answer, or a server error, means try again later.
  const arrived = (r) => r.status > 0 && r.status < 500 && r.status !== 429;
  // A message nobody could receive waits in the outbox (saved in room.json, so a restart keeps it) and goes out on the timer.
  // A newer 'members' list replaces an older one for the same device.
  function queue(to, body) {
    data.outbox = data.outbox.filter((i) => !(i.deviceId === to.deviceId && i.body.type === 'members' && body.type === 'members'));
    data.outbox.push({ deviceId: to.deviceId, addresses: to.addresses, body });
    persist();
  }
  async function tellOrQueue(member, type, extra) {
    const r = await tell(member, type, extra);
    if (!arrived(r)) queue(member, { roomId: data.room.id, from: data.deviceId, secret: member.hostSecret, type, ...extra });
    return r;
  }
  // A list or handover for a device that is no longer in the room is moot. A kick or a leave still has to arrive.
  const moot = (item) => ['members', 'handover'].includes(item.body.type) && !data.room?.members.some((m) => m.deviceId === item.deviceId);
  async function flush() {
    if (!data.outbox.length) return;
    const items = data.outbox.filter((i) => !moot(i));
    for (const item of items) {
      if (item.body.type === 'members' && data.room && isHost()) Object.assign(item.body, { hostId: data.room.hostId, members: publicMembers(), revoked: data.room.revoked });
    }
    // A member's addresses may have moved since the message was queued.
    const results = await Promise.all(items.map((item) => send(data.room?.members.find((m) => m.deviceId === item.deviceId) ?? item, 'notify', item.body)));
    const pending = items.filter((_, i) => !arrived(results[i]));
    // Items queued while we were sending stay.
    data.outbox = data.outbox.filter((i) => pending.includes(i) || (!items.includes(i) && !moot(i)));
    persist();
  }
  const hostName = () => data.room.members.find((m) => m.deviceId === data.room.hostId);
  const announce = (skip) => Promise.all(data.room.members.filter((m) => m.deviceId !== data.deviceId && m.deviceId !== skip)
    .map((m) => tellOrQueue(m, 'members', { hostId: data.room.hostId, members: publicMembers(), revoked: data.room.revoked })));

  // Whoever keeps data of the room (task, message and chat copies) registers here and wipes it when this device is out.
  const dropHandlers = [];
  const pairHandlers = [];
  function drop() { data.room = null; data.invitations = {}; persist(); for (const fn of dropHandlers) fn(); changed(); }
  // Whoever holds a connection that was opened because of the room (forward.js) looks again when the members or the host change.
  const changeHandlers = [];
  const changed = () => { for (const fn of changeHandlers) { try { fn(); } catch { /* a listener must not break the room */ } } };

  async function create(body, req) {
    if (data.room) fail(409, 'This device is already in a room. Leave it first.');
    const { name, device } = nameFrom(body, profile);
    const list = body.addresses === undefined ? myAddresses(req) : body.addresses;
    data.room = { id: crypto.randomBytes(8).toString('hex'), hostId: data.deviceId, revoked: [], members: [
      { deviceId: data.deviceId, name, ...(device && { device }), publicKey: data.identity.publicKey, addresses: addresses(list), role: 'host', joinedAt: now(), ...access({ level: 'admin' }) }] };
    persist();
    return view();
  }

  // Stores a new single-use secret, hashed, so a restart keeps it. Returns its expiry.
  function remember(secret, { boundKey } = {}) {
    if (ending) fail(409, 'This network is closing. Wait for it to finish.');
    if (joining) fail(409, 'A computer connection is already in progress. Try again when it finishes.');
    needHost();
    for (const [key, entry] of Object.entries(data.invitations)) if (now() - entry.expiresAt > REMEMBER_MS) delete data.invitations[key];
    const expiresAt = now() + inviteMs();
    data.invitations[secretKey(secret)] = { expiresAt, ...(boundKey && { boundKey }) };
    persist();
    return expiresAt;
  }
  const reachableOr = (list) => {
    const reachable = list.length ? list : me().addresses.filter((a) => allowLoopback() || !loopbackIn(a));
    return reachable.length ? reachable : fail(409, NO_ADDRESS, 'no-address');
  };

  // The 8-character code an older computer shows and types.
  function invite(req) {
    needHost();
    const reachable = reachableOr(myAddresses(req));
    const code = newCode();
    const expiresAt = remember(code);
    return { code: formatCode(code), expiresInSeconds: (expiresAt - now()) / 1000, roomId: data.room.id, addresses: reachable, address: reachable[0], invite: inviteLine(reachable[0], code) };
  }

  // A link invitation. Any member can invite: the host mints the token, and a member asks the host for one, because
  // accept runs on the host. The addresses are the host's, wherever the link is shared from.
  // `boundKey` (nearby connections) makes the invitation work only for the computer holding that key, so a token overheard
  // on the local network is useless to anyone else.
  async function inviteLink({ boundKey } = {}) {
    need();
    const bound = boundKey === undefined ? undefined : edKey(boundKey) || fail(400, 'Invalid device identity.');
    if (isHost()) { const token = newToken(); return { token, expiresAt: remember(token, { boundKey: bound }), hosts: reachableOr(myAddresses()) }; }
    const r = await toHost('invite', bound ? { boundKey: bound } : {});
    if (!isLinkToken(r.token) || !Number.isFinite(r.expiresAt) || !Array.isArray(r.hosts)) fail(502, 'The host gave an invitation this computer cannot read. Update Pocket Dev on both computers.');
    return { token: r.token, expiresAt: r.expiresAt, hosts: addresses(r.hosts, { host: true }) };
  }
  async function cancelInvite(token) {
    if (!isLinkToken(token)) fail(400, 'That is not an invitation link.');
    need();
    if (!isHost()) { await toHost('cancel-invite', { token }); return; }
    delete data.invitations[secretKey(token)];
    persist();
  }
  // A member's request to its host, with its own secret. A refusal or no answer is the caller's error.
  async function toHost(type, extra = {}) {
    const host = hostName();
    const r = await send(host, 'notify', { roomId: data.room.id, from: data.deviceId, secret: data.room.memberSecret, type, ...extra });
    if (r.status === 200) return r.body;
    if (r.status === 0) fail(502, `Could not reach ${host.name}, which hosts this network. Try again when it is online.`, 'host-unreachable');
    fail(r.status, r.body.error || 'The host refused.', r.body.code);
  }

  // On the joining device: its owner picks the level and folders other room members get on this device.
  async function join(body, req) {
    if (ending) fail(409, 'This room is closing. Wait for it to finish.');
    if (joining) fail(409, 'A computer connection is already in progress.');
    // Showing an invite creates a host with no peers. It must not prevent that
    // same computer from scanning the other computer's invite instead.
    if (data.room && !(isHost() && data.room.members.length === 1)) {
      fail(409, 'This computer already has connections. Show its QR and scan it from the new computer instead. Existing connections have been kept.', 'existing-connections');
    }
    joining = true;
    try {
      const code = text(body.code, 200) || fail(400, 'Give the join code.');
      const hostAddresses = addresses(Array.isArray(body.host) ? body.host : [body.host], { host: true });
      const self = { deviceId: data.deviceId, ...nameFrom(body, profile), publicKey: data.identity.publicKey, addresses: addresses(body.addresses ?? myAddresses(req)), ...access(body) };
      if (hostAddresses.some((address) => self.addresses.includes(address))) fail(400, 'This QR belongs to this computer. Show the QR on the other computer and scan that one.', 'same-computer');
      const hostSecret = secret();
      const proof = crypto.sign(null, Buffer.from(acceptProof(code, data.deviceId, hostSecret)), data.identity.privateKey).toString('base64');
      const r = await send({ addresses: hostAddresses }, 'accept', { code, hostSecret, proof, ...self });
      if (r.status === 0) fail(502, `Could not reach the host at ${hostAddresses.join(' or ')}.`, 'unreachable');
      if (r.status !== 200) fail(r.status, r.body.error || 'The host did not accept the code.', r.body.code);
      const { roomId, hostId, memberSecret, members, revoked } = r.body;
      data.invitations = {};
      data.room = { id: roomId, hostId, revoked, memberSecret, hostSecretHash: hash(hostSecret), members };
      persist();
      changed();

      // The host now calls this device back. A device the host cannot reach is in the room but cut off, so say so.
      const host = hostName();
      const check = await send(host, 'ping', { roomId, from: data.deviceId, secret: memberSecret, check: true });
      return { ...view(), pairing: { deviceId: hostId }, callback: check.body.callback ?? { ok: false, address: self.addresses[0], tried: self.addresses, error: 'The host did not answer the check.' } };
    } finally { joining = false; }
  }

  // This device's own addresses changed, or were wrong at join. The host is told and calls back again.
  async function setAddress(body, req) {
    need();
    const list = addresses(body.addresses ?? myAddresses(req));
    me().addresses = list;
    persist();
    if (isHost()) { announce(); changed(); return { ...view(), callback: { ok: true, address: list[0], tried: list } }; }
    const host = hostName();
    const r = await send(host, 'notify', { roomId: data.room.id, from: data.deviceId, secret: data.room.memberSecret, type: 'address', addresses: list });
    if (r.status !== 200) fail(r.status === 0 ? 502 : r.status, r.status === 0 ? `Could not reach the host at ${host.addresses.join(' or ')}.` : r.body.error || 'The host did not accept the address.', r.status === 0 ? 'unreachable' : r.body.code);
    const check = await send(host, 'ping', { roomId: data.room.id, from: data.deviceId, secret: data.room.memberSecret, check: true });
    return { ...view(), callback: check.body.callback ?? { ok: false, address: list[0], tried: list, error: 'The host did not answer the check.' } };
  }

  // Calls a member back on each of its addresses, the way the host talks to it later. Says which address worked or which failed.
  async function probe(member) {
    const tried = [];
    for (const address of member.addresses) {
      const r = await send({ addresses: [address] }, 'ping', { roomId: data.room.id, from: data.deviceId, secret: member.hostSecret });
      if (r.status === 200) { unreachable.delete(member.deviceId); member.lastSeen = now(); persist(); return { ok: true, address, tried: [...tried, address] }; }
      tried.push(address);
    }
    unreachable.add(member.deviceId);
    return { ok: false, address: member.addresses[0], tried, error: 'No answer from this device.' };
  }

  // On the host: a device presents a join code. Public route, the code is the credential.
  async function accept(body) {
    if (ending) fail(409, 'This room is closing. Ask for a new QR after it finishes.');
    if (joining) fail(409, 'A computer connection is already in progress. Try again when it finishes.');
    needHost();
    const entry = data.invitations[secretKey(body.code)];
    if (!entry) fail(403, 'That code is not right. Check it and try again.', 'wrong-code');
    if (entry.usedAt) fail(403, 'That code was already used. Ask the host for a new code.', 'used-code');
    if (entry.expiresAt <= now()) fail(403, 'That code has expired. Ask the host for a new code.', 'expired-code');
    // A bound invitation is refused, and stays unused, unless the joiner proves it holds the bound key.
    if (entry.boundKey) {
      let proven = false;
      try { proven = edKey(body.publicKey) === entry.boundKey && typeof body.hostSecret === 'string' && typeof body.proof === 'string'
        && crypto.verify(null, Buffer.from(acceptProof(body.code, body.deviceId, body.hostSecret)), entry.boundKey, Buffer.from(body.proof, 'base64')); } catch {}
      if (!proven) fail(403, 'That code is not right. Check it and try again.', 'wrong-code');
    }
    const info = { publicKey: body.publicKey, name: text(body.name) || fail(400, 'Give a name.'), device: cleanDevice(body.device), addresses: addresses(body.addresses), ...access(body) };
    const deviceId = text(body.deviceId, 64) || fail(400, 'Give a device id.');
    if (accessResolver && (!/^[0-9a-f]{4,64}$/.test(deviceId) || typeof body.publicKey !== 'string' || body.publicKey.length > 1000)) fail(400, 'A verified device identity is required.');
    if (accessResolver) { try { if (crypto.createPublicKey(body.publicKey).asymmetricKeyType !== 'ed25519') throw new Error(); } catch { fail(400, 'Invalid device identity.'); } }
    const hostSecret = typeof body.hostSecret === 'string' && body.hostSecret.length >= 32 ? body.hostSecret : fail(400, 'Give a secret.');
    if (data.room.members.some((m) => m.deviceId === deviceId)) fail(409, 'This device is already in the room.');
    entry.usedAt = now();
    const memberSecret = secret();
    data.outbox = data.outbox.filter((i) => !(i.deviceId === deviceId && i.body.type === 'kicked'));
    data.room.revoked = data.room.revoked.filter((r) => r.deviceId !== deviceId);
    data.room.members.push({ deviceId, ...info, role: 'member', joinedAt: now(), hostSecret, secretHash: hash(memberSecret) });
    persist();
    announce(deviceId);

    changed();
    for (const fn of pairHandlers) fn({ deviceId });
    return { roomId: data.room.id, hostId: data.room.hostId, memberSecret, members: publicMembers(), revoked: data.room.revoked };
  }

  async function leave() {
    if (ending) fail(409, 'This room is closing. Wait for it to finish.');
    if (joining) fail(409, 'A computer connection is already in progress.');
    need();
    if (isHost()) {
      if (data.room.members.length > 1) fail(409, 'Hand the room over to another device before leaving.');
      return drop(), view();
    }
    const host = hostName();
    const note = { roomId: data.room.id, from: data.deviceId, secret: data.room.memberSecret, type: 'leave' };
    drop();
    const r = await send(host, 'notify', note);
    if (!arrived(r)) queue(host, note);
    return view();
  }

  async function end() {
    needHost();
    if (joining || ending) fail(409, 'A room change is already in progress.');
    ending = true;
    try {
      for (const peer of [...data.room.members].filter((m) => m.deviceId !== data.deviceId)) {
        if (data.room.members.some((m) => m.deviceId === peer.deviceId)) await kick({ deviceId: peer.deviceId });
      }
      drop(); return view();
    } finally { ending = false; }
  }

  async function kick(body) {
    needHost();
    const target = data.room.members.find((m) => m.deviceId === body.deviceId);
    if (!target) fail(404, 'No such device in the room.');
    if (target.deviceId === data.deviceId) fail(400, 'The host cannot kick itself. Hand over or leave.');
    const told = await tellOrQueue(target, 'kicked');
    removeMember(target, 'kicked');
    await announce();
    return { ...view(), notified: told.status === 200 };
  }
  function removeMember(target, reason) {
    data.room.members = data.room.members.filter((m) => m !== target);
    data.room.revoked.push({ deviceId: target.deviceId, name: target.name, reason, at: now() });
    persist();

    changed();
  }

  async function handover(body) {
    if (ending || joining) fail(409, 'A room change is already in progress.');
    needHost();
    const target = data.room.members.find((m) => m.deviceId === body.deviceId);
    if (!target) fail(404, 'No such device in the room.');
    if (target.deviceId === data.deviceId) fail(400, 'This device is already the host.');
    const oldHostSecret = secret();
    const r = await tell(target, 'handover', { oldHostSecret, room: { members: data.room.members, revoked: data.room.revoked } });
    if (r.status !== 200) fail(r.status === 0 ? 502 : r.status, r.body.error || 'The new host did not take over.');
    data.room.hostId = target.deviceId;
    data.room.memberSecret = oldHostSecret;
    data.room.hostSecretHash = hash(r.body.hostSecret);
    data.invitations = {};
    await announce(target.deviceId);
    for (const m of data.room.members) { delete m.hostSecret; delete m.secretHash; }
    me().role = 'member'; target.role = 'host';
    persist();
    changed();
    return view();
  }

  const asMember = (body) => {
    const member = data.room?.members.find((m) => m.deviceId === body.from);
    return data.room && body.roomId === data.room.id && member && same(hash(body.secret), member.secretHash) ? member : null;
  };
  const fromHost = (body) => data.room && !isHost() && body.roomId === data.room.id && body.from === data.room.hostId && same(hash(body.secret), data.room.hostSecretHash);

  // Peer liveness. A member proves itself to the host; the host proves itself to a member.
  async function ping(body) {
    if (data.room && isHost()) {
      const member = asMember(body);
      if (!member) {
        if (data.room.revoked.some((r) => r.deviceId === body.from)) fail(403, 'This device was removed from the room.');
        fail(403, 'Not a member of this room.');
      }
      if (typeof body.publicKey === 'string' && body.publicKey.length < 1000 && !member.publicKey) {
        try { if (crypto.createPublicKey(body.publicKey).asymmetricKeyType === 'ed25519') member.publicKey = body.publicKey; } catch {}
      }
      member.lastSeen = now();
      const renamed = applyProfile(member, body);
      persist();
      if (renamed) { announce(member.deviceId); changed(); }
      const callback = body.check === true ? await probe(member) : undefined;
      return { ok: true, deviceId: data.deviceId, roomId: data.room.id, hostId: data.room.hostId, members: publicMembers(), revoked: data.room.revoked, ...(callback && { callback }) };
    } else if (!fromHost(body)) fail(403, 'Not the host of this room.');
    return { ok: true, deviceId: data.deviceId, roomId: data.room.id, hostId: data.room.hostId };
  }

  // One ping to one peer. A success refreshes lastSeen; a member also takes the host's current list from the answer, which is
  // how a member that missed an announcement catches up. A host that says this device was removed ends its access here too.
  async function pingPeer(peer) {
    const host = isHost(), roomId = data.room.id;
    const r = await send(peer, 'ping', { roomId, from: data.deviceId, secret: host ? peer.hostSecret : data.room.memberSecret, publicKey: data.identity.publicKey, ...(!host && profile.current()) }, { fresh: true });
    // A reply can arrive after a handover or a leave. Only the current host's answer may change this member's room.
    const fromMyHost = !host && data.room?.id === roomId && !isHost() && data.room.hostId === peer.deviceId;
    if (!data.room) return r;
    if (fromMyHost && r.status === 403 && /removed/.test(r.body.error || '')) { drop(); return r; }
    if (r.status === 200) {
      unreachable.delete(peer.deviceId);
      if (fromMyHost && Array.isArray(r.body.members) && r.body.members.some((m) => m.deviceId === data.deviceId)) {
        data.room.members = r.body.members.map(publicMember);
        me().publicKey = data.identity.publicKey;
        data.room.revoked = Array.isArray(r.body.revoked) ? r.body.revoked : data.room.revoked;
        data.room.hostId = r.body.hostId;
        changed();

      }
      const entry = data.room.members.find((m) => m.deviceId === peer.deviceId);
      if (entry) entry.lastSeen = now();
      persist();
    } else if (r.status === 0) unreachable.add(peer.deviceId);
    return r;
  }

  // The timer. The host pings every member; a member pings the host.
  let ticking = false;
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      await flush();
      if (!data.room) return;
      if (addressDue && !settling) await refreshAddresses().catch(() => {});
      if (isHost() && applyProfile(me(), profile.current())) { persist(); announce(); changed(); }
      const peers = isHost() ? data.room.members.filter((m) => m.deviceId !== data.deviceId) : [hostName()];
      await Promise.all(peers.map((m) => pingPeer(m).catch(() => {})));
    } finally { ticking = false; }
  }
  const stopTimer = every(() => { tick().catch(() => {}); }, intervalMs);

  async function notify(body) {
    if (data.room && isHost()) {
      const member = asMember(body);
      if (!member || !['leave', 'address', 'access', 'invite', 'cancel-invite'].includes(body.type)) fail(403, 'Not allowed.');
      if (body.type === 'invite') {
        const boundKey = body.boundKey === undefined ? undefined : edKey(body.boundKey) || fail(400, 'Invalid device identity.');
        const token = newToken(); return { ok: true, token, expiresAt: remember(token, { boundKey }), hosts: reachableOr(myAddresses()) };
      }
      if (body.type === 'cancel-invite') {
        if (!isLinkToken(body.token)) fail(400, 'Bad invitation.');
        delete data.invitations[secretKey(body.token)]; persist(); return { ok: true };
      }
      // Another computer's answer can end full access here, so the sockets it holds are checked again (changed).
      if (body.type === 'access') { member.access = body.access; persist(); announce(member.deviceId); changed(); return { ok: true }; }
      if (body.type === 'address') {
        member.addresses = addresses(body.addresses);
        persist();
        announce(member.deviceId);
        return { ok: true };
      }
      removeMember(member, 'left');
      announce();
      return { ok: true };
    }
    if (!fromHost(body)) fail(403, 'Only the host can tell a member something.');
    if (body.type === 'kicked') { drop(); return { ok: true }; }
    if (body.type === 'members') {
      if (!Array.isArray(body.members) || !body.members.some((m) => m.deviceId === data.deviceId)) fail(400, 'Bad member list.');
      data.room.members = body.members.map(publicMember);
      me().publicKey = data.identity.publicKey;
      data.room.revoked = Array.isArray(body.revoked) ? body.revoked : [];
      data.room.hostId = body.hostId;
      persist();
      changed();

      return { ok: true };
    }
    if (body.type === 'handover') {
      const list = body.room?.members;
      if (!Array.isArray(list) || !list.some((m) => m.deviceId === data.deviceId) || typeof body.oldHostSecret !== 'string') fail(400, 'Bad handover.');
      const hostSecret = secret();
      const oldHost = list.find((m) => m.deviceId === data.room.hostId);
      oldHost.secretHash = hash(body.oldHostSecret);
      oldHost.hostSecret = hostSecret;
      oldHost.role = 'member';
      const mine = list.find((m) => m.deviceId === data.deviceId);
      mine.role = 'host'; delete mine.hostSecret; delete mine.secretHash;
      data.room = { id: data.room.id, hostId: data.deviceId, revoked: body.room.revoked || [], members: list };
      persist();
      changed();

      return { ok: true, hostSecret };
    }
    fail(400, 'Unknown message.');
  }

  // Asks every other device whether it answers. A host that says this device was removed ends its access here too.
  async function live() {
    if (!data.room) return view();
    const peers = isHost() ? data.room.members.filter((m) => m.deviceId !== data.deviceId) : [hostName()];
    const results = await Promise.all(peers.map((m) => pingPeer(m)));
    if (!data.room) return view();
    const out = view();
    peers.forEach((m, i) => { out.room.members.find((x) => x.deviceId === m.deviceId).online = results[i].status === 200; });
    return out;
  }

  // A request from another device of this room, proven by headers instead of a login. The sender is the device that holds
  // the secret; the origin is the member on whose behalf it acts. A member sending to the host acts only for itself. The host
  // sending to a member may vouch for any member (or itself). The destination checks the originating signature and its own grants.
  function authPeerRequest(h, request = {}) {
    const [roomId, sender, secret, from] = ['x-room-id', 'x-room-sender', 'x-room-secret', 'x-room-from'].map((k) => h[k]);
    if (![roomId, sender, secret, from].every((v) => typeof v === 'string' && v)) fail(403, 'Not a member of this room.');
    if (!data.room || roomId !== data.room.id) fail(403, 'Not a member of this room.');
    const mine = me();
    const principal = (origin) => {
      if (accessResolver && h['x-connection-target'] === data.deviceId) verifyRequest(h, request, origin);
      else if (accessResolver && (!isHost() || !/^[0-9a-f]{4,64}$/.test(h['x-connection-target'] || '') || !request.path?.startsWith(`/m/${h['x-connection-target']}/`))) fail(403, 'A signed device request is required.');
      const access = accessResolver?.(origin.deviceId);
      return { roomId, origin: origin.deviceId, name: origin.name,
        level: access ? (h['x-connection-target'] === data.deviceId && access.computerAccess ? 'admin' : 'external') : mine.level,
        folders: access ? [] : mine.folders };
    };
    if (isHost()) {
      const member = asMember({ roomId, from: sender, secret });
      if (!member) fail(403, data.room.revoked.some((r) => r.deviceId === sender) ? 'This device was removed from the room.' : 'Not a member of this room.');
      if (from !== sender) fail(403, 'A member can only act for itself.');
      return { ...afterSecret(() => principal(member)), relay: true };
    }
    if (!fromHost({ roomId, from: sender, secret })) fail(403, 'Only the host can vouch for a member.');
    const origin = data.room.members.find((m) => m.deviceId === from);
    if (!origin || origin.deviceId === data.deviceId) fail(403, 'Not a member of this room.');
    return { ...afterSecret(() => principal(origin)), relay: false };
  }

  // End-to-end identity proof: the network host may relay, but cannot impersonate another computer.
  function signRequest(targetId, method, pathname, channelKey = '') {
    const stamp = String(now()), nonce = crypto.randomBytes(16).toString('hex');
    const payload = JSON.stringify([data.deviceId, targetId, method, pathname, stamp, nonce, channelKey]);
    return { ...(channelKey && { 'x-connection-channel-key': channelKey }), 'x-connection-target': targetId, 'x-connection-time': stamp, 'x-connection-nonce': nonce,
      'x-connection-signature': crypto.sign(null, Buffer.from(payload), data.identity.privateKey).toString('base64') };
  }
  function verifyRequest(h, request, origin) {
    const stamp = h['x-connection-time'], nonce = h['x-connection-nonce'], signature = h['x-connection-signature'];
    if (!/^\d{10,16}$/.test(stamp || '') || !/^[0-9a-f]{32}$/.test(nonce || '') || typeof signature !== 'string') fail(403, 'Invalid device signature.');
    if (Math.abs(now() - Number(stamp)) > 60_000) fail(403, 'The clocks of the two computers differ by more than a minute. Turn on automatic date and time on both.');
    for (const [key, at] of nonces) if (now() - at > 60_000) nonces.delete(key);
    const key = `${origin.deviceId}:${nonce}`;
    if (nonces.has(key)) fail(403, 'Device request was already used.');
    const publicKey = keyResolver?.(origin.deviceId) || origin.publicKey;
    const payload = JSON.stringify([origin.deviceId, data.deviceId, request.method, request.path, stamp, nonce, h['x-connection-channel-key'] || '']);
    let valid = false;
    try { valid = crypto.verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64')); } catch {}
    if (!valid) fail(403, 'Invalid device signature.');
    nonces.set(key, now());
  }

  // How this device reaches `targetId`: straight, or through the host (a member holds a secret for the host only).
  function route(targetId) {
    need();
    const target = data.room.members.find((m) => m.deviceId === targetId);
    if (!target) fail(404, 'No such device in the room.');
    if (target.deviceId === data.deviceId) fail(400, 'That is this device.');
    const base = { roomId: data.room.id, sender: data.deviceId, deviceId: target.deviceId, name: target.name };
    if (isHost()) return target.hostSecret ? { ...base, addresses: ordered(target), secret: target.hostSecret, relayTo: null } : fail(409, 'This device has no secret for that member.');
    const host = hostName();
    return { ...base, addresses: ordered(host), secret: data.room.memberSecret, relayTo: target === host ? null : target.deviceId, ...(target !== host && { via: host.name }) };
  }

  // A caller that used a route (peer-client, forward) says how an address did, so the next call starts with the one that answered.
  function routeResult(r, address, ok) { noteTry(r.relayTo ? data.room?.hostId : r.deviceId, address, ok); }
  // The computer whose addresses carry the calls to `targetId`: the target itself, or the host relaying to it.
  const peerFor = (r) => data.room.members.find((m) => m.deviceId === (r.relayTo ? data.room.hostId : r.deviceId));
  // Connection status (34 and 35): the route in use and each route's state from the last tries. No secrets, nothing turned on.
  // A route is 'off' when the computer has no address of that kind, 'ok' when one answered last, 'down' when all failed.
  function routeStatus(targetId) {
    const r = route(targetId), target = data.room.members.find((m) => m.deviceId === targetId);
    const online = statusOf(target) === 'online', last = worked.get(peerFor(r).deviceId);
    const routes = Object.fromEntries(['lan', 'quick', 'domain'].map((kind) => {
      const results = r.addresses.filter((a) => routeKind(a) === kind).map((a) => tries.get(a));
      return [kind, !results.length ? 'off' : results.some((t) => t?.ok) ? 'ok' : results.every((t) => t) ? 'down' : 'unknown'];
    }));
    return { deviceId: targetId, name: target.name, online, via: r.via ?? null, routes,
      current: online && last && r.addresses.includes(last) ? { kind: routeKind(last), address: last } : null };
  }
  // Test connection and Retry now: this computer tries every address itself, then pings the way the timer does, so a route that
  // works brings the computer back at once. Only addresses already in the record are tried; nothing is started.
  async function testRoutes(targetId) {
    const peer = peerFor(route(targetId));
    const body = { roomId: data.room.id, from: data.deviceId, secret: isHost() ? peer.hostSecret : data.room.memberSecret };
    const results = await Promise.all(peer.addresses.map((address) => send({ addresses: [address] }, 'ping', body)));
    if (results.some((r) => r.status === 200)) await pingPeer(peer);
    else unreachable.add(peer.deviceId);
    return data.room?.members.some((m) => m.deviceId === targetId) ? routeStatus(targetId) : fail(404, 'No such device in the room.');
  }

  // This computer's own addresses moved: a new Wi-Fi address, a Quick Link with a new URL, a link that came up or went down. The
  // member record follows through setAddress once the network has settled. A host that cannot be reached is tried again on the timer.
  function addressesChanged() {
    addressDue = true;
    clearTimeout(settling);
    settling = setTimeout(() => { settling = null; refreshAddresses().catch(() => {}); }, settleMs);
    settling.unref?.();
  }
  async function refreshAddresses() {
    if (!data.room || !addressDue) return;
    const list = myAddresses();
    // No reachable address at all (Wi-Fi off, no link) keeps the last one: there is nothing better to tell.
    if (list.length && (addressFailed || list.join() !== me().addresses.join())) {
      try { await setAddress({ addresses: list }); addressFailed = false; } catch (err) { addressFailed = true; throw err; }
    }
    addressDue = false;
  }

  // For the machine switcher: every device, whether it answers, and the rank this device's user has there.
  async function devices(fresh) {
    if (!data.room) return { deviceId: data.deviceId, devices: [{ deviceId: data.deviceId, ...profile.current(), self: true, rank: 'owner', online: true, path: 'direct' }] };
    if (fresh) await live();
    return { deviceId: data.deviceId, devices: publicMembers().map((m) => ({ deviceId: m.deviceId, name: m.name, ...(m.device && { device: m.device }), role: m.role, online: m.status === 'online',
      self: m.deviceId === data.deviceId, rank: m.deviceId === data.deviceId ? 'owner' : accessResolver ? (accessResolver(m.deviceId).computerAccess ? 'admin' : 'external') : m.level, ...(m.level === 'collaborator' && m.deviceId !== data.deviceId && { folders: m.folders }),
      path: m.deviceId === data.deviceId || isHost() || m.role === 'host' ? 'direct' : 'host' })) };
  }

  async function handleApi(req, res, url, { readJson, sendJson, loggedIn, guard }) {
    const name = url.pathname.split('/')[3];
    const peer = req.method === 'POST' && (name === 'ping' || name === 'accept' || name === 'notify');
    if (!peer && !loggedIn) return sendJson(res, 401, { error: 'Not logged in' });
    const locked = peer && guard?.refuse(req);
    if (locked) return sendJson(res, locked.status, { error: locked.error });
    let sender;
    try {
      const body = req.method === 'POST' && req.headers['content-type'] ? await readJson(req) : {};
      sender = body.from ?? body.deviceId;
      const again = peer && guard?.refuse(req, sender);
      if (again) return sendJson(res, again.status, { error: again.error });
      const routes = {
        'GET ': async () => ({ ...(url.searchParams.get('live') ? await live() : view()), advertised: myAddresses(req), allowLoopback: allowLoopback() }),
        'GET devices': () => devices(url.searchParams.get('live')),
        'POST create': () => create(body, req), 'POST invite': () => invite(req), 'POST join': () => join(body, req), 'POST leave': leave, 'POST address': () => setAddress(body, req),
        'POST kick': () => kick(body), 'POST handover': () => handover(body),
        'POST ping': () => ping(body), 'POST accept': () => accept(body), 'POST notify': () => notify(body),
      };
      const route = routes[`${req.method} ${name ?? ''}`];
      if (!route) return sendJson(res, 404, { error: 'Not found' });
      return sendJson(res, 200, await route());
    } catch (err) {
      if (peer && err.status === 403 && !err.secretAccepted) guard?.fail(req, sender);
      return sendJson(res, err.status || 400, { error: err.message, ...(err.code && typeof err.code === 'string' && err.status && { code: err.code }) });
    }
  }

  function setLocalAccess(access) {
    if (!data.room) return;
    me().access = access;
    persist();
    changed();
    if (isHost()) announce();
    else send(hostName(), 'notify', { roomId: data.room.id, from: data.deviceId, secret: data.room.memberSecret, type: 'access', access }).catch(() => {});
  }


  // Sends this computer's name and device details now instead of at the next interval.
  async function refreshProfile() {
    if (!data.room) return;
    if (isHost()) { if (applyProfile(me(), profile.current())) { persist(); await announce(); changed(); } return; }
    await pingPeer(hostName());
  }

  return { handleApi, view, tick, refreshProfile, addressesChanged, routeStatus, testRoutes, routeResult, members: () => data.room ? publicMembers() : [], publicKey: () => data.identity.publicKey,
    signMessage: (message) => crypto.sign(null, Buffer.from(message), data.identity.privateKey).toString('base64'),
    verifyMessage: (id, message, signature) => { try { return typeof signature === 'string' && crypto.verify(null, Buffer.from(message), keyResolver?.(id) || data.room?.members.find((m) => m.deviceId === id)?.publicKey, Buffer.from(signature, 'base64')); } catch { return false; } },
    create, invite, inviteLink, cancelInvite, join, leave, end, kick, handover, devices, signRequest, legacyMembers, setLocalAccess,
    setAccessResolver: (resolve, keys) => { accessResolver = resolve; keyResolver = keys; },
    onPair: (fn) => pairHandlers.push(fn),
 isTrustedAdmin: (deviceId) => trustedAdmins().includes(deviceId), close: () => { stopTimer(); clearTimeout(settling); }, deviceId: () => data.deviceId, authPeerRequest, route, onDrop: (fn) => dropHandlers.push(fn),
    onChange: (fn) => changeHandlers.push(fn), snapshot: () => data.room && { id: data.room.id, hostId: data.room.hostId, ids: data.room.members.map((m) => m.deviceId) } };
}
