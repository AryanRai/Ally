import { useState } from 'react';
import { Check, ChevronDown, ListTodo } from 'lucide-react';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { cn } from '@/lib/utils';
import type { AgentPlan } from '@/lib/agentPlan';

/** The agent's own task list, pinned above its activity: same card for Claude, Codex and Antigravity. */
export default function PlanCard({ plan, streaming = false }: { plan: AgentPlan; streaming?: boolean }) {
  const [open, setOpen] = useState(true);
  const done = plan.steps.filter(step => step.state === 'done').length;
  const total = plan.steps.length;
  const active = plan.steps.find(step => step.state === 'active');
  const complete = total > 0 && done === total;
  return (
    <div className="not-prose my-2 overflow-hidden rounded-xl border border-border/60 bg-foreground/[0.03]" data-testid="agent-plan">
      <button type="button" onClick={() => setOpen(o => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px]">
        <ListTodo className="size-3.5 shrink-0 text-foreground/50" />
        <span className="font-medium text-foreground/80">{complete ? 'Plan complete' : 'Plan'}</span>
        {total > 0 && <span className="text-foreground/40">{done} of {total}</span>}
        {total > 0 && (
          <span className="ml-1 h-1 w-16 overflow-hidden rounded-full bg-foreground/10">
            <span className="block h-full rounded-full bg-foreground/50 transition-[width] duration-500" style={{ width: `${(done / total) * 100}%` }} />
          </span>
        )}
        {!open && active && <span className="min-w-0 flex-1 truncate text-foreground/50">{active.text}</span>}
        <ChevronDown className={cn('ml-auto size-3.5 shrink-0 text-foreground/35 transition-transform', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="border-t border-border/40 px-3 pb-2.5 pt-2">
          {(plan.focus || plan.note) && <p className="mb-1.5 text-[12px] text-foreground/55">{plan.focus ?? plan.note}</p>}
          <ol className="space-y-1 text-[12.5px]">
            {plan.steps.map(step => (
              <li key={step.id} className="flex items-start gap-2.5">
                <span className={cn('mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-full border',
                  step.state === 'done' ? 'border-foreground/30 bg-foreground/15'
                    : step.state === 'active' ? 'border-foreground/70' : 'border-foreground/25')}>
                  {step.state === 'done' && <Check className="size-2.5 text-foreground/60" strokeWidth={3} />}
                  {step.state === 'active' && <span className={cn('size-1.5 rounded-full bg-foreground/80', streaming && 'animate-pulse')} />}
                </span>
                {step.state === 'active' && streaming
                  ? <Shimmer as="span" duration={1.6} className="font-medium">{step.text}</Shimmer>
                  : <span className={cn(
                    step.state === 'done' && 'text-foreground/40 line-through decoration-foreground/20',
                    step.state === 'active' && 'font-medium text-foreground/90',
                    step.state === 'pending' && 'text-foreground/60')}>{step.text}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
