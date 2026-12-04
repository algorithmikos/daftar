# Changelog

## 0.9.2
- Fixed: the automatic backup could ask endlessly where to save the file (on a new day or after starting the browser). A failed try is now remembered and not repeated until the next day, and a save the browser asks about is cancelled with a hint to turn off "Ask where to save each file".

## 0.9.1
- Fixed extension ID: data no longer depends on the folder. Versions before this one had an ID made from the path, so move your data with export and import.

## 0.9.0
- One-time import of the browser's bookmarks.

## 0.8.1
- Invite codes are removed once used and expire after 7 days.

## 0.8.0
- Automatic daily backup, optionally encrypted.

## 0.7.0
- Argon2id, libraries created in the extension, owner and single-use invites.

## 0.6.0
- Sync IDs, end-to-end encryption and separate accounts.
