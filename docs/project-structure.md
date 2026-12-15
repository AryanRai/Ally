# Ally Project Structure

Quick orientation guide to the Ally repository so you can find the right folder without digging.

## Top-level directories

| Path | Role |
| --- | --- |
| `glass-pip-chat/` | **Core desktop app** (Electron main process + React/Vite floating pill UI) |
| `ally-study/` | **Private native notch & Study adapter** (submodule: `ally-server.mjs`, `notch-ui/`, `AllyStudy.exe` patches) |
| `speech-service/` | Local Python transcription / speech worker |
| `wear-app/` | Android phone & Wear OS companion apps |
| `ally-remote-service/` | Remote relay / cloud bridge service |
| `site/` | Marketing / landing website |
| `tools/` | Build, hashing, and migration helper scripts (`get-ally-source-hash.ps1`, `complete-ally-migration.ps1`) |
| `docs/` | Setup guides, architecture notes, and dated engineering/validation reports |
| `.local/` | Local untracked build artifacts (`unified-build.json`, staged builds under `.local/builds/`) |

## Root entry scripts

- `build-ally.ps1` — Stages a unified build (desktop Vite + Electron main + `ally-study` notch UI + native patches) and updates `.local/unified-build.json`.
- `start-ally.ps1` — Starts Ally desktop from the active unified build, waits for the local watch bridge, then starts `ally-study`.

## Inside `glass-pip-chat/`

```text
glass-pip-chat/
├── electron/
│   ├── agent/          # Agent providers (claude, codex, antigravity, grok), session parsers,
│   │                   # CLI runners, live watchers, unread tracking, selection state, IPC
│   ├── watch/          # Local HTTP bridge (localhost:18765) shared by notch, Study, phone, watch
│   ├── chatsMcp/       # Cross-chat MCP server (search/read/list across all providers)
│   ├── devices/        # Phone/watch WebSocket hub, interactions/approvals, handoff
│   ├── speech/         # Local & Google Cloud speech / TTS integration
│   ├── perception/     # Screen-context capture & relevance gating
│   ├── visualTutor/    # Movable drawing board & diagram viewer
│   ├── browser/        # Browser control policy & toolbar
│   └── main.ts         # Electron main entry point
├── src/
│   ├── components/     # React UI (ChatSidebar, GlassChatPiP, UnifiedModelSelector, chat/)
│   ├── hooks/          # Session polling (useExternalSessions), chats, unread state
│   ├── types/          # Shared renderer types & provider labels/prefixes
│   └── utils/          # ChatManager, provider pagination merging
└── scripts/
    └── build-electron.js  # Compiles electron/main.ts (ESM) and electron/preload.ts (CJS)
```
