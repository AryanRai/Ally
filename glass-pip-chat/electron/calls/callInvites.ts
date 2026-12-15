// Chief "Join call" invitations, fanned out to paired phone/watch alongside the desktop notification.
export interface CallInvite { id: string; title: string; text: string; chatId?: string }
const listeners = new Set<(invite: CallInvite) => void>();
export function onCallInvite(listener: (invite: CallInvite) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function inviteToCall(invite: CallInvite) {
  const safe = { id: invite.id.slice(0, 80), title: invite.title.slice(0, 80), text: invite.text.slice(0, 400), chatId: invite.chatId };
  for (const l of listeners) try { l(safe); } catch { /* A device that can't show it still has the desktop notification. */ }
}
