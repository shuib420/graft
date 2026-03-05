//! SQLite-backed storage for the Graft desktop app.
//!
//! This module implements the Database struct with all CRUD operations
//! for identity, trees, nodes, blobs, follows, cached trees, search,
//! and debug logs — backed by a real SQLite database on disk.

mod migrations;

use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use argon2::Argon2;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use bip39::Mnemonic;
use ed25519_dalek::SigningKey;
use rand::{Rng, RngCore};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use xsalsa20poly1305::{
    aead::{Aead, KeyInit},
    XSalsa20Poly1305,
};

// ---------------------------------------------------------------------------
// Result / Error types
// ---------------------------------------------------------------------------

pub type StorageResult<T> = Result<T, StorageError>;

#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Identity not set up")]
    IdentityNotSetUp,

    #[error("Identity locked")]
    IdentityLocked,

    #[error("Bad passphrase")]
    BadPassphrase,

    #[error("{0}")]
    Other(String),
}

// ---------------------------------------------------------------------------
// Identity types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IdentityStatusResult {
    pub is_set_up: bool,
    pub is_unlocked: bool,
    pub address: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IdentityCreateResult {
    pub mnemonic: String,
    pub address: String,
}

// ---------------------------------------------------------------------------
// Tree / Node types (serialized as JSON matching @kt/core TypeScript types)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeMeta {
    pub id: String,
    pub name: String,
    pub icon: Option<String>,
    pub visibility: String,
    pub created: u64,
    pub updated: u64,
    pub node_count: u64,
    pub snip_count: u64,
    pub total_size: u64,
    pub tags: Option<Vec<String>>,
    pub infohash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tree {
    pub version: u32,
    pub id: String,
    pub meta: TreeMeta,
    pub root_node_id: String,
    pub nodes: HashMap<String, Node>,
    pub cross_links: Vec<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    #[serde(rename = "type")]
    pub node_type: String,
    pub title: String,
    pub parent_id: Option<String>,
    pub children: Vec<String>,
    pub created: u64,
    pub updated: u64,
    pub snip: Option<Value>,
    pub note: Option<String>,
    pub tags: Option<Vec<String>>,
}

// ---------------------------------------------------------------------------
// Blob types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlobData {
    pub base64: String,
    pub mime_type: String,
}

// ---------------------------------------------------------------------------
// Follow types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Follow {
    pub address: String,
    pub display_name: Option<String>,
    pub followed_at: u64,
    pub last_checked: u64,
    pub last_seen_seq: u64,
    pub tracked_trees: Vec<Value>,
}

// ---------------------------------------------------------------------------
// Cached tree types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedTreeMeta {
    pub owner_address: String,
    pub tree_id: String,
    pub tree_name: Option<String>,
    pub last_accessed: u64,
    pub total_size: u64,
    pub infohash: String,
    pub seq: u64,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedTreeData {
    pub meta: CachedTreeMeta,
    pub tree: Tree,
}

// ---------------------------------------------------------------------------
// Search types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub tree_id: String,
    pub node_id: String,
    pub title: String,
    pub snippet: String,
    pub score: f64,
    pub content_type: Option<String>,
}

// ---------------------------------------------------------------------------
// Save snip params
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct SaveSnipParams {
    pub tree_id: String,
    pub parent_id: String,
    pub title: String,
    pub snip_data: Value,
    pub note: Option<String>,
    pub search_text: Option<String>,
}

// ---------------------------------------------------------------------------
// Debug log types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebugLogEntry {
    pub id: u64,
    pub ts: u64,
    pub source: String,
    pub level: String,
    pub tag: String,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Current time in Unix milliseconds.
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

/// Generate a nanoid-style 21-character alphanumeric ID.
fn generate_id() -> String {
    const ALPHABET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
    let mut rng = rand::thread_rng();
    (0..21)
        .map(|_| {
            let idx = rng.gen_range(0..ALPHABET.len());
            ALPHABET[idx] as char
        })
        .collect()
}

/// Hex-encode a byte slice.
fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// Derive a 32-byte encryption key from a passphrase and salt using Argon2id.
fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], StorageError> {
    let argon2 = Argon2::new(
        argon2::Algorithm::Argon2id,
        argon2::Version::V0x13,
        argon2::Params::new(65536, 3, 1, Some(32)).map_err(|e| StorageError::Other(e.to_string()))?,
    );
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|e| StorageError::Other(format!("Argon2 KDF failed: {}", e)))?;
    Ok(key)
}

/// Encrypt data with XSalsa20-Poly1305.
fn encrypt_secretbox(plaintext: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, StorageError> {
    let cipher = XSalsa20Poly1305::new(xsalsa20poly1305::Key::from_slice(key));
    let mut nonce_bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = *xsalsa20poly1305::Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(&nonce, plaintext)
        .map_err(|e| StorageError::Other(format!("Encryption failed: {}", e)))?;
    // Prepend nonce (24 bytes) to ciphertext
    let mut result = Vec::with_capacity(24 + ciphertext.len());
    result.extend_from_slice(&nonce_bytes);
    result.extend_from_slice(&ciphertext);
    Ok(result)
}

/// Decrypt data with XSalsa20-Poly1305. Input: nonce (24 bytes) || ciphertext.
fn decrypt_secretbox(data: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, StorageError> {
    if data.len() < 24 {
        return Err(StorageError::BadPassphrase);
    }
    let (nonce_bytes, ciphertext) = data.split_at(24);
    let nonce = xsalsa20poly1305::Nonce::from_slice(nonce_bytes);
    let cipher = XSalsa20Poly1305::new(xsalsa20poly1305::Key::from_slice(key));
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| StorageError::BadPassphrase)
}

/// Compute SHA-256 hex hash of data.
#[allow(dead_code)]
fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    to_hex(&hasher.finalize())
}

/// Guess MIME type from file extension.
fn mime_from_ext(path: &std::path::Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("mkv") => "video/x-matroska",
        Some("avi") => "video/x-msvideo",
        Some("pdf") => "application/pdf",
        Some("html") | Some("htm") => "text/html",
        Some("txt") => "text/plain",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

/// Result of storing a file to disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStoreResult {
    pub path: String,
    pub sha256: String,
    pub size: u64,
}

/// Result of importing a file from device (no copy, just hash + register).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileImportResult {
    pub sha256: String,
    pub size: u64,
}

pub struct Database {
    conn: rusqlite::Connection,
    /// Decrypted signing secret key -- only present while unlocked.
    _secret_key: Option<Vec<u8>>,
    /// Cached address from the identity table.
    address: Option<String>,
    /// App data directory root (for file storage).
    data_dir: std::path::PathBuf,
}

impl Database {
    /// Opens (or creates) the SQLite database at the given directory path.
    pub fn open(data_dir: &std::path::Path) -> StorageResult<Self> {
        let db_dir = data_dir.join("graft");
        std::fs::create_dir_all(&db_dir).map_err(|e| {
            StorageError::Other(format!("Failed to create data directory: {}", e))
        })?;

        let db_path = db_dir.join("graft.db");
        let conn = rusqlite::Connection::open(&db_path)?;
        migrations::run_migrations(&conn)?;

        // Try to load the cached address from identity table.
        let address: Option<String> = conn
            .query_row("SELECT address FROM identity WHERE id = 1", [], |row| {
                row.get(0)
            })
            .optional()?;

        Ok(Self {
            conn,
            _secret_key: None,
            address,
            data_dir: db_dir,
        })
    }

    // -- Identity --------------------------------------------------------

    pub fn identity_status(&self) -> StorageResult<IdentityStatusResult> {
        let row: Option<String> = self
            .conn
            .query_row("SELECT address FROM identity WHERE id = 1", [], |row| {
                row.get(0)
            })
            .optional()?;

        match row {
            Some(address) => Ok(IdentityStatusResult {
                is_set_up: true,
                is_unlocked: self._secret_key.is_some(),
                address: Some(address),
            }),
            None => Ok(IdentityStatusResult {
                is_set_up: false,
                is_unlocked: false,
                address: None,
            }),
        }
    }

    pub fn create_identity(&mut self, passphrase: &str) -> StorageResult<IdentityCreateResult> {
        // Check if identity already exists.
        let exists: bool = self
            .conn
            .query_row(
                "SELECT COUNT(*) > 0 FROM identity WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);

        if exists {
            return Err(StorageError::Other(
                "Identity already exists. Clear it first.".into(),
            ));
        }

        // Generate BIP39 mnemonic (12 words).
        let mnemonic = Mnemonic::generate(12)
            .map_err(|e| StorageError::Other(format!("Failed to generate mnemonic: {}", e)))?;

        // Derive ed25519 keypair from mnemonic seed.
        let seed_bytes = {
            let entropy = mnemonic.to_entropy();
            let mut seed = [0u8; 32];
            // Use SHA-256 of entropy to get exactly 32 bytes for the signing key seed.
            let hash = Sha256::digest(&entropy);
            seed.copy_from_slice(&hash);
            seed
        };

        let signing_key = SigningKey::from_bytes(&seed_bytes);
        let verifying_key = signing_key.verifying_key();
        let public_key_bytes = verifying_key.to_bytes();
        let secret_key_bytes = signing_key.to_bytes();
        let address = to_hex(&public_key_bytes);

        // Derive encryption key from passphrase.
        let mut salt = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut salt);
        let enc_key = derive_key(passphrase, &salt)?;

        // Encrypt the secret key.
        let encrypted_secret_key = encrypt_secretbox(&secret_key_bytes, &enc_key)?;

        // Encrypt the mnemonic phrase.
        let mnemonic_str = mnemonic.to_string();
        let mnemonic_encrypted = encrypt_secretbox(mnemonic_str.as_bytes(), &enc_key)?;

        let now = now_ms();

        // Store identity.
        self.conn.execute(
            "INSERT INTO identity (id, address, public_key, encrypted_secret_key, salt, mnemonic_encrypted, created)
             VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                &address,
                &public_key_bytes[..],
                &encrypted_secret_key,
                &salt[..],
                &mnemonic_encrypted,
                now as i64,
            ],
        )?;

        // Create the forest entry.
        self.conn.execute(
            "INSERT OR IGNORE INTO forest (id, address, tree_ids, updated) VALUES (1, ?1, '[]', ?2)",
            params![&address, now as i64],
        )?;

        // Unlock immediately after creation.
        self._secret_key = Some(secret_key_bytes.to_vec());
        self.address = Some(address.clone());

        Ok(IdentityCreateResult {
            mnemonic: mnemonic_str,
            address,
        })
    }

    pub fn unlock(&mut self, passphrase: &str) -> StorageResult<()> {
        // Load stored identity.
        let (encrypted_sk, salt, address): (Vec<u8>, Vec<u8>, String) = self
            .conn
            .query_row(
                "SELECT encrypted_secret_key, salt, address FROM identity WHERE id = 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, Vec<u8>>(0)?,
                        row.get::<_, Vec<u8>>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()?
            .ok_or(StorageError::IdentityNotSetUp)?;

        // Derive decryption key from passphrase + stored salt.
        let enc_key = derive_key(passphrase, &salt)?;

        // Decrypt the secret key.
        let secret_key = decrypt_secretbox(&encrypted_sk, &enc_key)?;

        self._secret_key = Some(secret_key);
        self.address = Some(address);
        Ok(())
    }

    pub fn lock(&mut self) -> StorageResult<()> {
        self._secret_key = None;
        Ok(())
    }

    // -- Trees -----------------------------------------------------------

    pub fn list_trees(&self) -> StorageResult<Vec<TreeMeta>> {
        let mut stmt = self.conn.prepare(
            "SELECT t.id, t.name, t.icon, t.visibility, t.created, t.updated,
                    (SELECT COUNT(*) FROM nodes WHERE tree_id = t.id) as node_count,
                    (SELECT COUNT(*) FROM nodes WHERE tree_id = t.id AND type = 'snip') as snip_count
             FROM trees t
             ORDER BY t.updated DESC",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok(TreeMeta {
                id: row.get(0)?,
                name: row.get(1)?,
                icon: row.get(2)?,
                visibility: row.get(3)?,
                created: row.get::<_, i64>(4)? as u64,
                updated: row.get::<_, i64>(5)? as u64,
                node_count: row.get::<_, i64>(6)? as u64,
                snip_count: row.get::<_, i64>(7)? as u64,
                total_size: 0,
                tags: None,
                infohash: None,
            })
        })?;

        let mut result = Vec::new();
        for row in rows {
            result.push(row?);
        }
        Ok(result)
    }

    pub fn get_tree(&self, tree_id: &str) -> StorageResult<Option<Tree>> {
        // Get tree metadata.
        let tree_row: Option<(String, String, Option<String>, String, i64, i64)> = self
            .conn
            .query_row(
                "SELECT id, name, icon, visibility, created, updated FROM trees WHERE id = ?1",
                params![tree_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .optional()?;

        let (id, name, icon, visibility, created, updated) = match tree_row {
            Some(r) => r,
            None => return Ok(None),
        };

        // Get all nodes for this tree.
        let mut stmt = self.conn.prepare(
            "SELECT id, type, title, parent_id, children, created, updated, snip_json, note, tags
             FROM nodes WHERE tree_id = ?1",
        )?;

        let mut nodes = HashMap::new();
        let mut root_node_id = String::new();

        let node_rows = stmt.query_map(params![tree_id], |row| {
            let children_json: String = row.get(4)?;
            let tags_json: String = row.get(9)?;
            let snip_json: Option<String> = row.get(7)?;

            Ok((
                row.get::<_, String>(0)?,  // id
                row.get::<_, String>(1)?,  // type
                row.get::<_, String>(2)?,  // title
                row.get::<_, Option<String>>(3)?, // parent_id
                children_json,
                row.get::<_, i64>(5)?,     // created
                row.get::<_, i64>(6)?,     // updated
                snip_json,
                row.get::<_, Option<String>>(8)?, // note
                tags_json,
            ))
        })?;

        for row in node_rows {
            let (nid, ntype, title, parent_id, children_json, ncreated, nupdated, snip_json, note, tags_json) = row?;

            let children: Vec<String> =
                serde_json::from_str(&children_json).unwrap_or_default();
            let tags: Vec<String> =
                serde_json::from_str(&tags_json).unwrap_or_default();
            let snip: Option<Value> = snip_json
                .as_deref()
                .map(|s| serde_json::from_str(s).unwrap_or(Value::Null));

            if parent_id.is_none() {
                root_node_id = nid.clone();
            }

            nodes.insert(
                nid.clone(),
                Node {
                    id: nid,
                    node_type: ntype,
                    title,
                    parent_id,
                    children,
                    created: ncreated as u64,
                    updated: nupdated as u64,
                    snip,
                    note,
                    tags: if tags.is_empty() { None } else { Some(tags) },
                },
            );
        }

        // Count nodes and snips for the meta.
        let node_count = nodes.len() as u64;
        let snip_count = nodes.values().filter(|n| n.node_type == "snip").count() as u64;

        let meta = TreeMeta {
            id: id.clone(),
            name,
            icon,
            visibility,
            created: created as u64,
            updated: updated as u64,
            node_count,
            snip_count,
            total_size: 0,
            tags: None,
            infohash: None,
        };

        Ok(Some(Tree {
            version: 1,
            id,
            meta,
            root_node_id,
            nodes,
            cross_links: vec![],
        }))
    }

    pub fn create_tree(
        &mut self,
        name: &str,
        icon: &str,
        visibility: &str,
    ) -> StorageResult<Tree> {
        let tree_id = generate_id();
        let root_id = generate_id();
        let now = now_ms();

        let tx = self.conn.transaction()?;

        // Insert the tree row.
        tx.execute(
            "INSERT INTO trees (id, name, icon, visibility, created, updated)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![&tree_id, name, icon, visibility, now as i64, now as i64],
        )?;

        // Insert the root branch node.
        let children_json = "[]";
        let tags_json = "[]";
        tx.execute(
            "INSERT INTO nodes (id, tree_id, type, title, parent_id, children, created, updated, snip_json, note, tags)
             VALUES (?1, ?2, 'branch', ?3, NULL, ?4, ?5, ?6, NULL, NULL, ?7)",
            params![
                &root_id,
                &tree_id,
                name,
                children_json,
                now as i64,
                now as i64,
                tags_json,
            ],
        )?;

        // Update forest tree_ids.
        let current_tree_ids: Option<String> = tx
            .query_row(
                "SELECT tree_ids FROM forest WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;

        let mut tree_ids: Vec<String> = current_tree_ids
            .as_deref()
            .map(|s| serde_json::from_str(s).unwrap_or_default())
            .unwrap_or_default();
        tree_ids.push(tree_id.clone());
        let new_tree_ids_json = serde_json::to_string(&tree_ids)?;

        // Upsert forest: create if it doesn't exist (identity might not be set up yet).
        let address = self.address.clone().unwrap_or_default();
        tx.execute(
            "INSERT INTO forest (id, address, tree_ids, updated)
             VALUES (1, ?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET tree_ids = ?2, updated = ?3",
            params![&address, &new_tree_ids_json, now as i64],
        )?;

        tx.commit()?;

        // Build and return the Tree struct.
        let mut nodes = HashMap::new();
        let root_node = Node {
            id: root_id.clone(),
            node_type: "branch".to_string(),
            title: name.to_string(),
            parent_id: None,
            children: vec![],
            created: now,
            updated: now,
            snip: None,
            note: None,
            tags: None,
        };
        nodes.insert(root_id.clone(), root_node);

        let meta = TreeMeta {
            id: tree_id.clone(),
            name: name.to_string(),
            icon: Some(icon.to_string()),
            visibility: visibility.to_string(),
            created: now,
            updated: now,
            node_count: 1,
            snip_count: 0,
            total_size: 0,
            tags: None,
            infohash: None,
        };

        Ok(Tree {
            version: 1,
            id: tree_id,
            meta,
            root_node_id: root_id,
            nodes,
            cross_links: vec![],
        })
    }

    pub fn rename_tree(&mut self, tree_id: &str, name: &str) -> StorageResult<()> {
        let now = now_ms();
        let rows = self.conn.execute(
            "UPDATE trees SET name = ?1, updated = ?2 WHERE id = ?3",
            params![name, now as i64, tree_id],
        )?;
        if rows == 0 {
            return Err(StorageError::NotFound(format!("Tree {}", tree_id)));
        }
        Ok(())
    }

    pub fn set_tree_visibility(&mut self, tree_id: &str, visibility: &str) -> StorageResult<()> {
        let now = now_ms();
        let rows = self.conn.execute(
            "UPDATE trees SET visibility = ?1, updated = ?2 WHERE id = ?3",
            params![visibility, now as i64, tree_id],
        )?;
        if rows == 0 {
            return Err(StorageError::NotFound(format!("Tree {}", tree_id)));
        }
        Ok(())
    }

    pub fn delete_tree(&mut self, tree_id: &str) -> StorageResult<()> {
        let tx = self.conn.transaction()?;

        // Delete search index entries for this tree.
        tx.execute(
            "DELETE FROM search_fts WHERE tree_id = ?1",
            params![tree_id],
        )?;

        // Delete publish queue entry.
        tx.execute(
            "DELETE FROM publish_queue WHERE tree_id = ?1",
            params![tree_id],
        )?;

        // Nodes are cascade-deleted via FK, but let's be explicit.
        tx.execute(
            "DELETE FROM nodes WHERE tree_id = ?1",
            params![tree_id],
        )?;

        // Delete the tree.
        tx.execute("DELETE FROM trees WHERE id = ?1", params![tree_id])?;

        // Update forest tree_ids.
        let current_tree_ids: Option<String> = tx
            .query_row(
                "SELECT tree_ids FROM forest WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(json_str) = current_tree_ids {
            let mut tree_ids: Vec<String> =
                serde_json::from_str(&json_str).unwrap_or_default();
            tree_ids.retain(|id| id != tree_id);
            let new_json = serde_json::to_string(&tree_ids)?;
            let now = now_ms();
            tx.execute(
                "UPDATE forest SET tree_ids = ?1, updated = ?2 WHERE id = 1",
                params![&new_json, now as i64],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    // -- Nodes -----------------------------------------------------------

    pub fn get_node(&self, tree_id: &str, node_id: &str) -> StorageResult<Option<Node>> {
        let row: Option<(
            String,
            String,
            String,
            Option<String>,
            String,
            i64,
            i64,
            Option<String>,
            Option<String>,
            String,
        )> = self
            .conn
            .query_row(
                "SELECT id, type, title, parent_id, children, created, updated, snip_json, note, tags
                 FROM nodes WHERE tree_id = ?1 AND id = ?2",
                params![tree_id, node_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                        row.get(9)?,
                    ))
                },
            )
            .optional()?;

        match row {
            Some((id, ntype, title, parent_id, children_json, created, updated, snip_json, note, tags_json)) => {
                let children: Vec<String> =
                    serde_json::from_str(&children_json).unwrap_or_default();
                let tags: Vec<String> =
                    serde_json::from_str(&tags_json).unwrap_or_default();
                let snip: Option<Value> = snip_json
                    .as_deref()
                    .map(|s| serde_json::from_str(s).unwrap_or(Value::Null));

                Ok(Some(Node {
                    id,
                    node_type: ntype,
                    title,
                    parent_id,
                    children,
                    created: created as u64,
                    updated: updated as u64,
                    snip,
                    note,
                    tags: if tags.is_empty() { None } else { Some(tags) },
                }))
            }
            None => Ok(None),
        }
    }

    pub fn get_nodes_by_tree(&self, tree_id: &str) -> StorageResult<Vec<Node>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, type, title, parent_id, children, created, updated, snip_json, note, tags
             FROM nodes WHERE tree_id = ?1",
        )?;

        let rows = stmt.query_map(params![tree_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, String>(9)?,
            ))
        })?;

        let mut result = Vec::new();
        for row in rows {
            let (id, ntype, title, parent_id, children_json, created, updated, snip_json, note, tags_json) = row?;
            let children: Vec<String> =
                serde_json::from_str(&children_json).unwrap_or_default();
            let tags: Vec<String> =
                serde_json::from_str(&tags_json).unwrap_or_default();
            let snip: Option<Value> = snip_json
                .as_deref()
                .map(|s| serde_json::from_str(s).unwrap_or(Value::Null));

            result.push(Node {
                id,
                node_type: ntype,
                title,
                parent_id,
                children,
                created: created as u64,
                updated: updated as u64,
                snip,
                note,
                tags: if tags.is_empty() { None } else { Some(tags) },
            });
        }
        Ok(result)
    }

    pub fn create_branch(
        &mut self,
        tree_id: &str,
        parent_id: &str,
        title: &str,
    ) -> StorageResult<Node> {
        let node_id = generate_id();
        let now = now_ms();

        let tx = self.conn.transaction()?;

        // Insert the new branch node.
        tx.execute(
            "INSERT INTO nodes (id, tree_id, type, title, parent_id, children, created, updated, snip_json, note, tags)
             VALUES (?1, ?2, 'branch', ?3, ?4, '[]', ?5, ?6, NULL, NULL, '[]')",
            params![
                &node_id,
                tree_id,
                title,
                parent_id,
                now as i64,
                now as i64,
            ],
        )?;

        // Update parent's children array.
        let parent_children_json: String = tx.query_row(
            "SELECT children FROM nodes WHERE tree_id = ?1 AND id = ?2",
            params![tree_id, parent_id],
            |row| row.get(0),
        )?;

        let mut parent_children: Vec<String> =
            serde_json::from_str(&parent_children_json).unwrap_or_default();
        parent_children.push(node_id.clone());
        let new_children_json = serde_json::to_string(&parent_children)?;

        tx.execute(
            "UPDATE nodes SET children = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
            params![&new_children_json, now as i64, tree_id, parent_id],
        )?;

        // Update tree timestamp.
        tx.execute(
            "UPDATE trees SET updated = ?1 WHERE id = ?2",
            params![now as i64, tree_id],
        )?;

        tx.commit()?;

        Ok(Node {
            id: node_id,
            node_type: "branch".to_string(),
            title: title.to_string(),
            parent_id: Some(parent_id.to_string()),
            children: vec![],
            created: now,
            updated: now,
            snip: None,
            note: None,
            tags: None,
        })
    }

    pub fn move_node(
        &mut self,
        tree_id: &str,
        node_id: &str,
        new_parent_id: &str,
        index: usize,
    ) -> StorageResult<()> {
        let now = now_ms();
        let tx = self.conn.transaction()?;

        // Get the node's current parent.
        let current_parent_id: Option<String> = tx.query_row(
            "SELECT parent_id FROM nodes WHERE tree_id = ?1 AND id = ?2",
            params![tree_id, node_id],
            |row| row.get(0),
        )?;

        let same_parent = current_parent_id.as_deref() == Some(new_parent_id);

        // Remove from old parent's children.
        if let Some(ref old_parent_id) = current_parent_id {
            let old_children_json: String = tx.query_row(
                "SELECT children FROM nodes WHERE tree_id = ?1 AND id = ?2",
                params![tree_id, old_parent_id],
                |row| row.get(0),
            )?;

            let mut old_children: Vec<String> =
                serde_json::from_str(&old_children_json).unwrap_or_default();

            let old_index = old_children.iter().position(|id| id == node_id);
            old_children.retain(|id| id != node_id);

            if same_parent {
                // Adjust index if we removed from before the target position.
                let adjusted_index = match old_index {
                    Some(oi) if oi < index => {
                        if index > 0 { index - 1 } else { 0 }
                    }
                    _ => index,
                };
                let insert_at = adjusted_index.min(old_children.len());
                old_children.insert(insert_at, node_id.to_string());

                let new_json = serde_json::to_string(&old_children)?;
                tx.execute(
                    "UPDATE nodes SET children = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
                    params![&new_json, now as i64, tree_id, old_parent_id],
                )?;
                tx.execute(
                    "UPDATE nodes SET updated = ?1 WHERE tree_id = ?2 AND id = ?3",
                    params![now as i64, tree_id, node_id],
                )?;
                tx.execute(
                    "UPDATE trees SET updated = ?1 WHERE id = ?2",
                    params![now as i64, tree_id],
                )?;
                tx.commit()?;
                return Ok(());
            }

            let new_json = serde_json::to_string(&old_children)?;
            tx.execute(
                "UPDATE nodes SET children = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
                params![&new_json, now as i64, tree_id, old_parent_id],
            )?;
        }

        // Add to new parent's children at the specified index.
        let new_children_json: String = tx.query_row(
            "SELECT children FROM nodes WHERE tree_id = ?1 AND id = ?2",
            params![tree_id, new_parent_id],
            |row| row.get(0),
        )?;

        let mut new_children: Vec<String> =
            serde_json::from_str(&new_children_json).unwrap_or_default();
        let insert_at = index.min(new_children.len());
        new_children.insert(insert_at, node_id.to_string());
        let new_json = serde_json::to_string(&new_children)?;

        tx.execute(
            "UPDATE nodes SET children = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
            params![&new_json, now as i64, tree_id, new_parent_id],
        )?;

        // Update the node's parent_id.
        tx.execute(
            "UPDATE nodes SET parent_id = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
            params![new_parent_id, now as i64, tree_id, node_id],
        )?;

        // Update tree timestamp.
        tx.execute(
            "UPDATE trees SET updated = ?1 WHERE id = ?2",
            params![now as i64, tree_id],
        )?;

        tx.commit()?;
        Ok(())
    }

    pub fn rename_node(
        &mut self,
        tree_id: &str,
        node_id: &str,
        title: &str,
    ) -> StorageResult<()> {
        let now = now_ms();
        let rows = self.conn.execute(
            "UPDATE nodes SET title = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
            params![title, now as i64, tree_id, node_id],
        )?;
        if rows == 0 {
            return Err(StorageError::NotFound(format!(
                "Node {} in tree {}",
                node_id, tree_id
            )));
        }

        // Update search index title if it exists.
        self.conn.execute(
            "UPDATE search_fts SET title = ?1 WHERE tree_id = ?2 AND node_id = ?3",
            params![title, tree_id, node_id],
        )?;

        // Update tree timestamp.
        self.conn.execute(
            "UPDATE trees SET updated = ?1 WHERE id = ?2",
            params![now as i64, tree_id],
        )?;

        Ok(())
    }

    pub fn update_node_note(
        &mut self,
        tree_id: &str,
        node_id: &str,
        note: &str,
    ) -> StorageResult<()> {
        let now = now_ms();
        let rows = self.conn.execute(
            "UPDATE nodes SET note = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
            params![note, now as i64, tree_id, node_id],
        )?;
        if rows == 0 {
            return Err(StorageError::NotFound(format!(
                "Node {} in tree {}",
                node_id, tree_id
            )));
        }
        self.conn.execute(
            "UPDATE trees SET updated = ?1 WHERE id = ?2",
            params![now as i64, tree_id],
        )?;
        Ok(())
    }

    pub fn delete_node(&mut self, tree_id: &str, node_id: &str) -> StorageResult<()> {
        let tx = self.conn.transaction()?;
        let now = now_ms();

        // Collect all descendant node IDs recursively.
        let mut to_delete = vec![node_id.to_string()];
        let mut i = 0;
        while i < to_delete.len() {
            let current_id = to_delete[i].clone();
            let children_json: Option<String> = tx
                .query_row(
                    "SELECT children FROM nodes WHERE tree_id = ?1 AND id = ?2",
                    params![tree_id, &current_id],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(json_str) = children_json {
                let children: Vec<String> =
                    serde_json::from_str(&json_str).unwrap_or_default();
                to_delete.extend(children);
            }
            i += 1;
        }

        // Get parent_id of the node being deleted (to update parent's children).
        let parent_id: Option<String> = tx
            .query_row(
                "SELECT parent_id FROM nodes WHERE tree_id = ?1 AND id = ?2",
                params![tree_id, node_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();

        // Remove from parent's children array.
        if let Some(ref pid) = parent_id {
            let parent_children_json: String = tx.query_row(
                "SELECT children FROM nodes WHERE tree_id = ?1 AND id = ?2",
                params![tree_id, pid],
                |row| row.get(0),
            )?;

            let mut parent_children: Vec<String> =
                serde_json::from_str(&parent_children_json).unwrap_or_default();
            parent_children.retain(|id| id != node_id);
            let new_json = serde_json::to_string(&parent_children)?;

            tx.execute(
                "UPDATE nodes SET children = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
                params![&new_json, now as i64, tree_id, pid],
            )?;
        }

        // Delete all collected nodes and their search index entries.
        for nid in &to_delete {
            tx.execute(
                "DELETE FROM nodes WHERE tree_id = ?1 AND id = ?2",
                params![tree_id, nid],
            )?;
            tx.execute(
                "DELETE FROM search_fts WHERE tree_id = ?1 AND node_id = ?2",
                params![tree_id, nid],
            )?;
        }

        // Update tree timestamp.
        tx.execute(
            "UPDATE trees SET updated = ?1 WHERE id = ?2",
            params![now as i64, tree_id],
        )?;

        tx.commit()?;
        Ok(())
    }

    pub fn save_snip(&mut self, params: SaveSnipParams) -> StorageResult<Node> {
        let node_id = generate_id();
        let now = now_ms();

        let snip_json = serde_json::to_string(&params.snip_data)?;

        // Extract content type from snip_data for the search index.
        let content_type = params
            .snip_data
            .get("contentType")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        // Extract blob files from snip_data and store them.
        if let Some(files) = params.snip_data.get("files").and_then(|v| v.as_array()) {
            for file in files {
                if let (Some(sha256), Some(data_b64), Some(mime)) = (
                    file.get("sha256").and_then(|v| v.as_str()),
                    file.get("data").and_then(|v| v.as_str()),
                    file.get("mimeType").and_then(|v| v.as_str()),
                ) {
                    if let Ok(data) = BASE64.decode(data_b64) {
                        let size = data.len() as i64;
                        // Upsert blob: increment ref_count if exists.
                        self.conn.execute(
                            "INSERT INTO blobs (sha256, data, mime_type, size, ref_count)
                             VALUES (?1, ?2, ?3, ?4, 1)
                             ON CONFLICT(sha256) DO UPDATE SET ref_count = ref_count + 1",
                            params![sha256, &data, mime, size],
                        )?;
                    }
                }
            }
        }

        let tx = self.conn.transaction()?;

        let tags_json = "[]";

        // Insert the snip node.
        tx.execute(
            "INSERT INTO nodes (id, tree_id, type, title, parent_id, children, created, updated, snip_json, note, tags)
             VALUES (?1, ?2, 'snip', ?3, ?4, '[]', ?5, ?6, ?7, ?8, ?9)",
            params![
                &node_id,
                &params.tree_id,
                &params.title,
                &params.parent_id,
                now as i64,
                now as i64,
                &snip_json,
                &params.note,
                tags_json,
            ],
        )?;

        // Update parent's children array.
        let parent_children_json: String = tx.query_row(
            "SELECT children FROM nodes WHERE tree_id = ?1 AND id = ?2",
            params![&params.tree_id, &params.parent_id],
            |row| row.get(0),
        )?;

        let mut parent_children: Vec<String> =
            serde_json::from_str(&parent_children_json).unwrap_or_default();
        parent_children.push(node_id.clone());
        let new_children_json = serde_json::to_string(&parent_children)?;

        tx.execute(
            "UPDATE nodes SET children = ?1, updated = ?2 WHERE tree_id = ?3 AND id = ?4",
            params![
                &new_children_json,
                now as i64,
                &params.tree_id,
                &params.parent_id,
            ],
        )?;

        // Add to search FTS index.
        let search_content = params.search_text.as_deref().unwrap_or("");
        tx.execute(
            "INSERT INTO search_fts (tree_id, node_id, title, content, content_type)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                &params.tree_id,
                &node_id,
                &params.title,
                search_content,
                &content_type,
            ],
        )?;

        // Update tree timestamp.
        tx.execute(
            "UPDATE trees SET updated = ?1 WHERE id = ?2",
            params![now as i64, &params.tree_id],
        )?;

        tx.commit()?;

        Ok(Node {
            id: node_id,
            node_type: "snip".to_string(),
            title: params.title,
            parent_id: Some(params.parent_id),
            children: vec![],
            created: now,
            updated: now,
            snip: Some(params.snip_data),
            note: params.note,
            tags: None,
        })
    }

    // -- Blobs -----------------------------------------------------------

    /// Store small content (HTML, text) in the SQLite blobs table.
    /// Returns the SHA-256 hash of the stored data.
    pub fn put_blob(&mut self, data_b64: &str, mime_type: &str) -> StorageResult<String> {
        let data = BASE64.decode(data_b64).map_err(|e| {
            StorageError::Other(format!("Invalid base64: {}", e))
        })?;
        let hash = sha256_hex(&data);
        let size = data.len() as i64;

        self.conn.execute(
            "INSERT INTO blobs (sha256, data, mime_type, size, ref_count)
             VALUES (?1, ?2, ?3, ?4, 1)
             ON CONFLICT(sha256) DO UPDATE SET ref_count = ref_count + 1",
            params![&hash, &data, mime_type, size],
        )?;

        Ok(hash)
    }

    pub fn get_blob(&self, hash: &str) -> StorageResult<Option<BlobData>> {
        let row: Option<(Vec<u8>, String)> = self
            .conn
            .query_row(
                "SELECT data, mime_type FROM blobs WHERE sha256 = ?1",
                params![hash],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        match row {
            Some((data, mime_type)) => Ok(Some(BlobData {
                base64: BASE64.encode(&data),
                mime_type,
            })),
            None => Ok(None),
        }
    }

    // -- File storage ----------------------------------------------------

    /// Store a binary file to disk under `<data_dir>/files/<sha256>.<ext>`.
    /// Returns the relative path, SHA-256 hash, and file size.
    pub fn store_file(
        &self,
        data_b64: &str,
        mime_type: &str,
        ext: &str,
    ) -> StorageResult<FileStoreResult> {
        let data = BASE64.decode(data_b64).map_err(|e| {
            StorageError::Other(format!("Invalid base64: {}", e))
        })?;
        let hash = sha256_hex(&data);
        let size = data.len() as u64;

        // Clean extension (remove leading dot if present)
        let clean_ext = ext.strip_prefix('.').unwrap_or(ext);
        let filename = format!("{}.{}", hash, clean_ext);

        let files_dir = self.data_dir.join("files");
        std::fs::create_dir_all(&files_dir).map_err(|e| {
            StorageError::Other(format!("Failed to create files directory: {}", e))
        })?;

        let file_path = files_dir.join(&filename);

        // Only write if not already present (content-addressed)
        if !file_path.exists() {
            std::fs::write(&file_path, &data).map_err(|e| {
                StorageError::Other(format!("Failed to write file: {}", e))
            })?;
        }

        // Store a reference in the blobs table too (for ref counting / metadata)
        // but store NULL data since the actual bytes are on disk.
        let _ = self.conn.execute(
            "INSERT INTO blobs (sha256, data, mime_type, size, ref_count)
             VALUES (?1, NULL, ?2, ?3, 1)
             ON CONFLICT(sha256) DO UPDATE SET ref_count = ref_count + 1",
            params![&hash, mime_type, size as i64],
        );

        // Return relative path from data_dir
        let relative_path = format!("files/{}", filename);
        Ok(FileStoreResult {
            path: relative_path,
            sha256: hash,
            size,
        })
    }

    /// Resolve a relative file path to an absolute path on disk.
    pub fn get_file_abs_path(&self, relative_path: &str) -> StorageResult<String> {
        let abs_path = self.data_dir.join(relative_path);
        if abs_path.exists() {
            Ok(abs_path.to_string_lossy().to_string())
        } else {
            Err(StorageError::NotFound(format!(
                "File not found: {}",
                relative_path
            )))
        }
    }

    /// Read a file from disk and return as base64 + mime type.
    /// Accepts relative path (under data_dir) or absolute path.
    pub fn read_file(&self, path: &str) -> StorageResult<BlobData> {
        let abs_path = if std::path::Path::new(path).is_absolute() {
            std::path::PathBuf::from(path)
        } else {
            self.data_dir.join(path)
        };

        let data = std::fs::read(&abs_path).map_err(|e| {
            StorageError::NotFound(format!("Failed to read file {}: {}", path, e))
        })?;

        let mime_type = mime_from_ext(&abs_path);

        Ok(BlobData {
            base64: BASE64.encode(&data),
            mime_type: mime_type.to_string(),
        })
    }

    /// Import a file from an absolute path on device.
    /// Streams through the file with 8KB buffer to compute SHA-256.
    /// Registers in blobs table with NULL data (file stays in place).
    /// Returns { sha256, size }.
    pub fn import_file(&self, source_path: &str, mime_type: &str) -> StorageResult<FileImportResult> {
        use sha2::{Sha256, Digest};
        use std::io::Read;

        let path = std::path::Path::new(source_path);
        if !path.exists() {
            return Err(StorageError::NotFound(format!("File not found: {}", source_path)));
        }

        let mut file = std::fs::File::open(path).map_err(|e| {
            StorageError::Other(format!("Failed to open file {}: {}", source_path, e))
        })?;

        let mut hasher = Sha256::new();
        let mut size: u64 = 0;
        let mut buffer = [0u8; 8192];

        loop {
            let bytes_read = file.read(&mut buffer).map_err(|e| {
                StorageError::Other(format!("Failed to read file {}: {}", source_path, e))
            })?;
            if bytes_read == 0 {
                break;
            }
            hasher.update(&buffer[..bytes_read]);
            size += bytes_read as u64;
        }

        let hash = format!("{:x}", hasher.finalize());

        // Register in blobs table with NULL data — file stays on device
        let _ = self.conn.execute(
            "INSERT INTO blobs (sha256, data, mime_type, size, ref_count)
             VALUES (?1, NULL, ?2, ?3, 1)
             ON CONFLICT(sha256) DO UPDATE SET ref_count = ref_count + 1",
            rusqlite::params![&hash, mime_type, size as i64],
        );

        Ok(FileImportResult { sha256: hash, size })
    }

    // -- Follows ---------------------------------------------------------

    pub fn list_follows(&self) -> StorageResult<Vec<Follow>> {
        let mut stmt = self.conn.prepare(
            "SELECT address, display_name, followed_at, last_checked, last_seen_seq, tracked_trees
             FROM follows ORDER BY followed_at DESC",
        )?;

        let rows = stmt.query_map([], |row| {
            let tracked_json: String = row.get(5)?;
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                tracked_json,
            ))
        })?;

        let mut result = Vec::new();
        for row in rows {
            let (address, display_name, followed_at, last_checked, last_seen_seq, tracked_json) =
                row?;
            let tracked_trees: Vec<Value> =
                serde_json::from_str(&tracked_json).unwrap_or_default();

            result.push(Follow {
                address,
                display_name,
                followed_at: followed_at as u64,
                last_checked: last_checked as u64,
                last_seen_seq: last_seen_seq as u64,
                tracked_trees,
            });
        }
        Ok(result)
    }

    pub fn add_follow(
        &mut self,
        address: &str,
        display_name: Option<&str>,
    ) -> StorageResult<Follow> {
        let now = now_ms();
        self.conn.execute(
            "INSERT INTO follows (address, display_name, followed_at, last_checked, last_seen_seq, tracked_trees)
             VALUES (?1, ?2, ?3, 0, 0, '[]')",
            params![address, display_name, now as i64],
        )?;

        Ok(Follow {
            address: address.to_string(),
            display_name: display_name.map(|s| s.to_string()),
            followed_at: now,
            last_checked: 0,
            last_seen_seq: 0,
            tracked_trees: vec![],
        })
    }

    pub fn remove_follow(&mut self, address: &str) -> StorageResult<()> {
        self.conn.execute(
            "DELETE FROM follows WHERE address = ?1",
            params![address],
        )?;
        // Also remove cached trees for this address.
        self.conn.execute(
            "DELETE FROM cached_trees WHERE owner_address = ?1",
            params![address],
        )?;
        Ok(())
    }

    // -- Cached Trees ----------------------------------------------------

    pub fn list_cached_trees(
        &self,
        owner_address: Option<&str>,
    ) -> StorageResult<Vec<CachedTreeMeta>> {
        let mut result = Vec::new();

        if let Some(addr) = owner_address {
            let mut stmt = self.conn.prepare(
                "SELECT owner_address, tree_id, tree_name, last_accessed, total_size, infohash, seq, pinned
                 FROM cached_trees WHERE owner_address = ?1
                 ORDER BY last_accessed DESC",
            )?;

            let rows = stmt.query_map(params![addr], |row| {
                Ok(CachedTreeMeta {
                    owner_address: row.get(0)?,
                    tree_id: row.get(1)?,
                    tree_name: row.get(2)?,
                    last_accessed: row.get::<_, i64>(3)? as u64,
                    total_size: row.get::<_, i64>(4)? as u64,
                    infohash: row.get(5)?,
                    seq: row.get::<_, i64>(6)? as u64,
                    pinned: row.get::<_, i64>(7)? != 0,
                })
            })?;

            for row in rows {
                result.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT owner_address, tree_id, tree_name, last_accessed, total_size, infohash, seq, pinned
                 FROM cached_trees ORDER BY last_accessed DESC",
            )?;

            let rows = stmt.query_map([], |row| {
                Ok(CachedTreeMeta {
                    owner_address: row.get(0)?,
                    tree_id: row.get(1)?,
                    tree_name: row.get(2)?,
                    last_accessed: row.get::<_, i64>(3)? as u64,
                    total_size: row.get::<_, i64>(4)? as u64,
                    infohash: row.get(5)?,
                    seq: row.get::<_, i64>(6)? as u64,
                    pinned: row.get::<_, i64>(7)? != 0,
                })
            })?;

            for row in rows {
                result.push(row?);
            }
        }

        Ok(result)
    }

    pub fn get_cached_tree(
        &self,
        owner_address: &str,
        tree_id: &str,
    ) -> StorageResult<Option<CachedTreeData>> {
        let row: Option<(
            Option<String>,
            i64,
            i64,
            String,
            i64,
            i64,
            String,
        )> = self
            .conn
            .query_row(
                "SELECT tree_name, last_accessed, total_size, infohash, seq, pinned, tree_json
                 FROM cached_trees WHERE owner_address = ?1 AND tree_id = ?2",
                params![owner_address, tree_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .optional()?;

        match row {
            Some((tree_name, last_accessed, total_size, infohash, seq, pinned, tree_json)) => {
                let tree: Tree = serde_json::from_str(&tree_json)?;
                let meta = CachedTreeMeta {
                    owner_address: owner_address.to_string(),
                    tree_id: tree_id.to_string(),
                    tree_name,
                    last_accessed: last_accessed as u64,
                    total_size: total_size as u64,
                    infohash,
                    seq: seq as u64,
                    pinned: pinned != 0,
                };
                Ok(Some(CachedTreeData { meta, tree }))
            }
            None => Ok(None),
        }
    }

    // -- Search ----------------------------------------------------------

    pub fn search(&self, query: &str, limit: usize) -> StorageResult<Vec<SearchResult>> {
        // Sanitize the query for FTS5: wrap each term in double quotes to avoid
        // syntax errors from special characters, and join with spaces (implicit AND).
        let sanitized: String = query
            .split_whitespace()
            .map(|term| {
                let escaped = term.replace('"', "\"\"");
                format!("\"{}\"", escaped)
            })
            .collect::<Vec<_>>()
            .join(" ");

        if sanitized.is_empty() {
            return Ok(vec![]);
        }

        let mut stmt = self.conn.prepare(
            "SELECT tree_id, node_id, title, snippet(search_fts, 3, '<b>', '</b>', '...', 32), rank, content_type
             FROM search_fts WHERE search_fts MATCH ?1
             ORDER BY rank
             LIMIT ?2",
        )?;

        let rows = stmt.query_map(params![&sanitized, limit as i64], |row| {
            Ok(SearchResult {
                tree_id: row.get(0)?,
                node_id: row.get(1)?,
                title: row.get(2)?,
                snippet: row.get(3)?,
                score: {
                    // FTS5 rank is negative (lower = better), convert to positive score.
                    let rank: f64 = row.get(4)?;
                    -rank
                },
                content_type: row.get(5)?,
            })
        })?;

        let mut result = Vec::new();
        for row in rows {
            result.push(row?);
        }
        Ok(result)
    }

    // -- Debug -----------------------------------------------------------

    pub fn get_debug_logs(&self) -> StorageResult<Vec<DebugLogEntry>> {
        // Delete old logs (keep last 500).
        self.conn.execute(
            "DELETE FROM debug_logs WHERE id NOT IN (
                SELECT id FROM debug_logs ORDER BY ts DESC LIMIT 500
            )",
            [],
        )?;

        let mut stmt = self.conn.prepare(
            "SELECT id, ts, source, level, tag, message
             FROM debug_logs ORDER BY ts DESC LIMIT 500",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok(DebugLogEntry {
                id: row.get::<_, i64>(0)? as u64,
                ts: row.get::<_, i64>(1)? as u64,
                source: row.get(2)?,
                level: row.get(3)?,
                tag: row.get(4)?,
                message: row.get(5)?,
            })
        })?;

        let mut result = Vec::new();
        for row in rows {
            result.push(row?);
        }
        Ok(result)
    }

    pub fn clear_debug_logs(&mut self) -> StorageResult<()> {
        self.conn.execute("DELETE FROM debug_logs", [])?;
        Ok(())
    }
}
