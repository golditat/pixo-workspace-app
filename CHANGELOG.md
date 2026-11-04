# Changelog

Формат — [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версии — [SemVer](https://semver.org/lang/ru/).

## [Unreleased]

### Added

- P-10: дерево файлов в `@pixo/core` (`src/tree`): `docs`, `tasks` и `sprints` со счётчиком, `templates`,
  разделы; подписи — `title` документа, «номер · название» задачи, подпись папки из её `index.md`;
  служебное скрыто, кроме «Показать всё». Операции: создать (пустой или из шаблона, папку),
  переименовать, перенести, удалить с подсчётом битых ссылок. Модуль ссылок `src/links`.
- P-10: левая колонка по макету — имя пространства и ветка, «+», дерево с клавиатурой (стрелки, Enter,
  F2, Delete) и перетаскиванием, «Показать всё», статус синхронизации внизу; хлебные крошки в шапке.
- P-10: Rust — снимок пространства одним вызовом, перенос и удаление файла или папки.
- P-10: подписи папок в workspace-demo (`index.md`); дерево на 10 000 файлов — быстрее 2 с.
- P-09: номера задач и офлайн-черновики в `@pixo/core` (`src/tasks`): ULID, `createDraftTask`
  (`tasks/_drafts/<ulid>.md`, `id: null`), следующий свободный номер с учётом `task_prefix`,
  `planDraftNumbering` — номера по времени создания, переименование, ссылки `[[draft:…]]` → `[[ID]]`.
- P-09: цикл синхронизации даёт номера черновикам после rebase, одним коммитом на черновик
  (`task(TASK-0164): create`); push отклонён, нет сети или отказ политики — нумерация откатывается,
  на повторе выдаётся следующий свободный номер и уведомление «номер оказался занят».
- P-09: задачи с одним номером, добавленные с двух сторон, никогда не сливаются в одну.
- P-09: Rust — вершина ветки, откат, список файлов, запись в рабочую копию; уведомления в интерфейсе.
- P-08: попольное слияние в `@pixo/core` (`src/merge`): frontmatter и YAML-конфиги — по полям
  (объекты по ключам, списки как множества, `updated` — более позднее), тело Markdown — трёхстороннее
  по абзацам (diff3); `mergeFile` и решения человека «ваше / их / оба».
- P-08: цикл синхронизации сливает файлы при конфликте rebase и повторяет rebase с готовым текстом;
  без решения — стоп, push не делается, работа не теряется. Решения копятся в `SyncController.resolve`.
- P-08: Rust — `read_at` (база / наша / их версия) и rebase с готовым содержимым файлов.
- P-08: диалог конфликта — поля «ваше / их», фрагменты текста, файл целиком; «Отложить» и «Решить».
- P-07: синхронизация в `@pixo/core` (`src/sync`): сообщения коммитов по операциям
  (`task(TASK-0142): status todo → in-progress`, `docs: edit payouts/sbp-spec`, `comment(TASK-0142)`,
  трейлер `Workspace-Client: desktop/<версия>`), один коммит на файл; цикл commit → fetch → rebase →
  push с тремя попытками при non-fast-forward; `SyncController` — коммит через 60 с бездействия,
  автосинхронизация раз в 2 минуты, `debounce` для автосохранения 500 мс; текст статуса.
- P-07: Rust — список изменений, чтение файла из HEAD и рабочей копии, коммит выбранных путей,
  ошибка «нет сети», ошибки команд как `{ kind, message }`.
- P-07: шапка — статус «Синхронизировано N минут назад» / «Нет сети — работаем локально», счётчик
  неотправленных изменений, кнопка занята во время синхронизации; демо-git для веб-сборки и e2e.
- P-07: проверка цикла на настоящем git — два клиента из `workspace-demo` (`CliGit` в `@pixo/fixtures`).
- P-06: git-слой на Rust (`src-tauri/src/git.rs`, libgit2 вшит): clone, fetch, commit всех изменений,
  rebase на `origin/main` (fast-forward, перенос коммитов, конфликт — отмена без потери работы), push с
  распознаванием non-fast-forward и отказа защиты ветки.
- P-06: вход через OAuth device flow (RFC 8628) на GitLab (в т. ч. свой адрес) и GitHub; токен сразу
  уходит в keychain ОС (`keyring`) и не возвращается в интерфейс, не пишется в `.git/config` и логи.
- P-06: клон не меняет переводы строк, даже при `core.autocrlf=true` в системном git (Windows).
- P-06: команды Tauri `auth_*` и `repo_*`; интеграционные тесты на bare-репозиториях с двумя клиентами и
  на фейковом сервере хостинга; `cargo fmt`, `clippy` и `cargo test` в CI на трёх ОС.
- P-05: `fixtures/workspace-demo` — демо-репозиторий данных по макетам (доска и бэклог спринта
  2026-S22, «СБП — спецификация», калькулятор выплаты, 4 агента, участники и роли).
- P-05: пакет `@pixo/fixtures` — `checkWorkspace` (схемы, round-trip, ссылки между файлами, циклы
  блокеров), `createDemoRepo` (рабочая копия + bare-origin), `generateLargeWorkspace` и
  `pnpm fixtures:large` — 10 000 файлов за ~1 с, одно зерно — одинаковые файлы.
- P-04: парсеры и сериализаторы в `@pixo/core` (`src/format`): Markdown с frontmatter, YAML-конфиги,
  артефакты; `parseDataFile` / `serializeDataFile` по пути файла.
- P-04: файл без изменений пишется байт-в-байт (BOM, CRLF, порядок полей, кавычки); правка тела не
  трогает frontmatter; изменённый frontmatter пишется канонически — поля по таблице ТЗ, неизвестные в
  конце, стиль как в примере ТЗ.
- P-04: конфиги правятся точечно — комментарии и выравнивание остаются; новые ключи — по порядку схемы.
- P-04: артефакт — меняется только содержимое `artifact-meta` и `artifact-state`; `docTitle` —
  заголовок документа из `title`, первого `# ` или имени файла.
- P-04: фикстуры round-trip в `packages/core/tests/fixtures/round-trip`.
- P-03: Zod-схемы всех файлов репозитория данных в `@pixo/core` (`src/schema`) — `workspace.yml`,
  `access.yml`, `agents/*.yml`, frontmatter задачи, комментария, спринта, документа и
  `artifact-meta`; `createTaskSchema(workspace)` проверяет задачу по типам, статусам, префиксу и
  критериям оценки пространства.
- P-03: `detectFileKind` и `checkFileData` — тип файла по пути и проверка содержимого вместе с именем
  файла; `checkArtifactHtml` — размер ≤ 512 КБ, метаданные и запрет внешних скриптов, стилей и адресов.
- P-03: JSON Schema (draft 2020-12) в `packages/core/schema/*.schema.json`, обновляется
  `pnpm schema:export`, устаревшие файлы роняют тесты.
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
