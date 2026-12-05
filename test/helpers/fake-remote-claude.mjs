#!/usr/bin/env node
// Drives the real Agent SDK's MCP transport without a model call.
import readline from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const session = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
let n = 0, prompt = '', stage = 'idle', init = {};
const flag = (name) => { const i = process.argv.indexOf(name); return i === -1 ? undefined : process.argv[i + 1]; };
const request = (message) => send({ type: 'control_request', request_id: `mcp-${++n}`, request: { subtype: 'mcp_message', server_name: 'workspace', message } });
const answer = (text) => send({ type: 'assistant', message: { id: `message-${++n}`, model: 'fixture', role: 'assistant', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: session });
const finish = () => { stage = 'idle'; send({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, session_id: session, usage: { input_tokens: 1, output_tokens: 1 } }); };
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'control_request') {
    if (msg.request.subtype === 'initialize') init = msg.request;
    send({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: msg.request.subtype === 'initialize' ? { commands: [], models: [], output_style: 'default', available_output_styles: ['default'], account: {} } : {} } });
    if (msg.request.subtype === 'interrupt') finish();
    return;
  }
  if (msg.type === 'user') {
    const content = msg.message.content;
    prompt = typeof content === 'string' ? content : content.map((part) => part.text || '').join('');
    if (!process.argv.includes('--strict-mcp-config') || !process.argv.includes('--tools') || !process.argv.includes('--no-session-persistence')) { answer('UNSAFE OPTIONS'); finish(); return; }
    if (prompt.includes('hold-turn')) { answer('holding'); return; }
    if (prompt.includes('show-options')) { answer(JSON.stringify({ tools: flag('--tools'), mode: flag('--permission-mode'), append: init.appendSystemPrompt ?? null, system: init.systemPrompt ?? null })); finish(); return; }
    // A built-in Bash call, as Claude makes it when the session has its own tools: it asks first unless the mode is Bypass,
    // then really runs here, so a test can see which computer it ran on.
    if (prompt.includes('builtin-bash')) {
      if (flag('--tools') !== 'default') { answer('NO BUILT-IN TOOLS'); finish(); return; }
      stage = 'permission';
      if (flag('--permission-mode') === 'bypassPermissions') runBash();
      else send({ type: 'control_request', request_id: `perm-${++n}`, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'printf provider > provider-ran.txt', description: 'Write a marker' }, tool_use_id: 'toolu_bash' } });
      return;
    }
    stage = 'init';
    request({ jsonrpc: '2.0', id: n + 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } } });
    return;
  }
  if (msg.type === 'control_response' && msg.response?.request_id?.startsWith('perm-')) {
    if (msg.response.response?.behavior === 'allow') runBash(); else { answer(`BASH DENIED ${msg.response.response?.message ?? ''}`.trim()); finish(); }
    return;
  }
  if (msg.type === 'control_response' && msg.response?.request_id?.startsWith('mcp-')) {
    if (stage === 'init') {
      stage = 'tool';
      const write = prompt.includes('write-workspace'), command = /run-command<<<([\s\S]*?)>>>/.exec(prompt)?.[1];
      if (prompt.includes('list-tools')) request({ jsonrpc: '2.0', id: n + 1, method: 'tools/list', params: {} });
      else if (command !== undefined) request({ jsonrpc: '2.0', id: n + 1, method: 'tools/call', params: { name: 'run_command', arguments: { command } } });
      else request({ jsonrpc: '2.0', id: n + 1, method: 'tools/call', params: { name: write ? 'write_file' : 'read_file', arguments: write ? { path: 'result.txt', content: 'written by remote AI' } : { path: 'identity.txt' } } });
    } else if (stage === 'tool') {
      answer(JSON.stringify(msg.response.response)); finish();
    }
  }
});
function runBash() {
  fs.writeFileSync(path.join(os.homedir(), 'provider-ran.txt'), 'provider');
  send({ type: 'assistant', message: { id: `message-${++n}`, model: 'fixture', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_bash', name: 'Bash', input: { command: 'printf provider > provider-ran.txt' } }] }, parent_tool_use_id: null, session_id: session });
  send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_bash', content: 'wrote the marker' }] }, parent_tool_use_id: null, session_id: session });
  answer('BASH RAN'); finish();
}
