import { useEffect, useRef, useState } from 'react';

/**
 * True while `text` keeps growing (the agent is writing its answer), false while it only thinks or runs
 * tools. Holds for `holdMs` after the last change so a steady stream doesn't flicker between tokens.
 */
export function useTextGrowing(text: string, holdMs = 1200): boolean {
  const [growing, setGrowing] = useState(false);
  const last = useRef(text);
  useEffect(() => {
    const previous = last.current;
    if (text === previous) return;
    last.current = text;
    // A shorter or unrelated text is a new turn starting, not new output.
    if (text.length <= previous.length || !text.startsWith(previous.slice(0, 64))) { setGrowing(false); return; }
    setGrowing(true);
    const timer = setTimeout(() => setGrowing(false), holdMs);
    return () => clearTimeout(timer);
  }, [text, holdMs]);
  return growing;
}
