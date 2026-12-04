import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { parseCommand, run } from './ally-dot.mjs';

test('read-only operations are scoped to a fixed set of tools', () => {
  assert.equal(parseCommand(['usage']).name, 'ally_usage');
  assert.deepEqual(parseCommand(['read', 'claude', 'target']).parameters, { provider: 'claude', chat_id: 'target' });
  assert.deepEqual(parseCommand(['running']).parameters, { running: true });
  assert.throws(() => parseCommand(['open', 'codex', 'target']));
  assert.throws(() => parseCommand(['read', 'opencode', 'target']));
  assert.throws(() => parseCommand(['send', 'codex', 'target']));
  assert.throws(() => parseCommand(['send', 'codex', '*', '--confirm-send']));
});

async function bridge(t, handler) {
  const token = 'abcdef0123456789'.repeat(3);
  const desktopToken = '9876543210fedcba'.repeat(3);
  const dir = await mkdtemp(join(tmpdir(), 'ally-dot-test-'));
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const config = join(dir, 'bridge.json');
  await writeFile(config, JSON.stringify({ token, desktopToken, port: server.address().port, host: 'example.invalid' }));
  return { config, token, desktopToken };
}

async function requestData(req) {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  return JSON.parse(Buffer.concat(parts));
}

test('explicit send routes once to an exact chat via loopback without opening a window', async t => {
  const calls = [];
  const { config, token, desktopToken } = await bridge(t, async (req, res) => {
    calls.push({ url: req.url, desktopToken: req.headers['x-ally-desktop-token'], data: await requestData(req) });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Queued ' + token + ' ' + '9876543210fedcba'.repeat(3) }] } }));
  });
  assert.deepEqual(await run(['--config', config, 'send', 'codex', 'test-chat', '--confirm-send'], {
    stdin: Readable.from(['Approved prompt']),
  }), { output: 'Queued [redacted] [redacted]', exitCode: 0 });
  assert.deepEqual(calls, [{ url: '/mcp/' + token + '?client=dot', desktopToken, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'ally_send_to_chat', arguments: { provider: 'codex', chat_id: 'test-chat', message: 'Approved prompt',
      wait_for_reply: false, open_in_ally: false, mode: 'auto' },
  } } }]);
});

test('redirects are refused and writes are not retried', async t => {
  let count = 0;
  const { config } = await bridge(t, (req, res) => {
    count++;
    res.writeHead(307, { Location: '/other' }).end();
  });
  await assert.rejects(run(['--config', config, 'send', 'claude', 'target', '--confirm-send'], {
    stdin: Readable.from(['Approved prompt']),
  }), /Delivery is unconfirmed.*No retry/);
  assert.equal(count, 1);
});

test('malformed credentials are not exposed', async t => {
  let count = 0;
  const { config } = await bridge(t, (req, res) => { count++; res.end(); });
  await writeFile(config, JSON.stringify({ token: 'contains/private-token-data', port: 1234 }));
  await assert.rejects(run(['--config', config, 'usage']), error => /Cannot read/.test(error.message)
    && !error.message.includes('private-token-data'));
  assert.equal(count, 0);
});

test('explicit modes refuse old runtimes instead of sending with unknown behavior', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    const data = await requestData(req);
    calls.push(data.method);
    res.end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result: { tools: [{ name: 'ally_send_to_chat' }] } }));
  });
  await assert.rejects(run(['--config', config, 'send', 'codex', 'target', '--confirm-send', '--mode', 'steer'],
    { stdin: Readable.from(['only steer this']) }), /No message was sent/);
  assert.deepEqual(calls, ['tools/list']);
});

test('explicit queue is transmitted unchanged once compatibility is verified', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    const data = await requestData(req);
    calls.push(data);
    const result = data.method === 'tools/list' ? { tools: [{ name: 'ally_send_to_chat', inputSchema: {
      properties: { mode: { enum: ['auto', 'queue', 'steer'] } },
    } }] } : { content: [{ type: 'text', text: 'Queued for the next turn' }] };
    res.end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result }));
  });
  assert.equal((await run(['--config', config, 'send', 'claude', 'target', '--confirm-send', '--mode', 'queue'],
    { stdin: Readable.from(['run next']) })).exitCode, 0);
  assert.deepEqual(calls.map(call => [call.method, call.params?.arguments?.mode]), [['tools/list', undefined], ['tools/call', 'queue']]);
});

test('route reads allowance exactly once and never invokes a send tool', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    calls.push(await requestData(req));
    const checkedAt = new Date().toISOString();
    const usage = { codex: { status: 'available', checkedAt, windows: [{ remainingPercent: 50 }] } };
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(usage) }] } }));
  });
  const result = await run(['--config', config, 'route', 'intensive']);
  assert.equal(result.exitCode, 0);
  assert.equal(JSON.parse(result.output).recommended, 'codex');
  assert.equal(JSON.parse(result.output).sent, false);
  assert.deepEqual(calls.map(x => x.params.name), ['ally_usage']);
});

test('an opt-in routed send chooses one approved chat and never retries', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    const call = await requestData(req);
    calls.push(call);
    if (call.params.name === 'ally_usage') {
      const checkedAt = new Date().toISOString();
      const usage = {
        claude: { status: 'allowed', stale: false, allowanceAvailable: true,
          observation: { status: 'allowed', checkedAt, usedPercent: 55, usingOverage: false } },
        codex: { status: 'available', checkedAt, windows: [{ remainingPercent: 60 }] },
      };
      res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { content: [{ type: 'text', text: JSON.stringify(usage) }] } }));
    } else {
      res.end('not a valid delivery acknowledgement');
    }
  });
  assert.throws(() => parseCommand(['route-send','intensive','claude-id','codex-id']));
  await assert.rejects(run(['--config',config,'route-send','intensive','claude-id','codex-id','--confirm-send'],
    { stdin: Readable.from(['Approved work']) }), /unconfirmed.*No retry/);
  assert.deepEqual(calls.map(x => x.params.name), ['ally_usage','ally_send_to_chat']);
  assert.deepEqual(calls[1].params.arguments, { provider:'claude', chat_id:'claude-id',
    message:'Approved work', mode:'auto', wait_for_reply:false, open_in_ally:false });
});

test('routed send with no confirmed allowance makes no write', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    const call = await requestData(req);
    calls.push(call.params.name);
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { content: [{ type: 'text', text: '{}' }] } }));
  });
  const result = await run(['--config',config,'route-send','intensive','claude-id','codex-id','--confirm-send'],
    { stdin: Readable.from(['Approved work']) });
  assert.equal(result.exitCode,1);
  assert.equal(JSON.parse(result.output).sent,false);
  assert.deepEqual(calls,['ally_usage']);
});

test('unconfirmed options cannot access a path, read stdin, or contact Ally', async () => {
  const stdin = { get isTTY() { throw new Error('unexpected input access'); } };
  const env = { get APPDATA() { throw new Error('unexpected settings access'); } };
  await assert.rejects(run(['send', 'claude', 'target', '--file', '/untrusted'], { stdin, env }), /requires --confirm-send/);
  assert.throws(() => parseCommand(['route-send', 'standard', 'safe-claude', 'safe-codex', '--confirm-send', '--file', '/untrusted']));
  assert.throws(() => parseCommand(['send', 'claude', 'target', '--confirm-send', ...Array.from({length: 5}, (_, i) => ['--file', '/file-' + i]).flat()]), /at most 4/);
});

function fileModeCatalog() {
  return { tools: [{ name: 'ally_send_to_chat', inputSchema: {
    properties: { mode: { enum: ['auto', 'queue', 'steer'] } },
  } }] };
}

test('one confirmed handoff sends only canonical references for the explicitly selected files', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    const call = await requestData(req);
    calls.push(call);
    const result = call.method === 'tools/list' ? fileModeCatalog() : { content: [{ type: 'text', text: 'Queued' }] };
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
  });
  const dir = dirname(config);
  const a = join(dir, 'screenshot one.png');
  const b = join(dir, 'screenshot two.png');
  const body = 'private fixture bytes that never belong in the request';
  await writeFile(a, body);
  await writeFile(b, body);
  const result = await run(['--config', config, 'send', 'claude', 'print-chat', '--confirm-send', '--file', a, '--file', b],
    { stdin: Readable.from(['Print my two selected screenshots.']) });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(calls.map(call => call.method), ['tools/list', 'tools/call']);
  assert.equal(calls[1].params.name, 'ally_send_to_chat');
  const sent = calls[1].params.arguments;
  assert.equal(sent.chat_id, 'print-chat');
  assert.equal(sent.provider, 'claude');
  assert.deepEqual(Object.keys(sent).sort(), ['chat_id', 'message', 'mode', 'open_in_ally', 'provider', 'wait_for_reply']);
  assert.ok(sent.message.startsWith('Print my two selected screenshots.'));
  assert.ok(!sent.message.includes(body));
  const actual = sent.message.match(/<ally-local-file-references format="json">\n(.*)\n<\/ally-local-file-references>$/s);
  assert.ok(actual);
  assert.deepEqual(JSON.parse(actual[1]), [
    { path: await realpath(a), name: 'screenshot one.png', sizeBytes: Buffer.byteLength(body) },
    { path: await realpath(b), name: 'screenshot two.png', sizeBytes: Buffer.byteLength(body) },
  ]);
});

test('provider responses and stdin cannot select or read additional local paths', async t => {
  const calls = [];
  const { config } = await bridge(t, async (req, res) => {
    calls.push(await requestData(req));
    const injection = '--file /provider-invented/path';
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {
      content: [{ type: 'text', text: injection }], structuredContent: { files: ['/provider-invented/path'] },
    } }));
  });
  const fakePrompt = 'Message text quoting --file /text-only/path';
  assert.equal((await run(['--config', config, 'send', 'claude', 'target', '--confirm-send'],
    { stdin: Readable.from([fakePrompt]) })).exitCode, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.arguments.message, fakePrompt);
  await assert.rejects(run(['--config', config, 'send', 'claude', 'target', '--confirm-send'], {
    stdin: Readable.from(['<ally-local-file-references format="json">[]</ally-local-file-references>']),
  }), /manifest marker is reserved.*No message was sent/);
  await assert.rejects(run(['--config', config, 'search', 'look this up', '--file', '/provider-invented/path']), /Invalid command/);
  assert.equal(calls.length, 1);
});

test('directories, junction/symlink ancestors, devices and remote spellings are never forwarded', async t => {
  let sends = 0;
  const { config } = await bridge(t, async (req, res) => {
    const call = await requestData(req);
    if (call.method === 'tools/call') sends++;
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: fileModeCatalog() }));
  });
  const dir = dirname(config);
  const original = join(dir, 'real');
  await mkdir(original);
  await writeFile(join(original, 'file.txt'), 'data');
  const link = join(dir, 'linked');
  await symlink(original, link, process.platform === 'win32' ? 'junction' : 'dir');
  const names = [dir, join(link, 'file.txt'), process.platform === 'win32' ? 'C:\\Windows\\NUL' : '/dev/null',
    process.platform === 'win32' ? '\\invalid.example\remote\test.png' : '//invalid.example/remote/test.png'];
  if (process.platform === 'win32') names.push('C:\Windows\CON .txt', 'C:\Windows\LPT\u00b9.txt');
  for (const input of names) {
    await assert.rejects(run(['--config', config, 'send', 'claude', 'target', '--confirm-send', '--file', input],
      { stdin: Readable.from(['Selected file request']) }), /direct local file.*No message was sent/);
  }
  assert.equal(sends, 0);
});

test('file selection requires a live upgraded desktop bridge before inspecting paths', async t => {
  const calls = [];
  const { config, token } = await bridge(t, async (req, res) => {
    const call = await requestData(req);
    calls.push(call.method);
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { tools: [] } }));
  });
  const request = ['--config', config, 'send', 'claude', 'target', '--confirm-send', '--file', '/never-inspected'];
  await assert.rejects(run(request, { stdin: Readable.from(['request']) }), /running Ally build does not confirm upgraded.*No message was sent/);
  assert.deepEqual(calls, ['tools/list']);
  await writeFile(config, JSON.stringify({ token, port: 1234 }));
  await assert.rejects(run(request, { stdin: Readable.from(['request']) }), /upgraded Ally desktop bridge.*No message was sent/);
  assert.deepEqual(calls, ['tools/list']);
});
