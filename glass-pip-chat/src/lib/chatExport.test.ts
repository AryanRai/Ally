import { expect, it } from 'vitest';
import { chatMarkdown, fileName, lastReply } from './chatExport';
import type { Message } from '@/types/chat';

const messages: Message[] = [
  { id: '1', role: 'user', content: 'Fix it', timestamp: 1, metadata: { files: [{ name: 'log.txt', path: 'C:/log.txt' }] } },
  { id: '2', role: 'assistant', content: '<think>hidden</think>Done.', timestamp: 2 },
];

it('exports a chat as Markdown without hidden reasoning', () => {
  const md = chatMarkdown(messages, 'Bug', 'Claude');
  expect(md).toContain('# Bug');
  expect(md).toContain('## You\n\nFix it');
  expect(md).toContain('- 📎 log.txt');
  expect(md).toContain('## Assistant\n\nDone.');
  expect(md).not.toContain('hidden');
  expect(lastReply(messages)).toBe('Done.');
  expect(fileName('a/b: c?')).toBe('a b c.md');
});
