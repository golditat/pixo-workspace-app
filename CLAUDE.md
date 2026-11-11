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

## Окружение (04.11.2026)

Node 26, git, `gh` (авторизован), Rust stable через rustup (`~/.cargo/bin`, поставлен 04.11 для P-06 —
в PATH шелла его может не быть: `export PATH="$HOME/.cargo/bin:$PATH"`). pnpm — через `npx pnpm@10.34.9`.

## Где остановились (04.11.2026)

Код — https://github.com/golditat/pixo-workspace-app (приватный). `gh` стоит и авторизован.

- **P-01** — PR #1 (`feat/P-01-monorepo`), CI зелёный на 3 ОС, ждёт мёрджа.
- **P-02** — PR #2 (`feat/P-02-design-system`, база — P-01), CI зелёный, ждёт мёрджа.
- **P-03** — PR #3 (`feat/P-03-schemas`, база — P-02). Всё зелёное, кроме Tauri build на macOS: задача
  дважды отменялась через 15 минут без единого шага — раннер не выдаётся (вероятно, минуты Actions).
- **P-04** — PR #4 (`feat/P-04-parsers`, база — P-03).
- **P-05** — PR #5 (`feat/P-05-workspace-demo`, база — P-04).
- **P-06** — PR #6 (`feat/P-06-git-layer`, база — P-05).
- **P-07** — PR (`feat/P-07-sync`, база — P-06). Стек: после мёрджей — rebase на main.
- Tauri build на macOS иногда отменяется через 15 минут без шагов — сбой раннеров GitHub (не минуты:
  в #5 прошёл). Лечится `gh run rerun <id> --failed`.
- После `pnpm add` пакета, который vite берёт как необязательный peer (`yaml`, `tsx`), node_modules
  остаются со старыми ссылками и падает typecheck desktop — помогает `pnpm install --force`. Сам `tsx`
  ни при чём: он в корне и запускает `fixtures/generate-large.ts`.

Решения P-01:

- stylelint: классы в БЭМ; hex и `px` можно только в `**/styles/tokens/**`.
- `overrides` в `pnpm-workspace.yaml` держат конфиги stylelint для Vue на версиях под stylelint 16.
- Иконка `src-tauri/icons/source.svg` — заглушка.

Решения P-02 (согласованы с пользователем):

- Дизайн-система — артефакт «PixoPro — дизайн-система» (claude.ai/artifact/HtNc1eRkzsXLjAW4PG3RhG):
  правила в `project/README.md`, `02-layout.md`, `04-vue.md` (чек-лист ревью экрана). Макеты —
  «Pixo Workspace — макеты» (claude.ai/artifact/VJyMgfKJUrQS6FGsMosCsF), экраны `project/*.dc.html`.
- `styles/tokens/tokens.css` — копия токенов ДС один в один (как в pixo_front), руками не править,
  исключён из prettier и stylelint. Размеры из макетов, которых нет в ДС, — в `tokens/workspace.css`.
- Стили текста — токены `--text-*` для `font` + `--tracking-*`; px в компонентах нет совсем.
- Компоненты — только нужные Workspace (без StageBadge/StatTile/MatchScore/ChatBubble).
- Витрина — `apps/desktop/showcase.html`, только dev; e2e — по ней (фикстур `workspace-demo` ещё нет, P-05).
- Каркас: полоса 72px + шапка 64px без логики; дерево файлов — P-10. Карта статус → тон бейджа — в core
  с задачами про статусы.

Решения P-03 (согласованы с пользователем):

- Схемы проверяют файл сам по себе + правила `workspace.yml` (тип, статус, префикс, критерии `score`).
  Межфайловое — спринт существует, циклы `parent`/`blocked_by`, `transitions`, assignee из `access.yml` —
  в policy-check.
- `epic` — номер задачи или `EPIC-\d+`. `artifact-meta.prompt` — массив строк.
- Frontmatter (задача, документ, комментарий, спринт, artifact-meta) пропускает неизвестные поля;
  YAML-конфиги строгие, опечатка = ошибка. `version` = `FORMAT_VERSION`.
- Даты в схемах — строки ISO (парсер P-04 не должен превращать их в Date). Необязательные поля без `null`.
- JSON Schema — снапшоты Vitest (`toMatchFileSnapshot`).
  Межпольные проверки (повторы, start ≤ end) есть только в Zod.

Решения P-04 (согласованы с пользователем):

- Данные не менялись — файл пишется исходным текстом байт-в-байт, даже если порядок полей не канонический.
  Канон наводится при первой правке frontmatter.
- Канонический frontmatter — как пример ТЗ: верхний уровень блоком, объекты верхнего уровня блоком,
  глубже и списки скаляров — в строку (`blocked_by: [TASK-0139]`, `confidence: { value: 0.8, source: ai }`).
  Комментарии `#` во frontmatter при правке теряются.
- YAML-конфиги — точечные правки по позициям узлов `yaml`; при смене структуры ключ верхнего уровня
  переписывается целиком. Страховка: результат не совпал с данными — файл пишется канонически.
- Фикстуры round-trip — свои в core (`.gitattributes`: `-text`, исключены из prettier); в P-05 тот же
  round-trip прогнать по `fixtures/workspace-demo`.

Решения P-05 (согласованы с пользователем):

- `workspace-demo` — по макетам «Pixo Workspace — макеты» (все 8 экранов); счётчики вроде «184 задачи»
  не воспроизводятся. Папки латиницей как в ТЗ (`docs/payouts`, `docs/adr`); русские подписи папок в
  дереве — открытый вопрос к P-10 (вероятно, отдельная задача на формат). В дереве у документа — `title`
  («СБП — спецификация»), на странице — `#` из тела («Выплаты исполнителям через СБП»).
- Раздела finance в демо нет, только `finance/**` в `.aiignore`. `git_host: gitlab`.
- Участники как на экране доступа: margarita-p (admin), ivan-petrov (lead), maria-smirnova и alexey-k
  (developer); Ольга ждёт PR, у dmitry-ops нет роли — их в access.yml нет. Агент сводок выключен.
- Имя файла комментария агента: `<время>-agent-<имя>.md` (двоеточие недопустимо в именах на Windows),
  в frontmatter — `author: agent:<имя>`.
- Демо — обычная папка; git-репозиторий собирает `createDemoRepo()` во временном каталоге.
  Результат генератора не коммитится (`fixtures/.generated/`).

Решения P-06 (пользователь просил не спрашивать, взяты рекомендованные варианты):

- git — `git2` с вшитыми libgit2 и OpenSSL: у участника не нужен установленный git.
- Вход — device flow для GitLab (основной, можно свой адрес) и GitHub. client_id — из переменных
  `PIXO_GITLAB_CLIENT_ID` / `PIXO_GITHUB_CLIENT_ID` при сборке; OAuth-приложение пользователь ещё не
  регистрировал. Учётная запись в keychain — хост (`gitlab.com`), сервис `pro.pixo.workspace`.
- Токен — тип `Secret` (Debug/Display = `***`), в git только через callback учётных данных.
- Rebase при конфликте отменяется и возвращает список файлов; слияние — P-08. Правки соседних строк
  frontmatter git считает конфликтом — поэтому критерий M1 «разные поля без диалога» закрывает P-08.
- Rebase запускать от ссылки `refs/heads/main`, а не от хэша — иначе ветка не передвигается.
- Clone — через init + `core.autocrlf=false` + fetch + checkout: на Windows системный git ставит
  `autocrlf=true`, libgit2 его читает и портит LF (тест `tests/crlf.rs`).

Решения P-07 (пользователь просил не спрашивать):

- Один коммит на файл: сообщение — из диффа HEAD ↔ рабочая копия (`describeChange`), так переживает
  перезапуск. Группы файлов в одном коммите (переименование со ссылками) — добавит P-12.
- Хуки цикла: `afterRebase` — нумерация черновиков (P-09), `beforePush` — policy-check (P-20) и уход
  на утверждение; конфликт — стоп и список файлов (P-08).
- «Нет сети» в Rust: классы Net/Http/Ssl/Ssh, а в clone/fetch/push ещё и Os (connection refused).
- Статус пока в шапке слева от кнопки; на макете он внизу колонки дерева — перенести в P-10.
- Пространство (путь, хостинг, автор) — из `localStorage['pixo.workspace']`, пока нет первого запуска
  (M1, п. 1). Вне Tauri — `DemoGit` (две правки, `?sync=offline|conflict`), на нём e2e.
- В тестах desktop свой `localStorage` (`tests/setup.ts`): Node 25+ перекрывает хранилище happy-dom.
