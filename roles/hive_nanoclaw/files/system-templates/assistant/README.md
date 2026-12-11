# hive/assistant

The skeleton of the standard Hive assistant. It is **not stamped as it stands**: `scripts/hive-assistant.mjs` fills the `{{slots}}` in
`plugin.json` and `ai.nanoco.nanoclaw/context/instructions.md` from the owner's answers (fixed choices plus two short free-text fields) and
writes a finished template, which NanoClaw then stamps. The agent cannot change its own persona (it is mounted read-only), and a change of
answers is a re-render followed by NanoClaw's own restamp. Design: `docs/agent-creation.md`.

No skills, no MCP servers, no shims, no tasks: the assistant starts with conversation only. Abilities are the host-owner's to add.
