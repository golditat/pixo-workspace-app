#!/usr/bin/env bash
# Релиз для macOS со своего Mac (раннеры macOS в CI недоступны): универсальная сборка
# (Apple Silicon + Intel), подпись обновления ключом из ~/.tauri и публикация в GitLab.
# Запуск из корня репозитория: GITLAB_RELEASES_TOKEN=… pnpm release:mac
set -euo pipefail
cd "$(dirname "$0")/.."

KEY="$HOME/.tauri/pixo-workspace.key"
[[ -f "$KEY" ]] || { echo "Нет ключа подписи обновлений: $KEY"; exit 2; }
[[ -n "${GITLAB_RELEASES_TOKEN:-}" ]] || { echo "Нужен GITLAB_RELEASES_TOKEN"; exit 2; }
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")

export PATH="$HOME/.cargo/bin:$PATH"
rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat "$KEY.password")" \
    pnpm tauri build --target universal-apple-darwin --config src-tauri/tauri.release.conf.json

node release/publish.ts --dir src-tauri/target/universal-apple-darwin/release/bundle --version "$VERSION"
