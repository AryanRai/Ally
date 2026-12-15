import { claudeAccounts } from './claudeAccounts.js';
import type { AgentEvent, AgentRunOptions } from './types.js';

type Run = { stop: () => void };
type Accounts = Pick<typeof claudeAccounts, 'autoSwitch' | 'next' | 'label' | 'limited' | 'bind'>;

export const CLAUDE_CONTINUE_PROMPT = 'Your previous reply was cut off because the Claude account reached its usage limit; this turn runs on another of my accounts. Continue exactly where you stopped. Do not repeat work or text you already finished.';

/**
 * One Claude turn that keeps the same conversation going across accounts. History is shared
 * between profiles, so the next account resumes the same session id. A turn refused before Claude
 * recorded it is sent again; a turn it recorded continues with a short continuation prompt.
 */
export function runClaudeTurnCycling<R extends Run>(
  opts: AgentRunOptions,
  emit: (ev: AgentEvent) => void,
  start: (opts: AgentRunOptions, emit: (ev: AgentEvent) => void) => R,
  accounts: Accounts = claudeAccounts,
): R {
  const tried = new Set<string>();
  let stopped = false, sessionId = opts.sessionId;
  let current!: R;
  const launch = (o: AgentRunOptions) => {
    const account = o.claudeAccountId ?? 'default';
    tried.add(account);
    let recorded = !!o.sessionId;
    current = start(o, ev => {
      if (ev.kind === 'session') { sessionId = ev.sessionId; recorded = true; if (!o.ephemeral) try { accounts.bind(ev.sessionId, account); } catch { /* metadata only */ } }
      if (ev.kind === 'done' && ev.usageLimit && !stopped && !ev.stopped && !o.ephemeral) {
        try { accounts.limited(account); } catch { /* observation only */ }
        const next = accounts.autoSwitch() ? accounts.next(tried) : undefined;
        if (next) {
          const cutOff = recorded && !!sessionId;
          emit({ kind: 'stderr', text: `${accounts.label(account)} reached its usage limit · ${cutOff ? 'continuing' : 'sending'} on ${accounts.label(next)}` });
          launch({ ...o, sessionId: sessionId ?? o.sessionId, claudeAccountId: next,
            ...(cutOff ? { prompt: CLAUDE_CONTINUE_PROMPT, images: undefined, resumeToken: undefined } : {}) });
          return;
        }
        if (accounts.autoSwitch()) ev = { ...ev, error: `${ev.error ?? 'Usage limit reached.'} All your Claude accounts have reached their usage limits; add or sign into another in Settings → Agents.` };
      }
      emit(ev);
    });
  };
  launch(opts);
  return new Proxy({} as R, {
    get: (_target, key) => {
      if (key === 'stop') return () => { stopped = true; current.stop(); };
      const value = (current as any)[key];
      return typeof value === 'function' ? value.bind(current) : value;
    },
  });
}
