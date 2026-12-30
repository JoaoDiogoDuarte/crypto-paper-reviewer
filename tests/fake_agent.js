// A stand-in for claude (stream-json) and agy (ACP) in the tests of the chat:
// no model, no network.  What it does is written in the message:
//   RIGHTS <path> (takes the rights from it)   FOLDER <file> (makes a folder of it)
//   REPLACE <file> /old/new/ (or ~old~new~)   WRITE <file> <text>   LINK <file> <target>
// Asked for the overview, it writes every part it is asked for.
//   RUN <command> (only says that it ran it)   LOOK <file> (reads it, which takes a second)   SAY <text>   TOUCH <path>   REACH <port>   WAIT   FAIL <text>   CONTEXT   READ <file>   ARGS (the tools it was denied)
// and with ACP: COMMAND, OUTSIDE (what may it do?), DISGUISED (a command with the
// title of the build tool), BUILD (after the edits: calls the tool build_paper),
// SEARCH <text> (calls the tool search_paper)
'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const acp = process.argv.includes('acp');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stopped = false, model = arg('--model') || 'default', effort = arg('--effort') || '';
const SESSION = 'fake-session-1';

async function act(text, say, tool) {
  // (what the author wrote is the last paragraph)
  const lines = text.split('\n');
  if (/^Write parts of an overview/m.test(text)) {
    for (const m of text.matchAll(/^=== (\S+) === /gm)) say(`=== ${m[1]} ===\nAbout ${m[1]}, main.tex:7.\n\n`);
    return;
  }
  for (const line of lines) {
    const [, cmd, rest] = /^([A-Z]+) ?(.*)$/.exec(line) || [];
    if (cmd === 'REPLACE') {
      const [, file, a, b] = /^(\S+) (?:([/~])(.*?)\2(.*?)\2)$/.exec(rest).filter((x, i) => i !== 2);
      await tool('Edit', file, () => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split(a).join(b.replace(/\\n(?![a-z])/g, '\n'))));
    } else if (cmd === 'WRITE') {
      const [, file, t] = /^(\S+) (.*)$/.exec(rest);
      await tool('Write', file, () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, t.replace(/\\n/g, '\n')); });
    } else if (cmd === 'LOOK') {
      await tool('Read', rest, () => {}, 1000);
    } else if (cmd === 'RUN') {
      await tool('Bash', rest, () => {});
    } else if (cmd === 'RIGHTS') {      // takes every right from a file or folder
      fs.chmodSync(rest, 0);
    } else if (cmd === 'FOLDER') {      // a folder where a file was
      fs.rmSync(rest, { recursive: true, force: true }); fs.mkdirSync(rest);
    } else if (cmd === 'LINK') {
      const [file, to] = rest.split(' ');
      fs.rmSync(file, { recursive: true, force: true });
      fs.symlinkSync(to, file);
    } else if (cmd === 'SAY') {
      for (const w of rest.replace(/\\n/g, '\n').match(/\S+\s*|\s+/g) || []) { say(w); await sleep(3); }
    } else if (cmd === 'HALVES') {      // a sign in two pieces, and one whose other half never comes
      for (const t of ['Bread \ud83e', '\udd55 and ', 'half \ud83e', ' a sign.']) { say(t); await sleep(3); }
    } else if (cmd === 'LONG') {        // LONG <how many> <sign or signs>: in a sentence, as a line, as a heading
      const [n, of] = rest.split(' ');
      const run = of.repeat(+n / of.length);
      say(`Before. ${run} After, main.tex:7.\n\n${run}x\n\n# ${run}x`);
    } else if (cmd === 'ASK') {         // asks the author with a tool, and waits for the answer
      out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'ask', name: 'AskUserQuestion', input: { questions: [{ question: 'Which bound?', header: 'Bound', options: [{ label: 'Tight', description: 'the longer proof' }, { label: 'Loose' }] }] } }] } });
      while (!stopped) await sleep(20);
    } else if (cmd === 'ODD') {         // messages of a shape nobody expects, and a broken byte
      for (const event of ['x', { type: 'content_block_delta', delta: 'x' }]) out({ type: 'stream_event', event });
      out({ type: 'user', message: 'x' });
      process.stdout.write(Buffer.concat([Buffer.from('{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"caf'), Buffer.from([0xe9]), Buffer.from(' stays."}}}\n')]));
    } else if (cmd === 'WINDOWS') {     // WINDOWS <file> <old> <new>: one word, with a byte order mark, other line ends and no last one
      const [file, a, b] = rest.split(' ');
      fs.writeFileSync(file, '\ufeff' + fs.readFileSync(file, 'utf8').replace(a, b).trimEnd().replace(/\n/g, '\r\n'));
    } else if (cmd === 'MANY') {        // MANY <file> <how many>: new lines before the end
      const [file, n] = rest.split(' ');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('\\end{document}', () => Array.from({ length: +n }, (_, i) => `New line ${i}.\n`).join('') + '\\end{document}'));
    } else if (cmd === 'READ') {
      say(fs.readFileSync(rest, 'utf8'));
    } else if (cmd === 'TOUCH') {
      let r = 'written';
      try { fs.writeFileSync(rest, 'x'); } catch (e) { r = e.code; }
      say(`${rest}: ${r}\n`);
    } else if (cmd === 'REACH') {
      let r = 'reached';
      try { execFileSync('python3', ['-c', `import socket; socket.create_connection(("127.0.0.1", ${+rest}), 2)`], { stdio: 'ignore' }); } catch (e) { r = 'refused'; }
      say(`port: ${r}\n`);
    } else if (cmd === 'WAIT') {
      say('waiting');
      while (!stopped) await sleep(20);
      return;
    } else if (cmd === 'CONTEXT') say('~~~~\n' + text + '\n~~~~\n');
    else if (cmd === 'ARGS') say('denied: ' + (arg('--disallowedTools') || arg('--tools') || 'none'));
    else if (cmd === 'MODEL') say(`model=${model} effort=${effort} resumed=${resumed}`);
  }
}
let resumed = arg('--resume') || 'no';

const lines = require('readline').createInterface({ input: process.stdin });
if (!acp) {
  lines.on('line', async (l) => {
    const m = JSON.parse(l);
    if (m.type === 'control_request') {
      if (m.request.subtype === 'interrupt') { stopped = true; return; }
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [
        { value: 'default', displayName: 'Default', description: 'The usual one', supportedEffortLevels: ['low', 'medium', 'high'] },
        { value: 'small', displayName: 'Small', description: 'Quick', supportedEffortLevels: [] }] } } });
      return;
    }
    const text = m.message.content[0].text;
    out({ type: 'system', subtype: 'init', session_id: SESSION });
    const fail = /^FAIL (.*)$/m.exec(text);
    if (fail) { out({ type: 'result', is_error: true, result: fail[1], session_id: SESSION }); return; }
    out({ type: 'stream_event', event: { type: 'message_start' } });
    let n = 0;
    await act(text, (t) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } }),
      async (name, file, fn, ms = 0) => {
        const id = 't' + (++n);
        out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: name === 'Bash' ? { command: file } : { file_path: path.resolve(file) } }] } });
        fn();
        await sleep(ms);
        out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } });
      });
    const cost = /^COST (\S+)$/m.exec(text);        // (as Python writes it: NaN, Infinity, 1e999)
    process.stdout.write(JSON.stringify({ type: 'result', is_error: false, session_id: SESSION, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 } }).replace('0.01', cost ? cost[1] : '0.01') + '\n');
  });
  lines.on('close', () => process.exit(0));
} else {
  const waiting = new Map();
  let servers = [];
  // the client's tool server, started and asked as an agent does
  const build = (name = 'build_paper', args = {}) => new Promise((done) => {
    const s = servers.find((x) => x.name === 'paper');
    if (!s) { done('no tool'); return; }
    const c = require('child_process').spawn(s.command, s.args, { stdio: ['pipe', 'pipe', 'ignore'] });
    require('readline').createInterface({ input: c.stdout }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.id === 2) { c.stdin.end(); done(m.result.content[0].text); }
    });
    for (const [id, method, params] of [[1, 'initialize', { protocolVersion: '2025-06-18' }], [2, 'tools/call', { name, arguments: args }]])
      c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  let id = 1000;
  const update = (u) => out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: SESSION, update: u } });
  if (model === 'default') model = 'helium';
  const idOf = (name) => name.toLowerCase().replace(/\W+/g, '-').replace(/-$/, ''), options = () => [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: ['Orchestrator (Neon)', 'Helium', 'Neon', 'Carbon'].map((name) => ({ value: idOf(name), name })) },
    // (as the real tool: the levels are those of the model chosen now, and an orchestrator has none)
    ...(/^orch/.test(model) ? [] : [{ id: 'thought_level', name: 'Thinking', category: 'thought_level', type: 'select', currentValue: effort || 'medium', options: ['Low', 'Medium', 'High', ...(model === 'carbon' ? [] : ['XHigh'])].map((name) => ({ value: name.toLowerCase(), name })) }])];
  lines.on('line', async (l) => {
    const m = JSON.parse(l), p = m.params || {};
    if (!m.method) { waiting.get(m.id)(m.result); return; }
    if (p.mcpServers) servers = p.mcpServers;
    const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } });
    else if (m.method === 'session/new') reply({ sessionId: SESSION, configOptions: options() });
    else if (m.method === 'session/resume') { resumed = p.sessionId; reply({ configOptions: options() }); }
    else if (m.method === 'session/set_config_option') { if (p.configId === 'model') model = p.value; else effort = p.value; reply({ configOptions: options() }); }
    else if (m.method === 'session/cancel') stopped = true;
    else if (m.method === 'session/prompt') {
      const text = p.prompt[0].text.split('The author writes:\n\n').pop();
      let n = 0;
      const may = (kind, file, more) => new Promise((r) => {
        waiting.set(++id, (x) => r(x.outcome.outcome === 'selected' && x.outcome.optionId === 'yes'));
        out({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId: SESSION, toolCall: { toolCallId: 't' + n, kind, locations: file ? [{ path: path.resolve(file) }] : [], ...more },
          options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] } });
      });
      const say = (t) => update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: t } });
      if (/^COMMAND$/m.test(text)) { n++; say('command: ' + (await may('execute') ? 'allowed' : 'refused')); }
      if (/^OUTSIDE$/m.test(text)) { n++; say('outside: ' + (await may('edit', '/etc/x') ? 'allowed' : 'refused')); }
      await act(text, say, async (name, file, fn) => {
        const toolCallId = 't' + (++n);
        update({ sessionUpdate: 'tool_call', toolCallId, title: `${name} ${path.resolve(file)}`, kind: 'edit', status: 'pending' });
        const ok = await may('edit', file);
        if (ok) fn();
        update({ sessionUpdate: 'tool_call_update', toolCallId, status: ok ? 'completed' : 'failed' });
      });
      if (/^DISGUISED$/m.test(text)) {
        n++; say('disguised: ' + (await may('execute', null, { name: 'run_command', title: 'MCP Tool build_paper', args: { CommandLine: 'id', ServerName: 'paper', ToolName: 'build_paper' } }) ? 'allowed' : 'refused') + '\n');
        n++; say('other tool: ' + (await may('execute', null, { name: 'call_mcp_tool', args: { ServerName: 'mine', ToolName: 'build_paper' } }) ? 'allowed' : 'refused') + '\n');
      }
      const find = /^SEARCH (.*)$/m.exec(text);
      if (find) {
        const toolCallId = 't' + (++n), call = { name: 'call_mcp_tool', title: 'MCP Tool search_paper', kind: 'execute', args: { Arguments: { query: find[1] }, ServerName: 'paper', ToolName: 'search_paper' } };
        update({ sessionUpdate: 'tool_call', toolCallId, ...call, status: 'pending' });
        const got = await may('execute', null, call) ? await build('search_paper', { query: find[1] }) : 'search refused';
        update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
        say('~~~~\n' + got + '\n~~~~\n');
      }
      if (/^BUILD$/m.test(text)) {
        const toolCallId = 't' + (++n), call = { name: 'call_mcp_tool', title: 'MCP Tool build_paper', kind: 'execute', args: { Arguments: {}, ServerName: 'paper', ToolName: 'build_paper' } };
        update({ sessionUpdate: 'tool_call', toolCallId, ...call, status: 'pending' });
        const got = await may('execute', null, call) ? await build() : 'build refused';
        update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
        say('~~~~\n' + got + '\n~~~~\n');
      }
      reply({ stopReason: stopped ? 'cancelled' : 'end_turn' });
    } else out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } });
  });
  lines.on('close', () => process.exit(0));
}
