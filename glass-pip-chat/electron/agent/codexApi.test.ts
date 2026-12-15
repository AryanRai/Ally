import { describe, expect, it, vi } from 'vitest';
vi.mock('./codexDiscovery.js', () => ({ codexRolloutPaths: (id: string) => id === 'none' ? [] : [`/sessions/${id}.jsonl`] }));
import { assertAllowedProvider, codexThreadProvider, rememberCodexProvider, isCodexApiChat } from './codexApi';

const meta = (provider: string) => `{"type":"session_meta","payload":{"id":"x","model_provider":"${provider}","base_instructions":{"text":"${'long '.repeat(5000)}`;
describe('Codex chat providers', () => {
  it('reads the provider from a rollout whose first line is cut off', () => {
    expect(codexThreadProvider('t-api', () => meta('vercel'))).toBe('vercel');
    expect(isCodexApiChat('t-api')).toBe(true);
    expect(codexThreadProvider('t-plan', () => meta('openai'))).toBe('openai');
    expect(isCodexApiChat('t-plan')).toBe(false);
  });
  it('prefers what the chat list reported', () => {
    rememberCodexProvider('listed', 'vercel');
    expect(codexThreadProvider('listed', () => meta('openai'))).toBe('vercel');
  });
  it('only continues plan and Vercel chats', () => {
    rememberCodexProvider('azure-chat', 'azure');
    expect(() => assertAllowedProvider('azure-chat')).toThrow(/only continues plan chats and Vercel API chats/);
    expect(() => assertAllowedProvider('listed')).not.toThrow();
    expect(() => assertAllowedProvider('none')).not.toThrow();
    expect(() => assertAllowedProvider(undefined)).not.toThrow();
  });
});
