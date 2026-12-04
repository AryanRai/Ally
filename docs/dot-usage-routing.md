# Dot usage routing

The local Dot client exposes a read-only `route [standard|intensive]` command. It asks Ally for provider-issued quota data and recommends a provider. It never creates a chat, sends a prompt, retries a write, or moves an existing conversation.

- Intensive work prefers Claude when it reports fresh, verified headroom of at least 20%; the threshold is a routing policy, not a runtime guarantee.
- Standard work prefers Codex with a current available allowance.
- Stale usage, missing usage, exhausted windows and paid overage never trigger a new send. Intensive routing needs a numerical headroom observation.
- An explicit provider or existing conversation is not rewritten. The next integration step is to pass the selected provider and exact destination to the authorized send path.

Provider transports and allowance signals are separate capabilities. OpenCode/GLM, Cursor and Grok Build are not currently routed by this client; add each via a supported adapter and verify capabilities independently. A provider without documented allowance data is explicit-choice only.
