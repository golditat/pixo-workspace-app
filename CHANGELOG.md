# Changelog

Формат — [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версии — [SemVer](https://semver.org/lang/ru/).

## [Unreleased]

### Added

- P-01: монорепозиторий на pnpm workspaces — пакеты `@pixo/core`, `@pixo/search`, `@pixo/mcp`,
  `@pixo/policy` и приложение `@pixo/desktop` (Tauri 2 + Vue 3 + Vite).
- P-01: ESLint 9, stylelint 16 (без hex и `px` вне файлов токенов), Prettier, Vitest 4 с порогом
  покрытия 80 % для `packages/*`.
- P-01: CI в GitHub Actions — lint, typecheck, тесты и `tauri build` на macOS, Windows и Ubuntu 22.04.
- P-01: версия формата данных `FORMAT_VERSION = 1` в `@pixo/core`.
