import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  const dir = await mkdtemp(join(tmpdir(), 'ally-dot-test-'));
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const config = join(dir, 'bridge.json');
  await writeFile(config, JSON.stringify({ token, port: server.address().port, host: 'example.invalid' }));
  return { config, token };
}

async function requestData(req) {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  return JSON.parse(Buffer.concat(parts));
}

test('explicit send routes once to an exact chat via loopback without opening a window', async t => {
  const calls = [];
  const { config, token } = await bridge(t, async (req, res) => {
    calls.push({ url: req.url, data: await requestData(req) });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Queued ' + token }] } }));
  });
  assert.deepEqual(await run(['--config', config, 'send', 'codex', 'test-chat', '--confirm-send'], {
    stdin: Readable.from(['Approved prompt']),
  }), { output: 'Queued [redacted]', exitCode: 0 });
  assert.deepEqual(calls, [{ url: '/mcp/' + token, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'ally_send_to_chat', arguments: { provider: 'codex', chat_id: 'test-chat', message: 'Approved prompt',
      wait_for_reply: false, open_in_ally: false },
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
