// Live turn runner for Google Antigravity via the local hub Language Server
// (adapted from tysonnbt/Antigravity-Deck). Emits standard Ally AgentEvents.
import {
  buildAutoAcceptInteraction,
  cancelAntigravityCascade,
  clearAntigravityHubCache,
  extractAntigravityStepText,
  extractAntigravityStepThinking,
  getAntigravityCascadeStatus,
  getAntigravityCascadeSteps,
  handleAntigravityInteraction,
  sendAntigravityMessage,
  startAntigravityCascade,
  subscribeAntigravityAgentState,
  type AntigravityLsConnection,
} from './antigravityLs.js';
import type { AgentEvent, AgentRunOptions } from './types.js';

const DONE_STATUSES = new Set([
  'CASCADE_RUN_STATUS_IDLE',
  'CASCADE_RUN_STATUS_DONE',
  'CASCADE_RUN_STATUS_COMPLETED',
  '',
]);

const ERROR_STATUSES = new Set([
  'CASCADE_RUN_STATUS_ERROR',
  'CASCADE_RUN_STATUS_CANCELLED',
  'CASCADE_RUN_STATUS_FAILED',
]);

const NON_TOOL_STEP_TYPES = new Set([
  'USER_INPUT',
  'PLANNER_RESPONSE',
  'NOTIFY_USER',
  'CHECKPOINT',
  'EPHEMERAL_MESSAGE',
  'CONVERSATION_HISTORY',
  'TASK_BOUNDARY',
]);

export interface AntigravityRunTestOptions {
  pollMs?: number;
  idleConfirmPolls?: number;
  maxWaitMs?: number;
  disableStream?: boolean;
}

function shortStepType(step: any): string {
  return String(step?.type ?? '').replace(/^CORTEX_STEP_TYPE_/, '');
}

function stepToolId(step: any, idx: number): string {
  const tc = step?.metadata?.toolCall;
  if (tc?.id) return String(tc.id);
  return `ag-step-${idx}`;
}

function stepToolName(step: any, shortType: string): string {
  const tc = step?.metadata?.toolCall;
  if (tc?.name) return String(tc.name);
  return shortType.toLowerCase();
}

function stepToolInput(step: any): Record<string, unknown> | undefined {
  const tc = step?.metadata?.toolCall;
  if (tc?.argumentsJson && typeof tc.argumentsJson === 'string') {
    try {
      const parsed = JSON.parse(tc.argumentsJson);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch { /* ignore */ }
  }
  if (step?.runCommand?.commandLine) return { command: step.runCommand.commandLine };
  if (step?.viewFile?.absolutePathUri) return { path: step.viewFile.absolutePathUri };
  if (step?.codeAction?.actionSpec) return step.codeAction.actionSpec;
  return undefined;
}

function stepToolOutput(step: any): string | undefined {
  if (typeof step?.runCommand?.combinedOutput?.full === 'string') return step.runCommand.combinedOutput.full;
  if (typeof step?.runCommand?.output === 'string') return step.runCommand.output;
  if (typeof step?.mcpTool?.result === 'string') return step.mcpTool.result;
  if (typeof step?.viewFile?.content === 'string') return step.viewFile.content.slice(0, 400);
  if (typeof step?.error?.message === 'string') return step.error.message;
  return undefined;
}

/** Run one turn on the Antigravity hub LS and stream AgentEvents until idle or cancelled. */
export function runAntigravityLsTurn(
  opts: AgentRunOptions,
  emit: (event: AgentEvent) => void,
  conn: AntigravityLsConnection,
  testOpts: AntigravityRunTestOptions = {},
): { stop: () => void } {
  const startedAt = Date.now();
  const maxWaitMs = testOpts.maxWaitMs ?? 30 * 60 * 1000;
  const idleConfirmPolls = testOpts.idleConfirmPolls ?? 2;
  const sendAbort = new AbortController();

  let cascadeId = opts.sessionId ?? '';
  let trajectoryId: string | null = null;
  let finished = false;
  let stopped = false;
  let sendStarted = false;
  let teardownStream: (() => void) | null = null;
  let wakeResolve: (() => void) | null = null;

  const emittedThinking = new Map<number, string>();
  const emittedText = new Map<number, string>();
  const startedTools = new Set<string>();
  const endedTools = new Set<string>();
  const handledWaiting = new Set<number>();

  let sawResponseText = false;

  const wake = () => {
    if (wakeResolve) {
      const r = wakeResolve;
      wakeResolve = null;
      r();
    }
  };

  const sleepOrWake = (ms: number) =>
    new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        if (wakeResolve === done) wakeResolve = null;
        resolve();
      }, ms);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      wakeResolve = done;
    });

  const finish = (event: Extract<AgentEvent, { kind: 'done' }>) => {
    if (finished) return;
    finished = true;
    teardownStream?.();
    teardownStream = null;
    for (const id of startedTools) {
      if (!endedTools.has(id)) {
        endedTools.add(id);
        emit({ kind: 'tool_end', id });
      }
    }
    emit({
      ...event,
      sessionId: event.sessionId ?? (cascadeId || opts.sessionId),
      usage: { ...event.usage, durationMs: event.usage?.durationMs ?? Date.now() - startedAt },
    });
    wake();
  };

  const processSteps = async (steps: any[], apiStartedAt: number, baselineStepCount: number) => {
    for (let i = 0; i < steps.length; i++) {
      const idx = apiStartedAt + i;
      if (idx < baselineStepCount) continue;
      const step = steps[i];
      if (!step || typeof step !== 'object') continue;

      const shortType = shortStepType(step);
      const stepStatus = String(step.status ?? '');

      if (shortType === 'USER_INPUT') continue;

      if (shortType === 'PLANNER_RESPONSE') {
        const thinking = extractAntigravityStepThinking(step);
        if (thinking) {
          const prev = emittedThinking.get(idx) ?? '';
          if (thinking.startsWith(prev) && thinking.length > prev.length) {
            emit({ kind: 'thinking', text: thinking.slice(prev.length) });
            emittedThinking.set(idx, thinking);
          } else if (!prev) {
            emit({ kind: 'thinking', text: thinking });
            emittedThinking.set(idx, thinking);
          }
        }

        const toolCalls: any[] = Array.isArray(step.plannerResponse?.toolCalls) ? step.plannerResponse.toolCalls : [];
        for (let t = 0; t < toolCalls.length; t++) {
          const call = toolCalls[t];
          if (!call?.name) continue;
          const id = String(call.id ?? `ag-${idx}-${t}`);
          if (!startedTools.has(id)) {
            startedTools.add(id);
            let input: Record<string, unknown> | undefined;
            if (typeof call.argumentsJson === 'string') {
              try { input = JSON.parse(call.argumentsJson); } catch { /* ignore */ }
            } else if (call.args && typeof call.args === 'object') {
              input = call.args;
            }
            emit({ kind: 'tool_start', id, name: String(call.name), input });
          }
        }

        // Only emit visible text if there are no toolCalls (or once text is present)
        if (toolCalls.length === 0) {
          const text = extractAntigravityStepText(step);
          if (text) {
            const prev = emittedText.get(idx) ?? '';
            if (text.startsWith(prev) && text.length > prev.length) {
              emit({ kind: 'text', text: text.slice(prev.length) });
              emittedText.set(idx, text);
              sawResponseText = true;
            } else if (!prev) {
              emit({ kind: 'text', text });
              emittedText.set(idx, text);
              sawResponseText = true;
            }
          }
        }
        continue;
      }

      if (shortType === 'NOTIFY_USER') {
        const text = extractAntigravityStepText(step);
        if (text) {
          const prev = emittedText.get(idx) ?? '';
          if (text.startsWith(prev) && text.length > prev.length) {
            emit({ kind: 'text', text: text.slice(prev.length) });
            emittedText.set(idx, text);
            sawResponseText = true;
          } else if (!prev) {
            emit({ kind: 'text', text });
            emittedText.set(idx, text);
            sawResponseText = true;
          }
        }
        continue;
      }

      if (stepStatus === 'CORTEX_STEP_STATUS_WAITING' && !handledWaiting.has(idx)) {
        handledWaiting.add(idx);
        if (opts.permission === 'full' && trajectoryId) {
          const payload = buildAutoAcceptInteraction(step, trajectoryId, idx);
          if (payload) {
            await handleAntigravityInteraction(conn, cascadeId, payload);
            continue;
          }
        }
        const waitId = `ag-wait-${idx}`;
        if (!startedTools.has(waitId)) {
          startedTools.add(waitId);
          emit({
            kind: 'tool_start',
            id: waitId,
            name: 'Decision needed in Antigravity',
            input: { step: shortType, detail: 'Approve or respond in Antigravity to continue.' },
          });
        }
        continue;
      }

      if (!NON_TOOL_STEP_TYPES.has(shortType) && shortType) {
        const id = stepToolId(step, idx);
        if (!startedTools.has(id)) {
          startedTools.add(id);
          emit({ kind: 'tool_start', id, name: stepToolName(step, shortType), input: stepToolInput(step) });
        }
        if (
          !endedTools.has(id)
          && (stepStatus === 'CORTEX_STEP_STATUS_DONE'
            || stepStatus === 'CORTEX_STEP_STATUS_ERROR'
            || stepStatus === 'CORTEX_STEP_STATUS_CANCELLED')
        ) {
          endedTools.add(id);
          emit({
            kind: 'tool_end',
            id,
            output: stepToolOutput(step),
            isError: stepStatus === 'CORTEX_STEP_STATUS_ERROR',
          });
        }
      }
    }
  };

  void (async () => {
    try {
      if (!cascadeId) {
        cascadeId = await startAntigravityCascade(conn, opts.cwd);
        if (finished || stopped) return;
        emit({ kind: 'session', sessionId: cascadeId });
      }

      const before = await getAntigravityCascadeStatus(conn, cascadeId);
      if (opts.sessionId && !before) throw new Error('Antigravity could not find this chat in the desktop app.');
      if (before?.status && !DONE_STATUSES.has(before.status) && !ERROR_STATUSES.has(before.status)) {
        throw new Error('This Antigravity chat is still working. Send your message when the current turn finishes.');
      }
      const baselineStepCount = before?.stepCount ?? 0;
      trajectoryId = before?.trajectoryId ?? null;

      if (finished || stopped) return;

      // Subscribing makes the hub send the whole chat first. For a long chat, polling is quicker.
      if (!testOpts.disableStream && baselineStepCount < 2000) {
        teardownStream = subscribeAntigravityAgentState(conn, cascadeId, () => wake());
      }

      let sendSettled = false;
      let sendError: Error | null = null;
      sendStarted = true;
      const sendPromise = sendAntigravityMessage(conn, cascadeId, opts.prompt, {
        model: opts.model,
        images: opts.images,
        signal: sendAbort.signal,
      })
        .then(() => {
          sendSettled = true;
          if (!finished && !stopped) emit({ kind: 'accepted', sessionId: cascadeId });
          wake();
        })
        .catch(err => {
          sendSettled = true;
          if (!stopped && !finished) {
            sendError = err instanceof Error ? err : new Error(String(err));
          }
          wake();
        });

      let consecutiveErrors = 0;
      let sawRunning = false;
      let idlePolls = 0;

      while (!finished && !stopped && Date.now() - startedAt < maxWaitMs) {
        let status = '';
        let stepCount = baselineStepCount;
        try {
          const info = await getAntigravityCascadeStatus(conn, cascadeId);
          status = info?.status ?? '';
          stepCount = Math.max(info?.stepCount ?? 0, baselineStepCount);
          if (info?.trajectoryId) trajectoryId = info.trajectoryId;
          consecutiveErrors = 0;
        } catch (err) {
          consecutiveErrors++;
          if (consecutiveErrors >= 6) {
            clearAntigravityHubCache();
            finish({
              kind: 'done',
              isError: true,
              error: `Lost connection to Antigravity Language Server: ${err instanceof Error ? err.message : String(err)}`,
            });
            return;
          }
          await sleepOrWake(testOpts.pollMs ?? 500);
          continue;
        }

        if (status && !DONE_STATUSES.has(status) && !ERROR_STATUSES.has(status)) {
          sawRunning = true;
          idlePolls = 0;
        }

        if (stepCount > baselineStepCount) {
          sawRunning = true;
          try {
            const page = await getAntigravityCascadeSteps(conn, cascadeId, baselineStepCount, stepCount);
            await processSteps(page.steps, page.apiStartedAt, baselineStepCount);
          } catch { /* retry on next poll */ }
        }

        if (sendError && !sawResponseText && !sawRunning) {
          finish({ kind: 'done', isError: true, error: (sendError as Error).message });
          return;
        }

        if (ERROR_STATUSES.has(status) && sawRunning) {
          if (stepCount > baselineStepCount) {
            try {
              const page = await getAntigravityCascadeSteps(conn, cascadeId, baselineStepCount, stepCount);
              await processSteps(page.steps, page.apiStartedAt, baselineStepCount);
            } catch { /* best-effort final scan */ }
          }
          const cancelled = status === 'CASCADE_RUN_STATUS_CANCELLED';
          finish({
            kind: 'done',
            stopped: cancelled,
            isError: !cancelled,
            error: cancelled ? undefined : `Antigravity turn ended with ${status}`,
          });
          return;
        }

        if (DONE_STATUSES.has(status) && (sawResponseText || (sendSettled && sawRunning))) {
          idlePolls++;
          if (sawResponseText || idlePolls >= idleConfirmPolls) {
            if (stepCount > baselineStepCount) {
              try {
                const page = await getAntigravityCascadeSteps(conn, cascadeId, baselineStepCount, stepCount);
                await processSteps(page.steps, page.apiStartedAt, baselineStepCount);
              } catch { /* best-effort final scan */ }
            }
            finish({ kind: 'done', sessionId: cascadeId });
            return;
          }
        }

        const elapsed = Date.now() - startedAt;
        const interval = testOpts.pollMs ?? (elapsed < 5000 ? 400 : elapsed < 20000 ? 800 : 1500);
        await sleepOrWake(interval);
      }

      void sendPromise;
      if (!finished && !stopped) {
        finish({ kind: 'done', isError: true, error: 'Antigravity turn timed out' });
      }
    } catch (err) {
      clearAntigravityHubCache();
      finish({ kind: 'done', isError: true, error: err instanceof Error ? err.message : String(err) });
    }
  })();

  return {
    stop() {
      if (stopped || finished) return;
      stopped = true;
      sendAbort.abort();
      if (cascadeId && sendStarted) {
        void cancelAntigravityCascade(conn, cascadeId).catch(() => {});
      }
      finish({ kind: 'done', stopped: true, sessionId: cascadeId || opts.sessionId });
    },
  };
}
