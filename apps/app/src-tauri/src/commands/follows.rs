use serde_json::{json, Value};
use tauri::State;

use crate::AppState;

/// Lists all followed users. Returns an array of Follow objects.
#[tauri::command]
pub fn follow_list(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let follows = db.list_follows().map_err(|e| e.to_string())?;
    serde_json::to_value(&follows).map_err(|e| e.to_string())
}

/// Adds a new follow by the user's ed25519 public key address.
#[tauri::command]
pub fn follow_add(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let address = data
        .get("address")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'address' field")?;

    let display_name = data.get("displayName").and_then(|v| v.as_str());

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let follow = db
        .add_follow(address, display_name)
        .map_err(|e| e.to_string())?;
    serde_json::to_value(&follow).map_err(|e| e.to_string())
}

/// Removes a follow by the user's address.
#[tauri::command]
pub fn follow_remove(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let address = data
        .get("address")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'address' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.remove_follow(address).map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Checks all followed users for updates via DHT resolution.
/// In Phase 1 this is a no-op (P2P not yet active).
#[tauri::command]
pub fn follow_check_updates(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let _db = state.db.lock().map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Lists cached trees from followed users. Optionally filtered by owner address.
#[tauri::command]
pub fn cached_trees_list(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let owner_address = data.get("ownerAddress").and_then(|v| v.as_str());

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let cached = db
        .list_cached_trees(owner_address)
        .map_err(|e| e.to_string())?;
    serde_json::to_value(&cached).map_err(|e| e.to_string())
}

/// Gets a specific cached tree by owner address and tree ID.
#[tauri::command]
pub fn cached_tree_get(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let owner_address = data
        .get("ownerAddress")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'ownerAddress' field")?;

    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let result = db
        .get_cached_tree(owner_address, tree_id)
        .map_err(|e| e.to_string())?;
    match result {
        Some(ct) => serde_json::to_value(&ct).map_err(|e| e.to_string()),
        None => Ok(Value::Null),
    }
}
