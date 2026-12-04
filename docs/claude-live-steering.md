# Optional Claude live steering preview

This preview allows an Ally-managed, newly created plain Claude chat to receive a text steer at a supported boundary of the active turn. It never takes over Claude Code Desktop, an existing/resumed Claude session, or an external provider. Ally’s FIFO continuation can reopen the exact session only after the first adapter closes cleanly. A later separately opened turn still uses the existing Claude CLI runner. Ally owns the FIFO queue rather than submitting concurrent ACP prompts.

Before a normal Ally launch, set all three paths in its launch environment:

- `ALLY_CLAUDE_ACP_NODE`: trusted absolute Node executable.
- `ALLY_CLAUDE_ACP_ENTRY`: trusted absolute `@agentclientprotocol/claude-agent-acp` adapter entry point. The preview requires 0.114.0, whose idle behavior was verified not to dispatch a new turn.
- `ALLY_CLAUDE_ACP_CLAUDE`: trusted absolute Claude Code executable.

Leave these unset to retain the standard CLI. The preview applies only to default-model fresh text runs in plan or accept-edits mode. It does not relay approval requests or inject Ally-specific MCP tools, images, Robot mode, or effort overrides. It uses the same selected access mode and refuses to send if that mode or steering support cannot be verified. No fallback or replay happens after a request that might have been accepted.

An unsupported or already idle steer is not another turn. Use Ally's explicit Queue when you want after-turn delivery. If steering becomes uncertain, check the same chat before retrying. Normal restart/setup is required to apply a rebuilt runtime; this source change alone is not deployment.
