// @vitest-environment node
import http from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { proxyCloudMcp } from './cloudConnector.js';

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});
async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
}
it('relays MCP requests and responses while dropping claimed caller and authentication headers', async () => {
  let received: any;
  const local = await listen((req, res) => {
    received = { url: req.url, headers: req.headers };
    req.resume();
    req.on('end', () => res.end(JSON.stringify({ jsonrpc: '2.0', result: { tools: [] }, id: 1 })));
  });
  const cloud = await listen((req, res) => proxyCloudMcp(req, res, `${local}/mcp/secret`));
  const result = await fetch(`${cloud}/mcp/secret?caller=codex:forged`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer unrelated' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
  });
  expect(result.status).toBe(200);
  expect((await result.json()).result.tools).toEqual([]);
  expect(received.url).toBe('/mcp/secret');
  expect(received.headers.authorization).toBeUndefined();
});
it('rejects the wrong token and browser requests before contacting the local service', async () => {
  let calls = 0;
  const local = await listen((_req, res) => { calls++; res.end('{}'); });
  const cloud = await listen((req, res) => proxyCloudMcp(req, res, `${local}/mcp/secret`));
  expect((await fetch(`${cloud}/mcp/wrong`, { method: 'POST' })).status).toBe(404);
  expect((await fetch(`${cloud}/mcp/secret`, { method: 'POST', headers: { Origin: 'https://example.com' } })).status).toBe(404);
  expect(calls).toBe(0);
});
