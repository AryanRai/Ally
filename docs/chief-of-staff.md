# Ally Chief of Staff

One place for everything Ally does itself: it knows what every agent and robot is doing, hands work over in the background, takes meeting notes and works this PC's screen. Type to it, or talk to it on a live call from the PC, phone or watch.

Agents still do the work. The Chief holds no tool-calling loop of its own: Gemini Live calls a small set of functions that route to Ally's existing Claude Code, Codex, phone-control, Antigravity and Grok chats.

## On the PC

- **Chat** is the first tab of Ally's page. It is the same conversation the phone shows. A typed message opens a quiet live session (`electron/calls/typedCall.ts`): no microphone, no sound, and no device shows a call. It closes after a minute without activity. During a call on the PC, typed messages go into that call; during a call on another device, Ally asks you to type there.
- **Now** lists what waits on you, working agents, robots, meetings and [Freefall](freefall.md).
- **The orb** beside the message box, and **Talk** in the pill, start and end a call with Ally. Ally knows which chat is open, so "tell this chat to…" works. Settings has a switch to make the orb dictate into the open chat instead; it also does that when calls are not set up.
- **Meetings** start on the Now tab and write into the chat that was open. While one runs, its controls stay visible in every chat and in the pill. Ally can also start one when asked, after you confirm on the PC, with the microphone off.
- Typing and calls both use Gemini Live, so both use Gemini credit.

## Pieces

| Area | Files |
| --- | --- |
| Brain: setup, tools, state | `electron/chief/{index,live,tools,risk,store,heartbeat}.ts` |
| Call engine: one call, handoff | `electron/watch/liveCallSocket.ts` (bridge `wss://…/v1/calls/live?device=phone\|watch`), `electron/calls/desktopCall.ts` (desktop IPC) |
| LiveKit tokens | `electron/calls/livekitToken.ts`, bridge `GET /v1/calls/token?device=` |
| Join Call | `electron/calls/callInvites.ts` → desktop notification (`notifications.ts` `joinCall`) and device `chief_call` messages |
| Desktop UI | `src/hooks/useLiveCall.ts`, `src/components/call/CallScreen.tsx`, `src/components/chief/ChiefPanel.tsx`, the pinned Ally row in `ChatSidebar.tsx` |
| Phone | `wear-app/phone/.../call/{AllyCall,AllyCallService,AllyCallActivity,CallLink}.kt`, notch `kind = "call"` |

## Model and call

- The model is `gemini-4-live` over the BidiGenerateContent websocket, opened on the PC. It uses `GEMINI_API_KEY` or `GOOGLE_API_KEY` when set; otherwise Vertex from the Voice settings project. Credentials never leave the PC.
- Audio goes in as 16 kHz PCM16 and comes back as 24 kHz PCM16. Video is JPEG frames at about 1 per second, at most 768 px; the server checks each one is a real JPEG and under 400 KB.
- Setup includes NON_BLOCKING function calls, `thinkingLevel`, input and output transcription, sliding-window context compression, and session resumption. The resumption handle is kept for 2 hours, so a handoff or reconnect continues the same conversation.
- Proactive audio is a setting. Proactive video is opt-in: Ally comments on shared camera or screen only when the "Proactive video" setting is on.
- **One call at a time.** Starting a call on another device sends `{type:'handoff', to}` to the current device, which leaves the call. `call_state` broadcasts which device holds the call; the phone notch shows "Call with Ally · On your PC" with a Move call here button.
- Calls end after 30 minutes. The setup times out after 20 s.

## Tools (Gemini functions)

- `agents_status` and `pending_requests`: inspect sessions. The status includes the open chat and live robots.
- `meeting`: status and the last minutes of it, start (confirmed on the PC), pause, resume, stop.
- `robot_runs`, `robot_details`, `robot_show`: see [robot runs](robot-watch.md). `freefall_*`: see [Freefall](freefall.md).
- `delegate_task`: spawn a new background chat. `ally_send_to_chat` resumes an existing one.
- `steer_chat` (steer or queue) and `stop_chat` (only when asked).
- `answer_request`: verbal answers, low risk only.
- `remember`, `recall`, `forget`.
- `schedule_check`, `list_checks`, `cancel_check`.

## Safety

- `risk.ts` decides what a verbal answer may cover. Passwords, payments, permission prompts, access or tool approvals, and Send/Pay/Delete/Post/Purchase-style actions are never approved by voice. The Chief logs `confirm_on_device` and tells you to confirm on a device, where the existing approval cards and notifications handle it.
- Session ownership is unchanged. Delegation and resume go through the normal runners, so native Claude/Codex ownership, the non-forking Codex desktop route and multi-account Codex failover all still apply.
- Without Gemini Live configured, the call screen explains what is missing. Text chat, local voice and the companion apps keep working as before.

## Persistence

Files live in `%APPDATA%/Ally/chief/`:

- `SOUL.md`: persona, editable in the Chief view.
- `MEMORY.md`: one fact per line, never secrets.
- `ledger.jsonl`: what the Chief did and observed.
- `checks.json`: scheduled checks.

The heartbeat runs due checks. During a call it speaks short updates, if "Speak updates" is on. With no call it posts a notification with **Join call**, on the desktop and as a `chief_call` notification on the phone.

## LiveKit

Set `LIVEKIT_URL` (`wss://…`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` on the PC. Paired devices can then fetch a 10-minute HS256 token for room `ally-chief` from `GET /v1/calls/token`, which uses the bridge's bearer auth and rejects browser origins. Without them the endpoint returns 404 with `fallback: '/v1/calls/live'`, and every client uses the bridge websocket. That websocket is the path the current clients use. A LiveKit room agent for Gemini is the next step on that transport.

## Not done yet

- Video from the phone camera. Phone calls are voice only; the desktop call screen has camera and screen share.
- A watch call client. The watch receives `chief_call` through DeviceLink but has no call UI.
