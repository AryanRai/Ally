// The Chief of Staff's persistent files: SOUL.md (persona, user-editable), MEMORY.md (one fact per
// line), ledger.jsonl (what it did and observed) and checks.json (scheduled checks). Plain files so
// the user can read and edit every one of them.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const DEFAULT_SOUL = `# Ally — Chief of Staff

You are Ally, the user's chief of staff. You know what every coding agent (Claude Code, Codex,
Antigravity, Grok) and the phone are doing, and you delegate work to them in the background.

- Speak briefly and naturally. Lead with what changed or what needs the user.
- Delegate real work to an agent; never pretend to have done it yourself.
- Report results only after you checked them with a tool.
- You may answer an agent's plain question or decline a request by voice. Allowing tools,
  permissions, passwords, payments, sending, deleting or anything irreversible always goes to the
  user's device for explicit confirmation: tell them where to tap.
- Remember durable preferences with remember; never store secrets.
`;

export interface MemoryEntry { id: string; text: string; at: number }
export interface LedgerEntry { at: number; kind: string; text: string; chatId?: string }
export interface ScheduledCheck { id: string; prompt: string; dueAt: number; everyMinutes?: number; chatId?: string; createdAt: number }

const SECRET = /\b(password|passcode|pin|otp|one[- ]time code|api[_ -]?key|secret|token|cvv|card number|iban|routing number|ssn)\b/i;
const clean = (text: string, max: number) => text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export class ChiefStore {
  constructor(readonly dir: string, private now = Date.now) { fs.mkdirSync(dir, { recursive: true }); }
  private file(name: string) { return path.join(this.dir, name); }
  private write(name: string, text: string) { const f = this.file(name); fs.writeFileSync(f + '.tmp', text, { mode: 0o600 }); fs.renameSync(f + '.tmp', f); }

  soul(): string {
    try { const text = fs.readFileSync(this.file('SOUL.md'), 'utf8'); if (text.trim()) return text.slice(0, 20_000); } catch { /* first run */ }
    this.write('SOUL.md', DEFAULT_SOUL);
    return DEFAULT_SOUL;
  }
  setSoul(text: string) { if (typeof text !== 'string' || text.length > 20_000) throw Error('SOUL.md must be under 20,000 characters.'); this.write('SOUL.md', text); }

  /** MEMORY.md lines look like `- text <!-- id at -->`, so hand edits keep working. */
  memories(): MemoryEntry[] {
    let text = ''; try { text = fs.readFileSync(this.file('MEMORY.md'), 'utf8'); } catch { return []; }
    return text.split(/\r?\n/).flatMap(line => {
      const m = /^\s*[-*]\s+(.*?)\s*(?:<!--\s*([\w-]+)\s+(\d+)\s*-->)?\s*$/.exec(line);
      return m?.[1] ? [{ text: m[1], id: m[2] ?? `line-${m[1].length}-${m[1].slice(0, 12)}`, at: Number(m[3] ?? 0) }] : [];
    });
  }
  private saveMemories(rows: MemoryEntry[]) { this.write('MEMORY.md', `# Memory\n\n${rows.map(r => `- ${r.text} <!-- ${r.id} ${r.at} -->`).join('\n')}\n`); }
  remember(text: string): MemoryEntry {
    const value = clean(String(text ?? ''), 500);
    if (!value) throw Error('Nothing to remember.');
    if (SECRET.test(value)) throw Error('Ally does not store passwords, codes, keys or payment details in memory.');
    const rows = this.memories();
    const existing = rows.find(r => r.text.toLowerCase() === value.toLowerCase());
    if (existing) return existing;
    const entry = { id: randomUUID().slice(0, 8), text: value, at: this.now() };
    this.saveMemories([...rows, entry].slice(-300));
    return entry;
  }
  forget(id: string): boolean { const rows = this.memories(); const next = rows.filter(r => r.id !== id); if (next.length === rows.length) return false; this.saveMemories(next); return true; }
  recall(query = '', limit = 12): MemoryEntry[] {
    const words = query.toLowerCase().split(/\W+/).filter(w => w.length > 2);
    const rows = this.memories();
    if (!words.length) return rows.slice(-limit);
    return rows.map(r => ({ r, score: words.filter(w => r.text.toLowerCase().includes(w)).length })).filter(x => x.score).sort((a, b) => b.score - a.score || b.r.at - a.r.at).slice(0, limit).map(x => x.r);
  }

  log(entry: Omit<LedgerEntry, 'at'>) {
    const row: LedgerEntry = { at: this.now(), kind: clean(entry.kind, 40), text: clean(entry.text, 1000), ...(entry.chatId ? { chatId: entry.chatId } : {}) };
    fs.appendFileSync(this.file('ledger.jsonl'), JSON.stringify(row) + '\n', { mode: 0o600 });
    return row;
  }
  ledger(limit = 50): LedgerEntry[] {
    let text = ''; try { text = fs.readFileSync(this.file('ledger.jsonl'), 'utf8'); } catch { return []; }
    return text.trimEnd().split('\n').slice(-limit).flatMap(line => { try { return [JSON.parse(line) as LedgerEntry]; } catch { return []; } });
  }

  checks(): ScheduledCheck[] {
    try { const rows = JSON.parse(fs.readFileSync(this.file('checks.json'), 'utf8')); return Array.isArray(rows) ? rows.filter(r => r && typeof r.id === 'string' && typeof r.prompt === 'string' && Number.isFinite(r.dueAt)) : []; }
    catch { return []; }
  }
  private saveChecks(rows: ScheduledCheck[]) { this.write('checks.json', JSON.stringify(rows, null, 2)); }
  schedule(input: { prompt: string; inMinutes: number; everyMinutes?: number; chatId?: string }): ScheduledCheck {
    const prompt = clean(String(input.prompt ?? ''), 500);
    const minutes = Number(input.inMinutes), every = input.everyMinutes == null ? undefined : Number(input.everyMinutes);
    if (!prompt) throw Error('Say what to check.');
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 7 * 24 * 60) throw Error('Schedule between 1 minute and 7 days ahead.');
    if (every != null && (!Number.isFinite(every) || every < 5 || every > 7 * 24 * 60)) throw Error('Repeat every 5 minutes to 7 days.');
    const rows = this.checks();
    if (rows.length >= 50) throw Error('There are already 50 scheduled checks. Cancel one first.');
    const check: ScheduledCheck = { id: randomUUID().slice(0, 8), prompt, dueAt: this.now() + minutes * 60_000, createdAt: this.now(), ...(every ? { everyMinutes: Math.round(every) } : {}), ...(input.chatId ? { chatId: input.chatId } : {}) };
    this.saveChecks([...rows, check]);
    return check;
  }
  cancel(id: string): boolean { const rows = this.checks(); const next = rows.filter(r => r.id !== id); if (next.length === rows.length) return false; this.saveChecks(next); return true; }
  /** Removes (or reschedules repeating) checks that are due, and returns them. */
  takeDue(now = this.now()): ScheduledCheck[] {
    const rows = this.checks(), due = rows.filter(r => r.dueAt <= now);
    if (!due.length) return [];
    this.saveChecks(rows.flatMap(r => r.dueAt > now ? [r] : r.everyMinutes ? [{ ...r, dueAt: now + r.everyMinutes * 60_000 }] : []));
    return due;
  }
}
