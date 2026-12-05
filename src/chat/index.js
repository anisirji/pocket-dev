import { readConversationMessages } from '../conversations/history.js';
import { engineHelp } from './engine-help.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Chat, QUEUE_MAX } from './chat.js';
import { IMAGE_FILE_RE, CONTENT_TYPE, ATTACHMENT_NAME_RE, ATTACHMENT_TYPES, thumbnailOf } from './tool-images.js';
import * as claude from './claude.js';
import * as codex from './codex.js';
import * as antigravity from './antigravity.js';
import * as copilot from './copilot.js';
import { createRemoteEngine } from './remote.js';
import { buildHandoff, wrapFirstMessage } from './handoff.js';

const BUILT_IN_ENGINES = {
  claude: {
    label: 'Claude', installed: claude.isInstalled, create: claude.createClaudeEngine, settingsSchema: claude.settingsSchema, grantLabel: (g) => g,
    projectRules: claude.projectRules, removeProjectRule: claude.removeProjectRule,
  },
  codex: {
    label: 'Codex', installed: codex.isInstalled, create: codex.createCodexEngine, settingsSchema: codex.settingsSchema, grantLabel: codex.grantLabel,
    projectRules: () => [], removeProjectRule: () => { throw new BadRequest('Codex has no project rules here'); },
  },
  antigravity: {
    label: 'Antigravity', experimental: true, installed: antigravity.isInstalled, create: antigravity.createAntigravityEngine, settingsSchema: antigravity.settingsSchema, grantLabel: antigravity.grantLabel,
    projectRules: () => [], removeProjectRule: () => { throw new BadRequest('Antigravity has no project rules here'); },
  },
  copilot: {
    label: 'Copilot', experimental: true, installed: copilot.isInstalled, create: copilot.createCopilotEngine, settingsSchema: copilot.settingsSchema, grantLabel: copilot.grantLabel,
    projectRules: () => [], removeProjectRule: () => { throw new BadRequest('Copilot has no project rules here'); },
  },
};

const HOME = os.homedir();
const ID_RE = /^[0-9a-f]{12}$/;
const SESSION_RE = /^[0-9A-Za-z][0-9A-Za-z-]{7,63}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/;
const TEXT_MAX = 60_000;
const ATTACHMENTS_MAX = 10;
const IMAGE_MAX = 5 * 1024 * 1024;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const INTERRUPT_GRACE_MS = 5000;
const RECENT_MAX = 8;

class BadRequest extends Error {
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const expandHome = (p) => (p === '~' || p.startsWith('~/') ? path.join(HOME, p.slice(1)) : p);
const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;

function parseCwd(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) throw new BadRequest('cwd must be a folder path');
  const dir = path.resolve(expandHome(cwd.trim()));
  if (!isDir(dir)) throw new BadRequest(`Not a folder: ${cwd}`);
  return dir;
}

// Returns only the given keys, each checked against the tool's schema. A model may also be any model name.
function parseSettings(schema, given, confirmBypass) {
  if (given === undefined) return {};
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new BadRequest('settings must be an object');
  const parsed = {};
  for (const [key, value] of Object.entries(given)) {
    const setting = schema.find((s) => s.key === key);
    if (!setting) throw new BadRequest(`Unknown setting ${key}; expected ${schema.map((s) => s.key).join(', ')}`);
    const choice = setting.choices.find((c) => c.value === value);
    if (!choice && !(setting.custom && typeof value === 'string' && MODEL_RE.test(value))) {
      throw new BadRequest(`${key} must be one of: ${setting.choices.map((c) => c.value).join(', ')}`);
    }
    if (choice?.confirm && confirmBypass !== true) throw new BadRequest(`${key} ${value} needs confirmBypass: true`);
    parsed[key] = value;
  }
  return parsed;
}

// Remembered defaults never include a choice that needs confirming, so a new chat cannot silently start in bypass.
function safeDefaults(schema, settings = {}) {
  return Object.fromEntries(schema.map((s) => {
    const choice = s.choices.find((c) => c.value === settings[s.key]);
    const custom = s.custom && typeof settings[s.key] === 'string' && MODEL_RE.test(settings[s.key]);
    return [s.key, (choice && !choice.confirm) || custom ? settings[s.key] : s.default];
  }));
}

function parseAttachments(list = []) {
  if (!Array.isArray(list) || list.length > ATTACHMENTS_MAX) throw new BadRequest(`attachments must be a list of up to ${ATTACHMENTS_MAX} file paths`);
  return list.map((p) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new BadRequest('Each attachment must be an absolute file path');
    const stat = fs.statSync(p, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new BadRequest(`Not a file: ${p}`);
    return { path: p, size: stat.size };
  });
}

function parseAnswer(event, body) {
  if (event.type === 'permission-request') {
    const { decision, message } = body;
    if (!event.options.some((o) => o.id === decision)) throw new BadRequest(`decision must be one of: ${event.options.map((o) => o.id).join(', ')}`);
    if (message !== undefined && (typeof message !== 'string' || message.length > 2000)) throw new BadRequest('message must be text up to 2000 characters');
    return { decision, ...(message?.trim() ? { message: message.trim() } : {}) };
  }
  const { answers } = body;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new BadRequest('answers must be an object of question id to a list of answers');
  const parsed = {};
  for (const q of event.questions) {
    const given = answers[q.id];
    if (given === undefined) continue;
    if (!Array.isArray(given) || given.some((a) => typeof a !== 'string' || !a.trim() || a.length > 2000)) {
      throw new BadRequest(`answers.${q.id} must be a list of non-empty strings`);
    }
    if (!q.multiSelect && given.length > 1) throw new BadRequest(`Question ${q.id} takes one answer`);
    parsed[q.id] = given.map((a) => a.trim());
  }
  if (!Object.keys(parsed).length) throw new BadRequest('Answer at least one question');
  return { answers: parsed };
}

// Mount after the auth check: every route here assumes a logged-in caller. config is { read(), update(changes) };
// chat uses its chatIdleMinutes and chatDefaults keys. `wss` is the server's WebSocketServer, which pings its clients.
// `engines` replaces Claude and Codex in tests.
export function createChatApi({ sendJson, readJson, config, wss, engines: ENGINES = BUILT_IN_ENGINES, room = null, connections = null, onActivity = null }) {
  const dir = process.env.POCKET_DEV_CHAT_DIR || path.join(process.env.POCKET_DEV_STATE_DIR || path.join(HOME, '.pocket-dev'), 'chats');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const idleMs = () => Number(process.env.POCKET_DEV_CHAT_IDLE_SECONDS) * 1000 || (Number(config.read().chatIdleMinutes) || 10) * 60_000;
  const schemaOf = (tool, provider) => provider?.deviceId && provider.deviceId !== room?.deviceId() && provider.schema ? provider.schema : ENGINES[tool].settingsSchema();
  const isRemote = (chat) => !!chat.provider?.deviceId && chat.provider.deviceId !== room?.deviceId();
  async function resolveProvider(tool, deviceId) {
    const split = typeof tool === 'string' ? tool.split('@') : [];
    if (split.length === 2) { deviceId = split[1]; tool = split[0]; }
    if (typeof tool !== 'string' || !Object.hasOwn(ENGINES, tool)) throw new BadRequest('Choose an available AI provider.');
    if (!deviceId || deviceId === room?.deviceId()) return { tool, provider: { type: tool, deviceId: room?.deviceId() || null } };
    if (!connections || typeof deviceId !== 'string' || !/^[0-9a-f]{4,64}$/.test(deviceId)) throw new BadRequest('Invalid AI source computer.');
    const source = (await connections.available()).find((p) => p.deviceId === deviceId && p.type === tool);
    if (!source) throw new BadRequest('This AI provider is offline or is no longer shared with this computer.', 403);
    return { tool, provider: { type: tool, deviceId, name: source.name, schema: source.settings } };
  }
  const chatDefaults = () => config.read().chatDefaults ?? {};

  async function rememberDefaults(chat) {
    const prev = chatDefaults();
    config.update({ chatDefaults: { ...prev, tool: chat.tool, cwd: chat.cwd, [chat.tool]: safeDefaults(await schemaOf(chat.tool, chat.provider), chat.settings) } });
  }

  const chats = new Map();
  const leases = new Map();
  const overlaps = (a, b) => a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);
  function acquireWorkspace(chat) {
    const root = fs.realpathSync(chat.cwd);
    for (const [other, folder] of leases) if (other !== chat.id && overlaps(root, folder)) throw new BadRequest('Another AI conversation is working in this folder. Stop it first or use a separate Git worktree.', 409);
    for (const other of chats.values()) if (other !== chat && other.engine && other.events.some((event) => event.agentStatus === 'running')) {
      let folder; try { folder = fs.realpathSync(other.cwd); } catch { continue; }
      if (overlaps(root, folder)) throw new BadRequest('An AI helper is still working in this folder. Wait for it to finish or use a separate Git worktree.', 409);
    }
    leases.set(chat.id, root);
  }
  const afterTurn = (chat, status) => { leases.delete(chat.id); drainQueue(chat, status); };
  for (const file of fs.readdirSync(dir).filter((f) => /^[0-9a-f]{12}\.json$/.test(f))) {
    try {
      const chat = Chat.load(path.join(dir, file));
      chat.afterTurn = (status) => afterTurn(chat, status);
      chat.activityListener = onActivity;
      chat.remoteInfo = () => remoteInfo(chat);
      chats.set(chat.id, chat);
    } catch (err) {
      console.warn(`Skipping unreadable chat ${file}: ${err.message}`);
    }
  }

  connections?.onChange(() => {
    for (const chat of chats.values()) {
      if (isRemote(chat) && !connections.connected(chat.provider.deviceId) && chat.engine) {
        sleep(chat).catch(() => {});
        if (chat.turn) chat.fail('The connection to the AI source was revoked. Choose another provider to continue.');
      }
      // Open chats show a change of sharing, trust or terminal access at once.
      const info = JSON.stringify(chat.remoteInfo?.() ?? null);
      if (chat.clients.size && info !== chat.shownRemote) chat.broadcast({ t: 'chat', chat: chat.view() });
      chat.shownRemote = info;
    }
  });

  const list = () => [...chats.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((c) => c.view());

  function getChat(id) {
    const chat = ID_RE.test(id ?? '') && chats.get(id);
    if (!chat) throw new BadRequest('No such chat', 404);
    return chat;
  }

  async function sleep(chat) {
    const { engine } = chat;
    if (!engine) return;
    chat.engine = null;
    await engine.stop().catch(() => {});
    chat.changed();
  }

  // What the chat's AI source computer may do on this one, read live on every tool call.
  function remoteAccess(chat) {
    const id = chat.provider.deviceId, self = connections.self(), member = room.members().find((m) => m.deviceId === id);
    const provider = member?.name || chat.provider.name || 'the AI source computer', ai = ENGINES[chat.tool]?.label || chat.tool;
    return { terminal: () => connections.terminal(id), trusted: () => connections.trusted(id), terminalSwitch: () => connections.grant(id).terminal === true, scope: () => `${id}:${connections.terminalScope(id)}`, onChange: connections.onChange,
      here: { name: self.name, osLabel: self.device?.osLabel || process.platform }, provider, providerOs: member?.device?.osLabel || '', ai, source: `${ai} on ${provider}` };
  }
  // Where a shared chat's AI comes from and works, and what it may do there, read live for the chat header.
  function remoteInfo(chat) {
    if (!isRemote(chat) || !connections) return null;
    const id = chat.provider.deviceId, self = connections.self(), member = room.members().find((m) => m.deviceId === id);
    return { provider: { name: member?.name || chat.provider.name || 'the AI source computer', os: member?.device?.osLabel || '', online: member?.status === 'online' },
      workspace: { name: self.name, os: self.device?.osLabel || '' }, personal: connections.trusted(id), terminal: connections.terminal(id),
      // What the source announced it shares with this computer: a display hint only, the source decides on every request.
      shared: member?.access?.[room.deviceId()]?.ai?.includes(chat.tool) === true };
  }

  async function wake(chat) {
    if (isRemote(chat) && !connections.connected(chat.provider.deviceId)) throw new BadRequest('The connection to this AI source was revoked.', 403);
    if (chat.sessionId) chat.emit({ type: 'status', text: 'Waking up…' });
    chat.waking = true;
    chat.changed();
    const engine = isRemote(chat) ? createRemoteEngine(chat, { room, access: remoteAccess(chat) }) : ENGINES[chat.tool].create(chat);
    chat.engine = engine;
    try {
      await engine.start();
    } catch (err) {
      if (chat.engine === engine) chat.engine = null;
      throw err;
    } finally {
      chat.waking = false;
      chat.changed();
    }
  }

  function prepareInput(text, attachments, chat) {
    const images = [];
    const files = [];
    for (const a of attachments) {
      const mediaType = IMAGE_TYPES[path.extname(a.path).toLowerCase()];
      if (mediaType && a.size <= IMAGE_MAX) images.push({ path: a.path, mediaType, data: fs.readFileSync(a.path).toString('base64') });
      else if (chat && isRemote(chat)) {
        if (a.size > 256 * 1024) throw new BadRequest('Shared AI text attachments must be at most 256 KB.');
        const content = fs.readFileSync(a.path);
        if (content.includes(0)) throw new BadRequest('This shared provider accepts images and UTF-8 text attachments.');
        files.push(`${path.basename(a.path)}\n<attachment>\n${content.toString('utf8')}\n</attachment>`);
      } else files.push(a.path);
    }
    const note = files.length ? `\n\nAttached files:\n${files.map((f) => `- ${f}`).join('\n')}` : '';
    return { text: `${text}${note}`.trim() || 'See the attached image.', images };
  }

  // Sends the next waiting message once a turn is over. A stop sends it too, because the usual reason to queue a message and
  // then stop is to redirect. A failure holds the rest, so a broken engine does not burn through the queue.
  function drainQueue(chat, status) {
    if (!chat.queue.length || chat.closed) return;
    if (status === 'failed') return chat.holdQueue();
    setTimeout(() => {
      if (chat.closed || chat.turn) return;
      const next = chat.dequeue();
      if (!next) return;
      chat.setTitleFrom(next.text || path.basename(next.files[0].path));
      chat.startTurn();
      try { runTurn(chat, prepareInput(next.text, next.files, chat)); } catch (err) { chat.fail(err.message); }
    }, 0);
  }

  // After an engine switch, the first message also carries the earlier conversation. It is cleared once the engine took it.
  function withHandoff(chat, input) {
    if (chat.handoffSeq === null) return input;
    const labelOf = (tool) => ENGINES[tool ?? chat.handoffFrom]?.label ?? 'the previous model';
    const { text: transcript, dropped, digestedTurns, digest } = buildHandoff(chat.events, chat.handoffSeq, labelOf, chat.handoffDigest);
    chat.handoffDigest = digest;
    const message = input.text;
    return { ...input, text: wrapFirstMessage({ transcript, dropped, digestedTurns, from: labelOf(chat.handoffFrom), to: labelOf(chat.tool), message }) };
  }

  // Moves the chat to another engine. The conversation stays; the new engine starts a fresh session and gets it with the next message.
  // A chat is busy while a reply runs, a request waits for an answer, messages are queued, its engine is waking, or a program
  // on the Mac still holds the conversation. The provider never changes in any of those states, whatever client asks.
  const busy = (chat) => Boolean(chat.turn || chat.queue.length || chat.requests.size || chat.waking || chat.browserChanging || chat.nativeOpening || chat.nativeHeld);
  const busyError = (what, chat) => new BadRequest(chat?.nativeHeld
    ? `${chat.nativeHeld} has this conversation on your computer. Send a message to continue it here before ${what}.`
    : `Stop the reply first, or wait for it to finish, before ${what}.`, 409);

  async function switchEngine(chat, selected, deviceId) {
    const { tool, provider } = await resolveProvider(selected, deviceId);
    if (typeof tool !== 'string' || !Object.hasOwn(ENGINES, tool)) throw new BadRequest(`tool must be one of: ${Object.keys(ENGINES).join(', ')}`);
    if (tool === chat.tool && provider.deviceId === (chat.provider?.deviceId ?? room?.deviceId() ?? null)) throw new BadRequest(`This chat already uses ${ENGINES[tool].label}`);
    if ((!provider.deviceId || provider.deviceId === room?.deviceId()) && ENGINES[tool].installed && !ENGINES[tool].installed()) throw new BadRequest(`${ENGINES[tool].label} is not installed on this computer.`);
    if (busy(chat)) throw busyError('switching the provider', chat);
    // The only wait comes first. A reply can start during it, so the check is repeated right after, and from there to the end of
    // the change there is no await: a switch that loses the race fails with the engine, settings and history untouched, and
    // never stops an engine that has a reply running.
    const settings = safeDefaults(await schemaOf(tool, provider), chatDefaults()[tool]);
    if (busy(chat)) throw busyError('switching the provider');
    const old = chat.engine;
    if (old) old.stale = true;
    const from = chat.tool;
    chat.rememberSession();
    chat.nativeSessionStartSeq = chat.seq;
    chat.nativeReleased = false;
    chat.tool = tool;
    chat.provider = provider;
    chat.sessionId = null;
    chat.failed = false;
    chat.settings = settings;
    // A long conversation is digested now, so the status line can say so and the digest is kept for the next switch.
    const labelOf = (t) => ENGINES[t ?? from]?.label ?? 'the previous model';
    const handoff = buildHandoff(chat.events, chat.seq, labelOf, chat.handoffDigest);
    chat.handoffDigest = handoff.digest;
    chat.emit({ type: 'status', text: `Switched from ${ENGINES[from].label} to ${ENGINES[tool].label}. The conversation continues here.${handoff.digestedTurns ? ' Earlier turns were summarised.' : ''}` });
    chat.handoffSeq = chat.seq;
    chat.handoffFrom = from;
    chat.changed();
    // The old engine is retired now. A reply that arrived since the change already replaced it (stale engines are restarted
    // before a reply), and that new engine is left alone.
    if (old && chat.engine === old) await sleep(chat);
    return chat.view();
  }

  // The model chosen during the previous reply reaches the engine now, before the next reply is sent.
  async function applyPendingModel(chat) {
    const pending = chat.pendingModel;
    chat.pendingModel = null;
    if (!pending || !chat.engine || chat.waking) return;
    const how = await chat.engine.configure(pending).catch(() => ({ model: 'restart' }));
    if (Object.values(how).includes('restart')) chat.engine.stale = true;
  }

  async function runTurn(chat, input) {
    try {
      acquireWorkspace(chat);
      await applyPendingModel(chat);
      if (chat.engine?.stale) await sleep(chat);
      if (!chat.engine) await wake(chat);
      if (chat.turn?.interrupted) return chat.endTurn({ status: 'interrupted', durationMs: Date.now() - chat.turn.startedAt });
      await chat.engine.send(withHandoff(chat, input));
      if (chat.handoffSeq !== null) {
        chat.handoffSeq = null;
        chat.changed();
      }
    } catch (err) {
      chat.fail(err.message);
    }
  }

  async function interrupt(chat) {
    const { turn } = chat;
    if (!turn) return;
    turn.interrupted = true;
    chat.cancelRequests();
    if (chat.engine && !chat.waking) await chat.engine.interrupt().catch(() => {});
    setTimeout(() => {
      if (chat.turn === turn) chat.endTurn({ status: 'interrupted', durationMs: Date.now() - turn.startedAt });
    }, INTERRUPT_GRACE_MS).unref();
  }

  // Returns how each change applies: 'now' when the live engine switched, 'next-turn' otherwise.
  async function configure(chat, changes) {
    if (!Object.keys(changes).length) return {};
    const schema = await schemaOf(chat.tool, chat.provider);
    const label = (key, value) => {
      const setting = schema.find((s) => s.key === key);
      return `${setting.label.toLowerCase()} ${setting.choices.find((c) => c.value === value)?.label ?? value}`;
    };
    chat.settings = { ...chat.settings, ...changes };
    chat.emit({ type: 'status', text: `Changed ${Object.entries(changes).map(([k, v]) => label(k, v)).join(', ')}` });
    let applied = Object.fromEntries(Object.keys(changes).map((k) => [k, 'next-turn']));
    // A model change while a reply runs is saved now but reaches the engine only when the next reply starts, so the running
    // reply is not disturbed. Every other setting follows its own rules.
    const midRun = Object.hasOwn(changes, 'model') && busy(chat);
    if (midRun) chat.pendingModel = { model: changes.model };
    const live = midRun ? Object.fromEntries(Object.entries(changes).filter(([k]) => k !== 'model')) : changes;
    if (chat.engine && !chat.waking && Object.keys(live).length) {
      const how = await chat.engine.configure(live).catch(() => Object.fromEntries(Object.keys(live).map((k) => [k, 'restart'])));
      if (Object.values(how).includes('restart') && chat.engine) chat.engine.stale = true;
      applied = { ...applied, ...Object.fromEntries(Object.entries(how).map(([k, v]) => [k, v === 'now' ? 'now' : 'next-turn'])) };
    }
    chat.changed();
    await rememberDefaults(chat);
    return applied;
  }

  // Stop while the Mac holds the conversation stops the reply there. It can take seconds, so it answers through the chat.
  async function stopHolder(chat) {
    const label = chat.nativeHeld;
    await chat.holdStop();
    if (chat.nativeHeld && !chat.closed) chat.emit({ type: 'status', text: `${label} did not stop when asked. This chat continues here once it finishes.` });
  }

  // The interval stays short so a lowered chatIdleMinutes takes effect without a restart.
  setInterval(() => {
    const now = Date.now();
    const limit = idleMs();
    for (const chat of chats.values()) {
      if (chat.engine && !chat.turn && !chat.waking && !chat.requests.size && now - chat.lastActive >= limit) sleep(chat);
    }
  }, Math.min(30_000, Math.max(1000, idleMs() / 4))).unref();

  async function options() {
    const remembered = chatDefaults();
    const tools = Object.fromEntries(await Promise.all(Object.entries(ENGINES).map(async ([tool, e]) => {
      const settings = await e.settingsSchema();
      return [tool, { label: e.label, ...(e.experimental && { experimental: true }), installed: e.installed?.() ?? true, help: engineHelp(tool), settings, defaults: safeDefaults(settings, remembered[tool]) }];
    })));
    if (connections) for (const source of await connections.available()) {
      const settings = source.settings;
      tools[`${source.type}@${source.deviceId}`] = { label: tools[source.type]?.label || source.type, type: source.type, deviceId: source.deviceId, sourceName: source.name,
        installed: true, settings, defaults: safeDefaults(settings, remembered[source.type]) };
    }
    const recent = [...new Set(list().map((c) => c.cwd))].filter(isDir).slice(0, RECENT_MAX);
    return {
      home: HOME, recent, tools,
      defaultTool: ENGINES[remembered.tool] ? remembered.tool : 'claude',
      defaultCwd: typeof remembered.cwd === 'string' && isDir(remembered.cwd) ? remembered.cwd : null,
    };
  }

  async function create(body) {
    const { cwd, settings, confirmBypass, resume, title } = body;
    const { tool, provider } = await resolveProvider(body.tool, body.providerDeviceId);
    if (!ENGINES[tool]) throw new BadRequest(`tool must be one of: ${Object.keys(ENGINES).join(', ')}`);
    const schema = await schemaOf(tool, provider);
    const fields = {
      tool, provider, workspace: { deviceId: room?.deviceId() || null, cwd: parseCwd(cwd) },
      cwd: parseCwd(cwd),
      settings: { ...safeDefaults(schema, chatDefaults()[tool]), ...parseSettings(schema, settings, confirmBypass) },
    };
    if (resume !== undefined) {
      if (provider.deviceId && provider.deviceId !== room?.deviceId()) throw new BadRequest('Remote provider sessions continue using this chat history. Native session imports are local only.');
      if (typeof resume?.sessionId !== 'string' || !SESSION_RE.test(resume.sessionId)) throw new BadRequest('resume.sessionId must be a session id');
      const existing = [...chats.values()].find((c) => c.tool === tool && !isRemote(c) && c.sessionId === resume.sessionId);
      if (existing) return { status: 200, chat: existing };
      fields.sessionId = resume.sessionId;
    }
    if (title !== undefined && (typeof title !== 'string' || title.length > 200)) throw new BadRequest('title must be text up to 200 characters');
    const chat = Chat.create(fields, dir);
    if (title?.trim()) chat.setTitleFrom(title);
    if (fields.sessionId) {
      const history = await readConversationMessages(tool, fields.sessionId);
      chat.importNativeHistory(history.messages, history.note);
      chat.emit({ type: 'status', text: `Continuing ${ENGINES[tool].label} session ${fields.sessionId.slice(0, 8)}` });
    }
    chat.afterTurn = (status) => afterTurn(chat, status);
    chat.activityListener = onActivity;
    chat.remoteInfo = () => remoteInfo(chat);
    chats.set(chat.id, chat);
    chat.persist();
    await rememberDefaults(chat);
    return { status: 201, chat };
  }

  function permissions(chat) {
    const engine = ENGINES[chat.tool];
    return {
      chat: chat.grants.map((rule) => ({ rule, label: isRemote(chat) && rule.startsWith('remote:') ? rule.replace(/^remote:write_file:/, 'Write ').replace(/^remote:create_directory:/, 'Create folder ').replace(/^remote:terminal:[^:]+:[^:]+:/, 'Command: ') : engine.grantLabel(rule) })),
      project: isRemote(chat) ? [] : engine.projectRules(chat.cwd),
    };
  }

  // A removed rule may still be held by the live engine, so the next turn restarts it from the files and grants.
  function removePermission(chat, { scope, rule, file }) {
    if (typeof rule !== 'string') throw new BadRequest('rule must be text');
    if (scope === 'chat') {
      if (!chat.grants.includes(rule)) throw new BadRequest(`This chat has no rule ${rule}`);
      chat.removeGrant(rule);
    } else if (scope === 'project') {
      if (isRemote(chat)) throw new BadRequest('Shared providers use permissions approved in this chat.');
      ENGINES[chat.tool].removeProjectRule(chat.cwd, file, rule);
    } else {
      throw new BadRequest("scope must be 'chat' or 'project'");
    }
    if (chat.engine) chat.engine.stale = true;
    chat.emit({ type: 'status', text: `Removed rule ${rule}` });
    chat.changed();
  }

  const routes = {
    'GET ': async () => [200, list()],
    'POST ': async (req) => {
      const { status, chat } = await create(await readJson(req));
      return [status, chat.view()];
    },
    'GET options': async () => [200, await options()],
    'GET :id': async (req, chat) => [200, { ...chat.view(), events: chat.events }],
    'PATCH :id': async (req, chat) => {
      const { settings, confirmBypass } = await readJson(req);
      const parsed = parseSettings(await schemaOf(chat.tool, chat.provider), settings, confirmBypass);
      if (chat.browserChanging) throw new BadRequest('Browser access is changing. Wait for it to finish.', 409);
      const changes = Object.fromEntries(Object.entries(parsed).filter(([k, v]) => chat.settings[k] !== v));
      // The Mac program keeps its own model until it finishes, and the handover resumes the conversation as it left it.
      if (chat.nativeHeld && Object.hasOwn(changes, 'model')) throw new BadRequest(`The model can change once ${chat.nativeHeld} finishes.`, 409);
      if (Object.hasOwn(changes, 'browser') && (busy(chat) || chat.activity === 'working')) throw new BadRequest('Stop the current task before changing browser access.', 409);
      chat.browserChanging = Object.hasOwn(changes, 'browser');
      try {
        const applied = await configure(chat, changes);
        return [200, { ...chat.view(), applied }];
      } finally { chat.browserChanging = false; }
    },
    'GET :id/permissions': async (req, chat) => [200, permissions(chat)],
    'DELETE :id/permissions': async (req, chat) => {
      removePermission(chat, await readJson(req));
      return [200, permissions(chat)];
    },
    'DELETE :id': async (req, chat) => {
      await sleep(chat);
      chat.remove();
      chats.delete(chat.id);
      return [204];
    },
    'POST :id/message': async (req, chat) => {
      if (chat.browserChanging) throw new BadRequest('Browser access is changing. Your message has not been sent. Wait for the change to finish, then send it.', 409);
      if (chat.nativeOpening) throw new BadRequest('This conversation is being opened. Please wait a moment.', 409);
      if (chat.nativeReleased) throw new BadRequest('This conversation is open on your computer. Open it from Chats to continue here safely.', 409, 'NATIVE_SESSION_RELEASED');
      const { text = '', attachments, clientMessageId } = await readJson(req);
      if (typeof text !== 'string' || text.length > TEXT_MAX) throw new BadRequest(`text must be up to ${TEXT_MAX} characters`);
      if (clientMessageId !== undefined && (typeof clientMessageId !== 'string' || !/^[0-9a-zA-Z_-]{16,80}$/.test(clientMessageId))) throw new BadRequest('Invalid clientMessageId');
      const files = parseAttachments(attachments);
      if (!text.trim() && !files.length) throw new BadRequest('Type a message or attach a file');
      const prepared = prepareInput(text, files, chat);
      const signature = crypto.createHash('sha256').update(JSON.stringify({ text, files: files.map((f) => f.path) })).digest('hex');
      const previous = clientMessageId && chat.acceptedInputs.find((r) => r.id === clientMessageId);
      if (previous) {
        if (previous.signature !== signature) throw new BadRequest('clientMessageId already belongs to another message', 409);
        return [202, chat.view()];
      }
      // While a turn runs, earlier messages still wait, or the Mac still holds the conversation, this one joins the queue.
      if (chat.turn || chat.queue.length || chat.nativeHeld) {
        if (chat.queue.length >= QUEUE_MAX) throw new BadRequest(`Up to ${QUEUE_MAX} messages can wait. Stop the turn or wait.`, 429);
        if (clientMessageId) chat.acceptedInputs = [...chat.acceptedInputs, { id: clientMessageId, signature }].slice(-256);
        chat.enqueue({ text, files });
        return [202, chat.view()];
      }
      if (clientMessageId) chat.acceptedInputs = [...chat.acceptedInputs, { id: clientMessageId, signature }].slice(-256);
      chat.emit({ type: 'user-text', text, attachments: files.map((f) => f.path) });
      chat.setTitleFrom(text || path.basename(files[0].path));
      chat.startTurn();
      runTurn(chat, prepared);
      return [202, chat.view()];
    },
    'POST :id/engine': async (req, chat) => {
      const { tool, providerDeviceId } = await readJson(req);
      return [200, await switchEngine(chat, tool, providerDeviceId)];
    },
    'PATCH :id/queue': async (req, chat) => {
      const { eventId, text, expectedText } = await readJson(req);
      if (typeof eventId !== 'string' || typeof text !== 'string' || text.length > TEXT_MAX || typeof expectedText !== 'string' || expectedText.length > TEXT_MAX) {
        throw new BadRequest(`eventId and expectedText are required; text must be up to ${TEXT_MAX} characters`);
      }
      const result = chat.editQueued(eventId, text, expectedText);
      if (result === 'missing') throw new BadRequest('That message is not waiting any more. Your edit has not been sent.', 404, 'QUEUE_MESSAGE_GONE');
      if (result === 'conflict') throw new BadRequest('That queued message changed on another device. Your edit has not been saved.', 409);
      if (result === 'empty') throw new BadRequest('Type a message or keep an attachment');
      return [200, chat.view()];
    },
    'DELETE :id/queue': async (req, chat) => {
      const { eventId } = await readJson(req);
      if (typeof eventId !== 'string' || !chat.unqueue(eventId)) throw new BadRequest('That message is not waiting any more', 404);
      return [200, chat.view()];
    },
    'POST :id/answer': async (req, chat) => {
      const body = await readJson(req);
      const event = typeof body.requestId === 'string' && chat.pendingRequest(body.requestId);
      if (!event) throw new BadRequest('requestId does not match a request that is waiting');
      chat.answer(body.requestId, parseAnswer(event, body));
      return [200, chat.view()];
    },
    'POST :id/interrupt': async (req, chat) => {
      if (chat.holdStop) {
        stopHolder(chat);
        return [200, chat.view()];
      }
      await interrupt(chat);
      return [200, chat.view()];
    },
  };

  // A picture from a tool result, saved by the engine. The name is checked so only files in this chat's folder can be read.
  function serveImage(res, chat, name = '') {
    if (!IMAGE_FILE_RE.test(name)) throw new BadRequest('No such image', 404);
    const file = path.join(chat.imageDir, name);
    if (!fs.existsSync(file)) throw new BadRequest('No such image', 404);
    res.writeHead(200, { 'content-type': CONTENT_TYPE[path.extname(name).slice(1)], 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
  }

  // An image a person attached to one of this chat's messages. The name is "<message id>.<position>", so only a file that
  // really is listed on a message here can be read, never an arbitrary path. Small by default; ?full=1 gives the original.
  async function serveAttachment(req, res, chat, name = '') {
    const match = ATTACHMENT_NAME_RE.exec(name);
    const file = match && chat.find(match[1])?.type === 'user-text' ? chat.find(match[1]).attachments?.[Number(match[2])] : null;
    const type = file && ATTACHMENT_TYPES[path.extname(file).toLowerCase()];
    const stat = type && fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new BadRequest('No such image', 404);
    const full = new URL(req.url, 'http://x').searchParams.get('full') === '1';
    const thumb = full ? null : await thumbnailOf(chat.imageDir, name, file);
    if (!full && !thumb && stat.size > IMAGE_MAX) throw new BadRequest('No preview for this image', 404);
    res.writeHead(200, { 'content-type': thumb ? 'image/jpeg' : type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(thumb ?? file).pipe(res);
  }

  async function handleApi(req, res, pathname) {
    const [, , , first = '', action] = pathname.split('/');
    if (req.method === 'GET' && action === 'image') {
      try {
        return serveImage(res, getChat(first), pathname.split('/')[5]);
      } catch (err) {
        return sendJson(res, err.status ?? 400, { error: err.message });
      }
    }
    if (req.method === 'GET' && action === 'attachment') {
      try {
        return await serveAttachment(req, res, getChat(first), pathname.split('/')[5]);
      } catch (err) {
        return sendJson(res, err.status ?? 400, { error: err.message });
      }
    }
    const isOptions = first === 'options' && !action;
    const key = `${req.method} ${isOptions ? 'options' : first ? `:id${action ? `/${action}` : ''}` : ''}`;
    const route = routes[key];
    if (!route) return sendJson(res, 404, { error: 'Not found' });
    try {
      const chat = key.includes(':id') ? getChat(first) : undefined;
      const [status, body] = await route(req, chat);
      return sendJson(res, status, body);
    } catch (err) {
      return sendJson(res, err.status ?? 400, { error: err.message, ...(err.code && { code: err.code }) });
    }
  }

  // Unknown chats still get a socket, closed with 4404, so the page can tell "gone" from "network down".
  // `onSocket` lets the server count the socket as the device's connection, so revoking the device closes it.
  function handleUpgrade(req, socket, head, id, onSocket) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      onSocket(ws);
      const chat = chats.get(id);
      if (!chat) return ws.close(4404, 'No such chat');
      ws.isAlive = true;
      ws.on('pong', () => { ws.isAlive = true; });
      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'ping') ws.send(JSON.stringify({ t: 'pong' }));
      });
      chat.clients.add(ws);
      ws.on('close', () => chat.clients.delete(ws));
      ws.send(JSON.stringify({ t: 'hello', chat: chat.view(), events: chat.events }));
    });
  }

  // For the admin page: chats with a turn running or a card waiting, and a way to stop one.
  const ACTIVE = new Set(['running', 'waiting-permission', 'waiting-answer']);
  const active = () => [...chats.values()].filter((c) => ACTIVE.has(c.status)).map((c) => c.view());
  async function stop(id) {
    const chat = ID_RE.test(id) && chats.get(id);
    if (!chat?.turn) return false;
    await interrupt(chat);
    return true;
  }

  // For Resume's take over: chats whose engine has a conversation open, and a way to close one so another copy can take
  // the conversation. Waiting messages are held rather than sent, because sending one would reopen the conversation here.
  const bound = () => [...chats.values()].filter((c) => c.sessionId && (c.engine || c.waking)).map((c) => c.view());
  async function release(id, note) {
    const chat = chats.get(id);
    if (!chat) return false;
    if (chat.queue.length) chat.holdQueue();
    if (chat.turn) await interrupt(chat);
    await sleep(chat);
    chat.nativeReleased = true;
    chat.emit({ type: 'status', text: note });
    chat.changed();
    return true;
  }

  // Called only after the history route has checked and closed other native writers, or with `heldBy`, the name of the
  // program that still writes the conversation: the chat then shows it and queues messages until endHold().
  async function resumeSession({ tool, id, cwd, title, heldBy = null, stopHolder = null }) {
    const existing = [...chats.values()].find((chat) => chat.tool === tool && !isRemote(chat) && chat.sessionId === id);
    if (existing && busy(existing)) throw busyError('opening this conversation', existing);
    if (existing) existing.nativeOpening = true;
    try {
      const history = await readConversationMessages(tool, id);
      const { chat } = existing ? { chat: existing } : await create({ tool, cwd, title, resume: { sessionId: id } });
      if (chat.turn || chat.queue.length || chat.requests.size || chat.waking) throw busyError('opening this conversation', chat);
      // An awake engine would be a second copy of the conversation, and the hand over would then close this chat as one.
      if (heldBy) await sleep(chat);
      chat.importNativeHistory(history.messages, history.note);
      Object.assign(chat, { nativeReleased: false, nativeHeld: heldBy, heldActivity: null, holdStop: heldBy ? stopHolder : null });
      chat.changed();
      return chat.view();
    } finally {
      if (existing) existing.nativeOpening = false;
    }
  }

  // While held: new messages the Mac program wrote, and the step it is on (null for none). False once the chat is gone or
  // no longer held, which ends the caller's watch; else whether the chat wants the conversation, which is when a message
  // sent here waits for it.
  function mirrorNative(id, messages, activity) {
    const chat = chats.get(id);
    if (!chat?.nativeHeld) return false;
    if (messages.length) chat.importNativeHistory(messages);
    if (activity !== chat.heldActivity) {
      chat.heldActivity = activity;
      chat.changed();
    }
    return { wantsTakeOver: chat.queue.length > 0 };
  }

  // The hold ends: the conversation continues here and waiting messages go out, or (`failed`) it stays on the computer and
  // they are held, as after a release.
  function endHold(id, { note, failed = false }) {
    const chat = chats.get(id);
    if (!chat?.nativeHeld) return false;
    Object.assign(chat, { nativeHeld: null, heldActivity: null, holdStop: null, nativeReleased: failed });
    if (failed && chat.queue.length) chat.holdQueue();
    chat.emit({ type: 'status', text: note });
    chat.changed();
    if (!failed) drainQueue(chat, 'done');
    return true;
  }

  async function close() {
    await Promise.all([...chats.values()].map(async (chat) => {
      if (chat.queue.length) chat.holdQueue();
      if (chat.turn) chat.turn.interrupted = true;
      chat.cancelRequests();
      await sleep(chat);
      if (chat.turn) chat.endTurn({ status: 'interrupted' });
    }));
  }

  return { handleApi, handleUpgrade, active, stop, bound, release, list, close, resumeSession, mirrorNative, endHold };
}
