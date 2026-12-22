import type { AgentProvider } from '@/types/agent';

/** One colour per engine, matching the phone (`ChatKey.color`), so a chat's engine reads at a glance. Not brand marks. */
export const ENGINE_COLOR: Record<AgentProvider, string> = {
  claude: '#E3906F', // clay
  codex: '#72A7FF', // sky
  antigravity: '#B79CFF', // violet
  grok: '#C8CDD6', // silver
};

/** Robot runs sit in the same list as engine chats. */
const ROBOT_COLOR = '#5EEAD4';

export const engineColor = (provider?: string | null): string | undefined =>
  provider === 'robot' ? ROBOT_COLOR : provider && provider in ENGINE_COLOR ? ENGINE_COLOR[provider as AgentProvider] : undefined;
