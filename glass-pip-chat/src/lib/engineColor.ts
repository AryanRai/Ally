import type { AgentProvider } from '@/types/agent';

/** One colour per engine, matching the phone (`ChatKey.color`), so a chat's engine reads at a glance. Not brand marks. */
export const ENGINE_COLOR: Record<AgentProvider, string> = {
  claude: '#E3906F', // clay
  codex: '#72A7FF', // sky
  antigravity: '#B79CFF', // violet
  grok: '#C8CDD6', // silver
};

export const engineColor = (provider?: string | null): string | undefined =>
  provider && provider in ENGINE_COLOR ? ENGINE_COLOR[provider as AgentProvider] : undefined;
