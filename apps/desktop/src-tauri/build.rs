use std::path::Path;
use std::process::Command;

/// Собранный workspace-mcp (ресурс приложения, P-33). `tauri dev` и `tauri build` пересобирают его
/// сами; здесь — на случай `cargo test` и `cargo clippy` без сборки: tauri-build требует файл.
fn ensure_workspace_mcp() {
    let bundle = Path::new("../../../packages/mcp/dist/workspace-mcp.mjs");
    println!("cargo:rerun-if-changed={}", bundle.display());
    if bundle.exists() {
        return;
    }
    let status = Command::new("node")
        .arg("../../../packages/mcp/scripts/bundle.ts")
        .status();
    if !matches!(status, Ok(s) if s.success()) || !bundle.exists() {
        panic!("Нет packages/mcp/dist/workspace-mcp.mjs: выполните `pnpm --filter @pixo/mcp bundle`");
    }
}

fn main() {
    ensure_workspace_mcp();
    tauri_build::build()
}
