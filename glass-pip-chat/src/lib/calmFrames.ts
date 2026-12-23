/**
 * Animation frames for slow decoration such as orbs and glows.
 *
 * Asking the browser for a frame makes it reprocess the whole window, even if nothing is drawn, so
 * skipping frames inside a requestAnimationFrame loop saves little. Everything here shares one
 * clock of at most 30 frames a second and asks for no frames in between.
 */
const STEP_MS = 1000 / 30;

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The beat being waited for; -Infinity once its frame is asked for */
let armedFor = Infinity;
const waiting = new Map<number, { run: (now: number) => void; due: number }>();

function arm() {
  if (!waiting.size) return;
  const now = performance.now();
  const due = Math.max(now, Math.min(...[...waiting.values()].map(item => item.due)));
  // On the shared beat, so separate animations land in the same frame
  const beat = Math.ceil(due / STEP_MS) * STEP_MS;
  if (beat >= armedFor) return;
  clearTimeout(timer);
  armedFor = beat;
  timer = setTimeout(() => { armedFor = -Infinity; requestAnimationFrame(tick); }, Math.max(0, beat - now));
}

function tick(now: number) {
  armedFor = Infinity;
  for (const [id, item] of [...waiting]) {
    if (item.due > now + STEP_MS / 2 || !waiting.delete(id)) continue;
    try { item.run(now); } catch (error) { reportError(error); }
  }
  arm();
}

/** Runs once, on the next beat after `after` ms. */
export function requestCalmFrame(run: (now: number) => void, after = 0): number {
  const id = nextId++;
  waiting.set(id, { run, due: performance.now() + after });
  arm();
  return id;
}

export function cancelCalmFrame(id: number): void {
  waiting.delete(id);
}
