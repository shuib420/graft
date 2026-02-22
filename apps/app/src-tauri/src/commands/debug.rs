use serde_json::{json, Value};
use tauri::State;

use crate::AppState;

/// Retrieves debug logs and message traces from the database.
#[tauri::command]
pub fn debug_get_logs(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let logs = db.get_debug_logs().map_err(|e| e.to_string())?;
    Ok(json!({
        "logs": logs,
        "messages": [],
    }))
}

/// Clears all debug logs and message traces from the database.
#[tauri::command]
pub fn debug_clear_logs(_data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    db.clear_debug_logs().map_err(|e| e.to_string())?;
    Ok(json!(null))
}

/// Stub for extension-specific offscreen log collection.
/// Returns empty since Tauri app has no offscreen document.
#[tauri::command]
pub fn debug_collect_offscreen_logs(_data: Value) -> Result<Value, String> {
    Ok(json!({
        "logs": [],
        "messages": [],
    }))
}
