import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

type AppState = { claude: boolean | null; codex: boolean | null; antigravity?: boolean | null };

const label = (v: boolean | null | undefined) => (v == null ? 'not installed' : v ? 'added' : 'not added');

/**
 * Cross-chat tools (ally_chats MCP server). Ally's own agent runs always get
 * them; this button also registers them in the Claude Code and Codex apps
 * (user-level config), which the Codex desktop route needs. Only on click.
 */
export default function ChatsMcpSettings({ muted, box }: { muted: string; box: string }) {
  const api = window.pip?.chatsMcp;
  const [status, setStatus] = useState<{ running: boolean; port?: number; tools: string[]; indexed: number } | null>(null);
  const [apps, setApps] = useState<AppState | null>(null);
  const [cloud, setCloud] = useState<{ enabled: boolean; available: boolean; url?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    if (!api) return;
    void api.cloudStatus().then(setCloud).catch(() => {});
    void api.status().then(setStatus);
    void api.appStatus().then(setApps).catch(() => {});
  }, [api]);

  if (!api) return null;
  const added = apps?.claude || apps?.codex || apps?.antigravity;

  const act = async (fn: () => Promise<unknown>, done: (r: unknown) => string) => {
    setBusy(true);
    setMessage(undefined);
    try {
      const r = await fn();
      setMessage(done(r));
      setApps(await api.appStatus());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <span className={cn('text-xs block', muted)}>Cross-chat tools</span>
      <p className={cn('text-[11px] leading-snug', muted)}>
        Lets any chat find, read and forward to your other Claude Code, Codex and Antigravity chats, e.g. “send this to my latest Ally dev chat”.
        {' '}{status?.running ? `Running on this computer only (port ${status.port}).` : 'Starting…'}
      </p>
      <p className={cn('text-[11px]', muted)}>
        In the apps: Claude Code {label(apps?.claude)} · Codex {label(apps?.codex)} · Antigravity {label(apps?.antigravity)}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy || !status?.running}
          className={cn('rounded-sm border px-2 py-0.5 text-[11px] disabled:opacity-50', box)}
          title="Adds the ally_chats server to your user-level Claude Code, Codex and Antigravity settings, so it also works when you use those apps directly"
          onClick={() => void act(() => api.addToApps(), r => {
            const res = r as { claude: string; codex: string; antigravity?: string };
            return `Claude Code: ${res.claude} · Codex: ${res.codex} · Antigravity: ${res.antigravity}. Restart those apps to pick it up.`;
          })}
        >
          {added ? 'Refresh app connections' : 'Connect desktop apps'}
        </button>
        {added && (
          <button type="button" disabled={busy} className={cn('rounded-sm border px-2 py-0.5 text-[11px] disabled:opacity-50', box)}
            onClick={() => void act(() => api.removeFromApps(), () => 'Removed from the apps.')}>
            Remove
          </button>
        )}
        {busy && <LoaderCircle className="size-3 animate-spin" />}
      </div>
      <p className={cn('text-[11px] leading-snug', muted)}>
        Dots and Claude Duet can use Ally’s cloud connector to search, read and message these chats while this computer and Ally are online.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={busy || !cloud?.available}
          className={cn('rounded-sm border px-2 py-0.5 text-[11px] disabled:opacity-50', box)}
          onClick={() => void act(async () => {
            const next = await api.setCloudEnabled(!cloud?.enabled);
            setCloud(next);
          }, () => cloud?.enabled ? 'Cloud connector disabled.' : 'Cloud connector enabled. Copy its URL into your Dots plugin or Claude custom connector settings.')}>
          {cloud?.enabled ? 'Disable cloud connector' : 'Enable cloud connector'}
        </button>
        {cloud?.url && <button type="button" className={cn('rounded-sm border px-2 py-0.5 text-[11px]', box)}
          onClick={() => void act(() => navigator.clipboard.writeText(cloud.url!), () => 'Connector URL copied. Keep this private because it grants access to your chats.')}>
          Copy connector URL
        </button>}
      </div>
      {cloud && !cloud.available && <p className={cn('text-[11px]', muted)}>Configure Ally’s cloud connection to enable the connector.</p>}
      {message && <p className={cn('text-[11px]', muted)}>{message}</p>}
    </div>
  );
}
