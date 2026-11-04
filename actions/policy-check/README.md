# policy-check в GitLab CI

Проверка прав на изменения в репозитории данных (ТЗ, «Модель доступа»). Логика — `packages/policy`,
здесь — подключение к GitLab CI.

- **MR**: дифф → действия (`task.create`, `task.update.<поле>`, `doc.edit`, …) → `auto`, `review`
  или `deny` по роли автора из `access.yml` целевой ветки. Таблица — комментарием к MR;
  `review` — метка `needs-review`; `deny` — MR закрывается, пайплайн красный.
- **push в main**: те же правила. Нарушение — ветка `policy/revert-<коммит>` с прежними версиями
  нарушающих файлов, MR с откатом и упоминанием админов, пайплайн красный.

## Подключение

1. Собрать CLI: `pnpm --filter @pixo/policy bundle` → `packages/policy/dist/pixo-policy.mjs`.
2. Положить в репозиторий данных: `.gitlab/pixo-policy.mjs` и `.gitlab/policy-check.gitlab-ci.yml`
   (этот файл), в `.gitlab-ci.yml` — `include: [{ local: .gitlab/policy-check.gitlab-ci.yml }]`.
   Шаблон пространства (P-21) делает это сам.
3. Переменная проекта `PIXO_BOT_TOKEN` (masked, protected) — токен бота с `api` и `write_repository`.

Локально: `node .gitlab/pixo-policy.mjs check --base origin/main --author <логин>`.

Изменения `.gitlab-ci.yml`, `.gitlab/**`, `access.yml`, `workspace.yml`, `agents/**` — всегда
`review`: их утверждает админ (CODEOWNERS и правила ветки — P-21).
