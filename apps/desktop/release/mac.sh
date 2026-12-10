#!/usr/bin/env bash
# Релиз для macOS со своего Mac (раннеры macOS в CI недоступны): универсальная сборка
# (Apple Silicon + Intel), подпись обновления ключом из ~/.tauri и загрузка в GitHub Releases
# этого репозитория. Запуск из корня репозитория: pnpm release:mac (нужен залогиненный gh).
set -euo pipefail
cd "$(dirname "$0")/.."

KEY="$HOME/.tauri/pixo-workspace.key"
[[ -f "$KEY" ]] || { echo "Нет ключа подписи обновлений: $KEY"; exit 2; }
gh auth status >/dev/null 2>&1 || { echo "Нужен gh: gh auth login"; exit 2; }
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
TAG="v$VERSION"

export PATH="$HOME/.cargo/bin:$PATH"
rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat "$KEY.password")" \
    pnpm tauri build --target universal-apple-darwin --config src-tauri/tauri.release.conf.json

BUNDLE=src-tauri/target/universal-apple-darwin/release/bundle
# Обновление может быть собрано раньше, а релиз ещё не существовать (macOS собирают вручную) —
# создаём; если уже есть (создан CI для Windows/Linux) — просто добавляем файлы.
gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --title "$TAG" --generate-notes
find "$BUNDLE" -type f -print -exec gh release upload "$TAG" {} --clobber \;
echo "Готово: https://github.com/$(gh repo view --json nameWithOwner -q .nameWithOwner)/releases/tag/$TAG"
