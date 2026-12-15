// The Chief's heartbeat: due checks, finished agent turns and new waiting requests become updates.
// During a call they go to the live session; otherwise they become a notification with Join Call.
import type { ChiefStore, ScheduledCheck } from './store.js';

export interface ChiefUpdate { id: string; text: string; urgent: boolean; chatId?: string; check?: ScheduledCheck }
export interface HeartbeatDeps {
  store: ChiefStore;
  /** Live call sink; returns false when no call is active. */
  speak(update: ChiefUpdate): boolean;
  notify(update: ChiefUpdate): void;
  /** Summarizes the state a scheduled check asks about (agents_status-like text). */
  describe(check: ScheduledCheck): Promise<string>;
}

export class ChiefHeartbeat {
  private timer?: ReturnType<typeof setInterval>;
  private seen = new Set<string>();
  constructor(private deps: HeartbeatDeps, private everyMs = 30_000) {}
  start() { this.timer ??= setInterval(() => void this.tick(), this.everyMs); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
  async tick(now = Date.now()) {
    for (const check of this.deps.store.takeDue(now)) {
      let text: string;
      try { text = `Scheduled check “${check.prompt}”: ${await this.deps.describe(check)}`; }
      catch (error) { text = `Scheduled check “${check.prompt}” could not run: ${error instanceof Error ? error.message : String(error)}`; }
      this.push({ id: `check:${check.id}:${now}`, text, urgent: false, chatId: check.chatId, check });
    }
  }
  /** Proactive update; duplicates (same id) are dropped. */
  push(update: ChiefUpdate) {
    if (this.seen.has(update.id)) return;
    this.seen.add(update.id); if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value!);
    this.deps.store.log({ kind: update.urgent ? 'alert' : 'update', text: update.text, chatId: update.chatId });
    if (!this.deps.speak(update)) this.deps.notify(update);
  }
}
