import crypto from 'node:crypto';
import { cleanName, cleanDevice } from '../core/profile.js';
import { edKey } from '../rooms/room.js';
import { isLinkToken } from '../../public/room-invite.js';

// A connection request between two nearby computers. B (the requester) asks A; both owners compare a 6-digit code made
// from both public keys and both nonces; when both press "Codes match", the computer that will host mints an invitation
// bound to the other computer's key, and the other one joins with the normal room join. Nothing is stored before that
// join: a decline, cancel, mismatch or expiry leaves no grant and no membership.
//
// Every message either way is a signed envelope { message, signature }: B signs with its device key (A checks it against
// the key in B's first message), and A's answers are signed with A's key (B checks them against the key in A's first answer).
// B's first message carries only a commitment to its nonce and reveals the nonce after A answered, so neither side, nor
// anyone in the middle, can pick a nonce after seeing the other's to steer the code.
const DOMAIN = 'pocketdev-nearby-v1';
const SAS_DOMAIN = 'pocketdev-sas-v1';
const PEER_TIMEOUT_MS = 5000;
const CLOCK_MS = 60_000;
const KEEP_FINISHED_MS = 60_000;
const ID = /^[0-9a-f]{4,64}$/;
const HEX32 = /^[0-9a-f]{64}$/;
const REQUEST_ID = /^[0-9a-f]{32}$/;
const FINISHED = new Set(['done', 'declined', 'cancelled', 'expired', 'failed']);
const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, ...(code && { code }) }); };
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const random = (bytes) => crypto.randomBytes(bytes).toString('hex');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The verification code both screens show. Each side's key and nonce stay paired, the pairs are sorted so both sides hash
// the same bytes, and the domain string keeps the hash from meaning anything else.
export function sasCode(a, b) {
  const pairs = [a, b].map((side) => JSON.stringify([edKey(side.publicKey), side.nonce])).sort();
  const digest = crypto.createHash('sha256').update(`${SAS_DOMAIN}\n${pairs.join('\n')}`).digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

export function createNearbyRequests({ room, connections, nearby, profile, otherComputers, discoverable = () => true, setDiscoverable = () => {},
  fetchImpl = fetch, now = Date.now, ttlMs = Number(process.env.POCKET_DEV_NEARBY_REQUEST_MS) || 120_000, maxPending = 5, pollMs = 1000 }) {
  // Requests other computers sent here, by request id. A computer has at most one open request here.
  const incoming = new Map();
  // The one request this computer sent.
  let outgoing = null;
  const usedIds = new Map();
  const me = () => room.deviceId();
  const inNetwork = (id) => room.members().some((m) => m.deviceId === id);

  const seal = (message) => {
    const text = JSON.stringify({ ...message, from: me(), time: now(), id: random(16) });
    return { message: text, signature: room.signMessage(`${DOMAIN}\n${text}`) };
  };
  // Opens an envelope addressed to this computer. `keyOf(message)` names the key that must have signed it.
  function open(envelope, keyOf) {
    if (!envelope || typeof envelope.message !== 'string' || envelope.message.length > 8000 || typeof envelope.signature !== 'string') fail(403, 'A signed request is required.');
    let message;
    try { message = JSON.parse(envelope.message); } catch { fail(403, 'A signed request is required.'); }
    if (!message || typeof message !== 'object' || message.to !== me() || !ID.test(message.from || '') || !/^[0-9a-f]{32}$/.test(message.id || '')) fail(403, 'A signed request is required.');
    const key = keyOf(message);
    let valid = false;
    try { valid = Boolean(key) && crypto.verify(null, Buffer.from(`${DOMAIN}\n${envelope.message}`), key, Buffer.from(envelope.signature, 'base64')); } catch {}
    if (!valid) fail(403, 'Invalid device signature.');
    if (!Number.isFinite(message.time) || Math.abs(now() - message.time) > CLOCK_MS) fail(403, 'The clocks of the two computers differ by more than a minute. Turn on automatic date and time on both.');
    for (const [k, at] of usedIds) if (now() - at > 2 * CLOCK_MS) usedIds.delete(k);
    const used = `${message.from}:${message.id}`;
    if (usedIds.has(used)) fail(403, 'That request was already used.');
    usedIds.set(used, now());
    return message;
  }
  async function post(addresses, route, envelope) {
    let last;
    for (const address of addresses) {
      try {
        const res = await fetchImpl(`${address}/api/nearby/${route}`, { method: 'POST', signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
          headers: { 'content-type': 'application/json', 'x-pocket-dev': '1' }, body: JSON.stringify(envelope) });
        return { status: res.status, body: await res.json().catch(() => ({})), address };
      } catch (err) { last = err; }
    }
    return { status: 0, body: { error: last?.message || 'unreachable' } };
  }

  function finish(entry, state, { error, reason } = {}) {
    if (FINISHED.has(entry.state)) return;
    Object.assign(entry, { state, finishedAt: now(), ...(error && { error }), ...(reason && { reason }) });
    if (state === 'done') connections.askOwnership(entry.peer.deviceId);
    // An invitation minted for this request and never used is withdrawn.
    if (state !== 'done' && entry.minted) room.cancelInvite(entry.minted.token).catch(() => {});
  }
  function sweep() {
    for (const entry of [...incoming.values(), outgoing].filter(Boolean)) {
      if (!FINISHED.has(entry.state) && entry.expiresAt <= now()) finish(entry, 'expired');
    }
    for (const [id, entry] of incoming) if (FINISHED.has(entry.state) && now() - entry.finishedAt > KEEP_FINISHED_MS) incoming.delete(id);
    if (outgoing && FINISHED.has(outgoing.state) && now() - outgoing.finishedAt > KEEP_FINISHED_MS) outgoing = null;
  }
  const showsCode = (entry) => ['verify', 'joining'].includes(entry.state);
  const publicView = (entry, direction) => ({ requestId: entry.requestId, direction, deviceId: entry.peer.deviceId, name: entry.peer.name, os: entry.peer.os, osLabel: entry.peer.osLabel,
    state: entry.state, confirmed: entry.confirmed, peerConfirmed: entry.peerConfirmed, ...(showsCode(entry) && { code: entry.code }),
    ...(entry.error && { error: entry.error }), ...(entry.reason && { reason: entry.reason }), ...(entry.dismissed && { dismissed: true }) });
  function view() {
    sweep();
    return { incoming: [...incoming.values()].filter((e) => !e.dismissed).map((e) => publicView(e, 'incoming')),
      outgoing: outgoing && !outgoing.dismissed ? publicView(outgoing, 'outgoing') : null };
  }

  // ---- On A: requests from other computers -------------------------------------------------------------------------

  function receive(envelope) {
    sweep();
    const message = open(envelope, (m) => edKey(m.publicKey));
    if (message.type !== 'request') fail(400, 'Unknown message.');
    const name = cleanName(message.name) || fail(400, 'Give a name.');
    const device = cleanDevice({ os: message.os, osLabel: message.osLabel });
    if (!HEX32.test(message.commit || '') || !Number.isInteger(message.members) || message.members < 0) fail(400, 'Invalid connection request.');
    if (inNetwork(message.from)) fail(409, 'These computers are already connected.', 'already-connected');
    const pending = [...incoming.values()].filter((e) => !FINISHED.has(e.state));
    const earlier = pending.find((e) => e.peer.deviceId === message.from);
    // A second request from the same computer replaces the first; one from another key claiming that id waits its turn.
    if (earlier && earlier.peer.publicKey !== edKey(message.publicKey)) fail(409, 'This computer already has a connection request from a computer with that name.', 'busy');
    if (earlier) finish(earlier, 'cancelled');
    else if (pending.length >= maxPending) fail(429, 'This computer has too many connection requests. Try again in a few minutes.', 'too-many-requests');
    const entry = { requestId: random(16), state: 'asked', nonce: random(32), commit: message.commit, confirmed: false, peerConfirmed: false, expiresAt: now() + ttlMs,
      peer: { deviceId: message.from, name, os: device?.os ?? null, osLabel: device?.osLabel ?? null, publicKey: edKey(message.publicKey), members: message.members } };
    incoming.set(entry.requestId, entry);
    return seal({ type: 'reply', to: entry.peer.deviceId, requestId: entry.requestId, publicKey: room.publicKey(), nonce: entry.nonce });
  }
  const statusFor = (entry) => seal({ type: 'status', to: entry.peer.deviceId, requestId: entry.requestId, state: entry.state, confirmed: entry.confirmed,
    ...(entry.direction && { direction: entry.direction }), ...(entry.state === 'joining' && entry.direction === 'b-joins-a' && entry.minted && { invitation: entry.minted }),
    ...(entry.error && { error: entry.error }), ...(entry.reason && { reason: entry.reason }) });

  function update(envelope) {
    sweep();
    let entry = null, message;
    const keyOf = (m) => { const found = REQUEST_ID.test(m.requestId || '') ? incoming.get(m.requestId) : null; if (found?.peer.deviceId === m.from) entry = found; return entry?.peer.publicKey; };
    try { message = open(envelope, keyOf); } catch (err) { if (!entry && err.message === 'Invalid device signature.') fail(404, 'That request is no longer open.', 'not-found'); throw err; }
    if (message.type === 'reveal') {
      if (entry.code) return statusFor(entry);
      if (!HEX32.test(message.nonce || '') || sha256(message.nonce) !== entry.commit) fail(400, 'The code check failed. Start again.');
      entry.peerNonce = message.nonce;
      entry.code = sasCode({ publicKey: room.publicKey(), nonce: entry.nonce }, { publicKey: entry.peer.publicKey, nonce: entry.peerNonce });
    } else if (message.type === 'confirm') {
      if (entry.state !== 'verify') fail(409, 'This request is not waiting for the code check.', 'not-verifying');
      if (!Number.isInteger(message.members) || message.members < 0) fail(400, 'Invalid connection request.');
      entry.peerConfirmed = true; entry.peer.members = message.members;
      start(entry);
    } else if (message.type === 'invitation') {
      if (entry.state === 'joining' && entry.direction === 'a-joins-b' && !entry.joinStarted) {
        const hosts = Array.isArray(message.hosts) && message.hosts.length <= 10 && message.hosts.every((h) => typeof h === 'string' && h.length < 300) ? message.hosts : null;
        if (!isLinkToken(message.token) || !hosts) fail(400, 'Invalid invitation.');
        joinOther(entry, { token: message.token, hosts });
      }
    } else if (message.type === 'cancel') {
      if (entry.state !== 'done') finish(entry, entry.state === 'joining' && message.reason ? 'failed' : 'cancelled', { error: typeof message.error === 'string' ? message.error.slice(0, 300) : undefined });
    } else if (message.type !== 'status') fail(400, 'Unknown message.');
    return statusFor(entry);
  }

  // Both owners confirmed. The computer with no other connections joins the one that has; with none on either side,
  // the requester joins. With connections on both sides nothing happens: the requester was asked to leave first.
  async function start(entry) {
    if (!entry.confirmed || !entry.peerConfirmed || entry.state !== 'verify') return;
    const mine = otherComputers(), theirs = entry.peer.members;
    if (mine > 0 && theirs > 0) return finish(entry, 'failed', { reason: 'existing-connections', error: `Both computers are already connected to other computers. ${entry.peer.name} needs to leave its network first.` });
    Object.assign(entry, { state: 'joining', expiresAt: now() + ttlMs, direction: theirs > 0 && mine === 0 ? 'a-joins-b' : 'b-joins-a' });
    if (entry.direction === 'a-joins-b') return;
    try {
      if (!room.view().room) await room.create({});
      const { token, hosts } = await room.inviteLink({ boundKey: entry.peer.publicKey });
      if (entry.state === 'joining') entry.minted = { token, hosts };
      else room.cancelInvite(token).catch(() => {});
    } catch (err) { finish(entry, 'failed', { error: err.message, reason: err.code }); }
  }
  function joinOther(entry, { token, hosts }) {
    entry.joinStarted = true;
    connections.join({ code: token, host: hosts }).then(() => finish(entry, 'done'), (err) => finish(entry, 'failed', { error: err.message, reason: err.code }));
  }
  // The other computer joined this computer's network (here, or through the host this computer belongs to).
  room.onChange(() => {
    for (const entry of [...incoming.values(), outgoing].filter(Boolean)) {
      const joinsHere = entry === outgoing ? 'a-joins-b' : 'b-joins-a';
      if (entry.state === 'joining' && entry.direction === joinsHere && inNetwork(entry.peer.deviceId)) finish(entry, 'done');
    }
  });

  // ---- On B: the request this computer sends ------------------------------------------------------------------------

  async function connect(deviceId) {
    sweep();
    const target = nearby.find(deviceId) || fail(404, 'That computer is no longer nearby. Search again.', 'not-found');
    if (inNetwork(deviceId)) fail(409, 'These computers are already connected.', 'already-connected');
    if (outgoing && !FINISHED.has(outgoing.state)) fail(409, 'A connection request is already in progress.', 'busy');
    const mine = otherComputers();
    if (mine > 0 && target.members > 0) {
      throw Object.assign(new Error(`${plural(mine, 'computer')} ${mine === 1 ? 'is' : 'are'} currently connected to your network. Joining another network will require leaving your existing one.`),
        { status: 409, code: 'existing-connections', count: mine });
    }
    const nonce = random(32), self = profile.current();
    const r = await post(target.addresses, 'request', seal({ type: 'request', to: deviceId, name: self.name, os: self.device?.os, osLabel: self.device?.osLabel,
      publicKey: room.publicKey(), commit: sha256(nonce), members: mine }));
    if (r.status === 0) fail(502, `Could not reach ${target.name}. It may have left the network.`, 'unreachable');
    if (r.status !== 200) fail(r.status, r.body.error || `${target.name} refused the request.`, r.body.code);
    const reply = open(r.body, (m) => edKey(m.publicKey));
    if (reply.type !== 'reply' || reply.from !== deviceId || !REQUEST_ID.test(reply.requestId || '') || !HEX32.test(reply.nonce || '')) fail(502, `${target.name} gave an answer this computer cannot read. Update Pocket Dev on both computers.`);
    const entry = { requestId: reply.requestId, state: 'waiting', nonce, confirmed: false, peerConfirmed: false, expiresAt: now() + ttlMs,
      peer: { deviceId, name: target.name, os: target.os, osLabel: target.osLabel, publicKey: edKey(reply.publicKey), addresses: [r.address] } };
    entry.code = sasCode({ publicKey: room.publicKey(), nonce }, { publicKey: entry.peer.publicKey, nonce: reply.nonce });
    outgoing = entry;
    await tell(entry, 'reveal', { nonce });
    poll(entry);
    return view();
  }
  // Sends one signed message to A and applies its signed answer.
  async function tell(entry, type, extra = {}) {
    const r = await post(entry.peer.addresses, 'update', seal({ type, to: entry.peer.deviceId, requestId: entry.requestId, ...extra }));
    if (r.status === 404) { finish(entry, 'expired'); return; }
    if (r.status !== 200) { if (r.status && r.status !== 429) fail(r.status, r.body.error || 'The other computer refused.', r.body.code); return; }
    const status = open(r.body, (m) => m.from === entry.peer.deviceId && m.requestId === entry.requestId ? entry.peer.publicKey : null);
    if (status.type === 'status') await advance(entry, status);
  }
  async function advance(entry, status) {
    if (FINISHED.has(entry.state) || outgoing !== entry) return;
    entry.peerConfirmed = status.confirmed === true;
    if (FINISHED.has(status.state)) return finish(entry, status.state === 'done' ? 'done' : status.state, { error: status.error, reason: status.reason });
    if (status.state === 'verify' && entry.state === 'waiting') entry.state = 'verify';
    if (status.state !== 'joining') return;
    entry.state = 'joining'; entry.direction = status.direction;
    if (status.direction === 'b-joins-a' && status.invitation && !entry.joinStarted) {
      entry.joinStarted = true;
      try {
        if (!isLinkToken(status.invitation.token) || !Array.isArray(status.invitation.hosts)) fail(502, 'The other computer sent an invitation this computer cannot read.');
        await connections.join({ code: status.invitation.token, host: status.invitation.hosts });
        finish(entry, 'done');
      } catch (err) {
        finish(entry, 'failed', { error: err.message, reason: err.code });
        post(entry.peer.addresses, 'update', seal({ type: 'cancel', to: entry.peer.deviceId, requestId: entry.requestId, reason: 'join-failed', error: err.message })).catch(() => {});
      }
    } else if (status.direction === 'a-joins-b' && !entry.minting) {
      entry.minting = true;
      try {
        const { token, hosts } = await room.inviteLink({ boundKey: entry.peer.publicKey });
        entry.minted = { token, hosts };
        if (FINISHED.has(entry.state)) return room.cancelInvite(token).catch(() => {});
      } catch (err) { entry.minting = false; throw err; }
      await tell(entry, 'invitation', entry.minted);
    }
  }
  function poll(entry) {
    const step = async () => {
      if (outgoing !== entry || FINISHED.has(entry.state)) return;
      if (entry.expiresAt <= now()) return finish(entry, 'expired');
      try { await tell(entry, 'status'); } catch (err) { if (err.status === 403 || err.status === 400) finish(entry, 'failed', { error: err.message }); }
      const timer = setTimeout(step, pollMs); timer.unref?.();
    };
    const timer = setTimeout(step, pollMs); timer.unref?.();
  }

  // ---- The owner's choices, on either side ---------------------------------------------------------------------------

  async function act(requestId, action) {
    sweep();
    if (outgoing?.requestId === requestId) {
      const entry = outgoing;
      if (action === 'dismiss') { if (FINISHED.has(entry.state)) entry.dismissed = true; return view(); }
      if (action === 'confirm') {
        if (entry.state !== 'verify') fail(409, 'This request is not waiting for the code check.', 'not-verifying');
        entry.confirmed = true;
        try { await tell(entry, 'confirm', { members: otherComputers() }); } catch (err) { entry.confirmed = false; throw err; }
        return view();
      }
      if (action === 'cancel') {
        if (!FINISHED.has(entry.state)) {
          finish(entry, 'cancelled');
          await post(entry.peer.addresses, 'update', seal({ type: 'cancel', to: entry.peer.deviceId, requestId: entry.requestId })).catch(() => {});
        }
        return view();
      }
      fail(400, 'Unknown action.');
    }
    const entry = incoming.get(requestId) || fail(404, 'That request is no longer open.', 'not-found');
    if (action === 'dismiss') { if (FINISHED.has(entry.state)) entry.dismissed = true; return view(); }
    if (FINISHED.has(entry.state)) fail(409, entry.state === 'expired' ? 'That request expired.' : 'That request is closed.', entry.state);
    if (action === 'accept') {
      if (entry.state !== 'asked') return view();
      if (!entry.code) fail(409, 'The other computer has not finished its request yet. Try again in a moment.', 'not-ready');
      Object.assign(entry, { state: 'verify', expiresAt: now() + ttlMs });
    } else if (action === 'confirm') {
      if (entry.state !== 'verify') fail(409, 'This request is not waiting for the code check.', 'not-verifying');
      entry.confirmed = true;
      await start(entry);
    } else if (action === 'decline') finish(entry, 'declined');
    else if (action === 'cancel') finish(entry, 'cancelled');
    else fail(400, 'Unknown action.');
    return view();
  }

  async function devices() {
    const list = await nearby.list();
    return list.map(({ deviceId, name, os, osLabel, members, lastSeen }) => ({ deviceId, name, os, osLabel, members, lastSeen, connected: inNetwork(deviceId) }));
  }

  async function handleApi(req, res, url, { readJson, sendJson, owner, guard }) {
    const [, , , first, second, third] = url.pathname.split('/');
    const peer = req.method === 'POST' && (first === 'request' || first === 'update') && !second;
    if (peer) {
      const locked = guard?.refuse(req);
      if (locked) return sendJson(res, locked.status, { error: locked.error });
      try {
        const body = await readJson(req);
        return sendJson(res, 200, first === 'request' ? receive(body) : update(body));
      } catch (err) {
        if (err.status === 403) guard?.fail(req);
        return sendJson(res, err.status || 400, { error: err.message, ...(typeof err.code === 'string' && err.status && { code: err.code }) });
      }
    }
    if (!owner) return sendJson(res, 403, { error: 'Nearby computers are managed on this computer.' });
    try {
      if (req.method === 'GET' && !first) return sendJson(res, 200, { available: nearby.available(), discoverable: discoverable(), devices: await devices(), requests: view() });
      if (req.method === 'PUT' && first === 'discoverable' && !second) {
        const { on } = await readJson(req);
        if (typeof on !== 'boolean') fail(400, 'Choose whether this computer is discoverable.');
        setDiscoverable(on);
        return sendJson(res, 200, { discoverable: discoverable() });
      }
      if (req.method === 'POST' && first === 'requests' && REQUEST_ID.test(second || '') && third) return sendJson(res, 200, await act(second, third));
      if (req.method === 'POST' && ID.test(first || '') && second === 'connect' && !third) return sendJson(res, 200, await connect(first));
      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message, ...(typeof err.code === 'string' && err.status && { code: err.code }), ...(err.count !== undefined && { count: err.count }) });
    }
  }

  return { handleApi, view, connect, act, receive, update };
}
