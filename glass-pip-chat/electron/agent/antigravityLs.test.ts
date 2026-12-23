import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAutoAcceptInteraction,
  cancelAntigravityCascade,
  detectApiStartIndex,
  encodeConnectEnvelope,
  extractAntigravityStepText,
  extractAntigravityStepThinking,
  listAntigravityLsModels,
  findAntigravityDesktopHub,
  getAntigravityCascadeSteps,
  sendAntigravityMessage,
  startAntigravityCascade,
  subscribeAntigravityAgentState,
  type AntigravityLsConnection,
} from './antigravityLs.js';

const servers: http.Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(s => new Promise<void>(r => s.close(() => r()))));
});

async function startMockLs(
  handler: (method: string, body: any, req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<AntigravityLsConnection> {
  const server = http.createServer((req, res) => {
    const method = (req.url ?? '').split('/').pop() ?? '';
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      let parsed: any = {};
      if (req.headers['content-type'] === 'application/json') {
        try { parsed = JSON.parse(raw.toString('utf8')); } catch { /* ignore */ }
      }
      handler(method, parsed, req, res);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { pid: '1234', port, csrfToken: 'test-csrf-token', useTls: false, host: '127.0.0.1' };
}

describe('antigravityLs parsers & helpers', () => {
  it('detects when LS ignores startIndex and returns from 0', () => {
    expect(detectApiStartIndex(10, 50, 60)).toBe(50);
    expect(detectApiStartIndex(60, 50, 60)).toBe(0);
    // Two more steps arrived between counting them and asking for them
    expect(detectApiStartIndex(12, 50, 60)).toBe(50);
  });

  it('extracts text and thinking from Antigravity steps', () => {
    expect(extractAntigravityStepText({ notifyUser: { notificationContent: 'Done!' } })).toBe('Done!');
    expect(extractAntigravityStepText({ plannerResponse: { modifiedResponse: 'Full answer', response: 'Short' } })).toBe('Full answer');
    expect(extractAntigravityStepThinking({ plannerResponse: { thinking: 'Reasoning...' } })).toBe('Reasoning...');
  });

  it('builds auto-accept interaction payloads', () => {
    expect(buildAutoAcceptInteraction({ requestedInteraction: { permission: {} } }, 'traj-1', 4)).toEqual({
      trajectoryId: 'traj-1',
      stepIndex: 4,
      permission: { allow: true },
    });
    expect(buildAutoAcceptInteraction({ requestedInteraction: { runCommand: {} } }, 'traj-1', 5)).toEqual({
      trajectoryId: 'traj-1',
      stepIndex: 5,
      runCommand: { confirm: true },
    });
  });
});

describe('antigravityLs Connect-RPC client', () => {
  it('uses the standalone app manifest and skips stale, malformed and IDE manifests', async () => {
    let calls = 0;
    const conn = await startMockLs((method, _body, req, res) => {
      calls++;
      expect(method).toBe('GetUserStatus');
      expect(req.headers['x-codeium-csrf-token']).toBe('test-csrf-token');
      res.end(JSON.stringify({ userStatus: {} }));
    });
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ally-antigravity-'));
    try {
      const desktop = path.join(home, '.gemini', 'antigravity', 'daemon');
      const ide = path.join(home, '.gemini', 'antigravity-ide', 'daemon');
      fs.mkdirSync(desktop, { recursive: true });
      fs.mkdirSync(ide, { recursive: true });
      const manifest = { pid: process.pid, httpPort: conn.port, csrfToken: conn.csrfToken };
      fs.writeFileSync(path.join(ide, 'hub_1.json'), JSON.stringify(manifest));
      fs.writeFileSync(path.join(desktop, 'hub_2.json'), JSON.stringify({ ...manifest, pid: 2147483647 }));
      fs.writeFileSync(path.join(desktop, 'hub_3.json'), '{');
      expect(await findAntigravityDesktopHub(home)).toBeNull();
      expect(calls).toBe(0);
      fs.writeFileSync(path.join(desktop, 'hub_4.json'), JSON.stringify(manifest));
      expect(await findAntigravityDesktopHub(home)).toEqual({ ...conn, pid: String(process.pid) });
      expect(calls).toBe(1);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it('lists models in IDE sort order and caches defaultModel', async () => {
    const conn = await startMockLs((method, _body, req, res) => {
      expect(req.headers['x-codeium-csrf-token']).toBe('test-csrf-token');
      expect(method).toBe('GetCascadeModelConfigData');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        clientModelConfigs: [
          { label: 'Gemini 4 Flash', modelOrAlias: { model: 'MODEL_FLASH' }, tagTitle: 'Fast' },
          { label: 'Gemini 4 Pro', modelOrAlias: { model: 'MODEL_PRO' }, tagTitle: 'Recommended' },
          { label: 'Disabled Model', modelOrAlias: { model: 'MODEL_OFF' }, disabled: true },
        ],
        clientModelSorts: [
          { name: 'Recommended', groups: [{ modelLabels: ['Gemini 4 Pro', 'Gemini 4 Flash'] }] },
        ],
        defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PRO' } },
      }));
    });

    const result = await listAntigravityLsModels(conn);
    expect(result.defaultModel).toBe('MODEL_PRO');
    expect(result.models).toEqual([
      { id: 'default', name: 'Default', description: 'Antigravity default model' },
      { id: 'MODEL_PRO', name: 'Gemini 4 Pro', description: 'Recommended' },
      { id: 'MODEL_FLASH', name: 'Gemini 4 Flash', description: 'Fast' },
    ]);
  });

  it('starts a cascade with workspaceUri, sends message with images, and cancels', async () => {
    const seen: Array<{ method: string; body: any }> = [];
    const conn = await startMockLs((method, body, _req, res) => {
      seen.push({ method, body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (method === 'StartCascade') res.end(JSON.stringify({ cascadeId: 'casc-123' }));
      else if (method === 'GetCascadeModelConfigData') res.end(JSON.stringify({ defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_DEFAULT' } } }));
      else res.end(JSON.stringify({ ok: true }));
    });

    const tmpImg = path.join(os.tmpdir(), `ally-ag-test-${Date.now()}.png`);
    fs.writeFileSync(tmpImg, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    try {
      const id = await startAntigravityCascade(conn, os.tmpdir());
      expect(id).toBe('casc-123');
      expect(seen[0].body.workspaceUris).toHaveLength(1);
      expect(seen[0].body.workspaceUris[0]).toMatch(/^file:/);

      await sendAntigravityMessage(conn, id, 'Hello Antigravity', { images: [tmpImg] });
      const sendCall = seen.find(s => s.method === 'SendUserCascadeMessage');
      expect(sendCall?.body.cascadeId).toBe('casc-123');
      expect(sendCall?.body.items).toEqual([{ text: 'Hello Antigravity' }]);
      expect(sendCall?.body.cascadeConfig.plannerConfig.planModel).toBe('MODEL_DEFAULT');
      expect(sendCall?.body.media).toEqual([{ mimeType: 'image/png', inlineData: 'iVBORw==' }]);

      await cancelAntigravityCascade(conn, id);
      expect(seen.at(-1)).toEqual({ method: 'CancelCascadeInvocation', body: { cascadeId: 'casc-123' } });
    } finally {
      fs.rmSync(tmpImg, { force: true });
    }
  });

  it('reports each update without keeping it, wherever the pieces are cut', async () => {
    const conn = await startMockLs((method, _body, _req, res) => {
      expect(method).toBe('StreamAgentStateUpdates');
      const end = encodeConnectEnvelope({}); end[0] = 2;
      const all = Buffer.concat([encodeConnectEnvelope({ chat: 'x'.repeat(5000) }), Buffer.alloc(5), encodeConnectEnvelope({ update: 1 }), end]);
      res.writeHead(200, { 'Content-Type': 'application/connect+json' });
      let at = 0;
      const next = () => { if (at >= all.length) return res.end(); res.write(all.subarray(at, at += 7)); setImmediate(next); };
      next();
    });
    let updates = 0;
    const stop = subscribeAntigravityAgentState(conn, 'casc-stream', () => { updates++; });
    await vi.waitFor(() => expect(updates).toBe(3), 5000);
    await new Promise(r => setTimeout(r, 50));
    stop();
    expect(updates).toBe(3);
  });

  it('asks only for the steps after the offset', async () => {
    let asked: any;
    const conn = await startMockLs((_method, body, _req, res) => { asked = body; res.writeHead(200); res.end(JSON.stringify({ steps: [{ type: 'new' }] })); });
    expect(await getAntigravityCascadeSteps(conn, 'casc', 16834, 16835)).toEqual({ steps: [{ type: 'new' }], apiStartedAt: 16834 });
    expect(asked).toMatchObject({ cascadeId: 'casc', stepOffset: 16834 });
  });
});
