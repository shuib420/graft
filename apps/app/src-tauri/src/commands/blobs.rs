use serde_json::{json, Value};
use tauri::State;

use crate::AppState;

/// Retrieves a blob by its SHA-256 content hash.
/// Returns the blob data as base64 with its MIME type, or null if not found.
#[tauri::command]
pub fn blob_get(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let hash = data
        .get("hash")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'hash' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let blob = db.get_blob(hash).map_err(|e| e.to_string())?;
    match blob {
        Some(b) => Ok(json!({
            "base64": b.base64,
            "mimeType": b.mime_type,
        })),
        None => Ok(Value::Null),
    }
}

/// Stores small content (HTML, text) in the SQLite blobs table.
/// Returns { sha256 }.
#[tauri::command]
pub fn blob_put(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let base64 = data
        .get("base64")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'base64' field")?;
    let mime_type = data
        .get("mimeType")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'mimeType' field")?;

    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let sha256 = db.put_blob(base64, mime_type).map_err(|e| e.to_string())?;

    Ok(json!({ "sha256": sha256 }))
}

/// Stores a binary file on disk (for images, videos, PDFs, etc.).
/// Returns { path, sha256, size }.
#[tauri::command]
pub fn file_store(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let base64 = data
        .get("base64")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'base64' field")?;
    let mime_type = data
        .get("mimeType")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'mimeType' field")?;
    let extension = data
        .get("extension")
        .and_then(|v| v.as_str())
        .unwrap_or("bin");

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let result = db.store_file(base64, mime_type, extension).map_err(|e| e.to_string())?;

    Ok(json!({
        "path": result.path,
        "sha256": result.sha256,
        "size": result.size,
    }))
}

/// Reads a file from disk. Accepts relative path (under data_dir) or absolute path.
/// Returns { base64, mimeType }.
#[tauri::command]
pub fn file_read(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let path = data
        .get("path")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'path' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let blob = db.read_file(path).map_err(|e| e.to_string())?;

    Ok(json!({
        "base64": blob.base64,
        "mimeType": blob.mime_type,
    }))
}

/// Import a file from an absolute path on device.
/// Streams the file to compute SHA-256 without loading it all into memory.
/// Registers the hash + metadata in blobs table (data = NULL, file stays in place).
/// Returns { sha256, size }.
#[tauri::command]
pub fn file_import(data: Value, state: State<'_, AppState>) -> Result<Value, String> {
    let source_path = data
        .get("sourcePath")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'sourcePath' field")?;
    let mime_type = data
        .get("mimeType")
        .and_then(|v| v.as_str())
        .ok_or("Missing 'mimeType' field")?;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let result = db.import_file(source_path, mime_type).map_err(|e| e.to_string())?;

    Ok(json!({
        "sha256": result.sha256,
        "size": result.size,
    }))
}
