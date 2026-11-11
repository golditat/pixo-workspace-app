import { expect, type Page, test } from '@playwright/test';

// Экран 5 на fixtures/workspace-demo: очередь RICE, граница спринта, правка ячеек, закрепление,
// смена формулы. В веб-сборке пользователь — margarita-p (admin), ему можно всё.

async function openBacklog(page: Page): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Бэклог', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Бэклог' })).toBeVisible();
}

function queue(page: Page) {
    return page.getByRole('region', { name: 'Очередь задач' });
}

function row(page: Page, id: string) {
    return queue(page)
        .getByRole('row')
        .filter({ has: page.locator('.backlog__label', { hasText: new RegExp(`^${id}$`) }) });
}

function read(page: Page, path: string) {
    return page.evaluate((file) => window.__pixoWorkspace?.read(file), path);
}

test('экран 5: очередь, баллы, подписи и граница спринта — как на макете', async ({ page }) => {
    await openBacklog(page);
    await expect(page.getByText('Очередь по RICE · ёмкость спринта 20 SP')).toBeVisible();
    await expect(page.getByText('Балл = Охват × Влияние × Уверенность ÷ Усилия')).toBeVisible();
    const labels = queue(page).locator('.backlog__label');
    await expect(labels.first()).toHaveText('TASK-0158');
    await expect(labels.nth(1)).toHaveText('TASK-0139');
    await expect(labels.nth(2)).toHaveText('TASK-0142');
    await expect(labels.nth(7)).toHaveText('TASK-0163');
    await expect(row(page, 'TASK-0158')).toContainText('Закреплена: Срок аудита 15 ноября');
    await expect(row(page, 'TASK-0142')).toContainText('Идёт после TASK-0139');
    await expect(row(page, 'TASK-0139').locator('.backlog__score')).toHaveText('133');
    await expect(row(page, 'TASK-0160').locator('.backlog__score')).toHaveText('23');
    await expect(
        row(page, 'TASK-0142').getByTitle('Оценку предложил ИИ, ждёт подтверждения'),
    ).toHaveCount(2);
    // Граница — после TASK-0147.
    const boundary = queue(page).getByText('Граница спринта 2026-S22');
    await expect(boundary).toBeVisible();
    await expect(queue(page).getByText('19 из 20 SP')).toBeVisible();
    const order = await queue(page)
        .locator('tbody tr')
        .evaluateAll((rows) => rows.map((r) => r.textContent ?? ''));
    const at = order.findIndex((t) => t.includes('Граница спринта'));
    expect(order[at - 1]).toContain('TASK-0147');
    expect(order[at + 1]).toContain('TASK-0155');
    await page.screenshot({ path: 'test-results/backlog.png', fullPage: true });
});

test('правка ячейки пишет score и пересчитывает очередь', async ({ page }) => {
    await openBacklog(page);
    await row(page, 'TASK-0160')
        .getByRole('button', { name: /^Охват — TASK-0160/ })
        .click();
    const input = page.getByLabel('Охват — TASK-0160');
    await input.fill('-5');
    await input.press('Enter');
    await expect(page.getByText('Охват: не меньше 0')).toBeVisible();
    await input.fill('2000');
    await input.press('Enter');
    // 2000 × 1 × 0,5 ÷ 2 = 500 — задача уходит наверх очереди.
    await expect(row(page, 'TASK-0160').locator('.backlog__score')).toHaveText('500');
    await expect(queue(page).locator('.backlog__label').nth(1)).toHaveText('TASK-0160');
    const text = await read(page, 'tasks/TASK-0160.md');
    expect(text).toContain('  reach: 2000\n');

    // Значение от ИИ после правки человеком — без source: ai.
    await row(page, 'TASK-0142')
        .getByRole('button', { name: /^Уверенность — TASK-0142/ })
        .click();
    const confidence = page.getByLabel('Уверенность — TASK-0142');
    await confidence.fill('100');
    await confidence.press('Enter');
    await expect(
        row(page, 'TASK-0142').getByTitle('Оценку предложил ИИ, ждёт подтверждения'),
    ).toHaveCount(1);
    expect(await read(page, 'tasks/TASK-0142.md')).toContain('confidence: 1\n');

    // Esc — без изменений.
    await row(page, 'TASK-0151')
        .getByRole('button', { name: /^Охват — TASK-0151/ })
        .click();
    await page.getByLabel('Охват — TASK-0151').fill('1');
    await page.getByLabel('Охват — TASK-0151').press('Escape');
    await expect(row(page, 'TASK-0151').locator('.backlog__score')).toHaveText('100');
});

test('закрепление с причиной и открепление', async ({ page }) => {
    await openBacklog(page);
    await row(page, 'TASK-0163').getByRole('button', { name: 'Закрепить TASK-0163' }).click();
    const dialog = page.getByRole('dialog', { name: 'Закрепить задачу' });
    await expect(dialog.getByRole('button', { name: 'Закрепить' })).toBeDisabled();
    await dialog.getByLabel('Причина').fill('Обещали клиенту');
    await dialog.getByRole('button', { name: 'Закрепить' }).click();
    await expect(queue(page).locator('.backlog__label').nth(1)).toHaveText('TASK-0163');
    await expect(row(page, 'TASK-0163')).toContainText('Закреплена: Обещали клиенту');
    expect(await read(page, 'tasks/TASK-0163.md')).toMatch(
        /pin:\n {2}rank: 2\n {2}reason: Обещали клиенту\n/,
    );
    await row(page, 'TASK-0158').getByRole('button', { name: 'Открепить TASK-0158' }).click();
    await expect(queue(page).locator('.backlog__label').first()).toHaveText('TASK-0163');
    expect(await read(page, 'tasks/TASK-0158.md')).not.toContain('pin:');
});

test('смена формулы: WSJF в workspace.yml, колонки меняются', async ({ page }) => {
    await openBacklog(page);
    await page.getByRole('button', { name: 'Сменить формулу' }).click();
    await page.getByRole('button', { name: 'WSJF', exact: true }).click();
    await expect(page.getByText('Очередь по WSJF · ёмкость спринта 20 SP')).toBeVisible();
    await expect(
        page.getByText('Балл = (Ценность + Срочность + Снижение рисков) ÷ Размер работы'),
    ).toBeVisible();
    await expect(queue(page).getByRole('columnheader', { name: 'Срочность' })).toBeVisible();
    await expect(page.getByText(/уйдёт на утверждение администратору/)).toBeVisible();
    const yml = await read(page, 'workspace.yml');
    expect(yml).toContain('framework: wsjf');
    expect(yml).toContain('job_size:');
    expect(yml).toContain('reach:');
});

test('фильтр по эпику оставляет места в очереди и границу', async ({ page }) => {
    await openBacklog(page);
    await page.getByRole('button', { name: 'EPIC-008', exact: true }).click();
    await expect(queue(page).locator('.backlog__label')).toHaveText(['TASK-0151']);
    await expect(row(page, 'TASK-0151').locator('.backlog__place')).toHaveText('3');
    await page.getByRole('button', { name: 'Все эпики' }).click();
    await expect(queue(page).locator('.backlog__label').first()).toHaveText('TASK-0158');
});

test('карточка задачи из бэклога и назад', async ({ page }) => {
    await openBacklog(page);
    await row(page, 'TASK-0139')
        .getByRole('button', { name: /TASK-0139/ })
        .first()
        .click();
    await page
        .getByRole('main')
        .getByRole('button', { name: 'Бэклог', exact: true })
        .first()
        .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Бэклог' })).toBeVisible();
});

test('оценки от ИИ: агент предлагает, значения с искрой, «Подтвердить все» снимает source', async ({
    page,
}) => {
    await openBacklog(page);
    const ai = page.getByRole('region', { name: /от ИИ$/ });
    await expect(ai.getByRole('heading', { name: '4 оценки от ИИ' })).toBeVisible();
    await ai.getByRole('button', { name: 'Предложить оценки' }).click();
    await expect(page.getByText(/Агент предложил оценок: 11/)).toBeVisible();
    await expect(ai.getByRole('heading', { name: '15 оценок от ИИ' })).toBeVisible();

    // Промпт: задачи без оценок, критерии и запрет .aiignore.
    const job = await page.evaluate(() => {
        const agent = (
            window as unknown as {
                __pixoAgent: { lastJob: { prompt: string; deny: string[] } };
            }
        ).__pixoAgent;
        return agent.lastJob;
    });
    expect(job.prompt).toContain('### TASK-0158 — Обновление библиотеки шифрования');
    expect(job.prompt).toContain('Оценить: reach, impact, confidence');
    expect(job.deny).toContain('finance/**');

    expect(await read(page, 'tasks/TASK-0144.md')).toContain('reach: { value: 1, source: ai }');
    await expect(
        row(page, 'TASK-0144').getByTitle('Оценку предложил ИИ, ждёт подтверждения'),
    ).toHaveCount(4);

    await ai.getByRole('button', { name: 'Почему так' }).click();
    await expect(ai.getByText('Демо-оценка для TASK-0144.')).toBeVisible();

    await ai.getByRole('button', { name: 'Подтвердить все' }).click();
    await expect(ai.getByRole('heading', { name: 'Оценки от ИИ' })).toBeVisible();
    await expect(queue(page).getByTitle('Оценку предложил ИИ, ждёт подтверждения')).toHaveCount(0);
    const text = await read(page, 'tasks/TASK-0142.md');
    expect(text).toContain('confidence: 0.8\n');
    expect(text).not.toContain('source: ai');
});

test('оценки от ИИ без установленного агента — подсказка', async ({ page }) => {
    await page.goto('/?agent=none');
    await page.getByRole('button', { name: 'Бэклог', exact: true }).click();
    await expect(page.getByText(/установите Claude Code, Codex CLI или Gemini CLI/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Предложить оценки' })).toHaveCount(0);
});
