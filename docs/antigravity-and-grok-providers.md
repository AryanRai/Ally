# Antigravity & Grok Build Providers

Ally discovers and renders sessions from **Antigravity** (`antigravity`) and **Grok Build** (`grok`) alongside Claude Code (`claude`) and Codex (`codex`) across the Ally desktop sidebar, top notch, Ally Study, and `ally_chats` MCP search.

## On-disk session discovery

| Provider | Sources scanned | Metadata / titles | Live running signal |
| --- | --- | --- | --- |
| `antigravity` | `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl` (fallback `transcript.jsonl`), plus `antigravity-ide` and `antigravity-cli` | `~/.gemini/antigravity/annotations/<id>.pbtxt` (`title:"..."`), fallback first `<USER_REQUEST>` | Trailing `RUNNING` step, unanswered `USER_INPUT`, or pending `tool_calls` within 10 min |
| `grok` | **Desktop**: `~/.grok/agent-host-daemon/projects/*/agent-transcripts/<id>/<id>.jsonl`<br>**CLI**: `~/.grok/sessions/<encoded-cwd>/<id>/updates.jsonl` | **Desktop**: `~/.grok/agent-host-daemon/sessions/<id>/meta.json`<br>**CLI**: `summary.json` | `~/.grok/active_sessions.json` (CLI) or trailing user/tool_use turn within 10 min |

## Sync behavior (Desktop vs. CLI)

- **Antigravity desktop app chats** support sending and receiving in the same standalone Antigravity conversation while the app is open. Choose the chat in Ally and send from the normal composer. Ally connects to the app's local hub using its connection manifest, continues the original conversation by ID, and shows Antigravity's reply. A saved chat can be selected even when it is open in a different project or is not the active chat in Antigravity.
- **Grok Build Desktop and Antigravity IDE chats** sync to Ally for reading. Reply from the app that owns the chat.
- **Existing CLI chats (`agy` & `grok`)**: **2-way sync** natively by session ID:
  - Antigravity CLI: `agy -p <prompt> --output-format stream-json --conversation <id>`
  - Grok CLI: `grok -p <prompt> --output-format streaming-json --no-wait-for-background -r <id>`

## Key files

- `glass-pip-chat/electron/agent/providers.ts` — Canonical provider lists (`AGENT_PROVIDERS`, `DISCOVERY_PROVIDERS`), display names, and `provider:id` key parsing.
- `glass-pip-chat/electron/agent/historyBuilder.ts` — Shared `HistoryBuilder`, `fileRevision`, `parseTimestamp`, and sync/async JSONL readers.
- `glass-pip-chat/electron/agent/antigravitySessions.ts` (+ `.test.ts`) — Antigravity discovery, parsing, and running-state detection.
- `glass-pip-chat/electron/agent/grokSessions.ts` (+ `.test.ts`) — Grok Build Desktop + CLI discovery, parsing, and running-state detection.
- `glass-pip-chat/electron/agent/binaries.ts` / `parsers.ts` / `runner.ts` — `agy` and `grok` binary discovery, NDJSON stream parsing (`ExternalCliStreamParser`), and CLI execution.
- `ally-study/ally-selection.mjs` & `ally-study/notch-ui/main.tsx` — Notch / Study provider allowlist and pagination.
