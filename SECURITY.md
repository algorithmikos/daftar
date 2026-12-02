# Security and privacy

Daftar has had no independent security audit.

## Privacy

Daftar has no analytics, accounts or public server. Without a connected server it sends nothing anywhere. With one, it talks only to the address you entered.

| Permission | Why |
|---|---|
| tabs | Save, open and close session tabs |
| storage, unlimitedStorage | Keep your data in the browser |
| favicon | Show site icons from the browser's own cache |
| contextMenus | The tab right-click menu |
| alarms | Regular sync and the daily backup check |
| downloads (asked for when needed) | Automatic backup |
| bookmarks (asked for when needed) | The one-time import; given back afterwards |
| Access to one address (asked for when needed) | Your own sync server |

## Encryption

- The password and sync ID go through Argon2id (64 MiB, 3 passes, 4 lanes) in the browser. HKDF makes three separate keys from the result: login, encryption, record IDs.
- Records are sealed with AES-256-GCM, padded to multiples of 256 bytes, and bound to their record ID. Record IDs are HMACs.
- The password and encryption key never leave the device. The server stores hashes of the sync ID and login value.
- Encrypted backup files use the same Argon2id settings, with a random salt, and AES-256-GCM.

## What a server can see and do

It sees how many records a library has, roughly how big they are, when they change, and the addresses devices connect from. It could withhold records, or send old ones to a device that does not have newer ones. It cannot read or alter them without the device noticing.

## Not protected

- Data inside your browser profile is not encrypted by Daftar.
- JSON exports, and automatic backups without a password, are plain text.
- Anyone with the sync ID and password has the whole library. There is no way to remove a single device: create a new library instead.

## Reporting a problem

Please report security problems privately through the repository's security advisory page, not in a public issue. This is a free project kept up in spare time, so answers may take a while.
