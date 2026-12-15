import type { Message } from '@/types/chat';

const clean = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

/** A chat as Markdown, the way standard chat apps export a conversation. */
export function chatMarkdown(messages: Message[], title = 'Chat', agentLabel?: string): string {
  const lines = [`# ${title}`, '', `_Exported ${new Date().toLocaleString()}${agentLabel ? ` · ${agentLabel}` : ''}_`, ''];
  for (const msg of messages) {
    const text = clean(msg.content);
    const files = msg.metadata?.files ?? [];
    if (!text && !files.length) continue;
    lines.push(msg.role === 'user' ? '## You' : '## Assistant', '');
    if (text) lines.push(text, '');
    if (files.length) lines.push(...files.map(file => `- 📎 ${file.name}`), '');
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function lastReply(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant' && clean(messages[i].content)) return clean(messages[i].content);
  }
  return '';
}

export function fileName(title: string, ext = 'md'): string {
  return `${(title || 'chat').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chat'}.${ext}`;
}

/** Save text through the browser download path (Electron shows a Save dialog). */
export function downloadText(text: string, name: string, type = 'text/markdown'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
