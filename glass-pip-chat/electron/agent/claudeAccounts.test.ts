import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ClaudeAccounts, claudeProfileEnvironment, claudeRateLimitRejection, shareClaudeHistory, CLAUDE_LIMIT_TEXT } from './claudeAccounts';
import { runClaudeTurnCycling, CLAUDE_CONTINUE_PROMPT } from './claudeCycle';
import type { AgentEvent, AgentRunOptions } from './types';

const dirs: string[] = [];
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ally-claude-acct-')); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe('Claude account profiles', () => {
  it('shares history through junctions and copies settings, never credentials', () => {
    const shared = temp(), home = path.join(temp(), 'profile');
    fs.mkdirSync(path.join(shared, 'projects', 'p'), { recursive: true });
    fs.writeFileSync(path.join(shared, 'projects', 'p', 's.jsonl'), '{}');
    fs.writeFileSync(path.join(shared, 'settings.json'), '{"a":1}');
    fs.writeFileSync(path.join(shared, '.credentials.json'), 'secret');
    shareClaudeHistory(home, shared);
    expect(fs.readFileSync(path.join(home, 'projects', 'p', 's.jsonl'), 'utf8')).toBe('{}');
    expect(fs.lstatSync(path.join(home, 'projects')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')).toBe('{"a":1}');
    expect(fs.existsSync(path.join(home, '.credentials.json'))).toBe(false);
    shareClaudeHistory(home, shared); // idempotent
    expect(() => shareClaudeHistory(shared, shared)).toThrow();
  });

  it('routes by chat, skips limited accounts and persists metadata', () => {
    const file = path.join(temp(), 'claude-accounts.json');
    const accounts = new ClaudeAccounts(); accounts.configure(file);
    const work = accounts.add('Work');
    accounts.bind('session-1', work.id);
    expect(accounts.route('session-1')).toBe(work.id);
    accounts.limited(work.id, Date.now() + 60_000);
    expect(accounts.route('session-1')).toBe('default');
    accounts.setAutoSwitch(false);
    expect(accounts.route('session-1')).toBe(work.id);
    const reloaded = new ClaudeAccounts(); reloaded.configure(file);
    expect(reloaded.list().map(a => a.label)).toEqual(['Existing Claude login', 'Work']);
    expect(() => reloaded.remove('default')).toThrow();
  });

  it('builds a profile environment without inherited credentials', () => {
    const env = claudeProfileEnvironment({ ANTHROPIC_API_KEY: 'k', PATH: 'p' }, 'C:/profile');
    expect(env).toEqual({ PATH: 'p', CLAUDE_CONFIG_DIR: 'C:/profile' });
    expect(claudeProfileEnvironment({ ANTHROPIC_API_KEY: 'k' }, undefined)).toEqual({ ANTHROPIC_API_KEY: 'k' });
  });

  it('reads structured rejections and the CLI limit wording', () => {
    expect(claudeRateLimitRejection({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1_900_000_000 } })).toEqual({ resetsAt: 1_900_000_000_000 });
    expect(claudeRateLimitRejection({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning' } })).toBeUndefined();
    expect(CLAUDE_LIMIT_TEXT.test("You've hit your limit · resets 3pm")).toBe(true);
    expect(CLAUDE_LIMIT_TEXT.test('Claude AI usage limit reached|1734567890')).toBe(true);
  });
});

describe('runClaudeTurnCycling', () => {
  const accounts = (ids: string[]) => {
    const limited: string[] = [];
    return { limited, api: { autoSwitch: () => true, label: (id: string) => id, limited: (id: string) => { limited.push(id); }, bind: () => {},
      next: (tried: Set<string>) => ids.find(id => !tried.has(id) && !limited.includes(id)) } };
  };
  const opts: AgentRunOptions = { provider: 'claude', prompt: 'do it', cwd: '.', claudeAccountId: 'default' };

  it('continues a recorded turn on the next account with the continuation prompt', () => {
    const starts: AgentRunOptions[] = [], events: AgentEvent[] = [];
    const { api, limited } = accounts(['default', 'b']);
    runClaudeTurnCycling(opts, ev => events.push(ev), (o, emit) => {
      starts.push(o);
      if (starts.length === 1) { emit({ kind: 'session', sessionId: 'sess' }); emit({ kind: 'done', isError: true, usageLimit: true, error: 'limit' }); }
      else emit({ kind: 'done' });
      return { stop: () => {} };
    }, api);
    expect(limited).toEqual(['default']);
    expect(starts[1]).toMatchObject({ claudeAccountId: 'b', sessionId: 'sess', prompt: CLAUDE_CONTINUE_PROMPT });
    expect(events.filter(e => e.kind === 'done')).toEqual([{ kind: 'done' }]);
  });

  it('resends an unrecorded new chat and reports when every account is limited', () => {
    const starts: AgentRunOptions[] = [], events: AgentEvent[] = [];
    const { api } = accounts(['default', 'b']);
    runClaudeTurnCycling(opts, ev => events.push(ev), (o, emit) => {
      starts.push(o); emit({ kind: 'done', isError: true, usageLimit: true, error: 'limit' }); return { stop: () => {} };
    }, api);
    expect(starts.map(s => [s.claudeAccountId, s.prompt])).toEqual([['default', 'do it'], ['b', 'do it']]);
    expect((events.at(-1) as any).error).toMatch(/All your Claude accounts/);
  });

  it('never switches after a stop', () => {
    const starts: AgentRunOptions[] = [];
    const { api } = accounts(['default', 'b']);
    let emitLater!: (ev: AgentEvent) => void;
    const run = runClaudeTurnCycling(opts, () => {}, (o, emit) => { starts.push(o); emitLater = emit; return { stop: () => {} }; }, api);
    run.stop();
    emitLater({ kind: 'done', isError: true, usageLimit: true });
    expect(starts).toHaveLength(1);
  });
});
