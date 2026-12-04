import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { chooseProvider } from './ally-dot-route.mjs';
import { appendLocalFileManifest, inspectSelectedFiles, MAX_LOCAL_FILES } from './ally-dot-files.mjs';

const HELP = `Usage: node tools/ally-dot.mjs [--config PATH] COMMAND
  list [claude|codex]       List recent chats
  running                  List active chats
  search "keywords"        Search chats
  read PROVIDER CHAT_ID    Read recent messages from one exact chat
  usage                    Read provider allowances
  route [standard|intensive]  Recommend a provider, without sending
  route-send WORKLOAD CLAUDE_ID CODEX_ID --confirm-send
  send PROVIDER CHAT_ID --confirm-send [--mode auto|queue|steer] [--file PATH]...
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

function sendOptions(rest) {
  if (rest[2] !== '--confirm-send') throw new Error('Sending requires --confirm-send and a message on stdin.');
  const identity = target(rest[0], rest[1]);
  const files = [];
  let mode;
  for (let i = 3; i < rest.length; i += 2) {
    const [flag, value] = rest.slice(i, i + 2);
    if (flag === '--mode' && !mode && ['auto', 'queue', 'steer'].includes(value)) mode = value;
    else if (flag === '--file' && value) {
      if (files.length === MAX_LOCAL_FILES) throw new Error(`Select at most ${MAX_LOCAL_FILES} files.`);
      files.push(value);
    } else throw new Error('Invalid send option. Use --help.');
  }
  return { identity, files, mode: mode ?? 'auto' };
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
  } else if (command === 'route' && rest.length <= 1 && (!rest.length || ['standard', 'intensive'].includes(rest[0]))) {
    return { config, name: 'ally_usage', parameters, workload: rest[0] ?? 'standard' };
  } else if (command === 'usage' && !rest.length) {
    name = 'ally_usage';
  } else if (command === 'route-send' && rest.length === 4 && ['standard', 'intensive'].includes(rest[0]) && rest[3] === '--confirm-send') {
    const targets = { claude: target('claude', rest[1]), codex: target('codex', rest[2]) };
    return { config, name: 'ally_send_to_chat', send: true, routeWorkload: rest[0], targets, parameters: {
      wait_for_reply: false, open_in_ally: false, mode: 'auto',
    } };
  } else if (command === 'send') {
    const { identity, files, mode } = sendOptions(rest);
    return { config, name: 'ally_send_to_chat', send: true, files, parameters: {
      ...identity, wait_for_reply: false, open_in_ally: false, mode,
    } };
  } else {
    throw new Error('Invalid command. Use --help. Sending requires --confirm-send and a message on stdin.');
  }
  return { config, name, parameters, send: command === 'send' };
}

async function loadConfig(path) {
  try {
    const { token, port, desktopToken } = JSON.parse(await readFile(path, 'utf8'));
    if (!/^[0-9a-f]{32,128}$/.test(token ?? '') || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    return { token, port, desktopToken: typeof desktopToken === 'string' && /^[a-f0-9]{48}$/.test(desktopToken) && desktopToken !== token ? desktopToken : undefined };
  } catch {
    throw new Error('Cannot read Ally’s local bridge settings. Start Ally or specify its settings file with --config.');
  }
}

// Ally's HTTP transport is stateless and uses direct JSON responses. Connect
// only to literal loopback, never follow redirects, and send exactly once.
function post({ token, port, desktopToken }, message, timeoutMs) {
  return new Promise((accept, reject) => {
    const body = JSON.stringify(message);
    const invalid = () => new Error('The local Ally bridge returned an invalid response.');
    const req = request({
      hostname: '127.0.0.1', port, path: '/mcp/' + token + '?client=dot', method: 'POST', agent: false,
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'Content-Length': Buffer.byteLength(body), ...(desktopToken ? { 'X-Ally-Desktop-Token': desktopToken } : {}),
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
    const message = requireText(Buffer.concat(chunks).toString('utf8'), 10_000, 'Message');
    if (/<\/?ally-local-file-references\b/i.test(message)) {
      throw new Error('The file manifest marker is reserved. Select files with --file, not message text. No message was sent.');
    }
    let routed;
    if (cmd.routeWorkload) {
      try {
        const response = await post(config, { jsonrpc: '2.0', id: 3, method: 'tools/call',
          params: { name: 'ally_usage', arguments: {} } }, timeoutMs);
        if (response?.jsonrpc !== '2.0' || response.id !== 3 || response.result?.isError) throw new Error();
        const content = response.result?.content?.find(item => item?.type === 'text');
        routed = chooseProvider(JSON.parse(content.text), cmd.routeWorkload);
      } catch {
        throw new Error('Plan allowance could not be verified. No message was sent.');
      }
      if (!routed.recommended) return { output: JSON.stringify(routed), exitCode: 1 };
      Object.assign(cmd.parameters, cmd.targets[routed.recommended]);
    }
    cmd.parameters.message = message;
    const withFiles = Boolean(cmd.files?.length);
    if (withFiles && !config.desktopToken) {
      throw new Error('An upgraded Ally desktop bridge with local authentication is required for file references. No message was sent.');
    }
    if (cmd.parameters.mode !== 'auto' || withFiles) {
      // Older servers silently ignore unknown input fields. Never send an
      // explicit mode until the live runtime declares it supports that mode.
      const catalog = await post(config, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, timeoutMs);
      const tools = catalog?.jsonrpc === '2.0' && catalog.id === 2 && catalog.result?.tools;
      const choices = Array.isArray(tools) && tools.find(t => t?.name === cmd.name)?.inputSchema?.properties?.mode?.enum;
      if (!config.desktopToken || !Array.isArray(choices) || !choices.includes(cmd.parameters.mode)) {
        throw new Error(withFiles ? 'The running Ally build does not confirm upgraded local routing for file references. No message was sent.' :
          'The running Ally build does not support this explicit send mode. No message was sent.');
      }
    }
    if (withFiles) {
      const manifest = appendLocalFileManifest(message, await inspectSelectedFiles(cmd.files));
      if (manifest.length > 10_000) throw new Error('Message and file references exceed 10,000 characters. No message was sent.');
      cmd.parameters.message = manifest;
    }
  }
  try {
    const response = await post(config, { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: cmd.name, arguments: cmd.parameters } }, timeoutMs);
    if (response?.jsonrpc !== '2.0' || response.id !== 1 || !Array.isArray(response.result?.content)) {
      throw new Error('The local Ally bridge returned an invalid response.');
    }
    const output = response.result.content.filter(item => item?.type === 'text' && typeof item.text === 'string')
            .map(item => [config.token, config.desktopToken].filter(Boolean)
        .reduce((text, secret) => text.replaceAll(secret, '[redacted]'), item.text)).join('\n');
    if (cmd.workload && !response.result.isError) return { output: JSON.stringify(chooseProvider(JSON.parse(output), cmd.workload)), exitCode: 0 };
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
