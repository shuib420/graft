use serde_json::{json, Value};
use tauri::State;

use crate::AppState;

/// Returns the current identity status: whether it's set up, unlocked, and the address.
#[tauri::command]
pub fn identity_status(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let status = db.identity_status().map_err(|e| e.to_string())?;
    Ok(json!({
        "isSetUp": status.is_set_up,
        "isUnlocked": status.is_unlocked,
        "address": status.address,
    }))
}

/// Creates a new ed25519 keypair identity, encrypts it with the given passphrase,
/// and returns the BIP39 mnemonic for backup along with the hex address.
#[tauri::command]
pub fn identity_setup(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let passphrase = data
        .get("passphrase")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'passphrase' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let result = db.create_identity(passphrase).map_err(|e| e.to_string())?;
    Ok(json!({
        "mnemonic": result.mnemonic,
        "address": result.address,
    }))
}

/// Unlocks the identity by decrypting the stored secret key with the passphrase.
#[tauri::command]
pub fn identity_unlock(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let passphrase = data
        .get("passphrase")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'passphrase' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.unlock(passphrase).map_err(|e| e.to_string())?;
    Ok(json!({ "success": true }))
}

/// Locks the identity by clearing the decrypted secret key from memory.
#[tauri::command]
pub fn identity_lock(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.lock().map_err(|e| e.to_string())?;
    Ok(json!({ "success": true }))
}
