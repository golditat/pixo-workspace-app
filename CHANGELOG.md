# Changelog

Формат — [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версии — [SemVer](https://semver.org/lang/ru/).

## [Unreleased]

### Added

- P-02: токены ДС PixoPro (`styles/tokens/tokens.css` — копия `tokens.json`), стили текста ДС
  (`typography.css`) и токены каркаса Workspace по макетам (`workspace.css`); шрифт Manrope своими
  файлами.
- P-02: Px-компоненты — `PxButton`, `PxIconButton`, `PxInput`, `PxSegmented`, `PxChip`, `PxBadge`,
  `PxAvatar`, `PxCard`, `PxBanner`, `PxModal`, `PxEmptyState`, `PxKbd`, `PxSpinner`; иконки
  `lucide-vue-next`.
- P-02: каркас окна — левая полоса разделов (`AppRail`), шапка с путём, поиском (Ctrl K) и кнопкой
  синхронизации (`AppHeader`), `AppShell`.
- P-02: витрина компонентов `showcase.html` (только dev), e2e на Playwright и проверка «нет hex вне
  токенов».
- P-01: монорепозиторий на pnpm workspaces — пакеты `@pixo/core`, `@pixo/search`, `@pixo/mcp`,
  `@pixo/policy` и приложение `@pixo/desktop` (Tauri 2 + Vue 3 + Vite).
- P-01: ESLint 9, stylelint 16 (без hex и `px` вне файлов токенов), Prettier, Vitest 4 с порогом
  покрытия 80 % для `packages/*`.
- P-01: CI в GitHub Actions — lint, typecheck, тесты и `tauri build` на macOS, Windows и Ubuntu 22.04.
- P-01: версия формата данных `FORMAT_VERSION = 1` в `@pixo/core`.
