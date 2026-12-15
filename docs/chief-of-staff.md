# Ally Chief of Staff

One always-on voice orchestrator that knows what every agent is doing, delegates in the background, and talks it through with you on a live call from the PC, phone or watch.

Agents still do the work. The Chief holds no tool-calling loop of its own: Gemini Live calls a small set of functions that route to Ally's existing Claude Code, Codex, phone-control, Antigravity and Grok chats.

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

- `agents_status` and `pending_requests`: inspect sessions.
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
