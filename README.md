# Pixo Workspace

Рабочее пространство команды: документы, задачи, спринты и агенты поверх git. Своего сервера нет:
данные — Markdown и YAML в репозитории данных `pixo-workspace`, права — у git-хостинга и `policy-check`,
автоматизация — в CI.

## Структура

| Путь              | Что внутри                                               |
| ----------------- | -------------------------------------------------------- |
| `apps/desktop`    | Приложение: Tauri 2 + Vue 3 + Vite + Pinia               |
| `packages/core`   | Схемы, парсеры, ссылки, приоритет, права — без Vue/Tauri |
| `packages/search` | Индексация и поиск                                       |
| `packages/mcp`    | workspace-mcp — MCP-сервер для агентов                   |
| `packages/policy` | policy-check — CLI и библиотека                          |

## Что нужно

- Node.js 22+ и pnpm 10 (`corepack enable` или `npx pnpm@10.34.9`).
- Rust stable — для `pnpm dev` и `pnpm build` (сборка Tauri).
  Зависимости ОС: [prerequisites Tauri](https://v2.tauri.app/start/prerequisites/).

## Команды

```sh
pnpm install
pnpm dev:web        # только интерфейс в браузере, http://localhost:1420
pnpm dev            # приложение Tauri
pnpm lint           # ESLint + stylelint
pnpm typecheck
pnpm test           # Vitest; pnpm test:coverage — с покрытием
pnpm build          # сборка приложения
```
