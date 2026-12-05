import { connectCodexRpc } from './codex-rpc.js';
import { codexBinary, unwrapShell, changeDiff, ITEM_STATUS, SANDBOX_POLICY } from './codex.js';
import { engineEnv, cap } from './env.js';
import { WORKSPACE_TOOLS } from './workspace-tools.js';
import { codexLimitNotices } from './limits.js';
import { twoComputers } from './remote-claude.js';

// A separate app-server uses the source's existing login. Environment-free threads are a required
// protocol capability, checked in the response before a prompt can be sent. Older servers fail closed.
const DISABLED = ['shell_tool', 'view_image', 'apps', 'plugins', 'remote_plugin', 'multi_agent', 'multi_agent_v2', 'computer_use', 'browser_use', 'code_mode', 'code_mode_only', 'memories'];
const PROMPT = 'You are a coding assistant working on a remote project. Use only the provided workspace tools for project operations. Paths are relative to that project. The workspace server enforces approvals and execution. You have no local environment access.';
const unsafe = () => new Error('This Codex version or configuration cannot isolate a shared session. Update Codex or select another provider.');
// A personal session (both computers mutually "mine", decided by the provider) keeps Codex's own shell, file changes and
// sandbox on this computer, with approvals asked through the chat. Inherited MCP servers, apps, plugins and skills stay off.
const PERSONAL_ON = ['shell_tool', 'view_image'];
const disabled = (personal) => personal ? DISABLED.filter((name) => !PERSONAL_ON.includes(name)) : DISABLED;
const APPROVALS = ['untrusted', 'on-request', 'never'];
const SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access'];
const approvalOf = (settings) => APPROVALS.includes(settings.approvalPolicy) ? settings.approvalPolicy : 'untrusted';
const sandboxOf = (settings) => SANDBOXES.includes(settings.sandbox) ? settings.sandbox : 'workspace-write';
export function remoteCodexThread(cwd, config, settings, offered = WORKSPACE_TOOLS, personal = null) {
  const servers = config?.mcp_servers || {};
  const instructions = personal ? twoComputers(personal, 'shell commands and file changes') : '';
  const shared = {
    cwd, model: settings.model === 'default' ? null : settings.model, ephemeral: true,
    dynamicTools: offered.map((tool) => ({ type: 'function', name: tool.name, description: tool.description,
      inputSchema: { type: 'object', properties: Object.fromEntries(Object.entries(tool.properties).map(([key, property]) => [key,
        property.type === 'array' ? { type: 'array', items: { type: 'string' } } : property])), required: tool.required, additionalProperties: false } })),
    config: { mcp_servers: Object.fromEntries(Object.keys(servers).map((name) => [name, { enabled: false }])),
      features: { ...Object.fromEntries(disabled(personal).map((key) => [key, false])), skip_host_skill_discovery: true },
      developer_instructions: instructions, project_doc_max_bytes: 0, web_search: 'disabled' },
  };
  if (personal) return { ...shared, approvalPolicy: approvalOf(settings), sandbox: sandboxOf(settings), developerInstructions: instructions };
  return { ...shared, approvalPolicy: 'never', sandbox: 'read-only', environments: [], runtimeWorkspaceRoots: [], baseInstructions: PROMPT, developerInstructions: '' };
}

export function createRemoteCodexEngine(chat, { execute, connect = connectCodexRpc, offered = WORKSPACE_TOOLS, personal = null } = {}) {
  let rpc, threadId, turnId, stopped = false, model;
  const seen = new Map();
  const ensureText = (id, type = 'assistant-text') => {
    if (!chat.find(id)) chat.emit({ id, type, text: '', streaming: true, model });
  };
  const reply = (id, result) => rpc?.write({ id, result });
  // Personal sessions only: Codex's own commands and file changes on this computer, asked through the chat.
  async function approve(id, params, card) {
    const offeredDecisions = params.availableDecisions?.filter((d) => typeof d === 'string') ?? ['accept', 'acceptForSession', 'decline', 'cancel'];
    const res = await chat.ask({ type: 'permission-request', ...card,
      options: [{ id: 'allow', label: 'Approve' }, { id: 'allow-chat', label: 'Approve for this chat' }, { id: 'deny', label: 'Deny' }] });
    reply(id, { decision: res.cancelled ? 'cancel' : res.decision === 'deny' ? (offeredDecisions.includes('decline') ? 'decline' : 'cancel')
      : res.decision === 'allow-chat' && offeredDecisions.includes('acceptForSession') ? 'acceptForSession' : 'accept' });
  }
  const files = new Map();
  const PERSONAL_REQUESTS = {
    'item/commandExecution/requestApproval': (id, p) => approve(id, p, { kind: 'command', title: `Run ${unwrapShell(String(p.command ?? ''))}`, detail: p.reason || '' }),
    'item/fileChange/requestApproval': (id, p) => {
      const changes = files.get(p.itemId) ?? [];
      return approve(id, p, { kind: 'file', title: p.reason || `Change ${changes.length === 1 ? changes[0].path : `${changes.length} files`}`,
        detail: changes.map((c) => c.path).join('\n'), diff: changes.map((c) => `@@ ${c.path}\n${changeDiff(c)}`).join('\n') });
    },
    'item/tool/requestUserInput': async (id, p) => {
      const res = await chat.ask({ type: 'question', questions: (p.questions ?? []).map((qn) => ({ id: qn.id, header: qn.header, question: qn.question,
        options: qn.options ?? [], multiSelect: false, allowOther: qn.isOther || !qn.options?.length })) });
      reply(id, { answers: res.cancelled ? {} : Object.fromEntries(Object.entries(res.answers).map(([k, v]) => [k, { answers: v }])) });
    },
  };
  async function onRequest(message) {
    const { id, method, params = {} } = message;
    if (params.threadId !== threadId) return rpc.write({ id, error: { code: -32601, message: 'Unknown shared session.' } });
    if (personal && PERSONAL_REQUESTS[method]) return PERSONAL_REQUESTS[method](id, params);
    if (method !== 'item/tool/call' || params.namespace || !offered.some((tool) => tool.name === params.tool)) {
      rpc.write({ id, error: { code: -32601, message: 'Only workspace tools are available in a shared session.' } });
      return;
    }
    try { reply(id, { success: true, contentItems: [{ type: 'inputText', text: await execute(params.tool, params.arguments) }] }); }
    catch (err) { reply(id, { success: false, contentItems: [{ type: 'inputText', text: err.message }] }); }
  }
  function notification(method, params = {}) {
    if (params.threadId && params.threadId !== threadId) return;
    if (method === 'turn/started') turnId = params.turn?.id;
    else if (method === 'item/started' || method === 'item/completed') {
      const item = params.item;
      if (!item) return;
      if (item.type === 'agentMessage') { ensureText(item.id); chat.update(item.id, { text: item.text || chat.find(item.id).text, streaming: method === 'item/started', model }); }
      else if (item.type === 'reasoning') { ensureText(item.id, 'thinking'); if (method === 'item/completed') chat.update(item.id, { text: (item.summary || []).join('\n\n') || chat.find(item.id).text, streaming: false }); }
      else if (personal && item.type === 'commandExecution') {
        if (method === 'item/started') chat.emit({ id: item.id, type: 'tool-run', name: 'Shell', summary: unwrapShell(item.command ?? ''), input: unwrapShell(item.command ?? ''), output: '', status: 'running' });
        else chat.update(item.id, { status: item.status === 'completed' && item.exitCode ? 'error' : ITEM_STATUS[item.status], output: cap(item.aggregatedOutput ?? chat.find(item.id)?.output ?? '') });
      } else if (personal && item.type === 'fileChange') {
        files.set(item.id, item.changes ?? []);
        (item.changes ?? []).forEach((c, i) => {
          const fields = { path: c.path, diff: changeDiff(c), status: ITEM_STATUS[item.status] ?? 'running' };
          if (chat.find(`${item.id}:${i}`)) chat.update(`${item.id}:${i}`, fields); else chat.emit({ id: `${item.id}:${i}`, type: 'file-edit', ...fields });
        });
      } else if (['commandExecution', 'fileChange', 'mcpToolCall', 'collabAgentToolCall'].includes(item.type)) {
        rpc.close(); chat.fail('Codex attempted to use a source-computer tool. The shared session was stopped.');
      }
    } else if (personal && method === 'item/commandExecution/outputDelta') chat.delta(params.itemId, 'output', params.delta);
    else if (method === 'item/agentMessage/delta') { ensureText(params.itemId); chat.delta(params.itemId, 'text', params.delta); }
    else if (method === 'item/reasoning/summaryTextDelta') { ensureText(params.itemId, 'thinking'); chat.delta(params.itemId, 'text', params.delta); }
    else if (method === 'account/rateLimits/updated') { for (const notice of codexLimitNotices(params.rateLimits, seen)) chat.emit(notice); }
    else if (method === 'turn/completed') {
      turnId = null;
      if (params.turn?.error?.message) chat.emit({ type: 'error', message: params.turn.error.message });
      chat.endTurn({ status: { completed: 'done', interrupted: 'interrupted' }[params.turn?.status] || 'failed', durationMs: params.turn?.durationMs });
    } else if (method === 'error' && !params.willRetry) chat.emit({ type: 'error', message: params.error?.message || 'Codex failed.' });
  }
  return {
    async start() {
      rpc = await connect({ bin: codexBinary(), env: engineEnv(), socketPath: null,
        args: disabled(personal).flatMap((name) => ['--disable', name]), experimental: true });
      rpc.onGone = () => { if (!stopped) chat.fail('The Codex source disconnected.'); };
      rpc.onMessage = (message) => { if (message.id !== undefined) onRequest(message).catch(() => reply(message.id, { success: false, contentItems: [] })); else notification(message.method, message.params); };
      try {
        const { config } = await rpc.call('config/read', { includeLayers: false });
        const response = await rpc.call('thread/start', remoteCodexThread(chat.cwd, config, chat.settings, offered, personal));
        if (!personal && (!Array.isArray(response.thread?.environments) || response.thread.environments.length)) throw unsafe();
        threadId = response.thread.id; model = response.model;
        // No inherited server may expose tools, resources, or templates to this thread.
        let cursor = null;
        do {
          const status = await rpc.call('mcpServerStatus/list', { threadId, cursor, limit: 100 });
          if (!Array.isArray(status.data) || status.data.some((server) => Object.keys(server.tools || {}).length || server.resources?.length || server.resourceTemplates?.length)) throw unsafe();
          cursor = status.nextCursor || null;
        } while (cursor);
      } catch (err) { rpc.close(); throw err; }
    },
    async send({ text, images = [] }) {
      const sandbox = sandboxOf(chat.settings);
      const policy = personal ? { approvalPolicy: approvalOf(chat.settings), sandboxPolicy: { ...SANDBOX_POLICY[sandbox], ...(sandbox === 'workspace-write' && { writableRoots: [chat.cwd] }) } }
        : { environments: [], approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } };
      const response = await rpc.call('turn/start', { threadId, ...policy,
        model: chat.settings.model === 'default' ? null : chat.settings.model,
        effort: chat.settings.effort === 'default' ? null : chat.settings.effort,
        input: [{ type: 'text', text, text_elements: [] }, ...images.map(({ mediaType, data }) => ({ type: 'image', url: `data:${mediaType};base64,${data}` }))] });
      turnId ??= response.turn.id;
    },
    async interrupt() { if (turnId) await rpc.call('turn/interrupt', { threadId, turnId }); },
    async configure(changes) { return Object.fromEntries(Object.keys(changes).map((key) => [key, 'restart'])); },
    async stop() { stopped = true; await rpc?.close(); },
  };
}
