import { useState } from 'react';
import { Check, Copy, Download, FileText, MessageSquareQuote, Share } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { chatMarkdown, downloadText, fileName, lastReply } from '@/lib/chatExport';
import { cn } from '@/lib/utils';
import type { Message } from '@/types/chat';

/** Standard share menu for the open chat: copy or save it, or just the last reply. */
export default function ShareMenu({ title, messages, agentLabel, className }: {
  title?: string;
  messages: Message[];
  agentLabel?: string;
  className?: string;
}) {
  const [done, setDone] = useState('');
  const flash = (what: string) => { setDone(what); setTimeout(() => setDone(''), 1500); };
  const markdown = () => chatMarkdown(messages, title || 'Chat', agentLabel);
  const reply = lastReply(messages);
  const empty = !messages.length;
  const copy = async (text: string, what: string) => { await navigator.clipboard.writeText(text); flash(what); };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" disabled={empty} title="Share" aria-label="Share chat"
          className={cn('size-6 rounded-sm text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground', className)}>
          {done ? <Check className="size-3.5" /> : <Share className="size-3.5" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="truncate text-xs font-medium text-foreground/80">{title || 'Chat'}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void copy(markdown(), 'chat')}>
          <Copy className="size-3.5" /> Copy chat
          {done === 'chat' && <span className="ml-auto text-[11px] text-muted-foreground">Copied</span>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!reply} onSelect={() => void copy(reply, 'reply')}>
          <MessageSquareQuote className="size-3.5" /> Copy last reply
          {done === 'reply' && <span className="ml-auto text-[11px] text-muted-foreground">Copied</span>}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => downloadText(markdown(), fileName(title || 'chat'))}>
          <FileText className="size-3.5" /> Save as Markdown
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => downloadText(JSON.stringify({ title, messages }, null, 2), fileName(title || 'chat', 'json'), 'application/json')}>
          <Download className="size-3.5" /> Save as JSON
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
