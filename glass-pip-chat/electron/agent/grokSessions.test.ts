import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanGrokUserText,
  listGrokSessions,
  loadGrokSession,
  loadGrokSessionAsync,
  scanRunningGrokSessions,
} from './grokSessions.js';

const dirs: string[] = [];
function makeHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ally-grok-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('grokSessions', () => {
  it('extracts user_query text cleanly', () => {
    expect(cleanGrokUserText('<timestamp>Tuesday, Dec 8, 2026</timestamp>\n<user_query>\nconnect to antigravity\n</user_query>')).toBe('connect to antigravity');
  });

  it('lists and loads Grok Build desktop sessions from agent-host-daemon', async () => {
    const home = makeHome();
    const id = 'd3b153aa-fb4e-4f82-90e1-3285f55ab25b';
    const metaDir = path.join(home, '.grok', 'agent-host-daemon', 'sessions', id);
    const transcriptDir = path.join(home, '.grok', 'agent-host-daemon', 'projects', 'C-Users-demo-Ally', 'agent-transcripts', id);
    fs.mkdirSync(metaDir, { recursive: true });
    fs.mkdirSync(transcriptDir, { recursive: true });

    fs.writeFileSync(path.join(metaDir, 'meta.json'), JSON.stringify({
      sessionId: id,
      title: 'Antigravity connection project',
      createdAtMs: 1796732875201,
      updatedAtMs: 1796733051217,
      workspacePaths: ['C:\\Users\\demo\\Ally'],
      isArchived: false,
    }));
    fs.writeFileSync(path.join(transcriptDir, `${id}.jsonl`), [
      JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: '<timestamp>Tuesday, Dec 8, 2026, 11:26 PM (UTC+11)</timestamp>\n<user_query>\nconnect to antigravity\n</user_query>' }] } }),
      JSON.stringify({ role: 'assistant', message: { content: [{ type: 'text', text: 'Inspecting Ally.' }, { type: 'tool_use', name: 'Read', input: { path: 'sessions.ts' } }] } }),
      JSON.stringify({ role: 'assistant', message: { content: [{ type: 'text', text: 'Done!' }] } }),
    ].join('\n'));

    const list = listGrokSessions(10, home);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      provider: 'grok',
      id,
      title: 'Antigravity connection project',
      cwd: 'C:\\Users\\demo\\Ally',
    });

    const snap = loadGrokSession(id, undefined, home);
    expect(snap.running).toBe(false);
    expect(snap.title).toBe('Antigravity connection project');
    expect(snap.cwd).toBe('C:\\Users\\demo\\Ally');
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[0]).toMatchObject({ role: 'user', content: 'connect to antigravity' });
    expect(snap.messages[1].content).toContain('Inspecting Ally.');
    expect(snap.messages[1].content).toContain('Done!');

    const unchanged = await loadGrokSessionAsync(id, snap.revision, home);
    expect(unchanged.unchanged).toBe(true);
  });

  it('lists and loads Grok CLI sessions and detects active runs', async () => {
    const home = makeHome();
    const id = 'cli-session-1234';
    const sessionDir = path.join(home, '.grok', 'sessions', encodeURIComponent('C:\\Users\\demo\\Repo'), id);
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(path.join(sessionDir, 'summary.json'), JSON.stringify({
      title: 'CLI refactor',
      cwd: 'C:\\Users\\demo\\Repo',
      updated_at: Date.now(),
    }));
    fs.writeFileSync(path.join(sessionDir, 'updates.jsonl'), [
      JSON.stringify({ type: 'user_message', text: 'Refactor parser', timestamp: Date.now() }),
    ].join('\n'));
    fs.writeFileSync(path.join(home, '.grok', 'active_sessions.json'), JSON.stringify([id]));

    const list = listGrokSessions(10, home);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ provider: 'grok', id, title: 'CLI refactor', cwd: 'C:\\Users\\demo\\Repo' });

    const scanned = await scanRunningGrokSessions(home, Date.now());
    expect(scanned).toHaveLength(1);
    expect(scanned[0].running).toBe(true);
  });
});
