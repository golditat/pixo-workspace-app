# CLAUDE.md

Код **Pixo Workspace** — рабочего пространства команды: документы, задачи, спринты и агенты
поверх git. Своего сервера нет: данные — Markdown/YAML в репозитории данных `pixo-workspace`,
права — у git-хостинга и `policy-check`, автоматизация — в CI.

**ТЗ (источник правды):** https://claude.ai/artifact/4CzKGA1ztZAfXL4ekR4SCG — документ Claude Docs,
читать коннектором Claude Docs (`read` проекта `19f7eb42-5b92-4784-a389-ab1773f11aa9`). Задачи берутся
из раздела «План задач» по порядку (P-01 … P-39).

## Правила из ТЗ

- Одна задача плана = одна ветка `feat/<ID>-<короткое-имя>` и один PR. Задачи не смешивать.
- Перед задачей прочитать разделы ТЗ, на которые она ссылается. ТЗ противоречит себе или молчит —
  остановиться и спросить, не додумывать.
- Форматы файлов из «Формат данных» — контракт; менять только отдельной задачей с миграцией и JSON Schema.
- Логика (парсеры, приоритет, права) — в `packages/core`, без Vue и Tauri. Интерфейс только вызывает её.
- Интерфейс — по дизайн-системе PixoPro: только токены, Manrope, lucide-vue-next.
- Никаких секретов в коде и фикстурах; тестовые данные выдуманные.
- Definition of done: критерии задачи; юнит-тесты в `packages/*` с покрытием нового кода ≥ 80 %;
  e2e на Playwright по `fixtures/workspace-demo` для интерфейса; `pnpm lint`, `pnpm typecheck`,
  `pnpm test` зелёные, stylelint без hex и «сырых» px; обновлён `CHANGELOG.md`.

Хостинг (решено 30.10.2026): код приложения (этот репозиторий) — на GitHub, CI — GitHub Actions.
Репозиторий данных (документы) — GitLab: https://gitlab.com/pixo_pro/knowledge. Поэтому задачи про
policy-check, agent-run и шаблон данных (P-20, P-21 и далее) должны работать в GitLab CI; перед ними
уточнить у пользователя, нужен ли и вариант для GitHub.

Остальные открытые вопросы ТЗ пока не закрыты, берём дефолт: `.aiignore` = `finance/**`,
`**/secrets/**`, `**/*.key`, Telegram, закрытых разделов в MVP нет, люди пушат в main напрямую.

## Стек и решения

pnpm workspaces · Vue 3.5 · TypeScript 5.9 (strict) · Vite 7 · Pinia 3 · Tauri 2 · Vitest 4 ·
ESLint 9 (flat, typescript-eslint) · stylelint 16 · Zod 4 · Prettier (как в pixo_front: 4 пробела,
одинарные кавычки, ширина 100, один атрибут на строку).
Версии взяты по стеку pixo_front, а не последние: TS 7, ESLint 10, Vitest 5 и Pinia 4 свежие, на них не
переходили.

Пакеты: `@pixo/core`, `@pixo/search`, `@pixo/mcp`, `@pixo/policy`, приложение `@pixo/desktop`
(`apps/desktop`, Rust-часть в `src-tauri`).

## Окружение (29.10.2026)

На машине есть Node 26 и git. **Нет pnpm, Rust (cargo/rustc) и gh.** pnpm можно запускать через
`npx pnpm@10.34.9` или поставить глобально; Rust (rustup) нужен для `tauri dev/build` — ставить с
согласия пользователя.

## Где остановились (30.10.2026)

Задача **P-01** на ветке `feat/P-01-monorepo`, коммитов ещё нет. Код готов: конфиги ESLint/stylelint/Vitest,
заготовки пакетов, `apps/desktop` (Vite + Vue + `src-tauri`, иконки), CI, README, CHANGELOG.
Локально зелёные `pnpm lint`, `pnpm typecheck`, `pnpm test`, `vite build`.

Не проверено: `tauri build` (нет Rust) и сам CI (нет удалённого репозитория). Критерий P-01 —
«CI зелёный на 3 ОС» — закрывается только после push на GitHub.

Решения P-01:

- stylelint: разрешены классы в БЭМ (`block__element--modifier`); hex и `px` можно только в файлах токенов
  (`**/styles/tokens/**`, `**/tokens.{css,scss}`).
- `overrides` в `pnpm-workspace.yaml` держат конфиги stylelint для Vue на версиях под stylelint 16.
- `apps/desktop/src/styles/tokens.css` — временные токены; настоящие токены PixoPro и Manrope будут в P-02.
- Иконка `src-tauri/icons/source.svg` — заглушка; мобильные иконки удалены.
