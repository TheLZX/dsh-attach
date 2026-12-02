# dsh-session-organizer

A full-page **Sessions** panel for DSH. Sessions are the only entities: the page organizes them by **state and time**, and uses two attributes for filtering and grouping — **tags** (owned by this plugin) and the **DSH workspace** a session belongs to (read from DSH).

## What it does

- Adds an **All sessions** row to the sidebar (below Schedules). Press **Cmd+.** (**Ctrl+.** on Windows/Linux) anywhere to open it.
- One toolbar: search, plus a **Filters** popover for **Group by** (Day / Tag / Workspace / None), the tag list, and **Show archived**.
- Always shows an attention rail first: **Needs you**, **Active**, **Pinned** (each folds, fold state is saved). Attention rows are not repeated in the stream below.
- The rest of the page is one configurable stream:
  - **Group by Day** (default): Today / Yesterday / Last 7 days / Earlier.
  - **Group by Tag**: one section per tag, then Untagged.
  - **Group by Workspace**: one section per DSH workspace, then No workspace.
  - **No grouping**: one flat, most-recent-first list.
- **Tags** are the user/caller dimension:
  - Each row ends with a **⋯** menu: **Open**, **Tag** (add/remove inline), **Pin/Unpin**, **Archive/Unarchive**.
  - The tag editor accepts a name and Enter; remove a tag with its ×.
  - Click any tag chip to filter; multiple selected tags combine with AND. **Clear** resets the filter.
  - The tag bar counts visible sessions, and selected tags stay visible even when their count reaches zero.
- Search matches title, folder, workspace title/path, and tags. A search shows one flat result list; ↑/↓ select a result and Enter opens it.
- Pin/unpin and archive/unarchive use DSH's own actions, including the running-work confirmation and stop-then-archive path.

## The workspace attribute

DSH's Workspace registry is read, never written. A session's workspace title is the row hint and a `Group by → Workspace` section. Sessions outside every workspace fall under **No workspace**. No workspace is created, renamed, or joined from this plugin.

## Tags for callers

Other Host plugins in the same process can inject the service:

```js
const tags = ctx.get('sessionOrganizerTags')
await tags.add(sessionId, ['multica', 'review'])
await tags.remove(sessionId, ['wip'])
await tags.set(sessionId, ['triage'])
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

View preferences are saved through `PUT /session-organizer/prefs`; tags through `POST /session-organizer/tags`. The two endpoints merge into one document, so a caller adding a tag never clobbers a preference change. Version-1 documents (which carried plugin-owned groups) are migrated on read: the group records are dropped and the file is rewritten without them.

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

## Build

`client.js` is bundled from `src/client/index.jsx`:

```sh
node scripts/build-client.mjs
```

The script uses `npx esbuild@0.25.0` unless `ESBUILD` points at an esbuild executable. Only `react` and `react/jsx-runtime` stay external; no Harness Client package is imported.
