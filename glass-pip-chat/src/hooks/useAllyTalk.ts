import { useEffect, useRef, useState } from 'react';

const SETTING = 'ally-orb-to-chat';

interface Talk {
  call: { status: string; muted: boolean; error: string; start(): Promise<void> | void; end(): void };
  /** Dictation into the open chat, with spoken replies */
  chatVoice: { on: boolean; listening: boolean; set(on: boolean): Promise<void> | void };
}

/**
 * The orb is Ally, the Chief of Staff: one press talks, the next one stops, and the chat stays on
 * screen. Without live calls set up, or when the user prefers it, it dictates into the open chat.
 */
export function useAllyTalk({ call, chatVoice }: Talk) {
  const inCall = call.status === 'connecting' || call.status === 'live';
  const [toChat, setToChat] = useState(() => localStorage.getItem(SETTING) === 'true');
  const [dismissed, setDismissed] = useState('');
  const starting = useRef(false);
  useEffect(() => { if (!call.error) setDismissed(''); }, [call.error]);

  const toggle = async () => {
    if (inCall) { call.end(); return; }
    if (chatVoice.on) { await chatVoice.set(false); return; }
    if (starting.current) return;
    starting.current = true;
    try {
      const chief = !toChat && await window.pip?.chief?.canTalk?.().catch(() => false);
      await (chief ? call.start() : chatVoice.set(true));
    } finally { starting.current = false; }
  };
  return {
    on: inCall || chatVoice.on,
    listening: (chatVoice.on && chatVoice.listening) || (call.status === 'live' && !call.muted),
    toggle,
    /** Why the last call failed, until the user has seen it */
    problem: !inCall && call.error !== dismissed ? call.error : '',
    dismiss: () => setDismissed(call.error),
    toChat,
    setToChat: (on: boolean) => { setToChat(on); localStorage.setItem(SETTING, String(on)); },
  };
}
