# Daftar

A Brave and Chromium extension for three different things people keep in tabs:

- **Sessions:** the tabs of a project. Switch, and one set closes while another opens.
- **Later:** things to deal with. They move to an archive after 14 days and are never deleted automatically.
- **Bookmarks:** what you want to find again, in nested folders, with tags.

Daftar works without a server or an account. Everything stays in your browser unless you connect a server of your own. There is no public server, no tracking and nothing to pay.

## Install

Download the zip from the releases page and extract it to a folder you will keep, or build it yourself:

    cd extension
    pnpm install
    pnpm build          # result: extension/dist/chrome-mv3

Open `brave://extensions` (or `chrome://extensions`), turn on Developer mode, choose **Load unpacked** and pick the folder.

Keep the folder, because the browser loads Daftar from it. **Never click Remove** unless you have an export: removing the extension deletes its data.

### Update

Export your data first (Settings, Export as JSON). Copy the new files over the old ones in the same folder, then click the reload arrow on Daftar's card in `brave://extensions`.

## Documentation

| | |
|---|---|
| [User guide](docs/user-guide.md) | Sessions, Later, bookmarks, backup, sync |
| [Self-hosting](docs/self-hosting.md) | Running the optional sync server |
| [Security and privacy](SECURITY.md) | What is encrypted, what the server sees, how to report a problem |
| [Architecture](docs/architecture.md) | How it works, for developers |
| [Contributing](CONTRIBUTING.md) | Building, testing, rules |
| [Changelog](CHANGELOG.md) | What changed |

## Licence

Copyright (C) 2026 algorithmikos. Licensed under the GNU Affero General Public License, version 3 only. See [LICENSE](LICENSE). Bundled libraries and fonts keep their own licences: [third-party notices](extension/public/THIRD-PARTY-LICENSES.txt).
