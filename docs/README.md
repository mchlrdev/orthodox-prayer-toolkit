# Documentation

Guides for people using or extending the Orthodox Prayer Toolkit, and for agents working in this repository.

## Start here

| I want to… | Read |
|------------|------|
| Understand what the project is | [Overview](overview.md) |
| Author or consume prayer JSON | [Prayer format](prayer-format.md) |
| Encode a prayer with an LLM | [LLM ingest skill](../skills/encode-prayer/SKILL.md) |
| Set up a library folder | [Library layout](library.md) |
| Follow an import or change Assistant rules | [Import and Assistant](import-and-assistant.md) |
| Understand unsaved work, conflicts and recovery | [Drafts and Undo](drafts-and-undo.md) |
| Call Core from code | [Core API](core-api.md) |
| Let a local agent work in the app | [Agent access](agent-access.md) |
| Download or remove the Built-in model | [Built-in model](built-in-model.md) |
| Hack on the repo | [Development](development.md) |
| Speak the domain language | [Glossary](glossary.md) |
| Ship a desktop build | [Releasing](RELEASE.md) |
| Plan Affinity / layout print | [Affinity bridge](affinity-bridge.md) |
| Print a Prayer (Typst print view, PDF/X) | [Print view](print-view.md) |
| Orient a coding agent | [../AGENTS.md](../AGENTS.md) |

## Product decisions

Longer product rationale and locked decisions (content vs design, stack, out of scope):

→ [prayer-framework.md](prayer-framework.md)

The **schema and file shape** in [prayer-format.md](prayer-format.md) are the source of truth for the on-disk format. If anything in older notes conflicts with the schema under `packages/core/schema/`, trust the schema and Core tests.

## Repo map

```
orthodox-prayer-toolkit/
  native/app/        The app (nsh): screens, text surface, files, updates, Agent access
  native/crates/     Typesetting kernel (Rust)
  packages/core/     Pure TypeScript: schema, validate, export, styles
  packages/editor/   The editor without a UI, shared by both apps
  packages/agent/    Agent access: MCP protocol and tools
  packages/app/      Electron + React + Mantine editor (legacy)
  packages/typeset/  Print engine: Typst as a native addon (Rust)
  examples/          Dev sample library (not production content)
  docs/              This documentation
  skills/            Portable LLM ingest skill (`encode-prayer/SKILL.md`)
  scripts/           Release helper
  .github/workflows/ CI + release builds
```

Local scratch specs/tickets (if present on a maintainer machine) live under `.scratch/` and are **gitignored** — they are not part of the published project docs.
