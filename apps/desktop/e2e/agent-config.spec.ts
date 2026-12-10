import { expect, type Page, test } from '@playwright/test';

// P-36: экран 8 «Настройка агента». Пробный запуск — демо-агент поверх workspace-demo без записи;
// сохранение — MR (в веб-сборке — window.__pixoProposals).

async function openAgents(page: Page) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Настройки пространства' }).click();
    await page
        .getByRole('navigation', { name: 'Разделы настроек' })
        .getByRole('button', { name: 'Агенты' })
        .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Агент декомпозиции' })).toBeVisible();
}

function writes(page: Page): Promise<number> {
    return page.evaluate(() =>
        [...(window.__pixoWorkspace?.writes.values() ?? [])].reduce((a, b) => a + b, 0),
    );
}

test('форма агента: политика меняет YAML на лету, «Сохранить» — дифф и MR', async ({ page }) => {
    await openAgents(page);
    await page.getByRole('button', { name: /^Агент триажа/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Агент триажа' })).toBeVisible();
    const save = page.getByRole('button', { name: 'Сохранить — откроет MR' });
    await expect(save).toBeDisabled();

    const yaml = page.getByRole('region', { name: 'agents/triage.yml' });
    await expect(yaml).toContainText('task.update.epic: review');
    const policy = page.getByRole('region', { name: 'Что может делать' });
    await expect(policy).toContainText('сам 3 · ревью 3 · запрет 4');
    await policy
        .getByRole('group', { name: 'Менять статус' })
        .getByRole('button', { name: 'Предлагает' })
        .click();
    await expect(yaml).toContainText('task.update.status: review');
    await expect(policy).toContainText('сам 3 · ревью 4 · запрет 3');

    const before = await writes(page);
    await save.click();
    const preview = page.getByRole('dialog', { name: 'Изменения агента — MR' });
    await expect(preview.locator('.agent-config__line--add')).toContainText([
        '  task.update.status: review',
    ]);
    await preview.getByRole('button', { name: 'Открыть MR' }).click();
    await expect(page.getByText(/MR !1 открыт — изменения вступят в силу/)).toBeVisible();
    const proposals = await page.evaluate(() => window.__pixoProposals ?? []);
    expect(proposals[0]?.title).toBe('agents: triage — настройка');
    expect(proposals[0]?.files[0]?.[0]).toBe('agents/triage.yml');
    expect(await writes(page)).toBe(before);
});

test('пробный запуск: что ушло бы сразу, на ревью и было бы закрыто', async ({ page }) => {
    await openAgents(page);
    await page.getByRole('button', { name: /^Агент триажа/ }).click();
    const policy = page.getByRole('region', { name: 'Что может делать' });
    await policy
        .getByRole('group', { name: 'Назначать эпик' })
        .getByRole('button', { name: 'Запрещено' })
        .click();
    const before = await writes(page);
    await page.getByRole('button', { name: 'Пробный запуск' }).click();
    const trial = page.getByRole('region', { name: 'Пробный запуск' });
    await expect(trial.getByRole('status')).toHaveText(
        '3 действия: 2 сразу, 0 на ревью, 1 закрыто',
    );
    await expect(
        trial.locator('.agent-config__trial-row', { hasText: 'Назначать эпик' }),
    ).toContainText('закрыто');
    await expect(
        trial.locator('.agent-config__trial-row', { hasText: 'Ставить теги' }),
    ).toContainText('сразу');
    expect(await writes(page)).toBe(before);
    // В очередь предложений пробный запуск не попадает.
    await expect(page.getByRole('button', { name: /ждут решения/ })).toHaveCount(0);
});

test('новый агент через мастер (E-01): рецепт → пробный запуск обязателен → MR', async ({
    page,
}) => {
    await openAgents(page);
    await page.getByRole('button', { name: 'Новый агент' }).click();
    const wizard = page.getByRole('dialog', { name: 'Новый агент' });

    // Каталог рецептов: карточки с описаниями; выбран первый — «Дежурный по бэклогу».
    await expect(wizard.getByText('Разбирает новые задачи: теги, эпик, дубли')).toBeVisible();
    await wizard.getByRole('button', { name: 'Создать' }).click();
    await expect(
        page.getByRole('heading', { level: 1, name: 'Дежурный по бэклогу' }),
    ).toBeVisible();
    const yaml = page.getByRole('region', { name: /agents\// }).first();
    await expect(yaml).toContainText('task.update.tags: auto');
    // До пробного запуска сохранение блокировано: в окне MR и уведомлением.
    await page.getByRole('button', { name: 'Сохранить — откроет MR' }).click();
    await page
        .getByRole('dialog', { name: /Новый агент — MR/ })
        .getByRole('button', { name: 'Открыть MR' })
        .click();
    await expect(
        page.getByText('Сначала пробный запуск — посмотрите, что агент предложит'),
    ).toBeVisible();
    expect(await page.evaluate(() => window.__pixoProposals?.length ?? 0)).toBe(0);

    await page.getByRole('button', { name: 'Пробный запуск' }).first().click();
    await expect(page.getByText('Агент ничего бы не изменил.')).toBeVisible();
    await page.getByRole('button', { name: 'Сохранить — откроет MR' }).click();
    await page
        .getByRole('dialog', { name: /Новый агент — MR/ })
        .getByRole('button', { name: 'Открыть MR' })
        .click();
    await expect(page.getByText(/MR !1 открыт — изменения/)).toBeVisible();
    const files = await page.evaluate(() => window.__pixoProposals?.[0]?.files.map((f) => f[0]));
    expect(files).toEqual(['agents/dezhurnyi-po-beklogu.yml', 'agents/dezhurnyi-po-beklogu.md']);
});

test('мастер «словами»: описание → черновик локального агента → форма', async ({ page }) => {
    await openAgents(page);
    await page.getByRole('button', { name: 'Новый агент' }).click();
    const wizard = page.getByRole('dialog', { name: 'Новый агент' });
    await wizard.getByRole('tab', { name: 'Словами' }).click();
    await wizard
        .locator('#agent-wizard-words')
        .fill('Проверяй новые задачи, ставь теги по описанию, дубликаты — мне на ревью');
    await wizard.getByRole('button', { name: 'Придумать' }).click();
    // Демо-агент вернул каркас; форма открыта, инструкция — из описания.
    await expect(
        page.getByRole('heading', { level: 1, name: /Агент «Проверяй новые/ }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Пробный запуск' }).first()).toBeVisible();
    // Чужих записей нет: черновик ничего не сохранил.
    expect(await writes(page)).toBe(0);
});

test('личный агент (E-02): «Новый личный» → сохранение без MR → запуск с задачи', async ({
    page,
}) => {
    await openAgents(page);
    await page.getByRole('button', { name: 'Новый личный' }).click();
    const wizard = page.getByRole('dialog', { name: 'Новый агент' });
    await wizard.getByRole('button', { name: 'Создать' }).click();
    await expect(
        page.getByRole('heading', { level: 1, name: 'Дежурный по бэклогу' }),
    ).toBeVisible();
    // Личный: без требования пробного запуска, сохранение сразу на компьютер.
    await page.getByRole('button', { name: 'Сохранить на этом компьютере' }).click();
    await expect(page.getByText('Личный агент сохранён на этом компьютере')).toBeVisible();
    expect(await page.evaluate(() => window.__pixoProposals?.length ?? 0)).toBe(0);

    // Перезагрузка: агент остался, помечен «личный», отличим от общих.
    await page.reload();
    await openAgents(page);
    await page.getByRole('button', { name: /^Дежурный по бэклогу/ }).click();
    await expect(page.getByText('личный').first()).toBeVisible();

    // Ручной запуск с карточки задачи — как у агентов пространства.
    await page.getByRole('button', { name: 'Документы' }).click();
    const tree = page.getByRole('tree', { name: 'Файлы пространства' });
    await tree.getByText('tasks', { exact: true }).click();
    await tree.getByText('TASK-0147 · Таймер автоприёмки акта').click();
    await page.getByRole('button', { name: 'Агент', exact: true }).click();
    await expect(page.getByRole('button', { name: /Дежурный по бэклогу/ }).last()).toBeVisible();
});
