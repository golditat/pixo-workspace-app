# Новое пространство Pixo Workspace за 5 минут (GitLab)

Шаблон репозитория данных: настройки, доступ, правила для агентов, `.aiignore`, GitLab CI с
policy-check, CODEOWNERS, шаблоны документов, первый спринт, JSON Schema форматов.

## 1. Токен (1 минута)

GitLab → Preferences → Access tokens: токен с правами `api` и `write_repository`. Нужна роль
Maintainer в проекте (или право создавать проекты в группе — с `--create`).

```sh
export GITLAB_TOKEN=glpat-…
```

## 2. Пространство (меньше минуты)

```sh
pnpm workspace:new gitlab --project pixo_pro/knowledge --name "Pixo" --admin margarita-p
```

- `--create` — создать проект, если его ещё нет (приватный);
- `--admin a,b` — несколько админов; `--prefix PIXO` — префикс задач; `--sprint-days 7`;
- `--url https://gitlab.example` — свой GitLab;
- `--bot-token …` — готовый токен бота, если токены проекта недоступны (см. ниже).

Скрипт ставит шаблон только в **пустой** проект и делает:

| Шаг          | Что                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Файлы        | первый коммит в `main`                                                                                                    |
| Ветка `main` | защищена: push — Developer и выше (люди пушат напрямую), мёрдж — Maintainer, force push запрещён, утверждение code owners |
| MR           | мёрдж только после зелёного пайплайна, ветка удаляется после мёрджа                                                       |
| Метки        | `needs-review` (её ставит policy-check)                                                                                   |
| Бот          | токен проекта `pixo-policy-bot` (api, write_repository) → переменная `PIXO_BOT_TOKEN` (masked, protected)                 |
| Админы       | Maintainer в проекте                                                                                                      |

Итог печатается списком: `✓` — сделано, `·` — уже было, `!` — нужно руками (код выхода 3).

## 3. Что может остаться руками (GitLab Free)

- **Утверждение code owners** — это GitLab Premium. Без него `.gitlab/CODEOWNERS` только подсказывает
  ревьюеров, а изменения настроек в обход MR ловит `policy-check:main` (MR с откатом и упоминанием
  админов).
- **Токены проекта** на gitlab.com — тоже Premium. Тогда создайте пользователя-бота (или используйте
  свой токен), выпустите токен `api` + `write_repository` и повторите шаг 2 с `--bot-token`
  (повтор безопасен: проект уже не пустой — шаблон не переставляется; переменную можно задать и в
  Settings → CI/CD → Variables: `PIXO_BOT_TOKEN`, masked + protected).

## 4. Участники

Добавьте людей в проект (Maintainer — лидам, Developer — разработчикам и наблюдателям) и в
`access.yml` — через MR, его утверждает админ. Права внутри файлов проверяет policy-check
(таблица ролей ТЗ).

## 5. Кодовые репозитории и чат команды

- `workspace.yml` → `integrations.code_repos: [группа/проект, …]` — ветки, коммиты и MR с номером
  задачи (`TASK-0142`) появятся в её карточке; приложение читает их токеном участника.
- Чат: создайте бота у @BotFather, добавьте его в чат команды, задайте переменную CI
  `TELEGRAM_BOT_TOKEN` (masked + protected) и `integrations.messenger: { kind: telegram, chat: "<id>" }`.
  На каждый push в main задание `messenger:main` пишет в чат назначения, упоминания и смену статуса
  задач активного спринта.

## Без GitLab

```sh
pnpm workspace:new create --dir ./pixo-workspace --name "Pixo" --admin margarita-p
```

— папка с репозиторием и первым коммитом; дальше `git remote add origin … && git push -u origin main`.

## Что внутри

- `files/` — файлы шаблона как есть (`{{NAME}}`, `{{PREFIX}}`, `{{ADMINS}}`, `{{SPRINT}}`…);
- `.gitlab/pixo-policy.mjs` и `.gitlab/schema/` собираются при создании из `packages/policy` и
  `packages/core`;
- `src/` — сборка (`renderWorkspace`, `createWorkspace`), настройка GitLab (`setupGitlab`), CLI.
