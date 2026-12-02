# Contributing

Bug reports and small, focused changes are welcome. For anything bigger, open an issue first. Contributions are accepted under the project's licence, AGPL-3.0-only.

## Build and test

You need Node.js, pnpm and a current Rust toolchain.

    (cd server && cargo test && cargo build --release)   # the sync tests start this program
    cd extension
    pnpm install
    pnpm check
    pnpm test
    pnpm build

`pnpm build` **empties its output folder first**. If you use Daftar from `extension/dist`, build elsewhere with `DAFTAR_OUT=../staging pnpm build`, test that, and copy the files over.

Try changes in a separate browser profile, never in one that holds data you need.

## Rules

- Keep the safety rules in [docs/architecture.md](docs/architecture.md). Changes to switching, sync or import need a test.
- No trackers, no default server, no paid services.
- Ask for a new permission only when it is needed, and make it optional if possible.
- A database change needs a new Dexie version, and must tolerate old and new code running side by side until the reload.
- Never change `key` in `wxt.config.ts`.
- When a bundled dependency changes, update `extension/public/THIRD-PARTY-LICENSES.txt`.
