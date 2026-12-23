import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSessionSync, replyReaderVisible } from './useSessionSync';
import type { ChatsApi } from './useChats';
import type { AgentSessionSnapshot } from '../../electron/agent/types';
import { ChatManager } from '../utils/chatManager';
import { useChats } from './useChats';

const original = window.pip;
afterEach(() => { window.pip = original; vi.restoreAllMocks(); document.querySelector('[data-ally-reply-reader]')?.parentElement?.remove(); });
const snapshot = (text: string, revision: string): AgentSessionSnapshot => ({ revision, messages: [{ role: 'assistant', content: text, timestamp: 1 }] });

describe('selected session synchronization', () => {
  it('restores immediately without receipts and ignores hydration after the user navigates', async () => {
    localStorage.clear();
    const reset = () => { (ChatManager as unknown as { instance?: ChatManager }).instance = undefined; };
    reset();
    const manager = ChatManager.getInstance();
    const saved = manager.openAgentSession({provider:'codex',sessionId:'old',cwd:'/exact'},'Saved',[{id:'saved',role:'assistant',content:'Saved reply',timestamp:1}]);
    localStorage.setItem('ally-chat-drafts', JSON.stringify({[saved.id]:'Keep my draft'}));
    reset();
    let notify!: (provider: 'codex') => void;
    const markRead = vi.fn().mockResolvedValue(true);
    const value = {...snapshot('Hydrated','r'), readState:{key:'codex:old',revision:'unread',unread:true}};
    const loadSession = vi.fn().mockResolvedValue(value);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { callback(0); return 1; });
    const clip = document.createElement('div');
    const reader = document.createElement('div'); reader.dataset.allyReplyReader = 'true'; clip.append(reader); document.body.append(clip);
    vi.spyOn(reader, 'getBoundingClientRect').mockReturnValue({top:0,bottom:40,left:0,right:100,width:100,height:40} as DOMRect);
    window.pip = {agent:{loadSession,markRead,onSessionsChanged:(fn: typeof notify)=>{notify=fn;return ()=>{};}}} as any;
    const {result,unmount} = renderHook(()=>{const chats=useChats();useSessionSync(chats,false);return chats;});
    expect(result.current.activeChat?.id).toBe(saved.id);
    await waitFor(()=>expect(result.current.activeChat?.messages[0].content).toBe('Hydrated'));
    expect(markRead).not.toHaveBeenCalled();
    act(()=>{window.dispatchEvent(new Event('pointerdown'));notify('codex');});
    await waitFor(()=>expect(markRead).toHaveBeenCalledOnce());
    let finish!: (value: AgentSessionSnapshot)=>void;
    loadSession.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    act(()=>notify('codex'));
    act(()=>{result.current.create();});
    const selected = result.current.activeChat!.id;
    await act(async()=>{finish({...value,sessionId:'migrated',originalSessionId:'old'});});
    expect(result.current.activeChat?.id).toBe(selected);
    expect(result.current.getChat(saved.id)?.agent?.sessionId).toBe('old');
    expect(JSON.parse(localStorage.getItem('ally-chat-drafts')!)[saved.id]).toBe('Keep my draft');
    expect(markRead).toHaveBeenCalledOnce();
    unmount();clip.remove();localStorage.clear();reset();
  });
  it('updates on notifications and ignores a late response after switching chats', async () => {
    let notify: (provider: 'codex') => void = () => {};
    const unsubscribe = vi.fn();
    const loadSession = vi.fn().mockResolvedValueOnce(snapshot('Initial', '1'));
    window.pip = { agent: { loadSession, onSessionsChanged: (fn: typeof notify) => { notify = fn; return unsubscribe; } } } as unknown as typeof window.pip;
    const sync = vi.fn();
    const chats = (id: string) => ({ activeChat: { id, agent: { provider: 'codex', sessionId: id } }, syncAgentSession: sync }) as unknown as ChatsApi;
    const { rerender, unmount } = renderHook(({ id }) => useSessionSync(chats(id), false), { initialProps: { id: 'first' } });
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    let finish: (value: AgentSessionSnapshot) => void = () => {};
    loadSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    act(() => notify('codex'));
    expect(loadSession).toHaveBeenLastCalledWith('codex', 'first', '1', true);
    loadSession.mockResolvedValueOnce(snapshot('Second chat', '2'));
    rerender({ id: 'second' });
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(2));
    await act(async () => finish(snapshot('Stale first chat', '3')));
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls[1][0]).toBe('second');
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('pauses disk refresh while Ally owns a live turn', async () => {
    const loadSession = vi.fn().mockResolvedValue(snapshot('Saved reply', '1'));
    window.pip = { agent: { loadSession, onSessionsChanged: () => () => {} } } as unknown as typeof window.pip;
    const chats = { activeChat: { id: 'c', agent: { provider: 'claude', sessionId: 's' } }, syncAgentSession: vi.fn() } as unknown as ChatsApi;
    const { rerender, unmount } = renderHook(({ running }) => useSessionSync(chats, running), { initialProps: { running: true } });
    expect(loadSession).not.toHaveBeenCalled();
    rerender({ running: false });
    await waitFor(() => expect(chats.syncAgentSession).toHaveBeenCalledTimes(1));
    unmount();
  });
});


it('acknowledges only the exact rendered reply while its reader is visible and focused', async () => {
  let notify: (provider: 'codex') => void = () => {};
  const markRead = vi.fn().mockResolvedValue(true);
  const value = { ...snapshot('Ready', 'history'), readState: { key: 'codex:s', revision: 'reply-1', unread: true } };
  const loadSession = vi.fn().mockResolvedValue(value);
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  window.pip = { agent: { loadSession, markRead, onSessionsChanged: (fn: typeof notify) => { notify = fn; return () => {}; } } } as unknown as typeof window.pip;
  const clip = document.createElement('div'); clip.style.overflowY = 'auto';
  const reader = document.createElement('div'); reader.dataset.allyReplyReader = 'true'; clip.append(reader); document.body.append(clip);
  const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top } as DOMRect);
  vi.spyOn(clip, 'getBoundingClientRect').mockReturnValue(rect(0, 100));
  const bounds = vi.spyOn(reader, 'getBoundingClientRect').mockReturnValue(rect(200, 240));
  const chats = { activeChat: { id: 'c', agent: { provider: 'codex', sessionId: 's' } }, syncAgentSession: vi.fn() } as unknown as ChatsApi;
  const { unmount } = renderHook(() => useSessionSync(chats, false));
  await waitFor(() => expect(chats.syncAgentSession).toHaveBeenCalled());
  expect(markRead).not.toHaveBeenCalled();
  focus.mockReturnValue(true);
  act(() => notify('codex'));
  await waitFor(() => expect(loadSession).toHaveBeenCalledTimes(2));
  expect(replyReaderVisible()).toBe(false); expect(markRead).not.toHaveBeenCalled();
  bounds.mockReturnValue(rect(20, 80));
  act(() => notify('codex'));
  await waitFor(() => expect(markRead).toHaveBeenCalledWith('codex', 's', 'reply-1'));
  unmount();
});

it('joins changes onto the history it has, keeps earlier messages as they were, and reloads when out of step', async () => {
  localStorage.clear();
  (ChatManager as unknown as { instance?: ChatManager }).instance = undefined;
  const reply = (role: 'user' | 'assistant', content: string, timestamp: number, usage?: { outputTokens: number }) => ({ role, content, timestamp, ...(usage ? { usage } : {}) });
  const chat = ChatManager.getInstance().openAgentSession({ provider: 'claude', sessionId: 's' }, 'Long', [], 1);
  let notify!: (provider: 'claude') => void;
  const loadSession = vi.fn().mockResolvedValueOnce({ revision: '1', messages: [reply('user', 'One', 1), reply('assistant', 'First', 2, { outputTokens: 5 }), reply('user', 'Two', 3), reply('assistant', 'Wor', 4)] })
    .mockResolvedValue({ revision: '1', unchanged: true, messages: [] });
  window.pip = { agent: { loadSession, onSessionsChanged: (fn: typeof notify) => { notify = fn; return () => {}; } } } as any;
  const { result, unmount } = renderHook(() => { const chats = useChats(); useSessionSync(chats, false); return chats; });
  const text = () => result.current.activeChat?.messages.map(m => m.content);
  await waitFor(() => expect(text()).toEqual(['One', 'First', 'Two', 'Wor']));
  const kept = result.current.getChat(chat.id)!.messages[1];
  const write = vi.spyOn(Storage.prototype, 'setItem');
  loadSession.mockResolvedValueOnce({ revision: '2', keep: 3, messages: [reply('assistant', 'Working', 4), reply('user', 'Three', 5)] });
  act(() => notify('claude'));
  await waitFor(() => expect(text()).toEqual(['One', 'First', 'Two', 'Working', 'Three']));
  expect(loadSession).toHaveBeenLastCalledWith('claude', 's', '1', true);
  expect(result.current.getChat(chat.id)!.messages[1]).toBe(kept);
  expect(result.current.getChat(chat.id)!.messages.map(m => m.id)).toEqual(['user-s-0', 'assistant-s-1', 'user-s-2', 'assistant-s-3', 'user-s-4']);
  expect(write).not.toHaveBeenCalled(); // saved later, not on every refresh
  window.dispatchEvent(new Event('pagehide'));
  expect(JSON.parse(localStorage.getItem('glass_pip_chats')!).chats.find((c: any) => c.id === chat.id).messages).toHaveLength(5);
  loadSession.mockResolvedValueOnce({ revision: '3', keep: 9, messages: [] }).mockResolvedValueOnce({ revision: '3', messages: [reply('user', 'Fresh', 1)] });
  act(() => notify('claude'));
  await waitFor(() => expect(loadSession.mock.calls.at(-1)![2]).toBe('2'));
  await act(async () => {});
  act(() => notify('claude'));
  await waitFor(() => expect(text()).toEqual(['Fresh']));
  write.mockRestore(); unmount();
});
