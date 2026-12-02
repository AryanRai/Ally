/**
 * Tracks whether a fullscreen visual-tutor board is covering the chat window.
 * The window still reports document.visible while a board is up, so animated
 * components subscribe here as a second pause trigger alongside visibilitychange.
 */

type TutorActivityListener = (active: boolean) => void;

let active = false;
let subscribed = false;
const listeners = new Set<TutorActivityListener>();

/**
 * Pure predicate for a 'tutor:changed' payload: the board is active only when
 * it is an object with a truthy id (publish() sends the model board, close()
 * ends the model first, so a closed board arrives as null/undefined).
 */
export function tutorBoardActive(board: unknown): boolean {
  return typeof board === 'object' && board !== null && Boolean((board as { id?: unknown }).id);
}

/** Subscribe once (lazily) to the tutor board channel; a no-op when the bridge is absent (jsdom). */
function ensureSubscription(): void {
  if (subscribed) return;
  subscribed = true;
  window.pip?.tutor?.onChanged?.((board: unknown) => {
    const next = tutorBoardActive(board);
    if (next === active) return;
    active = next;
    listeners.forEach(listener => listener(active));
  });
}

/** True while a tutor board is open and covering the chat. */
export function isTutorActive(): boolean {
  ensureSubscription();
  return active;
}

/** Notifies `cb` whenever a tutor board opens (true) or closes (false). Returns an unsubscribe. */
export function onTutorActivity(cb: TutorActivityListener): () => void {
  ensureSubscription();
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
