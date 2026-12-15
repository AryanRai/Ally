import type { AgentProvider } from './types.js';

export const AGENT_PROVIDERS = ['claude', 'codex', 'antigravity', 'grok'] as const satisfies readonly AgentProvider[];
/** Notch / Study / sidebar discovery order. Codex first matches the existing watch list. */
export const DISCOVERY_PROVIDERS = ['codex', 'claude', 'antigravity', 'grok'] as const satisfies readonly AgentProvider[];

export const AGENT_DISPLAY_NAME: Record<AgentProvider, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  grok: 'Grok Build',
};

export function isAgentProvider(value: unknown): value is AgentProvider {
  return (AGENT_PROVIDERS as readonly string[]).includes(value as string);
}

export const CHAT_KEY_RE = /^(claude|codex|antigravity|grok):([\w.-]{1,200})$/;

export function parseChatKey(key: string): { provider: AgentProvider; id: string } | undefined {
  const match = CHAT_KEY_RE.exec(key);
  return match ? { provider: match[1] as AgentProvider, id: match[2] } : undefined;
}
