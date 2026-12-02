# Architecture

## Parts

- `extension/`: Manifest V3, built with WXT, Svelte 5, TypeScript and Dexie (IndexedDB). Local-first: the interface never waits for the network.
  - `entrypoints/background.ts`: switching, autosave, menus, sync and backup timing
  - `entrypoints/popup/`: the command box
  - `entrypoints/manager/`: the full page
  - `lib/`: the logic, kept free of browser calls where possible so that it can be tested
- `server/`: Rust, Axum, SQLite. Stores sealed records and knows nothing about their contents.

## Safety rules

1. Never close a tab until its saved record has been read back.
2. Open the target session's tabs before closing the old ones, so a failure leaves everything open.
3. Leave pinned tabs, private windows and the user's "keep open" sites alone.
4. Deletes are markers (`deleted_at`), so they can be undone and synced.
5. A folder cannot move into itself or a folder inside it.
6. An empty Daftar never replaces a backup.

## Records

| Table | Fields |
|---|---|
| folders | parent_id, name, position |
| bookmarks | folder_id, url, title, tags |
| sessions | name, color, default_folder_id, open_on |
| session_tabs | session_id, url, title, position |
| later_items | url, title, expires_at, archived_at |
| meta | this device's settings; never synced or exported |

All but `meta` have `id` (UUID), `created_at`, `updated_at`, `deleted_at` and `rev`. `rev` is the server's revision, and `null` means "not synced yet". Every edit sets it back to `null` with `touched()`.

## Sync

Each device sends its unsynced records and asks for everything after the last revision it saw. The latest edit wins per record. The server caps edit times at its own clock when it compares, so a fast clock does not win forever. Replies come in pages of 1000. If any record in a reply cannot be decrypted, none of the reply is used. Two valid moves on two devices can form a folder loop, and every device breaks it at the same folder.

| Request | Purpose |
|---|---|
| `GET /health` | `ok` |
| `POST /create` | New library, with the setup code or an invite code as the body |
| `POST /join` | Check the sync ID and password; answers `owner` or `member` |
| `POST /invite` | Owner only: a new code |
| `POST /sync` | `{since, changes}` gives `{rev, more, changes, rejected}` |

All but `/health` send `Authorization: Bearer SYNC_ID.LOGIN_VALUE`. See [SECURITY.md](../SECURITY.md) for the keys.

## The extension ID

`key` in `extension/wxt.config.ts` is a public key. It fixes the extension ID, and the browser ties stored data to that ID. Changing it makes Daftar look empty to existing users. A fork meant to run beside Daftar should use its own key.

## Design

- Each session owns a colour, and the open session tints the whole page. Everything else stays quiet.
- Inter for Latin and Noto Kufi Arabic for Arabic, both bundled. Titles use `dir="auto"`.
- Rows, not cards. Few clicks. Everything reachable by keyboard.
- Motion only answers actions, in 120 to 200 ms. Long lists are virtualized.
