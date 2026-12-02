//! The server stores sealed records. It never receives a password, a key or a readable link.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const PAGE: i64 = 1000;
const INVITE_LIFE: i64 = 7 * 86_400_000;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Record { pub id: String, pub updated_at: i64, #[serde(default)] pub rev: i64, pub data: String }
#[derive(Deserialize)]
pub struct SyncRequest { pub since: i64, pub changes: Vec<Record> }
#[derive(Serialize, Debug)]
pub struct SyncReply { pub rev: i64, pub more: bool, pub changes: Vec<Record>, pub rejected: Vec<Record> }
#[derive(Debug)]
pub enum Error { Invalid(&'static str), Db(rusqlite::Error) }
impl From<rusqlite::Error> for Error { fn from(e: rusqlite::Error) -> Self { Error::Db(e) } }
#[derive(Debug, PartialEq)]
pub enum Access { Denied, Granted(String) }

pub fn open(path: &str) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
         CREATE TABLE IF NOT EXISTS libraries(id_hash TEXT PRIMARY KEY, auth_hash TEXT);
         CREATE TABLE IF NOT EXISTS sealed(library TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL,
           updated_at INTEGER NOT NULL, effective INTEGER NOT NULL, data TEXT NOT NULL,
           PRIMARY KEY(library, id), UNIQUE(library, rev));
         CREATE TABLE IF NOT EXISTS invites(code_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used_at INTEGER);",
    )?;
    // Databases made before owners existed get the column, and so far no owner.
    let known: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('libraries') WHERE name='owner')", [], |r| r.get(0))?;
    if !known { db.execute_batch("ALTER TABLE libraries ADD COLUMN owner INTEGER NOT NULL DEFAULT 0")?; }
    Ok(db)
}

fn hex(bytes: &[u8]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }
fn hash(s: &str) -> String { hex(&Sha256::digest(s.as_bytes())) }

pub fn access(db: &Connection, id: &str, auth: &str) -> rusqlite::Result<Access> {
    let library = hash(id);
    let stored: Option<Option<String>> = db.query_row("SELECT auth_hash FROM libraries WHERE id_hash=?1", [&library], |r| r.get(0)).optional()?;
    Ok(match stored {
        Some(Some(h)) if h == hash(auth) => Access::Granted(library),
        _ => Access::Denied,
    })
}

#[derive(Debug, PartialEq)]
pub enum Created { Owner, Member, BadCode, Taken }

pub fn is_owner(db: &Connection, library: &str) -> rusqlite::Result<bool> {
    db.query_row("SELECT EXISTS(SELECT 1 FROM libraries WHERE id_hash=?1 AND owner=1)", [library], |r| r.get(0))
}

/// Used codes are removed when they are used. This removes those nobody used in time.
fn drop_expired_invites(db: &Connection, now: i64) -> rusqlite::Result<usize> {
    db.execute("DELETE FROM invites WHERE created_at <= ?1 OR used_at IS NOT NULL", [now - INVITE_LIFE])
}

/// Returns the code once; only its hash is stored.
pub fn new_invite(db: &Connection, now: i64) -> rusqlite::Result<String> {
    drop_expired_invites(db, now)?;
    let mut raw = [0u8; 16];
    getrandom::fill(&mut raw).expect("system randomness is unavailable");
    let code = hex(&raw);
    db.execute("INSERT INTO invites(code_hash, created_at) VALUES(?1, ?2)", params![hash(&code), now])?;
    Ok(code)
}

/// The setup code creates the owner, and only while there is none. Afterwards each library uses up one invite.
pub fn create(db: &mut Connection, id: &str, auth: &str, code: &str, setup: &str, now: i64) -> rusqlite::Result<Created> {
    if id.len() != 32 || auth.len() != 64 { return Ok(Created::Taken); }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let has_owner: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM libraries WHERE owner=1)", [], |r| r.get(0))?;
    let owner = !has_owner && setup.len() >= 12 && hash(code) == hash(setup);
    if !owner && tx.execute("DELETE FROM invites WHERE code_hash=?1 AND used_at IS NULL AND created_at > ?2", params![hash(code), now - INVITE_LIFE])? == 0 {
        return Ok(Created::BadCode);
    }
    // Returning without a commit gives the invite back.
    if tx.execute("INSERT OR IGNORE INTO libraries(id_hash, auth_hash, owner) VALUES(?1, ?2, ?3)", params![hash(id), hash(auth), owner])? == 0 {
        return Ok(Created::Taken);
    }
    tx.commit()?;
    Ok(if owner { Created::Owner } else { Created::Member })
}

pub fn sync(db: &mut Connection, library: &str, req: SyncRequest, now: i64) -> Result<SyncReply, Error> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    drop_expired_invites(&tx, now)?;
    let mut rev: i64 = tx.query_row("SELECT COALESCE(MAX(rev), 0) FROM sealed WHERE library=?1", [library], |r| r.get(0))?;
    // A device ahead of the server means the database was restored from an older backup.
    if req.since < 0 || req.since > rev { return Err(Error::Invalid("revision is ahead of the server")); }
    let row = |r: &rusqlite::Row| Ok(Record { id: r.get(0)?, updated_at: r.get(1)?, rev: r.get(2)?, data: r.get(3)? });
    let mut rejected = vec![];
    for c in req.changes {
        if c.id.len() != 64 || c.data.is_empty() { return Err(Error::Invalid("malformed record")); }
        // A fast clock must not win every future conflict. The sealed timestamp itself is left untouched.
        let effective = c.updated_at.min(now);
        let current: Option<i64> = tx.query_row("SELECT effective FROM sealed WHERE library=?1 AND id=?2", [library, &c.id], |r| r.get(0)).optional()?;
        if current.is_some_and(|e| e >= effective) {
            rejected.push(tx.query_row("SELECT id, updated_at, rev, data FROM sealed WHERE library=?1 AND id=?2", [library, &c.id], row)?);
            continue;
        }
        rev += 1;
        tx.execute("INSERT INTO sealed(library, id, rev, updated_at, effective, data) VALUES(?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(library, id) DO UPDATE SET rev=excluded.rev, updated_at=excluded.updated_at, effective=excluded.effective, data=excluded.data",
            params![library, c.id, rev, c.updated_at, effective, c.data])?;
    }
    let changes: Vec<Record> = tx.prepare("SELECT id, updated_at, rev, data FROM sealed WHERE library=?1 AND rev > ?2 ORDER BY rev LIMIT ?3")?
        .query_map(params![library, req.since, PAGE], row)?.collect::<Result<_, _>>()?;
    let last = changes.last().map_or(req.since, |c| c.rev);
    tx.commit()?;
    Ok(SyncReply { rev: last, more: last < rev, changes, rejected })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rec(id: u32, updated_at: i64, data: &str) -> Record { Record { id: format!("{id:064}"), updated_at, rev: 0, data: data.into() } }
    fn push(db: &mut Connection, who: &str, since: i64, changes: Vec<Record>) -> SyncReply { sync(db, who, SyncRequest { since, changes }, 1000).unwrap() }
    #[test]
    fn latest_edit_wins_and_fast_clocks_do_not() {
        let mut db = open(":memory:").unwrap();
        push(&mut db, "me", 0, vec![rec(1, 10, "new")]);
        assert_eq!(push(&mut db, "me", 1, vec![rec(1, 5, "old")]).rejected[0].data, "new");
        push(&mut db, "me", 1, vec![rec(1, 999_999, "future")]);
        let r = sync(&mut db, "me", SyncRequest { since: 2, changes: vec![rec(1, 2000, "after")] }, 2000).unwrap();
        assert_eq!((r.rev, r.changes[0].data.as_str()), (3, "after"));
    }
    #[test]
    fn people_never_see_or_change_each_others_records() {
        let mut db = open(":memory:").unwrap();
        push(&mut db, "me", 0, vec![rec(1, 5, "mine")]);
        assert_eq!(push(&mut db, "friend", 0, vec![rec(1, 9, "theirs")]).changes.len(), 1);
        assert_eq!(push(&mut db, "me", 0, vec![]).changes[0].data, "mine");
    }
    #[test]
    fn bad_batches_change_nothing_and_long_histories_arrive_in_pages() {
        let mut db = open(":memory:").unwrap();
        let bad = vec![rec(1, 1, "x"), Record { id: "short".into(), updated_at: 1, rev: 0, data: "x".into() }];
        assert!(sync(&mut db, "me", SyncRequest { since: 0, changes: bad }, 1000).is_err());
        assert!(sync(&mut db, "me", SyncRequest { since: 50, changes: vec![] }, 1000).is_err());
        let r = push(&mut db, "me", 0, (0..1500).map(|i| rec(i, 1, "x")).collect());
        assert!(r.more && r.changes.len() == 1000);
        let r = push(&mut db, "me", r.rev, vec![]);
        assert!(!r.more && r.changes.len() == 500);
    }
    #[test]
    fn a_sync_id_is_created_once() {
        let mut db = open(":memory:").unwrap();
        let (id, a, b) = ("1".repeat(32), "a".repeat(64), "b".repeat(64));
        assert_eq!(access(&db, &id, &a).unwrap(), Access::Denied);
        assert_eq!(create(&mut db, &id, &a, "", "", 1).unwrap(), Created::BadCode);
        assert_eq!(create(&mut db, &id, &a, "setup-code-123", "setup-code-123", 1).unwrap(), Created::Owner);
        assert_eq!(create(&mut db, &"2".repeat(32), &b, "setup-code-123", "setup-code-123", 1).unwrap(), Created::BadCode);
        assert!(matches!(access(&db, &id, &a).unwrap(), Access::Granted(_)));
        assert_eq!(access(&db, &id, &b).unwrap(), Access::Denied);
        assert!(is_owner(&db, &hash(&id)).unwrap());
        let code = new_invite(&db, 1).unwrap();
        // A refused sign-up must not use up the code.
        assert_eq!(create(&mut db, &id, &b, &code, "", 2).unwrap(), Created::Taken);
        assert_eq!(create(&mut db, &"2".repeat(32), &b, &code, "", 2).unwrap(), Created::Member);
        assert_eq!(create(&mut db, &"3".repeat(32), &b, &code, "", 3).unwrap(), Created::BadCode);
        assert!(!is_owner(&db, &hash(&"2".repeat(32))).unwrap());
        let count = |db: &Connection, t: &str| db.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(count(&db, "invites"), 0);
        let late = new_invite(&db, 10).unwrap();
        assert_eq!(create(&mut db, &"4".repeat(32), &b, &late, "", 10 + INVITE_LIFE).unwrap(), Created::BadCode);
        let fresh = new_invite(&db, 20).unwrap();
        sync(&mut db, "me", SyncRequest { since: 0, changes: vec![rec(1, 5, "kept")] }, 15 + INVITE_LIFE).unwrap();
        assert_eq!((count(&db, "invites"), count(&db, "libraries"), count(&db, "sealed")), (1, 2, 1));
        assert_eq!(create(&mut db, &"5".repeat(32), &b, &fresh, "", 16 + INVITE_LIFE).unwrap(), Created::Member);
        assert_eq!(create(&mut db, "short", &a, &code, "", 3).unwrap(), Created::Taken);
    }
}
