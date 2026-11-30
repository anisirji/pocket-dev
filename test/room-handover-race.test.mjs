import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRoom } from '../src/rooms/room.js';

// Three in-process computers. A ping can be held so its answer, computed now, arrives later.
function network(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-handover-race-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const devices = new Map();
  let hold = null;
  const transport = async (url, options) => {
    const target = devices.get(new URL(url).origin);
    let result;
    await target.handleApi({ method: options.method, headers: options.headers }, {}, new URL(url), {
      readJson: async () => JSON.parse(options.body), sendJson: (_res, status, body) => { result = { status, body }; }, loggedIn: true,
    });
    if (hold && new URL(url).pathname === '/api/room/ping' && JSON.parse(options.body).from === hold.from) await hold.gate;
    return { status: result.status, json: async () => result.body };
  };
  const make = (name) => {
    const address = `http://${name}`;
    const room = createRoom({ stateDir: path.join(root, name), urls: () => ({ lan: address }), every: () => () => {}, fetchImpl: transport });
    room.address = address;
    devices.set(address, room);
    return room;
  };
  return { make, holdPingsFrom: (from) => { let release; hold = { from, gate: new Promise((r) => { release = r; }) }; return () => { release(); hold = null; }; } };
}

test('a ping answer that arrives after a handover does not give the room back to the old host', async (t) => {
  const net = network(t);
  const a = net.make('old-host'), b = net.make('new-host'), c = net.make('member');
  await a.create({ addresses: [a.address] });
  for (const joiner of [b, c]) await joiner.join({ code: a.invite({}).code, host: a.address, addresses: [joiner.address] });

  const release = net.holdPingsFrom(b.deviceId());
  const stalePing = b.tick();
  await a.handover({ deviceId: b.deviceId() });
  await a.leave();
  release();
  await stalePing;

  const room = b.view().room;
  assert.equal(room.hostId, b.deviceId(), 'the new host keeps the room');
  assert.deepEqual(room.members.map((m) => m.deviceId).sort(), [b.deviceId(), c.deviceId()].sort(), 'the old host left');
});
