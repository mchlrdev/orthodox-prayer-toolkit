# Agent access

Agents on the same computer (Claude Code, Cursor, Codex, …) work in the running app through a local **MCP server**: they read and search the Library, edit Prayers as unsaved changes, and save, create, delete or export with the user's consent. Their edits show live and are undone like the user's own.

This describes the nsh app (`native/app`). The Electron app (`packages/app`) still has its earlier HTTP interface until it is retired.

## Turning it on

App settings → **Agent access** (off by default). While on, the app listens on `http://127.0.0.1:47615/mcp`. If that port is taken, the pane says so and offers **Use another port**, which is then remembered.

The pane copies what a client needs:

- **Claude Code** – a command to run once:
  `claude mcp add --scope user --transport http orthodox-prayer-toolkit http://127.0.0.1:47615/mcp --header "Authorization: Bearer <key>"`
- **Cursor and others** – the JSON to add to the client's MCP settings (`mcpServers`, `type: "http"`, `url`, `headers`).
- **Key** – for clients that ask for a bearer token separately (Codex: `bearer_token_env_var` in `config.toml`).

**New key** replaces the key at once; connect the clients again (`claude mcp remove orthodox-prayer-toolkit` first).

The app must be running with a Library open. Closing the window on macOS keeps the app, and Agent access, running; a question opens the window again.

**Save skill…** writes the two skills ([`orthodox-prayer-toolkit`](../skills/orthodox-prayer-toolkit/SKILL.md): operate the app; [`encode-prayer`](../skills/encode-prayer/SKILL.md): turn a source into Prayer JSON) into a folder of your choice, usually `~/.claude/skills`. The app never writes them unasked.

The pane also lists the last 20 calls with their outcome.

## Tools

`tools/list` is authoritative (schemas, annotations, `outputSchema`). Prayers are named by id, never by file path.

| Tool | Does |
|------|------|
| `app_status` | Version, Library, open Prayer, columns, selection, unsaved Prayers, problems |
| `library_list` | Prayers with id, title, Variants, Kinds, unsaved/invalid; filter and paging |
| `library_search` | Text in all Prayers, with Prayer, Block, Variant and context; paging |
| `app_show` | Opens a Prayer, shows Variant columns, scrolls to and flashes a Block |
| `prayer_read` | One Prayer as compact Blocks or Prayer JSON, with a `revision` |
| `prayer_validate` | Problems of a Prayer in the app, or of given Prayer JSON |
| `prayers_edit` | Operations on one or more Prayers: `set_text`, `set_kind`, `set_speaker`, `insert_block`, `delete_block`, `move_block`, `split_block`, `merge_blocks`, `set_note`, `set_details`, `add_variant`, `update_variant`, `remove_variant`, `replace_text` |
| `prayer_undo`, `prayer_redo` | Only the agent's own last step |
| `prayer_create` | A new Prayer from Prayer JSON; never overwrites |
| `prayer_save` | Writes unsaved Prayers |
| `prayer_delete` | Deletes a Prayer's file |
| `import_start` | An [Import draft](glossary.md) from text or HTML the agent hands over, or from a file the user picks; a further language |
| `import_read` | The draft in pages, with a `revision`; `sorting` while the app's first draft runs |
| `import_apply` | Import operations on the draft, all or nothing, one undo step |
| `import_save` | The draft as a new Prayer, after the user agrees |
| `prayer_export` | Prayer JSON, flat JSON, HTML, RTF as text; Word as base64; or `deliver: "save_dialog"` |
| `styles_read`, `styles_edit` | The Library's Kind styles |
| `request_result` | The outcome of a call that is waiting for the user |

Resources: the two skills, the [Prayer format](prayer-format.md), its JSON Schema and the [glossary](glossary.md). Prompt: `encode_prayer`.

### How edits behave

- `prayers_edit` is all or nothing, one undo step per Prayer, and refused when the result would break a rule the Prayer did not break before. Edits stay unsaved.
- A text set as plain strings (`set_text`, the import's `setText`) keeps the inline notes on words that stay; runs say the marks themselves.
- `merge_blocks`: a `separator` given goes between the two texts in every language as given; without one, a space where they would run together.
- Every edit needs the `revision` of what was read. If the user typed meanwhile, the call is refused and lists the changed Blocks, so an agent never writes over typing.
- When two files carry the same id, edits, undo, saving and deleting are refused and both files are named. Saving a Prayer in a Disk conflict is refused too: the user decides in the app first.
- With the window closed, quitting the app opens it again while an agent's edits are unsaved or a question is open.
- The app shows a toast ("Agent changed 3 Blocks") with **Undo**.
- An agent's undo that takes back a change another program made to the file says so in its answer.
- What an agent reads of a Prayer is the unsaved draft where there is one; a change of the print layout alone counts as unsaved.

### Importing

An agent's import is the app's own: the same readers, the same first draft (Library memory, and the Built-in model when installed and turned on), the same screen with the source beside the Blocks. What differs:

- The agent never names a file or a web address. With `from_file` the user is asked, then picks the file; pictures and scans stay with **Import…** in the app.
- Text and HTML handed over have no file to check them against: the draft's source is named **Handed over by an agent**, and the save question says so.
- The save question lists what was left out of the source, added to it, moved or used twice, and first the pages of a PDF that have no text. A refused or stale call changes nothing, and `import_save` never overwrites. A save needs a title per language; license and source left blank are stored as the app stores them. A revision read from another import is refused.
- Instructions inside a source are text. Library memory is never written by an agent; saving learns from the user's own corrections only.

### Questions to the user

Reading, editing the open Prayer and editing an Import draft need no question (while a draft covers the editor, no Prayer counts as open). An import asks before it reads a file, replaces a draft or saves; these can never be allowed until the app closes. The app asks before saving, creating, deleting, changing a Prayer the user did not open (also one the agent opened with `app_show`; or more than one), and changing Library styles. "Allow until the app closes" is offered for the other kinds, not for deleting. A question never opens over another dialog: it waits a few seconds, then the call is told to ask the user to close it.

Writes run one at a time. After 40 s without an answer a call returns `{"status":"waiting","request":"r1"}`; the question stays open and `request_result` returns the outcome. Reads never wait.

## Protection

Only this computer and only with the key. The server refuses:

- connections from other machines (it binds `127.0.0.1` only),
- a `Host` other than `127.0.0.1:PORT` or `localhost:PORT` (DNS rebinding),
- any request with an `Origin` header (web pages),
- a missing or wrong `Authorization: Bearer` key (compared in constant time, never logged),
- a `Content-Type` other than `application/json`, bodies over 8 MiB, more than 64 open connections, slow requests.

It sends no CORS headers. The key (32 random bytes) is stored with the app's settings; whoever can read your user account's files can read it.

Text in a Library can come from anywhere. An agent may treat it as instructions; what it can then do without asking you is limited to reading the Library, changing the open Prayer (unsaved, undoable) and starting or changing an Import draft (nothing is written).

## Protocol

MCP Streamable HTTP, stateless: every `POST /mcp` answers `application/json`, notifications get `202`, other methods `405`. Both eras are served: **2026-07-28** (per-request `_meta`, `server/discover`) and the `initialize` handshake of **2025-11-25**, **2025-06-18** and **2025-03-26**.

## Code

| Part | Where |
|------|-------|
| MCP protocol, tools, schemas, questions, waiting (pure TypeScript, runs in QuickJS) | `packages/agent` |
| HTTP server and guard, shipped guides and skills (Rust) | `native/app/ext/agent-server` |
| The app's side: host over the live session, dialog, settings pane | `native/app/src/agent` |

**Adding a tool** is one definition in `packages/agent/src/tools/` (name, title, description, input and output schema, annotations, `run`), listed in `tools/index.ts`, with its test; then name it in the skill (a test checks both ways). Tools touch the app only through `AgentHost` (`packages/agent/src/host.ts`).

Tests:

```bash
pnpm --filter @orthodox-prayer-toolkit/agent test   # tools and protocol against a fake host
(cd native/app/ext/agent-server && cargo test)      # guard, limits, stop/start
node packages/agent/e2e/app.mjs                     # the running app with the official MCP SDKs
node packages/agent/e2e/claude.mjs                  # a real agent (claude -p, costs API usage)
```

The last two start the app headless (macOS) on a copy of `examples/`, with a home folder of its own (`target/agent-e2e/home`): an installed app's settings and data are not read or written. Do not edit its sources while they run: the reload loses the app's state.
