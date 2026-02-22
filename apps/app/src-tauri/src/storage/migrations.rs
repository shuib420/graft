//! SQLite schema migrations for the Graft desktop app.
//!
//! All tables are created idempotently with `CREATE TABLE IF NOT EXISTS`.

use rusqlite::Connection;

/// Run all schema migrations against the given connection.
pub fn run_migrations(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        -- Identity (singleton row, id always 1)
        CREATE TABLE IF NOT EXISTS identity (
            id                    INTEGER PRIMARY KEY CHECK (id = 1),
            address               TEXT NOT NULL,
            public_key            BLOB NOT NULL,
            encrypted_secret_key  BLOB NOT NULL,
            salt                  BLOB NOT NULL,
            mnemonic_encrypted    BLOB,
            created               INTEGER NOT NULL
        );

        -- Forest (user's root container, singleton row)
        CREATE TABLE IF NOT EXISTS forest (
            id        INTEGER PRIMARY KEY CHECK (id = 1),
            address   TEXT NOT NULL,
            tree_ids  TEXT NOT NULL DEFAULT '[]',
            updated   INTEGER NOT NULL
        );

        -- Trees
        CREATE TABLE IF NOT EXISTS trees (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            icon        TEXT DEFAULT '',
            visibility  TEXT NOT NULL DEFAULT 'private',
            created     INTEGER NOT NULL,
            updated     INTEGER NOT NULL
        );

        -- Nodes
        CREATE TABLE IF NOT EXISTS nodes (
            id         TEXT NOT NULL,
            tree_id    TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
            type       TEXT NOT NULL,
            title      TEXT NOT NULL,
            parent_id  TEXT,
            children   TEXT NOT NULL DEFAULT '[]',
            created    INTEGER NOT NULL,
            updated    INTEGER NOT NULL,
            snip_json  TEXT,
            note       TEXT,
            tags       TEXT DEFAULT '[]',
            PRIMARY KEY (tree_id, id)
        );

        -- Blobs (content-addressed)
        CREATE TABLE IF NOT EXISTS blobs (
            sha256     TEXT PRIMARY KEY,
            data       BLOB NOT NULL,
            mime_type  TEXT NOT NULL DEFAULT 'text/html',
            size       INTEGER NOT NULL,
            ref_count  INTEGER NOT NULL DEFAULT 1
        );

        -- Full-text search index (FTS5)
        CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
            tree_id UNINDEXED,
            node_id UNINDEXED,
            title,
            content,
            content_type UNINDEXED,
            tokenize='porter'
        );

        -- Follows
        CREATE TABLE IF NOT EXISTS follows (
            address          TEXT PRIMARY KEY,
            display_name     TEXT,
            followed_at      INTEGER NOT NULL,
            last_checked     INTEGER NOT NULL DEFAULT 0,
            last_seen_seq    INTEGER NOT NULL DEFAULT 0,
            tracked_trees    TEXT NOT NULL DEFAULT '[]'
        );

        -- Cached trees (from followed users)
        CREATE TABLE IF NOT EXISTS cached_trees (
            owner_address  TEXT NOT NULL,
            tree_id        TEXT NOT NULL,
            tree_name      TEXT,
            tree_json      TEXT NOT NULL,
            last_accessed  INTEGER NOT NULL,
            total_size     INTEGER NOT NULL DEFAULT 0,
            infohash       TEXT NOT NULL DEFAULT '',
            seq            INTEGER NOT NULL DEFAULT 0,
            pinned         INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (owner_address, tree_id)
        );

        -- Publish queue
        CREATE TABLE IF NOT EXISTS publish_queue (
            tree_id         TEXT PRIMARY KEY,
            priority        INTEGER NOT NULL DEFAULT 0,
            last_attempted  INTEGER,
            attempts        INTEGER NOT NULL DEFAULT 0,
            status          TEXT NOT NULL DEFAULT 'pending'
        );

        -- Sequence tracking (for BEP 46)
        CREATE TABLE IF NOT EXISTS seq_store (
            key    TEXT PRIMARY KEY,
            value  INTEGER NOT NULL DEFAULT 0
        );

        -- Seed tracking
        CREATE TABLE IF NOT EXISTS seeds (
            info_hash    TEXT PRIMARY KEY,
            tree_id      TEXT NOT NULL,
            created      INTEGER NOT NULL,
            last_active  INTEGER NOT NULL,
            uploaded     INTEGER NOT NULL DEFAULT 0,
            num_peers    INTEGER NOT NULL DEFAULT 0
        );

        -- Debug logs
        CREATE TABLE IF NOT EXISTS debug_logs (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            ts       INTEGER NOT NULL,
            source   TEXT NOT NULL,
            level    TEXT NOT NULL,
            tag      TEXT NOT NULL DEFAULT '',
            message  TEXT NOT NULL
        );
        ",
    )?;

    Ok(())
}
