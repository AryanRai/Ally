// Typing to the Chief of Staff on this PC. It uses the same live session as a call, so it is one
// conversation, but nothing listens, nothing is played, and no device shows a call.
import type { CallHandle, CallPeer } from '../watch/liveCallSocket.js';

const IDLE_MS = 60_000;
const MAX_LINE = 4_000;

export class TypedCall {
  private handle?: CallHandle;
  private ready = false;
  private waiting: string[] = [];
  private timer?: NodeJS.Timeout;
  constructor(private start: (peer: CallPeer) => CallHandle, private emit: (event: Record<string, unknown>) => void) {}

  send(value: unknown) {
    const line = typeof value === 'string' ? value.trim() : '';
    if (!line || line.length > MAX_LINE) throw Error(`Type a message of up to ${MAX_LINE.toLocaleString('en')} characters.`);
    if (!this.handle) this.open();
    if (this.ready) this.handle!.text(line); else this.waiting.push(line);
    this.touch();
  }
  end() { this.handle?.end(); }

  private touch() { clearTimeout(this.timer); this.timer = setTimeout(() => this.end(), IDLE_MS); }
  private open() {
    this.ready = false;
    const handle: CallHandle = this.start({
      device: 'desktop', quiet: true, sendAudio: () => true,
      sendEvent: event => {
        this.touch();
        if (event.type === 'ready') { this.ready = true; for (const line of this.waiting.splice(0)) this.handle?.text(line); }
        this.emit(event);
      },
      close: () => { clearTimeout(this.timer); this.handle = undefined; this.ready = false; const lost = this.waiting.splice(0); this.emit({ type: 'ended', ...(lost.length ? { unsent: lost.join('\n') } : {}) }); },
    });
    this.handle = handle;
  }
}
