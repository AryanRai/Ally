import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  antigravityTurnPending,
  antigravityDesktopRunning,
  cleanAntigravityUserText,
  listAntigravitySessions,
  loadAntigravitySession,
  loadAntigravitySessionAsync,
  scanRunningAntigravitySessions,
} from './antigravitySessions.js';

const dirs: string[] = [];
function makeHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ally-antigravity-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('antigravitySessions', () => {
  it('treats stopped desktop and transcript states as finished', () => {
    expect(antigravityDesktopRunning('CASCADE_RUN_STATUS_IDLE')).toBe(false);
    expect(antigravityDesktopRunning('CASCADE_RUN_STATUS_CANCELLED')).toBe(false);
    expect(antigravityDesktopRunning('CASCADE_RUN_STATUS_RUNNING')).toBe(true);
    expect(antigravityDesktopRunning('CASCADE_RUN_STATUS_WAITING_FOR_USER')).toBe(true);
    for (const status of ['STOPPED', 'CANCELLED', 'ERROR']) {
      expect(antigravityTurnPending([{ type: 'USER_INPUT', status }])).toBe(false);
      expect(antigravityTurnPending([{ type: 'PLANNER_RESPONSE', status, tool_calls: [{ name: 'tool' }] }])).toBe(false);
    }
  });

  it('extracts USER_REQUEST text cleanly', () => {
    expect(cleanAntigravityUserText('<USER_REQUEST>\nFix the bug\n</USER_REQUEST>\n<ADDITIONAL_METADATA>time</ADDITIONAL_METADATA>')).toBe('Fix the bug');
  });

  it('lists and loads desktop Antigravity sessions with annotation title, tools, thinking, and usage', async () => {
    const home = makeHome();
    const id = '11111111-2222-3333-4444-555555555555';
    const logsDir = path.join(home, '.gemini', 'antigravity', 'brain', id, '.system_generated', 'logs');
    const annDir = path.join(home, '.gemini', 'antigravity', 'annotations');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(annDir, { recursive: true });
    fs.writeFileSync(path.join(annDir, `${id}.pbtxt`), 'title:"Antigravity test session" last_user_view_time:{seconds:1796734453}');
    fs.writeFileSync(path.join(logsDir, 'transcript_full.jsonl'), [
      JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-08T12:00:00Z', content: '<USER_REQUEST>\nHello Antigravity\n</USER_REQUEST>' }),
      JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-08T12:00:01Z', content: '<USER_REQUEST>\nHello Antigravity\n</USER_REQUEST>' }),
      JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-08T12:00:02Z', thinking: 'Checking files', input_tokens: 100, output_tokens: 40, tool_calls: [{ name: 'read_file', args: { Path: '/tmp/a.ts' } }] }),
      JSON.stringify({ step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-12-08T12:00:03Z', content: 'file contents' }),
      JSON.stringify({ step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-08T12:00:04Z', content: 'All set!' }),
    ].join('\n'));

    const list = listAntigravitySessions(10, home);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ provider: 'antigravity', id, title: 'Antigravity test session' });

    const snap = loadAntigravitySession(id, undefined, home);
    expect(snap.running).toBe(false);
    expect(snap.title).toBe('Antigravity test session');
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[0]).toMatchObject({ role: 'user', content: 'Hello Antigravity' });
    expect(snap.messages[1].role).toBe('assistant');
    expect(snap.messages[1].content).toBe('All set!');
    expect(snap.messages[1].segments?.map(s => s.type)).toEqual(['thinking', 'tool', 'text']);
    expect(snap.messages[1].segments?.[1].toolExecution).toMatchObject({ name: 'read_file', status: 'success', result: 'file contents' });

    const asyncSnap = await loadAntigravitySessionAsync(id, snap.revision, home);
    expect(asyncSnap.unchanged).toBe(true);
  });

  it('detects running Antigravity turns', async () => {
    const home = makeHome();
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const logsDir = path.join(home, '.gemini', 'antigravity', 'brain', id, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const nowIso = new Date().toISOString();
    fs.writeFileSync(path.join(logsDir, 'transcript_full.jsonl'), [
      JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: nowIso, content: '<USER_REQUEST>\nRun build\n</USER_REQUEST>' }),
      JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: nowIso, tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] }),
      JSON.stringify({ step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'RUNNING', created_at: nowIso, content: 'Running...' }),
    ].join('\n'));

    expect(antigravityTurnPending([{ type: 'GENERIC', source: 'MODEL', status: 'RUNNING' }])).toBe(true);
    const scanned = await scanRunningAntigravitySessions(home, Date.now());
    expect(scanned).toHaveLength(1);
    expect(scanned[0].running).toBe(true);
    expect(scanned[0].summary.title).toBe('Run build');
  });

  it('does not treat prose mentioning workspace path as a working folder', () => {
    const home = makeHome();
    const logs = path.join(home, '.gemini', 'antigravity', 'brain', 'prose-cwd', '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'transcript.jsonl'), [
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>Check docs</USER_REQUEST>', created_at: '2026-12-08T12:00:00Z' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Enforces strict workspace path validation to block directory traversal[6].', created_at: '2026-12-08T12:00:05Z' }),
    ].join('\n'));
    const snap = loadAntigravitySession('prose-cwd', undefined, home);
    expect(snap.cwd).toBeUndefined();
  });
});
