import { useEffect, useState } from 'react';
import type { ClaudeAccountsSnapshot } from '../../../electron/agent/claudeAccounts';

/** Claude Code account profiles: one CLAUDE_CONFIG_DIR each, shared chat history, limit failover. */
export default function ClaudeAccountSettings() {
  const api = window.pip?.agent?.claudeAccounts;
  const [data, setData] = useState<ClaudeAccountsSnapshot>();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!api) return;
    void api.list().then(setData).catch(e => setError(String(e)));
    return api.onChanged(setData);
  }, [api]);
  if (!api) return null;
  const run = async (operation: () => Promise<ClaudeAccountsSnapshot>) => {
    setBusy(true); setError('');
    try { setData(await operation()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const locked = busy || !!data?.signingIn;
  return <section className="space-y-2 rounded-lg border border-white/10 p-3 text-xs" aria-label="Claude accounts">
    <h4 className="font-medium">Claude accounts</h4>
    <p className="text-[11px] opacity-70">Add a profile for each Claude subscription and sign in with Claude Code’s own login. Selecting an account applies to new chats. All accounts share one chat history, so any chat can continue on any account.</p>
    {data && <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-0.5" checked={data.autoSwitch !== false} disabled={busy} onChange={e => void run(() => api.autoSwitch(e.target.checked))} />
      <span>Switch accounts automatically when one reaches its usage limit<span className="block text-[11px] opacity-70">The chat continues on your next available account. A reply cut off mid-way picks up where it stopped.</span></span>
    </label>}
    {data?.accounts.map(account => {
      const status = data.status[account.id];
      return <div key={account.id} className="space-y-1 border-t border-white/10 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{account.label}</span>
          <button disabled={locked} onClick={() => void run(() => api.select(account.id))} className="underline">
            {data.selected === account.id ? 'Selected for new chats' : 'Use for new chats'}
          </button>
          <button disabled={locked} onClick={() => void run(() => api.check(account.id))} className="underline">Check</button>
          {account.id !== 'default' && <>
            <button disabled={locked} onClick={() => void run(() => api.login(account.id))} className="underline">Sign in…</button>
            <button disabled={locked || data.selected === account.id} onClick={() => void run(() => api.remove(account.id))} className="underline">Remove profile</button>
          </>}
        </div>
        <p>{status ? `${status.state.replace('_', ' ')}${status.email ? ` · ${status.email}` : ''}${status.plan ? ` · ${status.plan}` : ''}` : 'Sign-in not checked'}</p>
        {status?.resetsAt && <p className="opacity-70">Resets {new Date(status.resetsAt).toLocaleString()}</p>}
        {status?.message && <p>{status.message}</p>}
      </div>;
    })}
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void run(async () => { const result = await api.add(label); setLabel(''); return result; }); }}>
      <input aria-label="New Claude account label" value={label} maxLength={80} onChange={e => setLabel(e.target.value)} placeholder="Account label" className="min-w-0 flex-1 rounded border border-white/10 bg-transparent px-2 py-1" />
      <button disabled={busy || !label.trim()}>Add profile</button>
    </form>
    {data?.signingIn && <p>Finish signing in in the Claude Code window. Ally checks the profile when it closes.</p>}
    <p className="text-[11px] opacity-70">Ally never reads or copies credentials. Removing a profile keeps its login and history on disk.</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
