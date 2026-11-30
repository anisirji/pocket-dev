import dgram from 'node:dgram';
import multicastDns from 'multicast-dns';
import { cleanName } from '../core/profile.js';

// Nearby discovery: DNS-SD over mDNS. Each computer advertises one `_pocketdev._tcp.local` instance named by its device
// id, with its display name, OS, port and how many other computers it is connected to. Nothing secret is broadcast, and
// being seen grants nothing: a connection still goes through a request, a matching code on both screens and a join.
export const SERVICE = '_pocketdev._tcp.local';
const TTL_S = 120;
const OS_IDS = new Set(['macos', 'windows', 'linux']);
const ID = /^[0-9a-f]{4,64}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// The multicast transport. Tests pass their own (an in-memory bus, or POCKET_DEV_NEARBY_RELAY for server processes).
export function defaultTransport(env = process.env) {
  const relay = /^([\d.]+):(\d+)$/.exec(env.POCKET_DEV_NEARBY_RELAY || '');
  // A test relay stands in for the multicast group: every packet goes to it, and it passes each one to every computer.
  if (relay) return multicastDns({ socket: dgram.createSocket('udp4'), multicast: false, bind: false, ip: relay[1], port: Number(relay[2]) });
  return env.POCKET_DEV_NEARBY === 'off' ? null : multicastDns();
}

const txtMap = (data) => Object.fromEntries((Array.isArray(data) ? data : [data]).map((item) => String(item)).map((s) => {
  const at = s.indexOf('=');
  return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s, ''];
}));
const label = (value) => typeof value === 'string' && value.trim() && value.length <= 40 ? value.trim() : null;

// `self()` returns { deviceId, name, os, osLabel, members, port, ips }; it is read whenever this computer answers.
export function createNearby({ transport = defaultTransport(), self, discoverable = () => true, now = Date.now, staleMs = 120_000, queryEveryMs = 3000, answerWaitMs = 600, log = () => {} }) {
  const seen = new Map();
  let lastQuery = -Infinity, pending = null, fingerprint = null, closed = false;
  const mdns = transport;
  const instanceOf = (id) => `${id}.${SERVICE}`;

  function records(ttl = TTL_S) {
    const me = self();
    const instance = instanceOf(me.deviceId), host = `pd-${me.deviceId}.local`;
    const txt = ['v=1', `id=${me.deviceId}`, `name=${me.name}`, `os=${me.os}`, `label=${me.osLabel}`, `members=${me.members}`];
    return [
      { name: SERVICE, type: 'PTR', ttl, data: instance },
      { name: instance, type: 'SRV', ttl, data: { port: me.port, target: host, priority: 0, weight: 0 } },
      { name: instance, type: 'TXT', ttl, data: txt },
      ...me.ips.filter((ip) => IPV4.test(ip)).map((ip) => ({ name: host, type: 'A', ttl, data: ip })),
    ];
  }
  const send = (answers) => { if (mdns && !closed) mdns.respond({ answers }, () => {}); };

  // Sends the advertisement when it changed since the last one (or always with `force`). Turning discovery off sends a
  // goodbye (TTL 0), so the others drop this computer at once instead of after two minutes.
  function announce({ force = false } = {}) {
    if (!mdns || closed) return;
    const on = discoverable();
    const next = on ? JSON.stringify(records()) : 'off';
    if (!force && next === fingerprint) return;
    if (!on && fingerprint && fingerprint !== 'off') send(records(0));
    fingerprint = next;
    if (on) send(records());
  }

  function onQuery(packet) {
    if (!discoverable()) return;
    const me = self();
    const asked = (packet.questions || []).some((q) => [SERVICE, instanceOf(me.deviceId), `pd-${me.deviceId}.local`].includes(q.name) && ['PTR', 'SRV', 'TXT', 'A', 'ANY'].includes(q.type));
    if (asked) send(records());
  }

  function onResponse(packet, rinfo = {}) {
    const all = [...(packet.answers || []), ...(packet.additionals || [])];
    const instances = new Set(all.filter((r) => r.name === SERVICE && r.type === 'PTR' && typeof r.data === 'string').map((r) => r.data));
    for (const r of all) if ((r.type === 'SRV' || r.type === 'TXT') && typeof r.name === 'string' && r.name.endsWith(`.${SERVICE}`)) instances.add(r.name);
    const myId = self().deviceId;
    for (const instance of instances) {
      const id = instance.slice(0, -(SERVICE.length + 1));
      if (!ID.test(id) || id === myId) continue;
      if (all.some((r) => (r.name === instance || (r.name === SERVICE && r.data === instance)) && r.ttl === 0)) { seen.delete(id); continue; }
      const srv = all.find((r) => r.name === instance && r.type === 'SRV')?.data;
      const txtRecord = all.find((r) => r.name === instance && r.type === 'TXT');
      if (!srv || !txtRecord || !Number.isInteger(srv.port) || srv.port < 1 || srv.port > 65535) continue;
      const txt = txtMap(txtRecord.data);
      const name = cleanName(txt.name);
      const members = Number(txt.members);
      if (txt.v !== '1' || txt.id !== id || !name) continue;
      const ips = [rinfo.address, ...all.filter((r) => r.type === 'A' && r.name === srv.target).map((r) => r.data)].filter((ip) => typeof ip === 'string' && IPV4.test(ip));
      seen.set(id, { deviceId: id, name, os: OS_IDS.has(txt.os) ? txt.os : null, osLabel: label(txt.label), members: Number.isInteger(members) && members >= 0 && members < 1000 ? members : 0,
        addresses: [...new Set(ips)].map((ip) => `http://${ip}:${srv.port}`), lastSeen: now() });
    }
  }

  if (mdns) {
    mdns.on('query', onQuery);
    mdns.on('response', onResponse);
    mdns.on('error', (err) => { log(`Nearby discovery is off: ${err.message}`); });
    mdns.on('warning', () => {});
    // multicast-dns holds packets until its socket is bound, so the first announcement can go out right away.
    setImmediate(() => announce({ force: true }));
  }

  function prune() { for (const [id, entry] of seen) if (now() - entry.lastSeen > staleMs) seen.delete(id); }

  // Asks the network again at most every few seconds and gives the answers a moment to arrive.
  async function browse() {
    if (!mdns || closed) return;
    if (pending) return pending;
    if (now() - lastQuery < queryEveryMs) return;
    lastQuery = now();
    mdns.query({ questions: [{ name: SERVICE, type: 'PTR' }] }, () => {});
    pending = new Promise((resolve) => setTimeout(resolve, answerWaitMs)).finally(() => { pending = null; });
    return pending;
  }

  async function list() {
    await browse();
    prune();
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  return {
    list, announce, available: () => Boolean(mdns),
    find: (id) => { prune(); return seen.get(id) || null; },
    close() {
      if (!mdns || closed) return;
      if (fingerprint && fingerprint !== 'off') send(records(0));
      closed = true;
      setTimeout(() => mdns.destroy(), 50).unref?.();
    },
  };
}
