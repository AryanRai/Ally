# Delegating work through Ally

Use the authenticated local `ally_chats` MCP server. Keep its URL private. In Antigravity, open `/mcp` and restart the Ally entry after changing its configuration. Ally writes `serverUrl` in both existing Gemini config locations. This endpoint uses stateless Streamable HTTP, so clients do not need a fixed session header.

## Example

Call `ally_list_models` with `{"provider":"codex"}`. Check the source and any warning before choosing a model. An account's model list can differ from the models available to an existing API-backed conversation.

For each independent task, call `ally_create_chat` with an absolute path on the machine running Ally.

```json
{
  "provider": "codex",
  "folder": "C:\\Projects\\Metro",
  "message": "Review the station labels and report missing entries.",
  "title": "Check station labels",
  "wait_for_reply": false,
  "ephemeral": true
}
```

- Use `model` to choose a provider ID and `effort` for low, medium or high effort on Codex, Claude Code or Grok. Antigravity exposes reasoning variants as separate models.
- Store both returned IDs. Before the provider assigns a native chat ID, the initial chat ID is a temporary handle. A running worker can still fail to start. Avoid replaying a message when delivery is uncertain.
- Call `ally_wait_chats` with `{"run_ids":["id1","id2"],"mode":"any","timeout_seconds":60}` to wait for the first result or prompt. Use `all` for all workers. Timeouts leave work running.
- Poll `ally_chat_status` with the run ID to get the current native chat ID, reply or error. Use the run ID for an exact turn. An unspecified model appears as `default`. Run records are in memory and bounded to 512 entries. Restarting Ally clears these handles.
- For `needs_approval` or `needs_user`, present the prompt and let the user answer the original request in Ally. Waiting or polling cannot grant approval.
- Call `ally_cancel_chat` with both IDs to stop only that worker. Poll for confirmation.
- For a follow-up, pass the provider, native chat ID, message and optional overrides to `ally_send_to_chat`. Busy conversations retain their steering and queue receipts. Change models only on an idle chat.
- `ephemeral` and `parent_chat_id` hide a worker from normal desktop session lists. Native history remains available through search and `ally_open_chat`. These flags do not guarantee deletion.

External Antigravity browser requests should include the real `antigravity:<conversation UUID>` as `chatId`. Ally prompts before dispatch and keeps separate upload approval. A denied request cannot be retried under a different identity.
