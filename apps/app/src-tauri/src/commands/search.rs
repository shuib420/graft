use serde_json::Value;
use tauri::State;

use crate::AppState;

/// Full-text search across all trees using SQLite FTS5.
/// Returns an array of SearchResult objects ranked by relevance score.
#[tauri::command]
pub fn search(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let query = data
        .get("query")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'query' field")?;

    let limit = data
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(20) as usize;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let results = db.search(query, limit).map_err(|e| e.to_string())?;
    serde_json::to_value(&results).map_err(|e| e.to_string())
}
