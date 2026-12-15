// Claude Code account profiles, the Claude counterpart of codexAccounts.ts.
// Each extra account is its own CLAUDE_CONFIG_DIR, so the CLI keeps that account's login there
// (Ally never reads or moves credentials). Conversation history and shared configuration are
// junctions to the original ~/.claude, so a chat can continue on whichever account has allowance.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const PROFILE_DIR = /[\\/]claude-profiles[\\/][0-9a-f-]{36}[\\/]?$/i;

/** The original Claude home; never a profile, even when Ally itself was launched from one. */
export const sharedClaudeHome = () => {
  const inherited = process.env.CLAUDE_CONFIG_DIR;
  return inherited && !PROFILE_DIR.test(path.resolve(inherited)) ? inherited : path.join(os.homedir(), '.claude');
};

/** History and tools follow the chat; credentials, caches and per-account state do not. */
const SHARED_DIRS = ['projects', 'file-history', 'todos', 'tasks', 'plans', 'shell-snapshots', 'agents', 'commands', 'skills', 'plugins', 'output-styles', 'hooks'];
const SHARED_FILES = ['settings.json', 'CLAUDE.md'];
const same = (a: string, b: string) => path.resolve(a).replace(/[\\/]+$/, '').toLowerCase() === path.resolve(b).replace(/[\\/]+$/, '').toLowerCase();

export function shareClaudeHistory(home: string, shared = sharedClaudeHome()) {
  if (same(home, shared)) throw Error('A Claude account profile cannot be its own shared history home.');
  fs.mkdirSync(home, { recursive: true });
  for (const dir of SHARED_DIRS) {
    const target = path.join(shared, dir), link = path.join(home, dir);
    if (dir !== 'projects' && !fs.existsSync(target)) continue;
    fs.mkdirSync(target, { recursive: true });
    let stat: fs.Stats | undefined;
    try { stat = fs.lstatSync(link); } catch { /* missing */ }
    if (stat?.isSymbolicLink()) {
      if (same(fs.readlinkSync(link).replace(/^\\\\\?\\/, ''), target)) continue;
      fs.unlinkSync(link);
    } else if (stat?.isDirectory()) {
      // A profile's own earlier history is merged once; its folder is kept beside the link.
      fs.cpSync(link, target, { recursive: true, force: false, errorOnExist: false });
      fs.renameSync(link, `${link}.isolated-${Date.now()}`);
    }
    fs.symlinkSync(target, link, 'junction');
  }
  for (const file of SHARED_FILES) {
    const source = path.join(shared, file), copy = path.join(home, file);
    try {
      const from = fs.statSync(source);
      let to: fs.Stats | undefined; try { to = fs.statSync(copy); } catch { /* missing */ }
      if (!to || to.mtimeMs < from.mtimeMs) fs.copyFileSync(source, copy);
    } catch { /* optional */ }
  }
}

/** Environment for one profile: its own config dir, and no inherited credentials that would override it. */
export function claudeProfileEnvironment(base: NodeJS.ProcessEnv, home: string | undefined): NodeJS.ProcessEnv {
  const env = { ...base };
  if (!home) return env;
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR']) delete env[key];
  env.CLAUDE_CONFIG_DIR = home;
  return env;
}

export interface ClaudeAccountProfile { id: string; label: string }
export interface ClaudeAccountStatus {
  id: string;
  checkedAt: number;
  state: 'unknown' | 'signed_out' | 'ready' | 'limited' | 'unavailable';
  email?: string;
  plan?: string;
  /** When the rejecting window resets, if Claude reported it. */
  resetsAt?: number;
  message?: string;
}
export interface ClaudeAccountsSnapshot { accounts: ClaudeAccountProfile[]; selected: string; status: Record<string, ClaudeAccountStatus>; autoSwitch: boolean; signingIn?: string }
type State = { version: 1; accounts: ClaudeAccountProfile[]; selected: string; affinity: Record<string, string>; status: Record<string, ClaudeAccountStatus>; autoSwitch?: boolean };

const LIMIT_RETRY_MS = 30 * 60_000;
const initial = (): State => ({ version: 1, accounts: [], selected: 'default', affinity: {}, status: {} });
const validId = (id: unknown): id is string => typeof id === 'string' && (id === 'default' || /^[0-9a-f-]{36}$/.test(id));
const validSession = (id: string) => /^[\w-]{1,200}$/.test(id);

export class ClaudeAccounts {
  private state = initial();
  private file?: string;
  private shared = new Set<string>();
  readonly uses = new Map<string, number>();
  readonly logins = new Set<string>();

  configure(file: string) {
    let state = initial();
    try {
      state = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (state.version !== 1 || !Array.isArray(state.accounts) || state.accounts.length > 20
        || state.accounts.some(a => !validId(a.id) || a.id === 'default' || typeof a.label !== 'string' || !a.label.trim() || a.label.length > 80)
        || typeof state.affinity !== 'object' || typeof state.status !== 'object'
        || ![...Object.values(state.affinity), state.selected].every(id => id === 'default' || state.accounts.some(a => a.id === id))) throw Error('invalid');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('Cannot read Claude account profiles. Restore the profile metadata before sending; no account was substituted.');
      state = initial();
    }
    this.file = file; this.state = state;
  }
  private save(next: State) {
    this.state = next;
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(next, null, 2), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }
  list(): ClaudeAccountProfile[] { return [{ id: 'default', label: 'Existing Claude login' }, ...this.state.accounts.map(a => ({ ...a }))]; }
  snapshot(): ClaudeAccountsSnapshot { return { accounts: this.list(), selected: this.state.selected, status: structuredClone(this.state.status), autoSwitch: this.autoSwitch() }; }
  autoSwitch() { return this.state.autoSwitch !== false; }
  setAutoSwitch(on: boolean) { this.save({ ...this.state, autoSwitch: !!on }); }
  require(id: string) {
    if (!validId(id) || !this.list().some(a => a.id === id)) throw Error('This Claude account profile is unavailable. Select a profile explicitly; your draft is kept.');
    return id;
  }
  label(id: string) { return this.list().find(a => a.id === id)?.label ?? 'another account'; }
  available(id: string, now = Date.now()) {
    if (!this.list().some(a => a.id === id) || this.logins.has(id)) return false;
    const status = this.state.status[id];
    if (status?.state === 'signed_out') return false;
    if (status?.state !== 'limited') return true;
    return status.resetsAt && status.resetsAt > status.checkedAt ? status.resetsAt <= now : now - status.checkedAt > LIMIT_RETRY_MS;
  }
  next(tried: Set<string>, now = Date.now()) { return this.list().map(a => a.id).find(id => !tried.has(id) && this.available(id, now)); }
  add(label: string) {
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 80 || this.state.accounts.length >= 20) throw Error('Enter an account label (1–80 characters; up to 20 profiles).');
    const account = { id: randomUUID(), label: label.trim() };
    this.save({ ...this.state, accounts: [...this.state.accounts, account] });
    return account;
  }
  remove(id: string) {
    this.require(id);
    if (this.uses.get(id) || this.logins.has(id)) throw Error('Finish this profile’s active replies or sign-in first.');
    if (id === 'default' || this.state.selected === id) throw Error('Keep the original login and the profile selected for new chats. Credentials and history are never deleted here.');
    const status = { ...this.state.status }; delete status[id];
    const affinity = Object.fromEntries(Object.entries(this.state.affinity).filter(([, owner]) => owner !== id));
    this.save({ ...this.state, accounts: this.state.accounts.filter(a => a.id !== id), status, affinity });
  }
  select(id: string) { this.require(id); this.save({ ...this.state, selected: id }); }
  owner(session: string) { return this.state.affinity[session]; }
  bind(session: string, id: string) {
    this.require(id);
    if (!validSession(session)) return;
    if (this.owner(session) !== id) this.save({ ...this.state, affinity: { ...this.state.affinity, [session]: id } });
  }
  /** Explicit choice, else the chat's last account, else the selection; skipping a limited account when allowed. */
  route(session?: string, requested?: string): string {
    if (requested) return this.require(requested);
    const owner = session ? this.owner(session) : undefined;
    const preferred = owner && this.list().some(a => a.id === owner) ? owner : this.state.selected;
    if (this.autoSwitch() && !this.available(preferred)) return this.next(new Set([preferred])) ?? preferred;
    return preferred;
  }
  /** Config dir for a profile; undefined for the original login. */
  home(id: string): string | undefined {
    this.require(id);
    if (id === 'default') return undefined;
    if (!this.file) throw Error('Account profiles are not initialized.');
    const home = path.join(path.dirname(this.file), 'claude-profiles', id);
    if (!this.shared.has(home)) { shareClaudeHistory(home); this.shared.add(home); }
    return home;
  }
  observe(status: ClaudeAccountStatus) { this.require(status.id); this.save({ ...this.state, status: { ...this.state.status, [status.id]: status } }); }
  limited(id: string, resetsAt?: number) {
    const prior = this.state.status[id];
    this.observe({ ...prior, id, state: 'limited', checkedAt: Date.now(), resetsAt,
      message: this.autoSwitch() ? 'Claude reported a usage limit. Ally moves chats to your next available account until it resets.' : 'Claude reported a usage limit. Automatic switching is off; choose another account or wait for its reset.' });
  }
  use(id: string): () => void {
    if (this.logins.has(id)) throw Error('Finish or cancel this profile’s sign-in before sending. Nothing was sent.');
    this.uses.set(id, (this.uses.get(id) ?? 0) + 1);
    let released = false;
    return () => { if (!released) { released = true; this.uses.set(id, Math.max(0, (this.uses.get(id) ?? 1) - 1)); } };
  }
}

export const claudeAccounts = new ClaudeAccounts();

/** Claude's structured `rate_limit_event`: a rejection means this account is out of allowance. */
export function claudeRateLimitRejection(obj: any): { resetsAt?: number } | undefined {
  const info = obj?.type === 'rate_limit_event' ? obj.rate_limit_info : undefined;
  if (info?.status !== 'rejected') return undefined;
  const reset = Number(info.resetsAt);
  return { resetsAt: Number.isFinite(reset) && reset > 0 ? (reset < 1e12 ? reset * 1000 : reset) : undefined };
}

/** Limit wording the CLI uses in its error result. Only used together with a failed result. */
export const CLAUDE_LIMIT_TEXT = /usage limit|hit your (?:session |weekly |opus )?limit|limit reached|out of (?:extra )?usage/i;
