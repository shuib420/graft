use serde_json::{json, Value};
use tauri::State;

use crate::AppState;

/// Lists all trees owned by the current user. Returns an array of TreeMeta objects.
#[tauri::command]
pub fn tree_list(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let trees = db.list_trees().map_err(|e| e.to_string())?;
    serde_json::to_value(&trees).map_err(|e| e.to_string())
}

/// Gets a single tree by ID, including all its nodes and metadata.
/// Returns null if the tree doesn't exist.
#[tauri::command]
pub fn tree_get(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let tree = db.get_tree(tree_id).map_err(|e| e.to_string())?;
    match tree {
        Some(t) => serde_json::to_value(&t).map_err(|e| e.to_string()),
        None => Ok(Value::Null),
    }
}

/// Creates a new tree with the given name, icon, and visibility.
/// Returns the full Tree object (with a root branch node already created).
#[tauri::command]
pub fn tree_create(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let name = data
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'name' field")?;

    let icon = data
        .get("icon")
        .and_then(|v| v.as_str())
        .unwrap_or("\u{1F4C1}");

    let visibility = data
        .get("visibility")
        .and_then(|v| v.as_str())
        .unwrap_or("private");

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let tree = db
        .create_tree(name, icon, visibility)
        .map_err(|e| e.to_string())?;
    serde_json::to_value(&tree).map_err(|e| e.to_string())
}

/// Renames a tree. Only updates the tree's name field.
#[tauri::command]
pub fn tree_rename(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let name = data
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'name' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.rename_tree(tree_id, name).map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Deletes a tree and all its nodes, blobs, and search index entries.
#[tauri::command]
pub fn tree_delete(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_tree(tree_id).map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Sets tree visibility (public, private, etc).
#[tauri::command]
pub fn tree_set_visibility(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let visibility = data
        .get("visibility")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'visibility' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.set_tree_visibility(tree_id, visibility)
        .map_err(|e| e.to_string())?;
    Ok(json!(null))
}
