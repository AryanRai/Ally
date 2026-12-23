export interface LiveFrame { t: number; jpeg: Uint8Array }

/** How far behind the newest picture to play, so that a late clip is not seen as a stutter */
const LAG_S = 4;
/** Further behind than this: skip ahead instead of catching up */
const LOST_S = 10;

/**
 * A live camera arrives in clips of about two seconds, unevenly. This plays them at the speed they were taken,
 * a little behind, and slightly faster when it has fallen back.
 */
export class LiveFrames {
  private waiting: LiveFrame[] = [];
  private newest = -Infinity;
  private at = NaN;
  private seenAt = 0;

  push(frames: LiveFrame[]): void {
    for (const frame of frames) if (frame.t > this.newest) { this.waiting.push(frame); this.newest = frame.t; }
  }

  /** The picture to show at clock time `now` (ms), or nothing when the one on screen is still right. */
  next(now: number): LiveFrame | undefined {
    if (!this.waiting.length) { this.seenAt = now; return undefined; }
    const behind = this.newest - this.at;
    if (!(behind <= LOST_S)) this.at = Math.max(this.waiting[0].t, this.newest - LAG_S);
    else this.at = Math.min(this.newest, this.at + (now - this.seenAt) / 1000 * (behind > LAG_S + 1.5 ? 1.25 : 1));
    this.seenAt = now;
    let due = 0;
    while (due < this.waiting.length && this.waiting[due].t <= this.at) due++;
    return this.waiting.splice(0, due).at(-1);
  }
}
