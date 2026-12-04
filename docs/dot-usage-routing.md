# Dot usage routing

The local Dot client exposes a read-only `route [standard|intensive]` command. It asks Ally for provider-issued quota data and recommends a provider. It never creates a chat, sends a prompt, retries a write, or moves an existing conversation.

- Intensive work prefers Claude when it reports fresh, verified headroom of at least 20%; the threshold is a routing policy, not a runtime guarantee.
- Standard work prefers Codex with a current available allowance.
- Stale usage, missing usage, exhausted windows and paid overage never trigger a new send. Intensive routing needs a numerical headroom observation.
- An explicit provider or existing conversation is not rewritten. An opt-in new-work dispatch can use route-send WORKLOAD CLAUDE_ID CODEX_ID --confirm-send with the authorized prompt on stdin. Both exact destinations must already be approved for that task. It selects once, sends at most once, and stops if neither provider qualifies. Existing messages are not moved or replayed.

Provider transports and allowance signals are separate capabilities. OpenCode/GLM, Cursor and Grok Build are not currently routed by this client; add each via a supported adapter and verify capabilities independently. A provider without documented allowance data is explicit-choice only.

## Reusable provider connections

- [OpenCode ACP](https://opencode.ai/docs/cli/acp) exposes an existing local OpenCode setup. Start there for GLM; the provider and authentication stay in OpenCode.
- [Grok Build](https://docs.grok.com/build/overview) documents both ACP and headless operation. Test the ACP connection first rather than parsing terminal UI output.
- Cursor is a follow-up adapter. Verify the installed CLI's supported transport and authentication before adding it.
- Session reuse, live steering, cancellation, usage readings and permission scopes are individually negotiated. Sharing a transport does not guarantee that two providers support the same operations.
