// Claude Code's stream-json control protocol, kept live for the whole turn so a Claude
// chat gets what Codex has: steer mid-turn, graceful stop, live access changes and
// real permission prompts. Verified against the CLI (2.1.x):
//  - user messages written to stdin mid-turn are injected at the next tool boundary;
//    with --replay-user-messages each one is echoed back (isReplay) once consumed.
//  - `--permission-prompt-tool stdio` turns permission prompts into control_request can_use_tool.
//  - control_request interrupt stops the running tool and ends the turn with an error result.
//  - control_request set_permission_mode changes access for the rest of the turn.
// The prompt always goes through stdin, never the command line.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Writable } from 'node:stream';
import type { AgentInteractionHandler, AgentPermission } from './types.js';
import { CLAUDE_TOOL_PERMISSION } from '../watch/approvals.js';
import type { AccessScope } from './access.js';

export const claudePermissionMode = (permission: AgentPermission | undefined) =>
  permission === 'full' ? 'bypassPermissions' : permission === 'readonly' ? 'plan' : 'acceptEdits';

const mediaType = (file: string) => /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.gif$/i.test(file) ? 'image/gif' : /\.webp$/i.test(file) ? 'image/webp' : 'image/png';

/** One stream-json user message; images ride as base64 blocks. */
export function claudeUserMessage(text: string, images?: string[], uuid: string = randomUUID()) {
  const content = [
    ...(images ?? []).map(file => ({ type: 'image', source: { type: 'base64', media_type: mediaType(file), data: fs.readFileSync(file).toString('base64') } })),
    { type: 'text', text },
  ];
  return { type: 'user', uuid, session_id: '', parent_tool_use_id: null, message: { role: 'user', content } };
}

export type ClaudeLineVerdict = 'consumed' | 'pass';

/**
 * Owns stdin of one live Claude process. Feed every stdout object to `handle` before the parser:
 * control traffic and replayed input are consumed; a `result` that still has steered input
 * waiting is consumed too, because the CLI continues that input as a follow-on turn.
 */
export class ClaudeLiveControl {
  private open = true;
  private stopping = false;
  private steered = new Set<string>();
  private pending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private prompts = new Map<string, AbortController>();
  private counter = 0;

  constructor(private stdin: Writable, private options: { interact?: AgentInteractionHandler; onAbandoned?: () => void } = {}) {
    stdin.on?.('error', () => this.close());
  }

  get live() { return this.open && !this.stopping; }

  private write(value: unknown): boolean {
    if (!this.open) return false;
    try { this.stdin.write(JSON.stringify(value) + '\n'); return true; } catch { this.close(); return false; }
  }

  start(prompt: string, images?: string[]) { this.write(claudeUserMessage(prompt, images)); }

  /** Injects input into the running turn. False when the turn can no longer take it (caller queues). */
  async steer(text: string, images?: string[]): Promise<boolean> {
    if (!this.live) return false;
    const message = claudeUserMessage(text, images);
    if (!this.write(message)) return false;
    this.steered.add(message.uuid);
    return true;
  }

  private request(request: Record<string, unknown>, timeoutMs = 8000): Promise<any> {
    const id = `ally-${++this.counter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('Claude did not confirm the change.')); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      if (!this.write({ type: 'control_request', request_id: id, request })) {
        clearTimeout(timer); this.pending.delete(id); reject(Error('This reply has finished.'));
      }
    });
  }

  async setPermission(permission: AgentPermission): Promise<AccessScope> {
    if (!this.live) throw Error('The reply is finishing. Try changing access again.');
    await this.request({ subtype: 'set_permission_mode', mode: claudePermissionMode(permission) });
    return 'current_reply';
  }

  /** Graceful stop: the CLI ends the running tool and the turn; the caller keeps a kill fallback. */
  interrupt(): boolean {
    if (this.stopping) return this.open;
    this.stopping = true;
    for (const controller of this.prompts.values()) controller.abort();
    return this.write({ type: 'control_request', request_id: `ally-interrupt-${++this.counter}`, request: { subtype: 'interrupt' } });
  }

  close() {
    if (!this.open) return;
    this.open = false;
    for (const [id, waiter] of this.pending) { clearTimeout(waiter.timer); waiter.reject(Error('This reply has finished.')); this.pending.delete(id); }
    for (const controller of this.prompts.values()) controller.abort();
    this.prompts.clear();
    try { this.stdin.end(); } catch { /* already closed */ }
  }

  handle(obj: any): ClaudeLineVerdict {
    if (!obj || typeof obj !== 'object') return 'pass';
    if (obj.type === 'control_response') {
      const body = obj.response ?? {};
      const waiter = this.pending.get(body.request_id);
      if (waiter) {
        clearTimeout(waiter.timer); this.pending.delete(body.request_id);
        if (body.subtype === 'error') waiter.reject(Error(String(body.error || 'Claude rejected the change.')));
        else waiter.resolve(body.response);
      }
      return 'consumed';
    }
    if (obj.type === 'control_request') { void this.answer(obj); return 'consumed'; }
    if (obj.type === 'control_cancel_request') { this.prompts.get(obj.request_id)?.abort(); return 'consumed'; }
    if (obj.type === 'user' && obj.isReplay) { this.steered.delete(obj.uuid); return 'consumed'; }
    if (obj.type === 'result') {
      // Input that arrived after the model's last tool call runs as a follow-on turn in this process.
      if (this.steered.size && !this.stopping && this.open) return 'consumed';
      this.close();
      return 'pass';
    }
    return 'pass';
  }

  private async answer(message: any) {
    const id = message.request_id;
    const request = message.request ?? {};
    const reply = (response: unknown) => this.write({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
    const fail = (error: string) => this.write({ type: 'control_response', response: { subtype: 'error', request_id: id, error } });
    if (request.subtype !== 'can_use_tool') { fail(`Ally does not handle ${String(request.subtype)}`); return; }
    const deny = (text: string) => reply({ behavior: 'deny', message: text });
    if (!this.options.interact || this.stopping) { deny(this.stopping ? 'The user stopped this reply.' : 'No one is available to approve this here. Continue in Claude Code.'); return; }
    const controller = new AbortController();
    this.prompts.set(id, controller);
    try {
      const result = await this.options.interact(CLAUDE_TOOL_PERMISSION, request, controller.signal);
      reply(result && typeof result === 'object' ? result : { behavior: 'deny', message: 'No decision was made.' });
    } catch (error) {
      deny(error instanceof Error ? error.message : 'This request could not be shown.');
    } finally { this.prompts.delete(id); }
  }
}
