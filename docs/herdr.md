# Herdr integration

Run `dsh-attach` inside a [Herdr](https://herdr.dev/) pane. Status reporting
works automatically; managed subagent previews need a one-time plugin link.
Herdr integration is Unix-only.

## Agent status

| State | Meaning |
|---|---|
| `idle` | Parent turn, all descendant subagents, and all background jobs are idle. |
| `working` | A turn, a descendant subagent, or a background job is running. |
| `blocked` | An approval or question awaits an answer. |

`blocked` carries a short reason. `herdr agent wait` can wait for these states.
The client also reports the resume command
`dsh-attach --reattach <session-id>` (preserving profile/endpoint/theme),
refreshes it on session change, and releases the agent on exit.

Requirements:

- Herdr 0.9.2+ for resume; 0.6.4+ for title metadata.
- `dsh-attach` on `PATH`.
- DSH Host still running; resume only restarts the client.
- Env: `HERDR_ENV=1`, `HERDR_PANE_ID`, `HERDR_BIN_PATH`.

## Model shell environment

The Host runs outside Herdr. On `session.open`, the client forwards current
`HERDR_*` facts; the bridge scopes them to that session and merges them into
model shell requests. Only `HERDR_[A-Z0-9_]+` names are accepted, bounded in
count/size. The latest connection wins if multiple terminals follow a session.
Do not store secrets in `HERDR_*`.

## Pane titles

The pane title follows the session title. While a session has no title yet
the pane shows the same short-session label the TUI header uses, prefixed with
the subagent marker when the view is a subagent. Switching sessions reports
the new session immediately — before the first snapshot frame lands — so the
pane never keeps the previous session's title; a failed open clears the pane
metadata entirely. After a reconnect the reporter resyncs, so unchanged state
is written once more instead of being dropped by dedupe. Title writes are
unconditional (only the empty clear is deduped): a lost spawn — each write is
killed after 1.5s — or an external clear heals on the next report instead of
silencing every later write. All writes run through one FIFO queue so the
metadata command never races ahead of the `report-agent` that establishes the
pane's agent record: without a record Herdr silently drops metadata (exit 0,
no effect). Herdr also revokes report
authority per (pane, source) after a release, silently dropping later reports
from the same source — so the reporter uses a per-process source
(`dsh-attach-<pid>`): each TUI run re-arms its own authority, and a quit's
release only revokes the dying process.



Session title is reported as Herdr `title` and `display_agent`, so navigator and
Agent sidebar rows show the session name. Default `agent` rows use
`display_agent`; custom rows using `terminal_title` are unaffected.

## Pane ownership

`dsh-attach` is not one of Herdr's built-in agent sources, so Herdr ignores its
`--agent-session-id` and keeps the pane only while nothing else records a
session there. Model shell commands inherit `HERDR_*` (see above), and a Herdr
integrated agent they run — Antigravity, Claude Code, Codex, and so on —
reports its own conversation into the DSH pane. Herdr then treats that session
as the pane's: later `report-agent` calls from `dsh-attach` are dropped and the
pane keeps its last state (`herdr pane get <pane>` shows `agent_session` with a
foreign `source`).

Before each state report the client asks Herdr for the pane and, when a foreign
session is present, clears its own authority so the queued report recreates the
agent record, its resume command, and the pane title. The check and the clear
use `HERDR_SOCKET_PATH`; without a socket path reports are sent as before. A
clear only works while the client still holds the pane — if another integration
holds it, restarting Herdr or closing the pane is the only way out.

## Subagent peek

`/peek` toggles the compact subagent peek. It uses one extra bridge connection
per peek, not a process.

## Managed preview panes

Link the package once:

```sh
herdr plugin link --enabled /path/to/dsh-attach
# desktop profile:
herdr plugin link --enabled ~/.dsh/profiles/desktop/node_modules/dsh-attach
```

Requires Herdr 0.9.0+, Node.js `^22.19.0 || >=24.0.0`, and relinking after
upgrading a local checkout.

```text
/subagent preview         # up to two running subagents
/subagent preview 1       # one
```

Only running subagents in the current lineage are opened. Panes are read-only,
open without focus, and do not stop the child. `PgUp`/`PgDn` scroll,
`End` follows, `Ctrl+C`/`q` closes.

First pane splits right if
`width >= max(160, height * 3)`, else down; later panes target the previous
preview. Each pane receives child/parent IDs, profile, endpoint, and theme.

### Auto-close

Plugin panes close when the preview process exits. Default is to stay open.
Set an idle timeout:

```sh
DSH_ATTACH_PREVIEW_EXIT_AFTER=15 dsh-attach
```

New output/approval/message cancels the timer; `0` disables it. The footer shows
remaining time. A lost Host closes after a short grace.

## Standalone preview

```sh
dsh-attach --preview <child-id> --parent <parent-id>
```

Requires a TTY; no approval/question UI. Stays open unless
`--preview-exit-after <seconds>` is set.

## Commands

| Command | Purpose |
|---|---|
| `/subagent preview [count]` | Open 1–2 managed preview panes. |
| `/subagents` | List lineage in the TUI. |
| `/peek` | Toggle subagent peek. |
| `/parent` | Return to the parent session. |
