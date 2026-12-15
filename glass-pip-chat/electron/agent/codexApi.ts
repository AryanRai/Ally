import fs from 'node:fs';
import { codexRolloutPaths } from './codexDiscovery.js';

/**
 * Codex chats run on one of two providers: the user's plan (`openai`, ChatGPT login) or the Vercel AI
 * Gateway (`vercel`, API billing). A chat keeps the provider it was started on. API chats always run on
 * Vercel through the default Codex home, never on a plan account, and no other provider is used.
 */
export const PLAN_PROVIDER = 'openai';
export const API_PROVIDER = 'vercel';
/** The providers Ally lists and runs. Codex's own list shows only the configured one unless asked. */
export const ALLOWED_PROVIDERS = [PLAN_PROVIDER, API_PROVIDER];

const known = new Map<string, string>();
export function rememberCodexProvider(id: string, provider: unknown) {
  if (typeof provider === 'string' && provider) known.set(id, provider);
}

/** The provider a thread was started on, from the listing or its rollout's first line (read-only). */
export function codexThreadProvider(id: string, read: (file: string) => string | undefined = firstLine): string | undefined {
  const cached = known.get(id);
  if (cached) return cached;
  for (const file of codexRolloutPaths(id) ?? []) {
    try {
      // The session_meta line carries long base instructions, so read the field rather than parse a cut line.
      const provider = /"model_provider"\s*:\s*"([^"]+)"/.exec(read(file) ?? '')?.[1];
      if (provider) { known.set(id, provider); return provider; }
    } catch { /* Try the next rollout. */ }
  }
  return undefined;
}
export const isCodexApiChat = (id?: string) => !!id && codexThreadProvider(id) === API_PROVIDER;

/** Refuses a chat on any provider but the plan or Vercel. Unknown (not yet recorded) means the plan. */
export function assertAllowedProvider(id?: string) {
  const provider = id ? codexThreadProvider(id) : undefined;
  if (provider && !ALLOWED_PROVIDERS.includes(provider))
    throw Error(`This Codex chat runs on "${provider}". Ally only continues plan chats and Vercel API chats, so nothing was sent.`);
}

function firstLine(file: string): string | undefined {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(65536);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const text = buffer.subarray(0, read).toString('utf8');
    const end = text.indexOf('\n');
    return end >= 0 ? text.slice(0, end) : text;
  } finally { fs.closeSync(fd); }
}
