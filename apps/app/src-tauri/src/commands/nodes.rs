use serde_json::{json, Value};
use tauri::State;

use crate::AppState;

/// Gets a single node by tree ID and node ID. Returns null if not found.
#[tauri::command]
pub fn node_get(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let node_id = data
        .get("nodeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'nodeId' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let node = db.get_node(tree_id, node_id).map_err(|e| e.to_string())?;
    match node {
        Some(n) => serde_json::to_value(&n).map_err(|e| e.to_string()),
        None => Ok(Value::Null),
    }
}

/// Gets all nodes belonging to a tree. Returns a flat array; the tree structure
/// is encoded via each node's parentId and children fields.
#[tauri::command]
pub fn nodes_by_tree(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let nodes = db.get_nodes_by_tree(tree_id).map_err(|e| e.to_string())?;
    serde_json::to_value(&nodes).map_err(|e| e.to_string())
}

/// Creates a new branch (folder) node within a tree.
/// The branch is inserted as the last child of the specified parent.
#[tauri::command]
pub fn node_create_branch(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let parent_id = data
        .get("parentId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'parentId' field")?;

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'title' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let node = db
        .create_branch(tree_id, parent_id, title)
        .map_err(|e| e.to_string())?;
    serde_json::to_value(&node).map_err(|e| e.to_string())
}

/// Moves a node to a new parent at a specific index position.
#[tauri::command]
pub fn node_move(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let node_id = data
        .get("nodeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'nodeId' field")?;

    let new_parent_id = data
        .get("newParentId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'newParentId' field")?;

    let index = data
        .get("index")
        .and_then(|v| v.as_u64())
        .ok_or("Missing or invalid 'index' field")? as usize;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.move_node(tree_id, node_id, new_parent_id, index)
        .map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Renames a node (updates its title).
#[tauri::command]
pub fn node_rename(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let node_id = data
        .get("nodeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'nodeId' field")?;

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'title' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.rename_node(tree_id, node_id, title)
        .map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Deletes a node and all its descendants from the tree.
#[tauri::command]
pub fn node_delete(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let node_id = data
        .get("nodeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'nodeId' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_node(tree_id, node_id)
        .map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Updates a node's note field.
#[tauri::command]
pub fn node_update_note(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let node_id = data
        .get("nodeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'nodeId' field")?;

    let note = data
        .get("note")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'note' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.update_node_note(tree_id, node_id, note)
        .map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Saves a snip (captured content) as a new node in the tree.
#[tauri::command]
pub fn save_snip(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let tree_id = data
        .get("treeId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'treeId' field")?;

    let parent_id = data
        .get("parentId")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'parentId' field")?;

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'title' field")?;

    let snip_data = data
        .get("snipData")
        .ok_or("Missing 'snipData' field")?
        .clone();

    let note = data.get("note").and_then(|v| v.as_str());
    let search_text = data.get("searchText").and_then(|v| v.as_str());

    let params = crate::storage::SaveSnipParams {
        tree_id: tree_id.to_string(),
        parent_id: parent_id.to_string(),
        title: title.to_string(),
        snip_data,
        note: note.map(|s| s.to_string()),
        search_text: search_text.map(|s| s.to_string()),
    };

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let node = db.save_snip(params).map_err(|e| e.to_string())?;
    serde_json::to_value(&node).map_err(|e| e.to_string())
}
