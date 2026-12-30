# Changelog

## 0.9.6
- Backup to your own Google Drive. Sign in with Google, and backups go to a hidden folder only Daftar can see, always encrypted, with nothing to answer each time. Each person sets it up once with their own free Google Cloud project; Daftar guides you through it. Restore from Google Drive straight from the warning shown when Daftar's data is lost.

## 0.9.5
- The automatic backup now waits until you are using the browser, so Brave's "where to save" question never pops up while you are away, such as at midnight. Brave asks it unless "Ask where to save each file before downloading" is off; the backup screen now says so up front.
- The question is no longer cancelled after a few seconds: you have time to answer it.
- Back up every day or every week.
- Where the browser allows an extension to choose a folder (Chrome does; Brave only with a flag), backups are written straight into that folder, with no question at all.

## 0.9.4
- Backups and exports now remember your server address, sync ID and device name (never the password or keys). After a restore, Connect to server fills them in, so you only type your sync password.

## 0.9.3
- Fixed: the nightly backup no longer asks where to save and whether to replace a file. Each day's file is now named by its date (daftar-backup-2026-12-30.json), so there is never one in the way, and only the last 7 are kept.
- New: if the browser ever replaces Daftar's database with an empty one (it does this when it finds the database damaged, for example after a crash), Daftar says so and offers to restore from your latest backup.
- Daftar asks the browser to keep its storage persistent.
- A wrong backup password now says so plainly, instead of "Wrong password, or the file is damaged".
- The Settings menu is grouped into Sync, Backup and Browser.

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
