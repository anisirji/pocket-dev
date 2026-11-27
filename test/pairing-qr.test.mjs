import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers/server.mjs';

const stored = (s) => JSON.parse(fs.readFileSync(path.join(s.stateDir, 'room.json'), 'utf8'));

for (const [showType, scanType] of [['personal', 'personal'], ['personal', 'external'], ['external', 'personal'], ['external', 'external']]) {
  test(`QR pairing from local Admin and phone Settings: ${showType}/${scanType}`, async (t) => {
    const a = await startServer(t), b = await startServer(t);
    const login = await b.login();
    const invite = await a.local('POST', '/api/connections/invite', { connectionType: showType });
    assert.equal(invite.status, 200);
    assert.match(invite.data.svg, /<svg/);
    assert.equal(new URL(invite.data.address).port, String(a.port), 'QR advertises public port, never local Admin');
    const own = await b.local('POST', '/api/connections/invite', { connectionType: scanType });
    assert.equal(own.status, 200);
    const before = stored(b);
    const wrong = await b.local('POST', '/api/connections/join', { code: 'WRNG-WRNG', host: a.base, connectionType: scanType });
    assert.equal(wrong.status, 403);
    assert.deepEqual(stored(b), before, 'a failed scan preserves existing state');
    const joined = await b.request('POST', '/api/connections/join', { cookie: login.cookie, body: { code: invite.data.code, host: a.base, connectionType: scanType } });
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
    assert.equal(joined.data.callback.ok, true);
    assert.equal(stored(b).deviceId, before.deviceId);
    assert.deepEqual(stored(b).identity, before.identity);
    const bothPersonal = showType === 'personal' && scanType === 'personal';
    for (const s of [a, b]) {
      const summary = await s.local('GET', '/api/connections');
      assert.equal(summary.status, 200);
      assert.equal(summary.data.computers.length, 2);
      assert.equal(summary.data.computers.find((c) => !c.self).computerAccess, bothPersonal);
    }
    const oldRoom = stored(b).room;
    const rejected = await b.local('POST', '/api/connections/join', { code: own.data.code, host: a.base, connectionType: scanType });
    assert.equal(rejected.status, 409);
    assert.match(rejected.data.error, /Existing connections have been kept/);
    assert.deepEqual(stored(b).room, oldRoom);
  });
}

test('local Admin pairing retains origin and CSRF protection', async (t) => {
  const a = await startServer(t);
  const noHeader = await a.request('POST', '/api/connections/invite', { adminRequest: true, csrf: false, body: {} });
  assert.equal(noHeader.status, 403);
  const foreign = await a.request('POST', '/api/connections/invite', { adminRequest: true, headers: { origin: 'https://untrusted.example' }, body: {} });
  assert.equal(foreign.status, 403);
  assert.equal(stored(a).room, null);
});

test('room state supports explicit create, safe leave and confirmed room ending', async (t) => {
  const a = await startServer(t), b = await startServer(t);
  assert.equal((await a.local('GET', '/api/connections')).data.room, null);
  assert.equal((await a.local('POST', '/api/connections/create', {})).status, 200);
  let state = (await a.local('GET', '/api/connections')).data;
  assert.equal(state.room.isHost, true); assert.equal(state.room.memberCount, 1);
  assert.equal((await a.local('POST', '/api/connections/leave', { roomId: 'previous-room' })).status, 409);
  assert.equal((await a.local('GET', '/api/connections')).data.room.id, state.room.id);
  assert.equal((await a.local('POST', '/api/connections/leave', {})).status, 200);
  assert.equal((await a.local('GET', '/api/connections')).data.room, null);
  const invite = (await a.local('POST', '/api/connections/invite', {})).data;
  const self = await a.local('POST', '/api/connections/join', { host: a.base, code: invite.code });
  assert.equal(self.status, 400); assert.match(self.data.error, /belongs to this computer/);
  assert.equal((await b.local('POST', '/api/connections/join', { host: a.base, code: invite.code })).status, 200);
  state = (await b.local('GET', '/api/connections')).data;
  assert.equal(state.room.isHost, false); assert.equal(state.room.memberCount, 2);
  assert.equal((await a.local('POST', '/api/connections/leave', { endRoom: true })).status, 400);
  assert.equal((await b.local('POST', '/api/connections/leave', { endRoom: true, confirmed: true })).status, 403);
  assert.equal((await a.local('GET', '/api/connections')).data.room.memberCount, 2);
  assert.equal((await a.local('POST', '/api/connections/leave', { endRoom: true, confirmed: true })).status, 200);
  for (const s of [a,b]) assert.equal((await s.local('GET', '/api/connections')).data.room, null);
});

test('a host can explicitly transfer its room before leaving', async (t) => {
  const a = await startServer(t), b = await startServer(t);
  const invite = (await a.local('POST', '/api/connections/invite', {})).data;
  assert.equal((await b.local('POST', '/api/connections/join', { host: a.base, code: invite.code })).status, 200);
  const bId = (await b.local('GET', '/api/connections')).data.deviceId;
  assert.equal((await a.local('POST', '/api/connections/leave', { handoverTo: bId, confirmed: true })).status, 200);
  assert.equal((await a.local('GET', '/api/connections')).data.room, null);
  const state = (await b.local('GET', '/api/connections')).data;
  assert.equal(state.room.isHost, true); assert.equal(state.room.memberCount, 1);
});
