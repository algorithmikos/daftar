# Self-hosting the sync server

The server is optional. It is one Rust program with a SQLite database, and it stores records the extension has already encrypted. It needs Linux with systemd for the steps below, and a current Rust toolchain to build.

## Install

    cd server
    cargo build --release
    sudo useradd --system --shell /usr/sbin/nologin daftar
    sudo install -m 755 target/release/daftar-server /usr/local/bin/
    sudo install -m 644 deploy/daftar.service /etc/systemd/system/

Create `/etc/daftar.env`, readable by root only (`chmod 600`):

    DAFTAR_DB=/var/lib/daftar/daftar.sqlite
    DAFTAR_LISTEN=127.0.0.1:7420
    DAFTAR_SETUP=a-long-random-code

| Setting | Meaning |
|---|---|
| `DAFTAR_DB` | Database file. Default: `daftar.sqlite` in the working folder |
| `DAFTAR_LISTEN` | Address and port. Default: `127.0.0.1:7420` |
| `DAFTAR_SETUP` | One-time code for the owner, at least 12 characters. `openssl rand -hex 16` makes one |

    sudo systemctl daemon-reload
    sudo systemctl enable --now daftar
    curl http://127.0.0.1:7420/health      # ok

## Make it reachable

**On a private network** (NetBird, Tailscale, home): listen on that address and connect to `http://ADDRESS:7420`. The extension accepts plain http only for private addresses.

**On the internet:** keep it on `127.0.0.1` behind a web server with https. The server has no rate limiting of its own, so add it there. For nginx, adapt [server/deploy/nginx.conf.example](../server/deploy/nginx.conf.example).

## First library and invites

In Daftar, choose Settings, Connect to server, Create a library, and enter the setup code. This library becomes the owner, and the setup code stops working.

To let someone else in, the owner chooses Settings, Create invite code. Each code works once and expires after 7 days. Libraries are separate: nobody sees another person's records.

## Back up

    sudo sqlite3 /var/lib/daftar/daftar.sqlite ".backup '/path/to/daftar-backup.sqlite'"

Do not copy the live file. After restoring an older backup, devices may say that the server was restored: connect them again and they send everything.

## Upgrade

Back up, then:

    cargo build --release
    sudo install -m 755 target/release/daftar-server /usr/local/bin/
    sudo systemctl restart daftar
