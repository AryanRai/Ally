import http from 'node:http';
import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import type { AntigravityLsConnection } from './antigravityLs.js';
import { runAntigravityLsTurn } from './antigravityRun.js';
import type { AgentEvent } from './types.js';

const servers: http.Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(s => new Promise<void>(r => s.close(() => r()))));
});

async function startMockLs(
  handler: (method: string, body: any, res: http.ServerResponse) => void,
): Promise<AntigravityLsConnection> {
  const server = http.createServer((req, res) => {
    const method = (req.url ?? '').split('/').pop() ?? '';
    const chunks: string[] = [];
    req.on('data', c => chunks.push(c.toString()));
    req.on('end', () => {
      let body: any = {};
      try { body = JSON.parse(chunks.join('')); } catch { /* ignore */ }
      handler(method, body, res);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { pid: '42', port, csrfToken: 'tok', useTls: false, host: '127.0.0.1', defaultModel: 'MODEL_TEST' };
}

describe('runAntigravityLsTurn', () => {
  it('starts a new cascade and streams thinking, tool calls, text, and done', async () => {
    let statusPolls = 0;
    const conn = await startMockLs((method, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (method === 'StartCascade') {
        res.end(JSON.stringify({ cascadeId: 'casc-new' }));
      } else if (method === 'SendUserCascadeMessage') {
        res.end(JSON.stringify({ ok: true }));
      } else if (method === 'GetAllCascadeTrajectories') {
        statusPolls++;
        if (statusPolls === 1) {
          res.end(JSON.stringify({ trajectorySummaries: { 'casc-new': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 0, trajectoryId: 'traj-new' } } }));
        } else if (statusPolls === 2) {
          res.end(JSON.stringify({ trajectorySummaries: { 'casc-new': { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 3, trajectoryId: 'traj-new' } } }));
        } else {
          res.end(JSON.stringify({ trajectorySummaries: { 'casc-new': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 4, trajectoryId: 'traj-new' } } }));
        }
      } else if (method === 'GetCascadeTrajectorySteps') {
        const steps: any[] = [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
          {
            type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
            plannerResponse: {
              thinking: 'Checking files',
              toolCalls: [{ id: 'tc-1', name: 'view_file', argumentsJson: '{"path":"a.ts"}' }],
            },
          },
          {
            type: 'CORTEX_STEP_TYPE_VIEW_FILE',
            status: 'CORTEX_STEP_STATUS_DONE',
            metadata: { toolCall: { id: 'tc-1', name: 'view_file' } },
            viewFile: { content: 'export const x = 1;' },
          },
        ];
        if (statusPolls >= 3) {
          steps.push({
            type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
            plannerResponse: { modifiedResponse: 'All done!' },
          });
        }
        res.end(JSON.stringify({ steps }));
      } else {
        res.end(JSON.stringify({}));
      }
    });

    const events: AgentEvent[] = [];
    await new Promise<void>(resolve => {
      runAntigravityLsTurn(
        { provider: 'antigravity', prompt: 'Inspect a.ts', cwd: os.tmpdir() },
        ev => {
          events.push(ev);
          if (ev.kind === 'done') resolve();
        },
        conn,
        { pollMs: 10, disableStream: true },
      );
    });

    expect(events.find(e => e.kind === 'session')).toEqual({ kind: 'session', sessionId: 'casc-new' });
    expect(events.find(e => e.kind === 'accepted')).toEqual({ kind: 'accepted', sessionId: 'casc-new' });
    expect(events.find(e => e.kind === 'thinking')).toEqual({ kind: 'thinking', text: 'Checking files' });
    expect(events.find(e => e.kind === 'tool_start')).toEqual({ kind: 'tool_start', id: 'tc-1', name: 'view_file', input: { path: 'a.ts' } });
    expect(events.find(e => e.kind === 'tool_end')).toEqual({ kind: 'tool_end', id: 'tc-1', output: 'export const x = 1;', isError: false });
    expect(events.find(e => e.kind === 'text')).toEqual({ kind: 'text', text: 'All done!' });
    const done = events.at(-1);
    expect(done?.kind).toBe('done');
    if (done?.kind === 'done') {
      expect(done.isError).toBeUndefined();
      expect(done.sessionId).toBe('casc-new');
    }
  });

  it('continues an existing cascade without replaying prior steps and auto-accepts waiting step in full mode', async () => {
    let acceptedInteraction: any = null;
    let statusPolls = 0;
    const conn = await startMockLs((method, body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (method === 'SendUserCascadeMessage') {
        res.end(JSON.stringify({ ok: true }));
      } else if (method === 'HandleCascadeUserInteraction') {
        acceptedInteraction = body;
        res.end(JSON.stringify({ ok: true }));
      } else if (method === 'GetAllCascadeTrajectories') {
        statusPolls++;
        if (statusPolls === 1) {
          res.end(JSON.stringify({ trajectorySummaries: { 'casc-old': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2, trajectoryId: 'traj-old' } } }));
        } else if (statusPolls === 2) {
          res.end(JSON.stringify({ trajectorySummaries: { 'casc-old': { status: 'CASCADE_RUN_STATUS_WAITING_FOR_USER', stepCount: 4, trajectoryId: 'traj-old' } } }));
        } else {
          res.end(JSON.stringify({ trajectorySummaries: { 'casc-old': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 5, trajectoryId: 'traj-old' } } }));
        }
      } else if (method === 'GetCascadeTrajectorySteps') {
        // Simulate LS returning from index 0 even when startIndex=2 was requested
        const steps: any[] = [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { modifiedResponse: 'Old reply' } },
          { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
          {
            type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
            status: statusPolls === 2 ? 'CORTEX_STEP_STATUS_WAITING' : 'CORTEX_STEP_STATUS_DONE',
            requestedInteraction: { runCommand: {} },
          },
        ];
        if (statusPolls >= 3) {
          steps.push({ type: 'CORTEX_STEP_TYPE_NOTIFY_USER', notifyUser: { notificationContent: 'New reply' } });
        }
        res.end(JSON.stringify({ steps }));
      } else {
        res.end(JSON.stringify({}));
      }
    });

    const events: AgentEvent[] = [];
    await new Promise<void>(resolve => {
      runAntigravityLsTurn(
        { provider: 'antigravity', sessionId: 'casc-old', prompt: 'Continue', cwd: os.tmpdir(), permission: 'full' },
        ev => {
          events.push(ev);
          if (ev.kind === 'done') resolve();
        },
        conn,
        { pollMs: 10, disableStream: true },
      );
    });

    const texts = events.filter(e => e.kind === 'text').map(e => (e as Extract<AgentEvent, { kind: 'text' }>).text);
    expect(texts).toEqual(['New reply']);
    expect(acceptedInteraction).toEqual({
      cascadeId: 'casc-old',
      interaction: { trajectoryId: 'traj-old', stepIndex: 3, runCommand: { confirm: true } },
    });
  });

  it('rejects a desktop chat missing from the hub before sending anything', async () => {
    const methods: string[] = [];
    const conn = await startMockLs((method, _body, res) => {
      methods.push(method);
      res.end(JSON.stringify({ trajectorySummaries: {} }));
    });
    const done = await new Promise<AgentEvent>(resolve => {
      runAntigravityLsTurn(
        { provider: 'antigravity', sessionId: 'missing', prompt: 'Test', cwd: os.tmpdir() },
        ev => { if (ev.kind === 'done') resolve(ev); },
        conn, { disableStream: true },
      );
    });
    expect(methods).toEqual(['GetAllCascadeTrajectories']);
    expect(done).toMatchObject({ kind: 'done', sessionId: 'missing', isError: true, error: expect.stringContaining('could not find') });
  });

  it('cancels the cascade on stop()', async () => {
    let cancelledId: string | null = null;
    let sent = false;
    const conn = await startMockLs((method, body, res) => {
      if (method === 'CancelCascadeInvocation') {
        cancelledId = body.cascadeId;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } else if (method === 'GetAllCascadeTrajectories') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ trajectorySummaries: { 'casc-stop': { status: sent ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE', stepCount: 1, trajectoryId: 'traj-stop' } } }));
      } else if (method === 'SendUserCascadeMessage') {
        sent = true;
        res.end(JSON.stringify({}));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ steps: [] }));
      }
    });

    const events: AgentEvent[] = [];
    await new Promise<void>(resolve => {
      const run = runAntigravityLsTurn(
        { provider: 'antigravity', sessionId: 'casc-stop', prompt: 'Run forever', cwd: os.tmpdir() },
        ev => {
          events.push(ev);
          if (ev.kind === 'accepted') setTimeout(() => run.stop(), 20);
          if (ev.kind === 'done') resolve();
        },
        conn,
        { pollMs: 15, disableStream: true },
      );
    });

    await new Promise(r => setTimeout(r, 30));
    expect(cancelledId).toBe('casc-stop');
    const done = events.at(-1);
    expect(done?.kind).toBe('done');
    if (done?.kind === 'done') expect(done.stopped).toBe(true);
  });

  it('does not subscribe to a long chat, whose first update would be the whole chat', async () => {
    const methods: string[] = [];
    let polls = 0;
    const conn = await startMockLs((method, _body, res) => {
      methods.push(method);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (method === 'GetAllCascadeTrajectories') res.end(JSON.stringify({ trajectorySummaries: { long: { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: ++polls === 1 ? 16834 : 16836 } } }));
      else if (method === 'GetCascadeTrajectorySteps') res.end(JSON.stringify({ steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }, { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'New reply' } }] }));
      else res.end('{}');
    });
    const events: AgentEvent[] = [];
    await new Promise<void>(resolve => {
      runAntigravityLsTurn({ provider: 'antigravity', prompt: 'hi', sessionId: 'long', permission: 'readonly' } as any, e => { events.push(e); if (e.kind === 'done') resolve(); }, conn, { pollMs: 5 });
    });
    expect(events.filter(e => e.kind === 'text')).toEqual([{ kind: 'text', text: 'New reply' }]);
    expect(methods).not.toContain('StreamAgentStateUpdates');
  });
});
