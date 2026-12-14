import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startServer, until } from './helpers/server.mjs';
import { fileURLToPath } from 'node:url';

const fake = fileURLToPath(new URL('./helpers/fake-claude.mjs', import.meta.url));
async function device(t) {
  const s = await startServer(t, { env: { POCKET_DEV_CLAUDE: fake, POCKET_DEV_ROOM_PING_MS: '200' } });
  const { cookie } = await s.login();
  s.call = (method, url, body) => s.request(method, url, { cookie, body });
  s.id = (await s.call('GET', '/api/room')).data.deviceId;
  return s;
}
async function join(host, peer) {
  const invitation = await host.call('POST', '/api/connections/invite', {});
  assert.equal(invitation.status, 200);
  const joined = await peer.call('POST', '/api/connections/join', { invitation: invitation.data.link, addresses: [peer.base] });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
}

test('a member sharing AI includes two later computers in their normal chat options without toggling again', async (t) => {
  const host = await device(t), source = await device(t);
  await join(host, source);
  assert.equal((await source.call('PATCH', '/api/connections/providers/claude', { enabled: true, allComputers: true })).status, 200);
  for (let i = 0; i < 2; i++) {
    const consumer = await device(t);
    await join(host, consumer);
    await until(async () => (await consumer.call('GET', '/api/chat/options')).data.tools?.[`claude@${source.id}`]);
    const options = (await consumer.call('GET', '/api/chat/options')).data;
    assert.equal(options.tools[`claude@${source.id}`].installed, true);
    assert.equal((await consumer.call('GET', `/m/${source.id}/api/files/places`)).status, 403);
    assert.equal((await consumer.call('GET', `/m/${source.id}/api/chat`)).status, 403);
    const grant = (await source.call('GET', '/api/connections')).data.computers.find((peer) => peer.deviceId === consumer.id);
    assert.deepEqual(grant.sharing, ['claude']);
    assert.equal(grant.computerAccess, false);
    if (i === 1) {
      await source.call('PATCH', '/api/connections/providers/claude', { enabled: false, allComputers: true });
      await until(async () => !(await consumer.call('GET', '/api/chat/options')).data.tools?.[`claude@${source.id}`]);
    }
  }
  const later = await device(t); await join(host, later);
  await until(async () => (await source.call('GET', '/api/room')).data.room.members.length === 5);
  assert.equal((await later.call('GET', `/m/${source.id}/api/ai/providers`)).status, 200);
  assert.deepEqual((await later.call('GET', `/m/${source.id}/api/ai/providers`)).data.providers, []);
});
