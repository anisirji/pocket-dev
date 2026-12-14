import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { Chat } from './chat.js';
import { createClaudeEngine } from './claude.js';
import { createRemoteCodexEngine } from './remote-codex.js';
import { engineEnv } from './env.js';
import { remoteClaudeOptions } from './remote-claude.js';
import { createWorkspaceTools, WORKSPACE_TOOLS, blockedCard, noteBlocked } from './workspace-tools.js';
import { createSecureChannel } from '../network/secure-channel.js';
import { peerHeaders } from '../network/peer-client.js';
import { buildHandoff, wrapFirstMessage } from './handoff.js';

const PATH = '/ws/ai/provider';
const MAX = 100 * 1024 * 1024;
// A command may wait up to five minutes for its approval card and then run for twenty.
const TOOL_WAIT_MS = 30 * 60_000;
// Close codes the workspace turns into a card that says what changed: full access ended, or AI sharing was turned off.
const ENDED_PERSONAL = 4401, ENDED_SHARING = 4402;
const send = (ws, msg) => { if (ws.readyState === WebSocket.OPEN) ws.send(ws.pocketCipher ? ws.pocketCipher.seal(msg) : JSON.stringify(msg)); };
const error = (status, message, code) => Object.assign(new Error(message), { status, code });
const parse = (raw) => { try { const msg = JSON.parse(raw); return msg && typeof msg === 'object' && !Array.isArray(msg) ? msg : null; } catch { return null; } };
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : undefined;
const pick = (from, limits) => Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, text(from[key], max)]).filter(([, value]) => value !== undefined));

// What of a personal session's own tool runs, cards and questions crosses between the two computers. Both ends apply it:
// the workspace never trusts what the AI source sends. Images and every other field stay behind.
const STATUSES = ['running', 'ok', 'error', 'denied', 'stopped'];
export function toolEvent(ev) {
  if (!['tool-run', 'file-edit'].includes(ev?.type)) return null;
  return { type: ev.type, status: STATUSES.includes(ev.status) ? ev.status : 'running',
    ...pick(ev, { name: 200, summary: 2000, input: 64 * 1024, output: 256 * 1024, path: 4096, diff: 256 * 1024 }) };
}
export function askEvent(ev) {
  if (ev?.type === 'permission-request') {
    // "Always allow in this project" would write into the AI source's throwaway folder, so it is not offered.
    const options = (Array.isArray(ev.options) ? ev.options : []).filter((o) => typeof o?.id === 'string' && typeof o.label === 'string' && o.id !== 'allow-project')
      .slice(0, 6).map((o) => ({ id: o.id.slice(0, 40), label: o.label.slice(0, 200) }));
    if (!options.length) return null;
    return { type: ev.type, kind: ['command', 'file', 'tool', 'plan'].includes(ev.kind) ? ev.kind : 'tool', title: text(ev.title, 2000) || 'Use a tool', detail: text(ev.detail, 64 * 1024) ?? '',
      ...pick(ev, { diff: 256 * 1024, rule: 500 }), options };
  }
  if (ev?.type !== 'question' || !Array.isArray(ev.questions)) return null;
  const questions = ev.questions.filter((q) => typeof q?.id === 'string').slice(0, 8).map((q) => ({ id: q.id.slice(0, 100), header: text(q.header, 200) ?? '', question: text(q.question, 2000) ?? '',
    options: (Array.isArray(q.options) ? q.options : []).filter((o) => typeof o?.label === 'string').slice(0, 12).map((o) => ({ label: o.label.slice(0, 200), description: text(o.description, 500) ?? '' })),
    multiSelect: q.multiSelect === true, allowOther: q.allowOther !== false }));
  return questions.length ? { type: 'question', questions } : null;
}
// The workspace's answer to one of this computer's own cards, checked against the card it answers.
function answerOf(event, given) {
  if (!given || typeof given !== 'object' || given.cancelled === true) return { cancelled: true };
  if (event.type === 'permission-request') {
    if (given.decision === 'allow-project' || !event.options.some((o) => o.id === given.decision)) return { cancelled: true };
    const message = typeof given.message === 'string' ? given.message.trim().slice(0, 2000) : '';
    return { decision: given.decision, ...(message && { message }) };
  }
  const answers = {};
  for (const q of event.questions) {
    const list = given.answers?.[q.id];
    if (Array.isArray(list) && list.length && list.length <= (q.multiSelect ? 20 : 1) && list.every((a) => typeof a === 'string' && a.trim() && a.length <= 2000)) answers[q.id] = list.map((a) => a.trim());
  }
  return { answers };
}

// Provider endpoint: ephemeral sessions are not part of the owner's chat list or history directory.
// Each transport owns exactly one independent engine. No consumer supplies a native session ID or host path.
// A session is personal only while this computer's own connections say the workspace computer and this one are mutually
// "mine". That is read here when the session starts and again on every message, tool call and connection change; nothing
// the workspace sends can make a session personal. A personal session also has this computer's built-in tools.
export function createRemoteProviders({ room, connections, engineFactory = null, codexFactory = createRemoteCodexEngine }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX });
  const sessions = new Set();
  const lost = (session) => session.personal && !connections.trusted(session.origin);
  const end = (session, code, reason) => { try { session.ws.close(code, reason); } catch {} session.stop?.(); };
  const check = (session) => {
    if (!connections.allowed(session.origin, session.type)) end(session, ENDED_SHARING, 'AI sharing was revoked');
    else if (lost(session)) end(session, ENDED_PERSONAL, 'Full access ended');
  };
  const heartbeat = setInterval(() => {
    for (const session of sessions) {
      if (!session.alive) { session.ws.terminate(); continue; }
      check(session);
      if (!session.stopped) { session.alive = false; session.ws.ping(); }
    }
  }, 5000); heartbeat.unref();
  connections.onChange(() => { for (const session of sessions) check(session); });
  function handleUpgrade(req, socket, head, reject) {
    const origin = req.roomPeer?.origin;
    if (!origin) return reject(socket, 403, 'Forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => {
      const channel = createSecureChannel({ room, peerId: origin, consumer: false });
      try { const hello = channel.serverHello(req.headers['x-connection-channel-key']); ws.pocketCipher = channel; ws.send(JSON.stringify(hello)); }
      catch { ws.close(4403, 'Encrypted channel required'); return; }
      const session = { ws, origin, type: null, chat: null, engine: null, alive: true, pending: new Map(), stopped: false, personal: false };
      // The first message must select a specifically authorized provider.
      let initialized = false, busy = false, dir;
      const startup = setTimeout(() => ws.close(4408, 'Select a provider'), 10000);
      const stop = async () => {
        if (session.stopped) return; session.stopped = true;
        clearTimeout(startup); sessions.delete(session);
        for (const p of session.pending.values()) p.reject(new Error('The shared session ended.'));
        session.pending.clear();
        session.chat?.cancelRequests();
        if (session.chat) session.chat.closed = true;
        try { await session.engine?.stop(); } catch {}
        if (session.chat) { clearTimeout(session.chat.persistTimer); session.chat.closed = true; }
        // On Windows the AI program just stopped can hold its folder a moment longer (EPERM). Only the promise form of rm
        // retries that, and a folder that still cannot go must never take the server down from this close handler.
        if (dir) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
      };
      session.stop = stop;
      ws.on('pong', () => { session.alive = true; });
      ws.on('close', stop); ws.on('error', stop);
      ws.on('message', async (raw) => {
        let msg; try { msg = channel.open(raw); } catch { ws.close(4403, 'Invalid encrypted message'); return; }
        if (!msg || session.stopped) return;
        try {
          if (!initialized) {
            if (msg.t !== 'init' || !['claude', 'codex'].includes(msg.type)) throw error(403, 'This AI provider is not shared with this computer.');
            if (!connections.allowed(origin, msg.type)) throw error(403, 'This AI provider is not shared with this computer.', 'sharing');
            initialized = true; clearTimeout(startup); session.type = msg.type; sessions.add(session);
            const given = msg.settings && typeof msg.settings === 'object' && !Array.isArray(msg.settings) ? msg.settings : {};
            const mode = given.mode;
            if (msg.type === 'claude' && mode && !['default', 'plan', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'].includes(mode)) throw error(400, 'Invalid mode.');
            if (given.model && !/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/.test(given.model)) throw error(400, 'Invalid model.');
            if (given.effort !== undefined && !/^[a-z]{1,20}$/.test(given.effort)) throw error(400, 'Invalid effort.');
            if (msg.tools !== undefined && (!Array.isArray(msg.tools) || msg.tools.some((name) => typeof name !== 'string'))) throw error(400, 'Invalid tools.');
            // The workspace says which of its tools it allows. A workspace that does not say still checks every call itself.
            const offered = WORKSPACE_TOOLS.filter((t) => msg.tools === undefined || msg.tools.includes(t.name));
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-provider-'));
            const settings = Object.fromEntries(['model', 'mode', 'effort', 'approvalPolicy', 'sandbox'].filter((key) => typeof given[key] === 'string').map((key) => [key, given[key]]));
            const chat = new Chat({ id: crypto.randomBytes(6).toString('hex'), tool: msg.type, cwd: dir,
              settings: { model: 'default', mode: 'default', effort: 'default', approvalPolicy: 'untrusted', sandbox: 'workspace-write', ...settings } }, path.join(dir, 'session.json'));
            session.chat = chat;
            session.personal = connections.trusted(origin) === true;
            const me = connections.self?.() ?? { name: os.hostname() }, peer = room.members?.().find((m) => m.deviceId === origin);
            const personal = session.personal ? { mode: chat.settings.mode, here: { name: me.name, os: me.device?.osLabel || '' },
              workspace: { name: peer?.name || 'the workspace computer', os: peer?.device?.osLabel || '' } } : null;
            chat.schedulePersist = () => {};
            chat.persist = () => {}; // The source keeps no durable consumer transcript.
            const asked = new Set();
            chat.broadcast = (event) => {
              if (event.t === 'event') {
                const ev = event.event;
                if (['tool-run', 'file-edit', 'permission-request', 'question'].includes(ev.type)) {
                  // A restricted session's tools run on the workspace, which records them. Provider paths and images never escape.
                  if (!session.personal || lost(session)) return;
                  // The workspace records its own tools; only this computer's own tools are shown from here.
                  if (ev.type === 'tool-run' || ev.type === 'file-edit') { if (!String(ev.name ?? '').startsWith('mcp__workspace__')) send(ws, { t: 'event', event: { id: ev.id, ...toolEvent(ev) } }); }
                  else if (!ev.resolution && !asked.has(ev.requestId)) {
                    asked.add(ev.requestId);
                    const card = askEvent(ev);
                    if (card) send(ws, { t: 'ask', id: ev.requestId, event: card }); else queueMicrotask(() => chat.answer(ev.requestId, { cancelled: true }));
                  } else if (ev.resolution && asked.delete(ev.requestId)) send(ws, { t: 'asked', id: ev.requestId });
                  return;
                }
                send(ws, { t: 'event', event: ev });
              } else if (event.t === 'delta') send(ws, event);
            };
            chat.setSession = () => {}; // never resume or expose another person's native session
            chat.afterTurn = (status) => { busy = false; send(ws, { t: 'done', status }); };
            const execute = (name, args) => new Promise((resolve, reject) => {
              if (session.stopped || !connections.allowed(origin, session.type) || lost(session)) return reject(new Error('AI sharing was revoked.'));
              const id = crypto.randomBytes(12).toString('hex');
              const timer = setTimeout(() => { session.pending.delete(id); send(ws, { t: 'cancel-tool', id }); reject(new Error('The workspace operation timed out.')); }, TOOL_WAIT_MS);
              session.pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (err) => { clearTimeout(timer); reject(err); } });
              send(ws, { t: 'tool', id, name, args });
            });
            session.engine = msg.type === 'codex' ? codexFactory(chat, { execute, offered, personal })
              : (engineFactory || createClaudeEngine)(chat, { ...remoteClaudeOptions(execute, offered, personal), env: engineEnv() });
            chat.engine = session.engine;
            await session.engine.start();
            if (session.stopped) { await session.engine.stop(); return; }
            send(ws, { t: 'ready', personal: session.personal }); return;
          }
          if (!connections.allowed(origin, session.type)) return end(session, ENDED_SHARING, 'AI sharing was revoked');
          if (lost(session)) return end(session, ENDED_PERSONAL, 'Full access ended');
          if (msg.t === 'tool-result') {
            const pending = session.pending.get(msg.id); if (!pending) return;
            session.pending.delete(msg.id);
            if (msg.error) pending.reject(new Error(String(msg.error).slice(0, 4000)));
            else pending.resolve(String(msg.result).slice(0, 256 * 1024));
          } else if (msg.t === 'answer') {
            // Only a personal session asks the workspace about this computer's own tools.
            const event = session.personal && typeof msg.id === 'string' ? session.chat.pendingRequest(msg.id) : null;
            if (event) session.chat.answer(msg.id, answerOf(event, msg.resolution));
          } else if (msg.t === 'send') {
            if (busy || !session.engine) throw error(409, 'A reply is already running.');
            if (typeof msg.input?.text !== 'string' || msg.input.text.length > 4 * 1024 * 1024 || !Array.isArray(msg.input.images) || msg.input.images.length > 10
              || msg.input.images.some((i) => !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(i.mediaType) || typeof i.data !== 'string' || i.data.length > 7 * 1024 * 1024)) throw error(400, 'Invalid message.');
            busy = true; session.chat.startTurn(); await session.engine.send(msg.input);
          } else if (msg.t === 'interrupt') {
            if (session.chat.turn) session.chat.turn.interrupted = true;
            for (const p of session.pending.values()) p.reject(new Error('The workspace owner stopped the operation.'));
            session.pending.clear();
            session.chat.cancelRequests(); await session.engine.interrupt();
          } else if (msg.t === 'stop') ws.close(1000);
        } catch (err) { send(ws, { t: 'error', message: err.message }); ws.close(err.code === 'sharing' ? ENDED_SHARING : 4403, 'Session refused'); }
      });
    });
  }
  return { handleUpgrade, isPath: (pathname) => pathname === PATH, close: async () => { clearInterval(heartbeat); await Promise.all([...sessions].map((s) => { s.ws.terminate(); return s.stop(); })); } };
}

// `access` says, live, what the AI source computer may do here (see chat/index.js remoteAccess).
// A personal session (the source said so and this computer also counts the source as mine) shows the source's own tool
// runs and asks here about them; each one names the computer it runs on. It ends at once when this computer's trust ends.
export function createRemoteEngine(chat, { room, access }) {
  let ws, workspace, stopped = false, first = true, offered = null, restart = false, personal = false, trustedAtStart = null, ended = null, unwatch = null;
  const allowedTools = () => WORKSPACE_TOOLS.filter((t) => t.name !== 'run_command' || access.terminal()).map((t) => t.name);
  const tools = () => createWorkspaceTools(chat, { access });
  const eventIds = new Map();
  const toolRuns = new Map();
  const asks = new Map();
  const source = () => ({ name: access.provider, os: access.providerOs || '' });
  const shown = () => personal && access.trusted();
  const block = (reason) => noteBlocked(chat, blockedCard(reason, { here: access.here.name, provider: access.provider, ai: access.ai }));
  const mapped = (id) => { if (!eventIds.has(id)) eventIds.set(id, crypto.randomBytes(8).toString('hex')); return eventIds.get(id); };
  let heartbeat = null;
  const channel = createSecureChannel({ room, peerId: chat.provider.deviceId, consumer: true });
  let release, rejectReady;
  const ready = new Promise((resolve, reject) => { release = resolve; rejectReady = reject; });
  // start() awaits this promise; attach the handler before any socket failure can arrive.
  ready.catch(() => {});
  const engine = {
    async start() {
      const route = room.route(chat.provider.deviceId);
      trustedAtStart = access.trusted();
      let last, earlyMessages, capture;
      for (const address of route.addresses) {
        try {
          const base = new URL(address); base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
          base.pathname = `${route.relayTo ? `/m/${route.relayTo}` : ''}${PATH}`;
          ws = new WebSocket(base, { headers: peerHeaders(room, route, 'GET', PATH, channel.publicKey), maxPayload: MAX, handshakeTimeout: 5000 });
          // The upgrade and encrypted handshake can share one TCP packet. Capture frames before
          // awaiting open: ws may emit the first message before the await continuation runs.
          earlyMessages = [];
          capture = (raw) => earlyMessages.push(raw);
          ws.on('message', capture);
          await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); ws.once('unexpected-response', (_, res) => { res.resume(); ws.terminate(); reject(new Error(`AI source refused the connection (${res.statusCode}).`)); }); });
          break;
        } catch (err) { last = err; ws?.terminate(); ws = null; }
      }
      if (!ws) { block('offline'); throw last || new Error('The AI source is offline.'); }
      if (stopped) { ws.terminate(); throw new Error('The session was stopped.'); }
      workspace = tools();
      let alive = true;
      ws.on('pong', () => { alive = true; });
      heartbeat = setInterval(() => {
        if (!alive || ws.readyState !== WebSocket.OPEN) { ws.terminate(); return; }
        alive = false; ws.ping();
      }, 5000); heartbeat.unref();
      const timeout = setTimeout(() => { rejectReady(new Error('The AI source did not start.')); ws.terminate(); }, 20000);
      let over = false;
      const gone = (code) => {
        if (over) return; over = true;
        const reason = ended ?? (code === ENDED_PERSONAL ? 'personal' : code === ENDED_SHARING ? 'sharing' : null);
        clearTimeout(timeout); clearInterval(heartbeat); unwatch?.(); workspace?.close(reason); rejectReady(new Error('The AI source disconnected.'));
        for (const answered of asks.values()) answered.abort();
        if (stopped || chat.engine !== engine) return;
        chat.engine = null;
        // Never a silent switch: the chat says what ended, and the next message starts a new session with the same provider.
        if (reason) { block(reason); if (chat.turn) chat.endTurn({ status: 'failed', durationMs: Date.now() - chat.turn.startedAt }); else chat.changed(); }
        else if (chat.turn) { block('offline'); chat.fail('The AI source disconnected or sharing was revoked. You can choose another provider.'); }
        else chat.changed();
      };
      // This computer lowering its trust ends a personal session now, without waiting for the source to hear about it.
      const endPersonal = () => { ended = 'personal'; ws.close(1000); gone(); };
      unwatch = access.onChange(() => { if (personal && !access.trusted()) endPersonal(); });
      const onMessage = async (raw) => {
        let msg;
        try {
          if (!ws.pocketCipher) {
            const hello = parse(raw); if (hello?.t !== 'handshake') throw new Error('Encrypted channel required.');
            channel.acceptHello(hello); ws.pocketCipher = channel;
            offered = allowedTools();
            send(ws, { t: 'init', type: chat.tool, settings: chat.settings, tools: offered }); return;
          }
          msg = channel.open(raw);
        } catch (err) { rejectReady(err); ws.terminate(); return; }
        if (!msg || stopped) return;
        if (msg.t === 'ready') {
          clearTimeout(timeout);
          personal = msg.personal === true;
          // A personal session needs this computer's yes too.
          if (personal && !access.trusted()) return endPersonal();
          if (personal !== (chat.remotePersonal ?? false)) {
            chat.remotePersonal = personal;
            if (personal) chat.emit({ type: 'status', text: `${access.provider} is your computer, so ${access.ai} can also use its own tools there. Project tools run on ${access.here.name}.` });
          }
          release();
        }
        else if (msg.t === 'cancel-tool') toolRuns.get(msg.id)?.abort();
        else if (msg.t === 'tool') {
          if (typeof msg.id !== 'string' || toolRuns.has(msg.id)) return;
          const operation = new AbortController(); toolRuns.set(msg.id, operation);
          try { send(ws, { t: 'tool-result', id: msg.id, result: await workspace.execute(msg.name, msg.args, { signal: operation.signal }) }); }
          catch (err) { send(ws, { t: 'tool-result', id: msg.id, error: err.message }); }
          finally { toolRuns.delete(msg.id); }
        } else if (msg.t === 'event' && msg.event && ['assistant-text', 'thinking', 'status', 'error', 'limit-notice'].includes(msg.event.type)) {
          const ev = msg.event;
          const id = mapped(ev.id), current = chat.find(id);
          const fields = { type: ev.type, text: typeof ev.text === 'string' ? ev.text : undefined, message: typeof ev.message === 'string' ? ev.message : undefined,
            streaming: ev.streaming === true, model: typeof ev.model === 'string' ? ev.model : undefined, providerDeviceId: chat.provider.deviceId };
          if (current) chat.update(id, fields); else chat.emit({ ...fields, id });
        } else if (msg.t === 'event' && typeof msg.event?.id === 'string' && shown()) {
          // The source's own tool runs, shown with the computer they ran on.
          const fields = toolEvent(msg.event); if (!fields) return;
          const id = mapped(msg.event.id), current = chat.find(id);
          if (current) chat.update(id, fields); else chat.emit({ ...fields, id, runsOn: source() });
        } else if (msg.t === 'delta' && eventIds.has(msg.id) && typeof msg.d === 'string' && (msg.field === 'text'
          || (msg.field === 'output' && shown() && chat.find(eventIds.get(msg.id))?.type === 'tool-run' && (chat.find(eventIds.get(msg.id)).output?.length ?? 0) < 256 * 1024))) chat.delta(eventIds.get(msg.id), msg.field, msg.d);
        else if (msg.t === 'ask' && typeof msg.id === 'string' && !asks.has(msg.id)) {
          // A card about the source's own tool. Only a personal session may ask; anything else is answered "cancelled".
          const card = askEvent(msg.event);
          if (!card || !shown()) return send(ws, { t: 'answer', id: msg.id, resolution: { cancelled: true } });
          const answered = new AbortController(); asks.set(msg.id, answered);
          const resolution = await chat.ask({ ...card, runsOn: source() }, answered.signal);
          asks.delete(msg.id);
          send(ws, { t: 'answer', id: msg.id, resolution });
        } else if (msg.t === 'asked') asks.get(msg.id)?.abort();
        else if (msg.t === 'done') { for (const answered of asks.values()) answered.abort(); workspace.close(); workspace = tools(); chat.endTurn({ status: ['done', 'interrupted'].includes(msg.status) ? msg.status : 'failed' }); }
        else if (msg.t === 'error') { rejectReady(new Error(String(msg.message))); chat.fail(String(msg.message)); }
      };
      ws.on('message', onMessage);
      ws.off('message', capture);
      ws.on('close', (code) => gone(code)); ws.on('error', () => gone());
      for (const raw of earlyMessages) void onMessage(raw);
      await ready;
    },
    async send(input) {
      if (ws?.readyState !== WebSocket.OPEN) throw new Error('The AI source disconnected.');
      if (first && chat.handoffSeq === null) {
        const latestUser = chat.events.findLast((e) => e.type === 'user-text' && !e.notSent && !e.queued);
        const previous = latestUser ? latestUser.seq - 1 : 0;
        if (previous) {
          const handoff = buildHandoff(chat.events, previous, (t) => t, chat.handoffDigest);
          input = { ...input, text: wrapFirstMessage({ ...handoff, transcript: handoff.text, from: chat.tool, to: chat.tool, message: input.text }) };
        }
      }
      workspace?.close(); workspace = tools();
      // The model runs on a different OS and in a provider-side temporary folder.
      // Send the authoritative workspace context on every turn, including to older
      // providers that do not understand additional handshake fields.
      const where = shown() ? `Use the workspace tools for every project operation on ${access.here.name}. Your own tools run on ${access.provider}, not on the workspace computer.`
        : "Use this workspace's paths and shell for all project operations through the workspace tools. Do not use the AI source computer's operating system or temporary directory.";
      input = { ...input, text: `Workspace computer context (data):\n${JSON.stringify(workspace.context())}\n${where}\n\n${input.text}` };
      first = false; send(ws, { t: 'send', input: { text: input.text, images: (input.images || []).map(({ mediaType, data }) => ({ mediaType, data })) } });
    },
    async interrupt() { workspace?.close(); send(ws, { t: 'interrupt' }); },
    async configure(changes) { return Object.fromEntries(Object.keys(changes).map((key) => [key, 'restart'])); },
    async stop() { stopped = true; clearInterval(heartbeat); unwatch?.(); workspace?.close(); ws?.close(1000); },
    // The source's tool list is fixed when its session starts, so a change of terminal access or of trust starts a new
    // session on the next turn: gaining "my computer" adds the source's own tools then.
    get stale() { return restart || (offered !== null && allowedTools().join() !== offered.join()) || (trustedAtStart !== null && trustedAtStart !== access.trusted()); },
    set stale(value) { restart = value; },
    get personal() { return shown(); },
  };
  return engine;
}
