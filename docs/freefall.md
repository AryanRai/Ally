# Freefall in Ally for Windows

Ally uses [our fork](https://github.com/AryanRai/freefall) of [Freefall](https://github.com/walidboulanouar/freefall) under its [MIT license](https://github.com/AryanRai/freefall/blob/main/LICENSE). The `freefall` submodule pins the planner, capture backends, input safety checks and Ally adapter. The macOS app and Rust client are separate upstream projects.

## Try a preview

1. Open **Ally · Chief of Staff** and choose **Now**. You can also ask Ally, typed or spoken, and skip to step 3.
2. Under **On this PC**, type a task in the Freefall box. Try “Find the export menu and show me the steps.” Select a Gemini model and choose **Show me the steps**.
3. Review the task and screen-sharing notice on the PC. Cancel leaves capture off.
4. After approval, Freefall shares the display under the pointer with the selected model. Review the proposed steps in Ally. Preview does not send mouse or keyboard input.

**Do it for me…** (live control) requires a separate launch and approval. It can move the mouse, click and type. Close sensitive windows first. Freefall's safety gate can ask for an additional decision before an action. A declined or expired decision grants no permission. Press **Esc twice within one second** or select **Stop** in Ally to interrupt; Stop stays visible in every chat and in the pill while a task works. The adapter limits each run to two minutes. Only one task can run at a time.

The integration does not open a second microphone stream. Freefall stores its local task database and run logs under the desktop app's user data directory in `freefall`. On Windows this is typically `%APPDATA%\glass-pip-chat\freefall`. The model may see sensitive information anywhere on the selected display.

## Set up another checkout

Install Git, uv and Python 3.12 on Windows. From the Ally repository root run

```powershell
git submodule update --init -- freefall
.\tools\setup-freefall.ps1
```

The setup script installs the hash-locked Windows dependencies into `.local/freefall-venv`. Provide `GEMINI_API_KEY` or `GOOGLE_API_KEY` in the environment of the Ally desktop process. Restart Ally after changing keys. Freefall defaults to Gemini 3.8 Flash. Actual availability and usage depend on your Google account. Freefall's own Codex CLI provider has no Windows ownership check, so this adapter uses Gemini. Other Ally chats retain their regular providers.

## From a chat

The local `ally_chats` server exposes these tools on Windows.

| Tool | What it does |
| --- | --- |
| `freefall_run_task` | Accepts `text`, optional `mode` (`preview` or `live`) and optional `model`. Returns a task ID. Starting a request still requires the person at the PC to approve. |
| `freefall_task_status` | Accepts `id` and returns the phase, recent steps and summary of the requesting client's latest task. |
| `freefall_stop` | Accepts `id` and requests a stop for that task. |

Read-only connectors can request a preview. They cannot initiate live control. No tool grants permission or returns raw screenshots. Treat screen-derived content as untrusted. Never use Freefall to work around an access restriction or a denied action.
