mod commands;
mod storage;

use storage::Database;
use std::sync::Mutex;
use tauri::Manager;

pub struct AppState {
    pub db: Mutex<Database>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir().map_err(|e| {
                format!("Failed to resolve app data directory: {}", e)
            })?;

            let db = Database::open(&data_dir).map_err(|e| {
                format!("Failed to open database: {}", e)
            })?;

            app.manage(AppState {
                db: Mutex::new(db),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Identity
            commands::identity::identity_status,
            commands::identity::identity_setup,
            commands::identity::identity_unlock,
            commands::identity::identity_lock,
            // Trees
            commands::trees::tree_list,
            commands::trees::tree_get,
            commands::trees::tree_create,
            commands::trees::tree_rename,
            commands::trees::tree_delete,
            commands::trees::tree_set_visibility,
            // Nodes
            commands::nodes::node_get,
            commands::nodes::nodes_by_tree,
            commands::nodes::node_create_branch,
            commands::nodes::node_move,
            commands::nodes::node_rename,
            commands::nodes::node_delete,
            commands::nodes::node_update_note,
            commands::nodes::save_snip,
            // Blobs
            commands::blobs::blob_get,
            commands::blobs::blob_put,
            commands::blobs::file_store,
            commands::blobs::file_read,
            commands::blobs::file_import,
            // Follows
            commands::follows::follow_list,
            commands::follows::follow_add,
            commands::follows::follow_remove,
            commands::follows::follow_check_updates,
            commands::follows::cached_trees_list,
            commands::follows::cached_tree_get,
            // Search
            commands::search::search,
            // P2P (Phase 1 stubs)
            commands::p2p::p2p_connect,
            commands::p2p::p2p_seed_status,
            commands::p2p::p2p_publish_now,
            commands::p2p::p2p_publish_tree,
            commands::p2p::p2p_publish_forest,
            commands::p2p::p2p_resolve_tree,
            commands::p2p::p2p_resolve_forest,
            commands::p2p::p2p_republish_all,
            commands::p2p::p2p_stop_seeding,
            // Debug
            commands::debug::debug_get_logs,
            commands::debug::debug_clear_logs,
            commands::debug::debug_collect_offscreen_logs,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Graft");
}
