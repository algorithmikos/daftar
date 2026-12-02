# User guide

## Shortcuts

| Keys | Action |
|---|---|
| Alt+Shift+S | Open the command box |
| Alt+Shift+L | Save the tab for later and close it |
| Alt+Shift+D | Open Daftar |
| Ctrl+K | Search, inside Daftar |

Change them in `brave://extensions/shortcuts`. If another extension already uses a combination, the browser leaves Daftar's empty.

## The command box

Type, pick with the arrow keys, press Enter.

- A folder name saves the page there. `dev/ui` creates folders that do not exist yet.
- `#word` adds a tag.
- A session name switches to it. A new name offers to start a session from this window's tabs.
- Part of a title or address finds a saved link and opens it.

With nothing typed, the first entry saves the page in the likeliest folder: the open session's default folder, or the last one used for that site.

You can also right-click a tab to save it, send it to Later or add it to a session. If several tabs are selected, it acts on all of them.

## Sessions

The open session is saved as you browse. Switching saves your tabs, checks that they were stored, opens the other session, and only then closes the old tabs.

These are never closed by a switch: pinned tabs, browser pages, and sites listed in **Settings, Sites to keep open**. Sessions are not available in private windows.

If no session is open and you switch, the window's loose tabs are kept in a session called "Unsorted" with the date.

**End session** lets you go through its tabs: B for bookmark, L for later, D to drop. Dropped tabs go to the Later archive.

## Later

An item waits 14 days, then moves to the archive. Saving the same address again restarts the 14 days. Tabs you have not used for 7 days are offered for Later; Daftar asks first.

## Bookmarks

Daftar's bookmarks and the browser's own are separate lists. Changing one never changes the other.

**Settings, Import bookmarks** makes a one-time copy of the browser's bookmarks. The browser asks for permission ("Read and change your bookmarks") and Daftar gives it back afterwards. Daftar only reads them. Folders are kept and empty ones left out. Addresses already bookmarked in Daftar, bookmarklets and browser pages are skipped. Undo is offered right after the import.

Deleting a folder moves its bookmarks to Unfiled.

## Backup

- **Automatic backup** saves one file a day in `Downloads/Daftar`, one per weekday, so each replaces last week's. A password is optional. Without one, the files are plain text. With one, they cannot be opened if you forget it.
- **Export as JSON** saves everything as plain text, including deleted records that are kept as markers.
- **Import JSON** accepts both kinds of file. It merges: missing records are added, newer ones win.

Exports do not contain sites to keep open, the automatic backup setting, the server connection, or which session is open.

## Sync

You need a server: your own, or one whose owner gives you an invite code. See [self-hosting](self-hosting.md).

1. First device: Settings, Connect to server, **Create a library**. Enter the address, the code and a password of at least 12 characters. Save the sync ID that appears.
2. Other devices: **Add this device**, with the same address, sync ID and password, and a different device name.

If a session is open on another device, you can take it over. The other device then stops saving to it.

**A forgotten password cannot be recovered.** Your devices keep their data, so create a new library and connect them to it. Do the same to change a password or shut out a lost device.
