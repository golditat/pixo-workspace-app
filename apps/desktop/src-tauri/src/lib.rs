//! Pixo Workspace: Rust-часть приложения — git, вход на хостинг, keychain.

pub mod agent;
pub mod auth;
mod commands;
pub mod error;
pub mod git;
pub mod hosting;
pub mod keychain;
pub mod launch;
pub mod secret;

use std::ffi::CString;
use std::sync::Arc;

/// User-Agent для git-операций libgit2 (clone/fetch/push): как у HTTP-API —
/// gitlab.com за Cloudflare пускает узнаваемый клиент и режет дефолтный `libgit2/…`.
fn set_libgit2_user_agent() {
    let ua = CString::new(format!(
        "PixoWorkspace/{} (+https://github.com/golditat/pixo-workspace-app)",
        env!("CARGO_PKG_VERSION")
    ))
    .expect("User-Agent без нулей");
    unsafe {
        libgit2_sys::git_libgit2_opts(libgit2_sys::GIT_OPT_SET_USER_AGENT as i32, ua.as_ptr());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Свой User-Agent и для git-операций: libgit2 по умолчанию шлёт `libgit2/<версия>`,
    // Cloudflare на gitlab.com может отвечать ему челленджем вместо git-протокола.
    set_libgit2_user_agent();
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(commands::AppState::new(Arc::new(keychain::KeyringStore::new())))
        .invoke_handler(tauri::generate_handler![
            commands::auth_start,
            commands::auth_wait,
            commands::auth_status,
            commands::auth_sign_out,
            commands::repo_clone,
            commands::repo_status,
            commands::repo_fetch,
            commands::repo_commit,
            commands::repo_rebase,
            commands::repo_push,
            commands::repo_changes,
            commands::repo_read_head,
            commands::repo_read_work,
            commands::repo_commit_paths,
            commands::repo_read_at,
            commands::repo_head,
            commands::repo_reset_hard,
            commands::repo_list,
            commands::repo_write_work,
            commands::repo_snapshot,
            commands::repo_read_many,
            commands::repo_file_history,
            commands::repo_read_at_commit,
            commands::repo_commits_since,
            commands::repo_propose,
            commands::repo_outgoing,
            commands::hosting_api,
            commands::repo_project,
            commands::auth_oauth_available,
            commands::auth_token,
            commands::auth_user,
            commands::hosting_projects,
            commands::repo_move,
            commands::repo_remove,
            commands::agent_detect,
            commands::agent_run,
            commands::agent_launch,
            commands::save_export,
        ])
        .run(tauri::generate_context!())
        .expect("не удалось запустить приложение Tauri");
}
