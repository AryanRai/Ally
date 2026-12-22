// Gemini Live session for the Chief of Staff: setup message and tool-call handling. Tools are
// NON_BLOCKING so the conversation continues while agents work; results come back with a
// scheduling hint (interrupt, when idle, or silently).
import type { ChiefDeps, Scheduling } from './tools.js';
import { chiefDeclarations, runChiefTool } from './tools.js';

export const CHIEF_MODEL = 'gemini-4-live';
export type ThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
export interface ChiefLiveOptions { model: string; voice?: string; thinking?: ThinkingLevel; proactiveAudio?: boolean; video?: boolean }

export function chiefInstructions(soul: string, memories: string[], now = new Date()) {
  return [soul.trim(),
    memories.length ? `## What you remember about the user\n${memories.map(m => `- ${m}`).join('\n')}` : '',
    `## Now\n${now.toString()}. Call agents_status before reporting what agents are doing. Delegation tools run in the background; say you started it and continue the conversation. When a result arrives, report it in one or two sentences.`,
    `## How to answer\nYou are the fast voice; the agents are the brains. Your own knowledge is shallow and can be out of date, so lean on them.\n- Answer yourself only for: status (after agents_status), relaying what an agent already said, greetings and small talk, simple well-known facts, and quick clarifying questions.\n- Delegate with delegate_task for everything else: anything about the user's code, files, projects or chats; anything needing research, current information, analysis, comparisons, planning, writing, maths or more than one step; and any question where you aren't sure. Use claude for reasoning, research and writing; codex for code changes. When in doubt, delegate.\n- If a request is ambiguous, ask one short question first, then delegate. Put the user's full intent and every detail they gave into the task prompt; the agent can't hear the call.\n- Say in one short sentence that you've handed it off, keep talking with the user meanwhile, and report the result when it arrives. Never make up an answer, a file name, or a result you haven't seen.\n- Anything on the user's phone (open or check an app, what's on screen, timers, alarms, links): use phone_task. The user confirms each action on the phone.
- "This chat" or "here" means openChat from agents_status. Continue it with ally_send_to_chat, or steer_chat while it is replying.
- Anything on this PC's screen (find a button, show the steps, click through an app): use freefall_run_task. Use mode preview unless the user asks you to do it for them. The user confirms on the PC first; then check freefall_task_status until it finishes. freefall_stop ends it.
- A meeting, lecture or video playing on this PC (take notes, what did they just say): use meeting.
- The robot (what it is doing, thinking or saw, how a test went): use robot_runs and robot_details, and robot_show when the user wants to see it. You can only watch robots; you can't send them anything. Say plainly when a run has only the AI's choices and not its reasoning.`,
  ].filter(Boolean).join('\n\n');
}

/** Video frames arrive only while the user shares camera or screen; proactive video is opt-in. */
const VIDEO_NOTE = [
  '\n\nIf the user shares camera or screen, describe what you see only when asked.',
  '\n\nIf the user shares camera or screen, you may briefly point out something relevant you notice without being asked (an error on screen, a finished build), at most once a minute.',
];

export function chiefLiveSetup(deps: Pick<ChiefDeps, 'allyTools' | 'store'>, o: ChiefLiveOptions) {
  return { setup: {
    model: o.model,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: o.voice || 'Kore' } } },
      // Vertex 3.8 requires special access for custom thinking levels.
      ...(/2\.5|gemini-3\.8-live/.test(o.model) ? {} : { thinkingConfig: { thinkingLevel: o.thinking ?? 'MINIMAL' } }),
    },
    ...(o.proactiveAudio !== false ? { proactivity: { proactiveAudio: true } } : {}),
    inputAudioTranscription: {}, outputAudioTranscription: {},
    systemInstruction: { parts: [{ text: chiefInstructions(deps.store.soul(), deps.store.recall('', 40).map(m => m.text)) + VIDEO_NOTE[o.video ? 1 : 0] }] },
    tools: [{ functionDeclarations: chiefDeclarations(deps) }],
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: {},
  } };
}

/** Text the model should know without being asked to reply now (agent finished, approval waiting). */
export const contextUpdate = (text: string, speak: boolean) => ({
  clientContent: { turns: [{ role: 'user', parts: [{ text: `[Ally update${speak ? ', tell the user briefly' : ', for context only'}] ${text}` }] }], turnComplete: speak },
});

/** Handles a server `toolCall`; each result is sent as soon as it is ready. Cancellations are honored. */
export class ChiefToolCalls {
  private cancelled = new Set<string>();
  constructor(private deps: ChiefDeps, private send: (message: unknown) => void) {}
  handle(event: any): boolean {
    if (event?.toolCallCancellation) { for (const id of event.toolCallCancellation.ids ?? []) this.cancelled.add(id); return true; }
    const calls = event?.toolCall?.functionCalls;
    if (!Array.isArray(calls)) return false;
    for (const call of calls.slice(0, 16)) void this.run(call);
    return true;
  }
  private async run(call: { id?: string; name?: string; args?: Record<string, unknown> }) {
    if (typeof call?.name !== 'string') return;
    const { output, scheduling } = await runChiefTool(this.deps, call.name, call.args ?? {});
    if (call.id && this.cancelled.delete(call.id)) return;
    this.send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { ...output, scheduling: scheduling ?? 'WHEN_IDLE' as Scheduling } }] } });
  }
}
