<div align="center">

<img src="glass-pip-chat/assets/allay.png" alt="Ally" width="80" />

# Ally

**Keep your coding agents in reach from your desktop, Android phone, or Wear OS watch.**

[Quick start](#quick-start) · [Screenshots](#one-conversation-across-your-devices) · [Shortcuts](#make-ally-your-own) · [Documentation](docs/README.md) · [Website](https://ally-taupe.vercel.app)

<img src="docs/assets/screenshots/chat.png" alt="Expanded Ally window with Claude and Codex chats in the sidebar and a comparison of transit map markers in the active conversation" width="780" />

</div>

Open an existing **Claude Code** or **Codex** session, ask a question, and keep working while the reply arrives. Ally remembers the selected chat and its draft. You can queue a follow-up, steer a supported turn, or stop work from the conversation.

Ally also finds **Antigravity** and **Grok Build** sessions. You can continue supported CLI sessions and Antigravity desktop chats in Ally. Grok Build Desktop and Antigravity IDE histories open for reading. See [provider support](docs/antigravity-and-grok-providers.md) and [Codex account switching](docs/codex-accounts.md).

## One conversation across your devices

These screenshots use the current Ally interface with sample conversations, tasks, and a fictional transit map. Select an image to see it at full size.

### From a floating pill to a full reply

Press `Ctrl+Shift+Q` to ask a question over another app. Fold the reply while you work, reopen it in the compact reader, or press `Ctrl+Shift+M` to expand the conversation. The full view supports Markdown tables, code, math, images, and tool activity.

| Compact input | Folded reply |
| --- | --- |
| ![Floating input with screen, clipboard and agent controls](docs/assets/screenshots/pill.png) | ![Question with its latest reply folded](docs/assets/screenshots/folded.png) |
| **Compact reader** | **Notch preview** |
| ![Latest reply expanded below the question](docs/assets/screenshots/reader.png) | ![Selected conversation in the notch with a link back to chat](docs/assets/screenshots/notch.png) |

With the optional [native notch](docs/native-notch.md), drag the pill to the top edge to dock it. The adapter lives in the private `ally-study` submodule. The floating window works without it.

### Chief of Staff and live calls

Select **Ally** in the sidebar to see which agents are working, which tasks need your input, and what finished recently. Open a task to return to its chat. With [Gemini Live configured](docs/chief-of-staff.md), you can ask for an update by voice, mute the microphone, or share your screen.

| Chief of Staff | Live call |
| --- | --- |
| ![Chief of Staff showing an approval, two running tasks and recent results](docs/assets/screenshots/chief.png) | ![Live call with a transcript and microphone, camera, screen sharing and hang-up controls](docs/assets/screenshots/call.png) |

### Circle and draw

Press `Ctrl+Shift+Space` to circle part of the screen. In this example, the question is where to change lines. The [drawing board](docs/pill-canvas-workflow.md) marks the interchange directly on the map.

| Circle selection | Drawing board |
| --- | --- |
| ![Circle around Central station on the sample metro map](docs/assets/screenshots/circle.png) | ![Drawing board highlighting the interchange at Central](docs/assets/screenshots/board.png) |

### Freefall on Windows

Type or dictate a task in the chat box, open **Freefall**, then choose **Preview steps** or **Live control**. Both ask before sharing your display with Gemini. Preview shows the proposed actions. Live control can click and type. Press **Esc twice** to stop. See [setup, privacy and chat tools](docs/freefall.md).

<img src="docs/assets/screenshots/freefall.png" alt="Freefall above the Ally chat composer with Gemini 3.8 Flash selected and Preview steps and Live control available" width="660" />

### Meeting mode

Choose which sources Ally can use before starting a meeting. Notes and answers go into the selected chat. For ordinary dictation, [voice settings](docs/voice-and-notifications.md) support local transcription and configured Google Cloud speech.

<img src="docs/assets/screenshots/meeting.png" alt="Meeting setup with computer audio and screen selected and microphone off" width="456" />

### Phone and watch

[Pair your phone or watch](wear-app/README.md) to follow desktop work, answer questions, and review supported approvals. On Android, share files into a chat or open Chief of Staff to switch between text and voice. On Wear OS, hold to talk, switch chats, and read or listen to replies.

| Android chat | Chief of Staff in text mode | Wear OS voice input |
| --- | --- | --- |
| <img src="docs/assets/screenshots/android-chat.png" alt="Codex conversation about station markers on Android" width="270" /> | <img src="docs/assets/screenshots/android-chief.png" alt="Chief text conversation with cards linking to two running agent tasks" width="270" /> | <img src="docs/assets/screenshots/watch.png" alt="Wear OS listening screen transcribing a question about changing lines" width="230" /> |

The Android screenshots use a Pixel 7. The watch image shows the Wear OS interface rendered in a round preview on that phone. For a separate on-device session, see [Phone Codex](wear-app/README.md#phone-codex).

## Bring phone context to your desktop

Opt-in **hold-close handoff** uses nearby Bluetooth plus a deliberate three-second hold to open a local screen-context review. Its on/off preference persists. Android service limits still apply. Review the draft, choose a chat and select **Send**. Original documents can be attached through Android Share or a system file picker. A screenshot does not transfer the entire file.

Structured context distinguishes observed app/URL/document/media fields from unavailable information. Supported original PDFs can include file details and page count. **Large-file transfers** are chunked and resumable — the desktop bridge and Android client both support restart-safe upload with per-chunk and whole-file SHA-256 integrity (100 MB limit, resume from last acknowledged offset).

**Phone control** lets an agent drive your phone through the Ally app's accessibility service, over any network with no ADB. Turn on **Ally control** once in Android's Accessibility settings. One approval starts a timed session for that chat (15 minutes by default). A notification with **Stop** shows while it runs and the screen stays on. If the phone is locked, Ally shows Android's own fingerprint/face/PIN prompt and continues once you unlock. Passwords, payments, permission prompts and Send/Pay/Delete-style buttons are always left to you. The optional read-only scrcpy viewer requires ADB and a separate approval.

**Setup and exact limits:** [Device continuity guide](docs/device-continuity.md) · [Remaining features](docs/device-continuity-backlog.md). Android updates and staged desktop changes have separate deployment states. See the guide before assuming a feature is live.

## Quick start

For development from source, install a current Node.js LTS release with npm and at least one supported agent: **Claude Code** or **Codex**. Sign in to that agent before using it through Ally.

```sh
git clone https://github.com/AryanRai/Ally.git   # the private ally-study submodule is optional
cd Ally/glass-pip-chat
npm ci
npm run dev
```

1. Open **Settings → Agents** and check the CLI paths and default working folder.
2. Choose Claude Code or Codex in the model menu.
3. Start a chat or select an existing native session.
4. Add voice or companion devices when you need them.

Ally can discover the Codex desktop app’s bundled CLI on supported Windows installations. For chats owned by Codex desktop, the experimental desktop route uses the existing owner when configured; browsing history itself never acquires a writer. Ownership errors do not create an automatic fork.

**Continue with** [Desktop and voice setup](docs/getting-started.md) · [Phone and watch setup](wear-app/README.md) · [Chat ownership](docs/codex-chat-ownership.md)

## Make Ally your own

Open **Settings → Orb, glow & robot** to change appearance. Previews can simulate activity without opening the microphone or camera. Window dimensions and appearance settings persist, and manual resizing remains available.

| Desktop appearance | Android styles |
| --- | --- |
| <img src="docs/assets/screenshots/appearance.png" alt="Orb styles, shared colour palettes and window glow controls with a live preview" width="425" /> | <img src="docs/assets/screenshots/android-styles.png" alt="Android Styles with a live orb preview, Match PC and four orb styles" width="270" /> |

Use **Ctrl** on Windows and Linux or **⌘** on macOS.

| Shortcut | Action |
| --- | --- |
| `Ctrl/⌘ + Shift + C` | Show / hide Ally, or toggle between native notch and floating window |
| `Ctrl/⌘ + Shift + Q` | Open the compact input |
| `Ctrl/⌘ + Shift + Space` | Start Circle selection |
| `Ctrl/⌘ + Shift + M` | Toggle compact / expanded mode |
| `Ctrl/⌘ + Shift + S` | Cycle window size |
| `Ctrl/⌘ + Shift + V` | Toggle voice controls |
| `F1` / `F2` / `F6` | Settings / new chat / sidebar |
| `Ctrl/⌘ + .` | Stop the selected conversation’s work |

Global shortcuts depend on the operating system and can conflict with other applications. The function keys and Stop shortcut apply while Ally is focused.

## How Ally connects

<img src="docs/assets/architecture.svg" alt="Phone and watch connect through an authenticated bridge to Ally desktop, which connects to native agents and configured speech." width="960" />

For desktop chats, the device bridge listens on loopback. An explicitly configured HTTPS tunnel lets paired devices reach it remotely. Development can use an ADB tunnel. **Keep the PC, Ally, and the chosen connection running.** Android builds with the optional phone Codex runtime can also run local sessions. Those sessions are separate from desktop chats.

Approvals are real requests from the underlying tool or device, with explicit answers and expiry. Full access does not bypass mandatory confirmations. An automatic review rejection does not create an Allow prompt that Ally can display later.

Microphone and screen access follow the selected feature’s explicit activation and permissions. Audio recordings stay in memory in Ally’s voice path. Configured cloud speech sends audio or reply text to that provider. Credentials remain in the desktop’s configuration, and pairing tokens must be kept private. See [voice](docs/voice-and-notifications.md), [device controls](docs/phone-control.md), and [visual context](docs/pill-canvas-workflow.md) for the individual boundaries.

## Development

Run desktop commands from `glass-pip-chat/`:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite and Electron for development |
| `npm run typecheck` | Check renderer and Electron TypeScript |
| `npm run test:run` | Run the desktop test suite |
| `npm run build:vite` | Build the renderer |
| `npm run build:electron` | Build Electron modules and preload |
| `npm run build` | Build the app and create the platform package |

Platform packaging scripts are also available: `build:win`, `build:mac`, and `build:linux`. Native platform behavior and packaging requirements vary; Windows is the primary verified development environment. Local speech has a separate Python environment, and Android companions have their own Gradle builds.

```text
Ally/
├── glass-pip-chat/       Electron + React desktop application
│   ├── electron/        Agent, speech, device bridge, capture, and window modules
│   ├── src/             Interface, chat state, drawing surfaces, and hooks
│   └── scripts/         Builds, synthetic checks, and performance diagnostics
├── wear-app/
│   ├── app/             Wear OS companion
│   ├── phone/           Android phone companion
│   └── device-common/   Shared Android components
├── speech-service/      Managed local faster-whisper transcription worker
├── ally-study/          Private submodule: local native-notch adapter (not public)
└── docs/                Setup guides, architecture notes, and validation reports
```

Agents working in this repository coordinate through a local ledger (`docs/agent-collaboration.md`, not published) and the relevant feature documentation. Preserve concurrent edits, exact chat identity, user drafts, and active work. Use isolated builds for deployment and coordinate any restart.

## Documentation

Start with the [documentation index](docs/README.md) for setup, daily use, architecture, and troubleshooting.

| Looking for… | Start here |
| --- | --- |
| Desktop, agent, voice, or connection setup | [Getting started](docs/getting-started.md) |
| Android phone and Wear OS builds | [Companion guide](wear-app/README.md) |
| Local transcription and model-cache setup | [Speech worker](speech-service/README.md) |
| Questions, approvals, and device controls | [Interactions](docs/chat-interactions.md) · [Phone controls](docs/phone-control.md) |
| Chief of Staff and live calls | [Chief setup](docs/chief-of-staff.md) |
| Antigravity and Grok Build | [Supported sessions](docs/antigravity-and-grok-providers.md) |
| Several Codex accounts and automatic switching | [Codex accounts](docs/codex-accounts.md) |
| The top-edge notch | [Native notch](docs/native-notch.md) |
| Circle, drawing boards, and diagrams | [Pill and canvas](docs/pill-canvas-workflow.md) · [Visualization artifacts](docs/drawing-artifacts-and-phone-approvals.md) |
| Responsiveness and restoring the open chat | [Debugger results](docs/debugger-performance-results.md) |

### Website

The product page at [ally-taupe.vercel.app](https://ally-taupe.vercel.app) is a static site in [`site/`](site/), deployed by Vercel from this repository.

Ally v2 retired its standalone web build, `ally-remote-service`, Supabase sync, Discord integration, browser extension, and earlier in-app model/tool loop. See [the deployment history](docs/vercel-retired-deployments.md).

