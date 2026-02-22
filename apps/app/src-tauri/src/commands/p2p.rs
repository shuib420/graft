use serde_json::{json, Value};

/// Stub: Connect to the P2P network.
/// Phase 1 no-op. Phase 2 will implement WebTorrent/DHT connection.
#[tauri::command]
pub fn p2p_connect(_data: Value) -> Result<Value, String> {
    Ok(json!(null))
}

/// Stub: Returns the current P2P seeding status.
/// Phase 1 returns disconnected with no active seeds.
#[tauri::command]
pub fn p2p_seed_status(_data: Value) -> Result<Value, String> {
    Ok(json!({
        "connected": false,
        "seeds": [],
    }))
}

/// Stub: Publish a single tree immediately.
/// Phase 1 returns an error since P2P is not yet implemented.
#[tauri::command]
pub fn p2p_publish_now(_data: Value) -> Result<Value, String> {
    Err("P2P publishing not yet available".to_string())
}

/// Stub: Publish a tree to DHT.
#[tauri::command]
pub fn p2p_publish_tree(_data: Value) -> Result<Value, String> {
    Err("P2P publishing not yet available".to_string())
}

/// Stub: Publish the user's forest to DHT.
#[tauri::command]
pub fn p2p_publish_forest(_data: Value) -> Result<Value, String> {
    Err("P2P publishing not yet available".to_string())
}

/// Stub: Resolve a tree from DHT.
#[tauri::command]
pub fn p2p_resolve_tree(_data: Value) -> Result<Value, String> {
    Err("P2P resolution not yet available".to_string())
}

/// Stub: Resolve a forest from DHT.
#[tauri::command]
pub fn p2p_resolve_forest(_data: Value) -> Result<Value, String> {
    Err("P2P resolution not yet available".to_string())
}

/// Stub: Republish all published trees.
#[tauri::command]
pub fn p2p_republish_all(_data: Value) -> Result<Value, String> {
    Ok(json!(null))
}

/// Stub: Stop seeding.
#[tauri::command]
pub fn p2p_stop_seeding(_data: Value) -> Result<Value, String> {
    Ok(json!(null))
}
