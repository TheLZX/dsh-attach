# dsh-session-organizer

A full-page **Sessions** panel for DSH. Sessions are the only entities: the page organizes them by **state and time**, and uses two attributes for filtering and grouping — **tags** (owned by this plugin) and the **DSH workspace** a session belongs to (read from DSH).

## What it does

- Adds an **All sessions** row to the sidebar (below Schedules). Press **Cmd+.** (**Ctrl+.** on Windows/Linux) anywhere to open it, and press it again to leave the board and return to the Conversation.
- One toolbar: search, **Show archived**, a view switcher (**Board / Timeline / Tags / Workspace / Flat**), and the tag chips used as filters.
- **Board** is the default entry: four columns — **Needs you**, **Active**, **Today**, **Earlier**. Columns scroll independently; a card opens its session. **Earlier** is summarized with a count and an **Open timeline** button instead of listing every old session.
- A session whose own turn is idle but whose subagents still run counts in **Active**; its row and card show a `running/total` badge and a brand-colored dot.
- **Timeline / Tags / Workspace / Flat** are list views over the same filtered sessions, each led by the attention rails **Needs you**, **Active**, **Pinned** (fold state is saved). Attention rows are not repeated in the list below.
  - **Timeline**: Today / Yesterday / Last 7 days / Earlier.
  - **Tags**: one section per tag, then Untagged.
  - **Workspace**: one section per DSH workspace, then No workspace.
  - **Flat**: one most-recent-first list.
- **Tags** are the user/caller dimension:
  - Each row has inline action icons: **tag** (add/remove), **pin/unpin**, **archive/unarchive**; a focused row also answers `t`, `p`, `e` and Enter.
  - The tag editor accepts a name and Enter; remove a tag with its ×.
  - Click any tag chip — in the tag bar or on a card — to show only sessions with that tag; click the selected chip again or **Clear** to remove it. One tag at a time keeps the selection predictable.
  - The tag bar counts visible sessions (respecting Show archived, independent of the search box), and the selected tag stays visible even when its count reaches zero.
  - Board cards show up to three tags, offer tag editing, and use the same filter toggle.
- Search matches title, folder, workspace title/path, and tags. A search shows one flat result list; ↑/↓ select a result and Enter opens it.
- Pin/unpin and archive/unarchive use DSH's own actions, including the running-work confirmation and stop-then-archive path.

## The workspace attribute

DSH's Workspace registry is read, never written. A session's workspace title is the row/card hint and the **Workspace** view. Sessions outside every workspace fall under **No workspace**. No workspace is created, renamed, or joined from this plugin.

## Tags for callers

Other Host plugins in the same process can inject the service:

```js
const tags = ctx.get('sessionOrganizerTags')
const { tags: next, dropped } = await tags.add(sessionId, ['multica', 'review'])
await tags.change(sessionId, { remove: ['wip'], add: ['review'] }) // also { tags, dropped }
await tags.set(sessionId, ['triage'])
await tags.set(sessionId, []) // clears
await tags.get(sessionId) // string[]
```

The same operations are available over HTTP for an authenticated page client:

```text
POST /session-organizer/tags
{ "sessionId": "session-…", "add": ["multica"] }   // or "remove": [...] / "set": [...]
```

Tags are normalized: a leading `#` is dropped, whitespace becomes `-`, length is capped at 32, and each session keeps at most 12 distinct tags (case-insensitive de-duplication).

## Where the data lives

`~/.dsh/session-organizer/state.json`

```json
{
  "version": 2,
  "tags": { "session-…": ["multica", "review"] },
  "prefs": { "archived": false, "groupBy": "day", "collapsed": ["day:earlier"] }
}
```

View preferences are saved through `PUT /session-organizer/prefs` (partial objects merge with the current preferences); tags through `POST /session-organizer/tags`. The two endpoints merge into one document, so a caller adding a tag never clobbers a preference change. Version-1 documents (which carried plugin-owned groups) are normalized on read: the group records are dropped and the fold keys reset. The normalized document is written on the next Host write, which a page load triggers for legacy state; reading alone does not rewrite the file.

Delete the file to reset tags and preferences.

## What it does not change

- DSH's Workspace registry, session headers, and session log are read-only. No workspace membership is written, and this plugin has no project/group entity of its own.
- Archiving still uses DSH's archive action, so the session hides from the Workspace list as usual.
- The built-in sidebar session list is untouched; this plugin adds a panel.

## Limits

- A full-page panel, not a replacement for the sidebar list.
- `Group by Tag` lists a multi-tag session in each of its tags, so section counts can overlap.
- Archived sessions are hidden by default.
- Sessions from other hosts (for example a remote `dsh-attach` host) are not listed here.
- No drag and drop; tag/move actions are buttons and menus.

## Design

The document contract, module boundaries, transport, view model and testing
notes live in [DESIGN.md](DESIGN.md).

## Build

`client.js` is bundled from `src/client/index.jsx`:

```sh
node scripts/build-client.mjs
```

The script uses `npx esbuild@0.25.0` unless `ESBUILD` points at an esbuild executable. Only `react` and `react/jsx-runtime` stay external; no Harness Client package is imported.
