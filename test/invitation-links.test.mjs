import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import { startServer, pause, until, HOSTNAME, TOKEN } from './helpers/server.mjs';
import { restart } from './helpers/room-pair.mjs';
import { parseInvite, encodeInvitation } from '../public/room-invite.js';

const env = { POCKET_DEV_ROOM_PING_MS: '200' };
async function device(t, options = {}) {
  const s = await startServer(t, { ...options, env: { ...env, ...options.env } });
  s.id = (await s.local('GET', '/api/connections')).data.deviceId;
  s.invite = (route = 'wifi') => s.local('POST', '/api/connections/invite', { route });
  s.join = (invitation) => s.local('POST', '/api/connections/join', { invitation });
  s.summary = async () => (await s.local('GET', '/api/connections')).data;
  return s;
}
const saved = (s) => ({
  room: JSON.parse(fs.readFileSync(path.join(s.stateDir, 'room.json'), 'utf8')).room,
  grants: JSON.parse(fs.readFileSync(path.join(s.stateDir, 'connections.json'), 'utf8')).grants,
});
// What a join could change: who is in the network, who hosts it, and the grants. Pings move lastSeen all the time.
const connectionsOf = (s) => { const { room, grants } = saved(s); return { id: room?.id, hostId: room?.hostId, members: room?.members.map((m) => m.deviceId).sort(), grants }; };
const memberIds = async (s) => (await s.summary()).computers.map((c) => c.deviceId).sort();

test('opening the link or the /join page never consumes the invitation; it joins once, and a replay is refused', async (t) => {
  const a = await device(t), b = await device(t), c = await device(t);
  const invite = await a.invite();
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  assert.equal(invite.data.route, 'wifi');
  assert.match(invite.data.svg, /<svg/);
  const url = new URL(invite.data.link);
  assert.equal(url.origin, a.base, 'a Wi-Fi link opens on this computer’s Wi-Fi address');
  assert.equal(url.pathname, '/join');
  const payload = parseInvite(invite.data.link);
  assert.equal(payload.host, a.base, 'the host address is in the payload');
  assert.equal(payload.name, 'Test user');
  assert.equal(payload.expiresAt, invite.data.expiresAt);
  assert.ok(invite.data.expiresAt - Date.now() > 9 * 60_000 && invite.data.expiresAt - Date.now() <= 10 * 60_000, '10 minutes');

  for (const response of [await a.request('GET', '/join', { csrf: false }), await fetch(invite.data.link, { redirect: 'manual' })]) {
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.equal(response.headers.get('set-cookie'), null, 'the /join page sets no cookie');
  }
  for (const file of ['/join.js', '/join.css', '/room-invite.js']) assert.equal((await a.request('GET', file, { csrf: false })).status, 200, `${file} is public`);
  assert.equal((await a.request('GET', '/connected-computers.js', { csrf: false })).status, 401, 'nothing else became public');

  const joined = await b.join(invite.data.link);
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.equal(joined.data.callback.ok, true);
  assert.deepEqual(await memberIds(a), [a.id, b.id].sort());
  const replay = await c.join(invite.data.link);
  assert.equal(replay.status, 403);
  assert.equal(replay.data.code, 'used-code');
  assert.equal(saved(c).room, null);
});

test('an expired invitation is refused as expired, and a cancelled one as not valid', async (t) => {
  const a = await device(t, { env: { POCKET_DEV_INVITE_MS: '400' } }), b = await device(t);
  const late = (await a.invite()).data;
  await pause(600);
  const expired = await b.join(late.link);
  assert.equal(expired.status, 403);
  assert.equal(expired.data.code, 'expired-code');
  const cancelled = (await a.invite()).data;
  assert.equal((await a.local('POST', '/api/connections/invite/cancel', { invitation: cancelled.link })).status, 200);
  const refused = await b.join(cancelled.link);
  assert.equal(refused.status, 403);
  assert.equal(refused.data.code, 'wrong-code');
  assert.equal(saved(b).room, null, 'refused joins leave the joiner alone');
});

test('a member invites through its host: the third computer joins the host’s network, and the member can cancel', async (t) => {
  const a = await device(t), b = await device(t), c = await device(t), d = await device(t);
  assert.equal((await b.join((await a.invite()).data.link)).status, 200);
  const invite = await b.invite();
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  assert.equal(new URL(invite.data.link).origin, b.base, 'the link opens on the member that shared it');
  assert.equal(parseInvite(invite.data.link).host, a.base, 'but it carries the host’s address, where accept runs');
  const joined = await c.join(invite.data.link);
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.equal((await c.summary()).room.hostId, a.id);
  await until(async () => (await memberIds(b)).length === 3);
  assert.deepEqual(await memberIds(a), [a.id, b.id, c.id].sort());

  const second = (await b.invite()).data;
  assert.equal((await b.local('POST', '/api/connections/invite/cancel', { invitation: second.link })).status, 200);
  const refused = await d.join(second.link);
  assert.equal(refused.status, 403);
  assert.equal(refused.data.code, 'wrong-code', 'cancelled on the host');
});

test('invitations survive a host restart', async (t) => {
  let a = await device(t);
  const b = await device(t);
  const invite = (await a.invite()).data;
  a = await restart(t, a, env);
  const joined = await b.local('POST', '/api/connections/join', { invitation: invite.link });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  const stored = JSON.parse(fs.readFileSync(path.join(a.stateDir, 'room.json'), 'utf8')).invitations;
  assert.equal(JSON.stringify(stored).includes(parseInvite(invite.link).code), false, 'only a hash is stored');
  assert.ok(Object.values(stored).some((entry) => entry.usedAt), 'remembered as used');
  // Both servers' cleanups remove the same folder; the restarted one must not be writing to it by then.
  a.proc.kill('SIGTERM'); await once(a.proc, 'exit');
});

test('a failed join changes no connections or grants, and does not spend the invitation', async (t) => {
  const a = await device(t), b = await device(t), c = await device(t), d = await device(t);
  assert.equal((await b.join((await a.invite()).data.link)).status, 200);
  await until(async () => (await b.summary()).computers.length === 2);
  const hostBefore = connectionsOf(a), memberBefore = connectionsOf(b);
  const real = (await a.invite()).data, { hosts, name, os, expiresAt } = parseInvite(real.link);

  const forged = `${a.base}/join#i=${encodeInvitation({ token: 'x'.repeat(43), hosts, name, os, expiresAt })}`;
  const wrong = await c.join(forged);
  assert.equal(wrong.status, 403);
  assert.equal(wrong.data.code, 'wrong-code');
  const offline = await c.join(`${a.base}/join#i=${encodeInvitation({ token: parseInvite(real.link).code, hosts: ['http://127.0.0.1:9'], name, os, expiresAt })}`);
  assert.equal(offline.status, 502);
  assert.equal(offline.data.code, 'unreachable');
  const busy = await b.join((await d.invite()).data.link);
  assert.equal(busy.status, 409);
  assert.equal(busy.data.code, 'existing-connections');
  assert.deepEqual(connectionsOf(a), hostBefore, 'the host keeps its network and grants');
  assert.deepEqual(connectionsOf(b), memberBefore, 'the member keeps its network and grants');
  assert.equal(saved(c).room, null);
  assert.equal((await c.join(real.link)).status, 200, 'the real invitation still works after the failures');
});

test('an older computer’s "address CODE" line still joins', async (t) => {
  const a = await device(t), b = await device(t);
  const login = await a.login();
  assert.equal((await a.local('POST', '/api/connections/create', {})).status, 200);
  const line = (await a.request('POST', '/api/room/invite', { cookie: login.cookie })).data.invite;
  assert.match(line, /^127\.0\.0\.1:\d+ {2}[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const joined = await b.join(line);
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.equal((await b.summary()).room.hostId, a.id);
  const garbage = await b.join('hello there');
  assert.equal(garbage.status, 400);
  assert.equal(garbage.data.code, 'not-invitation');
});

test('routes say what is available, and an unavailable route is refused with a reason', async (t) => {
  const a = await device(t);
  const { routes } = await a.summary();
  assert.deepEqual(routes.wifi, { ok: true, address: a.base });
  assert.equal(routes.quick.ok, false);
  assert.equal(routes.domain.configured, false);
  assert.equal((await a.invite('quick')).data.code, 'quick-off');
  assert.equal((await a.invite('domain')).data.code, 'domain-unset');
  assert.equal((await a.invite('carrier-pigeon')).status, 400);
  assert.equal(saved(a).room, null, 'a refused route creates no network');
  const phone = await a.login();
  const widen = await a.request('PUT', '/api/network', { cookie: phone.cookie, body: { internet: { kind: 'quick' } } });
  assert.notEqual(widen.status, 200, 'a phone can never turn internet access on');
});

test('a Quick Link invite opens on the Quick Link and puts the internet address first', { timeout: 60000 }, async (t) => {
  const a = await device(t, { network: { wifi: true, internet: { kind: 'quick' } } });
  assert.equal((await a.local('PUT', '/api/remote', { on: true })).status, 200);
  await a.tunnelStatus('connected');
  const { routes } = await a.summary();
  assert.equal(routes.quick.ok, true);
  const invite = await a.invite('quick');
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  assert.match(invite.data.link, /^https:\/\/quick-fixture-\d+\.trycloudflare\.com\/join#i=/);
  assert.match(parseInvite(invite.data.link).host, /^https:\/\/quick-fixture-/);
  const wifi = await a.invite('wifi');
  assert.equal(parseInvite(wifi.data.link).host, a.base, 'a Wi-Fi invite puts the Wi-Fi address first');
});

test('a custom domain that is set up but not connected is refused as offline', async (t) => {
  const a = await device(t, { network: { wifi: true, internet: { kind: 'domain', hostname: HOSTNAME } }, token: `${TOKEN}bad` });
  await a.tunnelStatus('error').catch(() => {});
  const { routes } = await a.summary();
  assert.deepEqual([routes.domain.configured, routes.domain.ok, routes.domain.hostname], [true, false, HOSTNAME]);
  const refused = await a.invite('domain');
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, 'domain-offline');
});
