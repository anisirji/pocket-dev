import dgram from 'node:dgram';
import { EventEmitter, once } from 'node:events';
import packet from 'dns-packet';

// An in-memory multicast group for nearby discovery in one process. Packets are encoded and decoded the way the wire
// does it, and every member hears every packet (its own too, as with multicast loopback).
export function createBus() {
  const members = new Set();
  const deliver = (from, value) => {
    const wire = packet.decode(packet.encode(value));
    for (const m of members) if (!m.muted) queueMicrotask(() => m.emit(wire.type, wire, { address: from.address, port: 5353 }));
  };
  return (address = '127.0.0.1') => {
    const m = new EventEmitter();
    m.address = address;
    m.query = (q, cb) => { deliver(m, { ...q, type: 'query' }); cb?.(); };
    m.respond = (r, cb) => { deliver(m, { ...r, type: 'response', flags: packet.AUTHORITATIVE_ANSWER }); cb?.(); };
    m.destroy = () => { members.delete(m); };
    members.add(m);
    setImmediate(() => m.emit('ready'));
    return m;
  };
}

// Stands in for the multicast group between server processes: each server sends to this socket (POCKET_DEV_NEARBY_RELAY),
// and every packet goes out to every server heard from so far.
export async function startRelay(t) {
  const socket = dgram.createSocket('udp4');
  const peers = new Map();
  socket.on('message', (msg, rinfo) => {
    peers.set(`${rinfo.address}:${rinfo.port}`, rinfo);
    for (const peer of peers.values()) socket.send(msg, peer.port, peer.address);
  });
  socket.bind(0, '127.0.0.1');
  await once(socket, 'listening');
  t?.after?.(() => socket.close());
  return { address: `127.0.0.1:${socket.address().port}`, close: () => socket.close() };
}
