import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { WORKSPACE_TOOLS } from './workspace-tools.js';
import { ENGINE_SETTINGS } from './env.js';

const MODES = ['default', 'plan', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];
export const computerName = ({ name, os }) => os ? `${name} (${os})` : name;
export const twoComputers = ({ here, workspace }, tools = 'Bash, Read, Edit and the others') => `You are working across two computers that belong to the same person. Your own tools (${tools}) run on ${computerName(here)}, in a temporary folder that is deleted when this session ends; use absolute paths for anything else there. The project is on ${computerName(workspace)}: use the workspace tools for every project operation. A path on one computer does not exist on the other.`;

// The restricted session has no built-in tools, inherited MCP servers, project hooks, plugins or skills.
// Its sole tool channel goes back to the workspace owner's server, which checks and executes each request.
// `offered` is the workspace tools the workspace computer allows for this session.
// `personal` is set only when this computer and the workspace computer are mutually "mine" (the provider decides that
// from its own connections, never from the request): Claude's built-in tools then also run here, asking through the
// chat as in a local chat. Inherited MCP servers, hooks, plugins and skills stay off in both cases.
export function remoteClaudeOptions(execute, offered = WORKSPACE_TOOLS, personal = null) {
  const tools = offered.map((definition) => tool(definition.name, definition.description,
    Object.fromEntries(Object.entries(definition.properties).map(([key, property]) => {
      let schema = property.type === 'integer' ? z.number().int().nonnegative() : property.type === 'array' ? z.array(z.string().max(200)).max(8) : z.string().max(key === 'content' ? 256 * 1024 : 16000);
      if (!definition.required.includes(key)) schema = schema.optional();
      return [key, schema];
    })),
    async (args) => {
      try { return { content: [{ type: 'text', text: await execute(definition.name, args) }] }; }
      catch (err) { return { isError: true, content: [{ type: 'text', text: err.message }] }; }
    }));
  const shared = {
    extraArgs: { 'no-session-persistence': null, 'disable-slash-commands': null },
    settingSources: [], plugins: [], strictMcpConfig: true,
    mcpServers: { workspace: createSdkMcpServer({ name: 'workspace', version: '1.0.0', tools }) },
    // Workspace approval is enforced on the consumer, so the CLI never asks about these.
    allowedTools: offered.map((t) => `mcp__workspace__${t.name}`),
    // Do not load the account's shell hooks, memory, or filesystem-based MCP configuration.
    settings: { disableAllHooks: true, enableAllProjectMcpServers: false },
  };
  if (personal) {
    const mode = MODES.includes(personal.mode) ? personal.mode : 'default';
    return { ...shared, tools: { type: 'preset', preset: 'claude_code' }, settings: { ...ENGINE_SETTINGS, ...shared.settings },
      permissionMode: mode, allowDangerouslySkipPermissions: mode === 'bypassPermissions',
      systemPrompt: { type: 'preset', preset: 'claude_code', append: twoComputers(personal) } };
  }
  return { ...shared, tools: [],
    // No CLI permission mode can bypass the workspace's own approval.
    permissionMode: 'default', allowDangerouslySkipPermissions: false,
    canUseTool: async (name, input) => name.startsWith('mcp__workspace__') && offered.some((t) => name === `mcp__workspace__${t.name}`)
      ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Only the authorized remote workspace tools may execute.' },
    systemPrompt: 'You are a coding assistant working on a remote project. All project operations must use the workspace tools. Paths are relative to that project. You have no local file or terminal access. Ask the workspace owner before changing files or running commands through the provided tools.',
  };
}
