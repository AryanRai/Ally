import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HELP = `Usage: node tools/ally-dot.mjs [--config PATH] COMMAND
  list [claude|codex]       List recent chats
  running                  List active chats
  search "keywords"        Search chats
  read PROVIDER CHAT_ID    Read recent messages from one exact chat
  usage                    Read provider allowances
  send PROVIDER CHAT_ID --confirm-send  Forward one message from stdin
Read tools never start a model turn. Send only on the user's explicit request.`;

const requireText = (text, max, label) => {
  if (typeof text !== 'string' || !text.trim() || text.length > max) {
    throw new Error(`${label} must be between 1 and ${max} characters.`);
  }
  return text;
};

function target(provider, id) {
  if (!['claude', 'codex'].includes(provider)) throw new Error('Choose claude or codex.');
  if (typeof id !== 'string' || !/^[\w.-]{1,200}$/.test(id)) throw new Error('An exact chat ID is required.');
  return { provider, chat_id: id };
}

export function parseCommand(argv) {
  const args = [...argv];
  let config;
  if (args[0] === '--config') {
    args.shift();
    config = requireText(args.shift(), 4096, 'Config path');
  }
  const [command, ...rest] = args;
  if ((!command || command === '--help') && !rest.length) return { help: true };
  let name;
  let parameters = {};
  if (command === 'list' && rest.length <= 1 && (!rest.length || ['claude', 'codex'].includes(rest[0]))) {
    name = 'ally_list_chats';
    if (rest.length) parameters.provider = rest[0];
  } else if (command === 'running' && !rest.length) {
    name = 'ally_list_chats';
    parameters.running = true;
  } else if (command === 'search' && rest.length === 1) {
    name = 'ally_search_chats';
    parameters.query = requireText(rest[0], 500, 'Query');
  } else if (command === 'read' && rest.length === 2) {
    name = 'ally_read_chat';
    parameters = target(...rest);
  } else if (command === 'usage' && !rest.length) {
    name = 'ally_usage';
  } else if (command === 'send' && rest.length === 3 && rest[2] === '--confirm-send') {
    name = 'ally_send_to_chat';
    parameters = { ...target(...rest), wait_for_reply: false, open_in_ally: false };
  } else {
    throw new Error('Invalid command. Use --help. Sending requires --confirm-send and a message on stdin.');
  }
  return { config, name, parameters, send: command === 'send' };
}

async function loadConfig(path) {
  try {
    const { token, port } = JSON.parse(await readFile(path, 'utf8'));
    if (!/^[0-9a-f]{32,128}$/.test(token ?? '') || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    return { token, port };
  } catch {
    throw new Error('Cannot read Ally’s local bridge settings. Start Ally or specify its settings file with --config.');
  }
}

// Ally's HTTP transport is stateless and uses direct JSON responses. Connect
// only to literal loopback, never follow redirects, and send exactly once.
function post({ token, port }, message, timeoutMs) {
  return new Promise((accept, reject) => {
    const body = JSON.stringify(message);
    const invalid = () => new Error('The local Ally bridge returned an invalid response.');
    const req = request({
      hostname: '127.0.0.1', port, path: '/mcp/' + token, method: 'POST', agent: false,
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'Content-Length': Buffer.byteLength(body),
      },
      signal: AbortSignal.timeout(timeoutMs),
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('The local Ally bridge refused the request (' + res.statusCode + ').'));
        return;
      }
      let size = 0;
      const chunks = [];
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) { reject(invalid()); res.destroy(); }
        else chunks.push(chunk);
      });
      res.on('error', () => reject(invalid()));
      res.on('end', () => {
        try { accept(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(invalid()); }
      });
    });
    req.on('error', () => reject(new Error('The local Ally bridge is unavailable or timed out.')));
    req.end(body);
  });
}

export async function run(argv, { stdin = process.stdin, env = process.env, timeoutMs = 30_000 } = {}) {
  const cmd = parseCommand(argv);
  if (cmd.help) return { output: HELP, exitCode: 0 };
  if (!cmd.config && !env.APPDATA) throw new Error('Specify the local Ally settings file with --config.');
  const config = await loadConfig(cmd.config ?? join(env.APPDATA, 'glass-pip-chat', 'ally-chats-mcp.json'));
  if (cmd.send) {
    if (stdin.isTTY) throw new Error('Pipe the explicitly authorized message to stdin.');
    const chunks = [];
    let size = 0;
    for await (const data of stdin) {
      const chunk = Buffer.from(data);
      size += chunk.length;
      if (size > 80_000) throw new Error('Message exceeds stdin size limit.');
      chunks.push(chunk);
    }
    cmd.parameters.message = requireText(Buffer.concat(chunks).toString('utf8'), 20_000, 'Message');
  }
  try {
    const response = await post(config, { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: cmd.name, arguments: cmd.parameters } }, timeoutMs);
    if (response?.jsonrpc !== '2.0' || response.id !== 1 || !Array.isArray(response.result?.content)) {
      throw new Error('The local Ally bridge returned an invalid response.');
    }
    const output = response.result.content.filter(item => item?.type === 'text' && typeof item.text === 'string')
      .map(item => item.text.replaceAll(config.token, '[redacted]')).join('\n');
    if (!output) throw new Error('The local Ally bridge returned no text.');
    return { output, exitCode: response.result.isError ? 1 : 0 };
  } catch (error) {
    if (cmd.send) throw new Error('Delivery is unconfirmed. Check the target chat before sending again. No retry was attempted.');
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = await run(process.argv.slice(2));
    (result.exitCode ? process.stderr : process.stdout).write(result.output + '\n');
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
