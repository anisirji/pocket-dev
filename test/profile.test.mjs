import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, cleanDevice, osLabel, deviceInfo } from '../src/core/profile.js';
import { roomOf } from './helpers/room-pair.mjs';
import { until, startServer } from './helpers/server.mjs';

test('names are trimmed, collapsed and bounded', () => {
  assert.equal(cleanName('  Ani   Sirji '), 'Ani Sirji');
  assert.equal(cleanName('   '), null);
  assert.equal(cleanName('x'.repeat(41)), null);
  assert.equal(cleanName(7), null);
});

test('the operating system label tells Windows 11 from Windows 10 by build', () => {
  assert.equal(osLabel('win32', '10.0.22631'), 'Windows 11');
  assert.equal(osLabel('win32', '10.0.19045'), 'Windows 10');
  assert.equal(osLabel('darwin', '23.5.0'), 'macOS');
  assert.equal(osLabel('linux', '6.8.0'), 'Linux');
  assert.deepEqual(deviceInfo({ platform: 'win32', release: '10.0.22631', hostname: 'DESKTOP-1' }), { os: 'windows', osLabel: 'Windows 11', hostname: 'DESKTOP-1' });
});

test('device details from another computer keep only known, bounded fields', () => {
  assert.deepEqual(cleanDevice({ os: 'windows', osLabel: 'Windows 11', hostname: 'PC', admin: true }), { os: 'windows', osLabel: 'Windows 11', hostname: 'PC' });
  assert.deepEqual(cleanDevice({ os: 'amiga', hostname: 'pc' }), { os: undefined, osLabel: undefined, hostname: 'pc' });
  assert.equal(cleanDevice({ os: 'amiga' }), undefined);
  assert.equal(cleanDevice({ hostname: 'x'.repeat(101) }), undefined);
  assert.equal(cleanDevice('macos'), undefined);
});

const profile = (s, method = 'GET', body) => s.request(method, '/api/profile', { cookie: s.cookie, body });

test('a computer without a name asks for one until it is saved', async (t) => {
  const s = await startServer(t, { displayName: null });
  s.cookie = (await s.login()).cookie;
  const fresh = await profile(s);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.data.needsName, true);
  assert.equal(fresh.data.device.os, { darwin: 'macos', win32: 'windows' }[process.platform] || 'linux');
  assert.equal((await profile(s, 'PUT', { name: 'x'.repeat(41) })).status, 400);
  assert.equal((await profile(s, 'PUT', { name: 'Aniket' })).data.needsName, false);
  assert.equal((await profile(s)).data.name, 'Aniket');
});

test('a new name reaches every computer in the network', async (t) => {
  const [host, member, third] = await roomOf(t, ['admin', 'external', 'external'], { env: { POCKET_DEV_ROOM_PING_MS: '200' } });
  const fresh = await profile(member);

  const nameOn = async (viewer, id) => (await viewer.api('GET', '')).data.room.members.find((m) => m.deviceId === id);
  assert.equal((await nameOn(host, member.id)).device.osLabel, fresh.data.device.osLabel, 'device details arrive with the join');

  assert.equal((await profile(member, 'PUT', { name: '  Rahul ' })).data.name, 'Rahul');
  await until(async () => (await nameOn(host, member.id)).name === 'Rahul');
  await until(async () => (await nameOn(third, member.id)).name === 'Rahul');

  assert.equal((await profile(host, 'PUT', { name: 'Aniket' })).status, 200);
  await until(async () => (await nameOn(member, host.id)).name === 'Aniket');
  await until(async () => (await nameOn(third, host.id)).name === 'Aniket');

  assert.equal((await profile(member, 'PUT', { name: '' })).status, 400);
  assert.equal((await nameOn(host, member.id)).name, 'Rahul', 'a refused name changes nothing');
});

test('the Admin page reads and changes the same display name', async (t) => {
  const s = await startServer(t, { displayName: 'Ani' });
  s.cookie = (await s.login()).cookie;
  assert.equal((await s.local('GET', '/api/profile')).data.name, 'Ani');
  assert.equal((await s.local('PUT', '/api/profile', { name: '' })).status, 400);
  assert.equal((await s.local('PUT', '/api/profile', { name: ' Ani Sirji ' })).data.name, 'Ani Sirji');
  assert.equal((await profile(s)).data.name, 'Ani Sirji');
  assert.equal((await s.local('GET', '/api/connections')).data.computers[0].name, 'Ani Sirji', 'this computer is listed by the display name');
});
