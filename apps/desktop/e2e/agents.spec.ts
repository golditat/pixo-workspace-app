import { expect, type Page, test } from '@playwright/test';

// P-33…P-35: запуск агента пространства и очередь его предложений (экран 6). Веб-сборка
// проигрывает записанные вызовы через настоящие инструменты workspace-mcp поверх workspace-demo.

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function openTask(page: Page, query = '') {
    await page.goto(`/${query}`);
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText('TASK-0147 · Таймер автоприёмки акта').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Таймер автоприёмки акта');
}

function writes(page: Page): Promise<number> {
    return page.evaluate(() =>
        [...(window.__pixoWorkspace?.writes.values() ?? [])].reduce((a, b) => a + b, 0),
    );
}

function readFile(page: Page, path: string) {
    return page.evaluate((p) => window.__pixoWorkspace?.read(p), path);
}

async function runOnTask(page: Page, agent: string) {
    await page.getByRole('button', { name: 'Агент', exact: true }).click();
    await page.getByRole('button', { name: agent }).click();
}

async function openQueue(page: Page, pending: number) {
    await page.getByRole('button', { name: `Агенты, ждут решения: ${pending}` }).click();
    await expect(
        page.getByRole('heading', { level: 1, name: 'Предложения агентов' }),
    ).toBeVisible();
}

test('триаж: предложение в очереди; «Отклонить» — без записи, «Вернуть» — обратно', async ({
    page,
}) => {
    await openTask(page);
    const before = await writes(page);
    await runOnTask(page, 'Агент триажа');
    await expect(
        page.getByText('Агент триажа: 2 файла на решение — в разделе «Агенты»'),
    ).toBeVisible();
    await openQueue(page, 1);
    await expect(page.getByRole('radio', { name: 'Ждут решения · 1' })).toBeVisible();

    const card = page.getByRole('article', {
        name: 'Агент триажа: TASK-0147 · Таймер автоприёмки акта',
    });
    await expect(card.getByText(/^Демо-запуск: 3 изменения на TASK-0147/)).toBeVisible();
    const task = card.getByRole('region', { name: 'tasks/TASK-0147.md' });
    await expect(task.locator('.proposals__entry')).toHaveCount(2);
    await expect(task.locator('.proposals__entry').first()).toContainText('можно');
    await expect(task.locator('.proposals__entry').first()).toContainText('добавляю тег «акт»');
    await expect(task.locator('.proposals__entry').nth(1)).toContainText('на утверждение');
    await expect(task.locator('.proposals__line--add')).toContainText([
        'epic: EPIC-008',
        'tags: [безопасная-сделка, акт]',
    ]);
    await expect(card.getByRole('region', { name: /^comments\/TASK-0147\// })).toContainText(
        'новый файл',
    );

    await card.getByRole('button', { name: 'Отклонить' }).click();
    await expect(page.getByText('Предложений нет')).toBeVisible();
    expect(await writes(page)).toBe(before);
    expect(await readFile(page, 'tasks/TASK-0147.md')).not.toContain('акт]');

    await page.getByRole('radio', { name: 'Отклонённые' }).click();
    await expect(card.getByText('Отклонено: изменения не записаны')).toBeVisible();
    await card.getByRole('button', { name: 'Вернуть' }).click();
    await page.getByRole('radio', { name: 'Ждут решения · 1' }).click();
    await expect(card.getByRole('button', { name: 'Принять' })).toBeVisible();
});

test('«Принять» записывает изменения; метрика и журнал действий', async ({ page }) => {
    await openTask(page);
    await runOnTask(page, 'Агент триажа');
    await openQueue(page, 1);
    const card = page.getByRole('article', { name: /^Агент триажа:/ });
    await card.getByRole('button', { name: 'Принять' }).click();
    await expect(page.getByText('Агент триажа: изменения записаны (2 файла)')).toBeVisible();
    const text = await readFile(page, 'tasks/TASK-0147.md');
    expect(text).toContain('tags: [безопасная-сделка, акт]');
    expect(text).toContain('epic: EPIC-008');
    await expect(page.getByRole('button', { name: 'Агенты', exact: true })).toBeVisible();

    await page.getByRole('radio', { name: 'Принятые' }).click();
    await expect(card.getByRole('status')).toContainText('Принято: коммит с Agent:');
    await expect(page.locator('.proposals__stat-value')).toHaveText('100 %');

    const side = page.getByRole('region', { name: 'Агенты пространства' });
    await expect(side.getByText('Агент статусов')).toBeVisible();
    await expect(
        side.locator('.proposals__agent-row', { hasText: 'Агент статусов' }),
    ).toContainText('Сам');
    await expect(side.locator('.proposals__agent-row', { hasText: 'Агент триажа' })).toContainText(
        'новые задачи, по будням в 9:00',
    );
    await side.getByRole('button', { name: 'Политики' }).click();
    await expect(side.getByText('task.update.status').first()).toBeVisible();

    await page.getByRole('button', { name: 'Журнал действий' }).click();
    const journal = page.getByRole('dialog', { name: 'Журнал действий' });
    await expect(journal.locator('.proposals__journal-item').first()).toBeVisible();
    await expect(journal.getByText('task.update.epic · tasks/TASK-0147.md')).toBeVisible();
    await expect(journal.getByText('принято').first()).toBeVisible();
});

test('«Поправить» записывает и открывает задачу исходником', async ({ page }) => {
    await openTask(page);
    await runOnTask(page, 'Агент статусов');
    await openQueue(page, 1);
    await page
        .getByRole('article', { name: /^Агент статусов:/ })
        .getByRole('button', {
            name: 'Поправить',
        })
        .click();
    await expect(page.getByRole('button', { name: 'Карточка задачи' })).toBeVisible();
    expect(await readFile(page, 'tasks/TASK-0147.md')).toContain('status: in-review');
});

test('ошибка агента — уведомление, очередь пуста', async ({ page }) => {
    await openTask(page, '?launch=fail');
    await runOnTask(page, 'Агент триажа');
    await expect(
        page.getByText('Агент триажа (Claude Code): Агент завершился с ошибкой: демо'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /ждут решения/ })).toHaveCount(0);
});

// P-34: сводки — на всём пространстве, кнопкой «Запустить агента» на доске.
test('агент сводок с доски: документ дня; «Принять» пишет его', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Задачи' })).toBeVisible();
    await page.getByRole('button', { name: 'Запустить агента' }).click();
    await page.getByRole('button', { name: 'Агент сводок' }).click();
    await openQueue(page, 1);
    const card = page.getByRole('article', { name: 'Агент сводок: Всё пространство' });
    const doc = card.getByRole('region', { name: /^docs\/daily\/\d{4}-\d{2}-\d{2}\.md$/ });
    await expect(doc).toContainText('новый файл');
    await expect(doc.locator('.proposals__entry')).toContainText('Ежедневная сводка');
    const path = (await doc.getAttribute('aria-label')) ?? '';
    await card.getByRole('button', { name: 'Принять' }).click();
    await expect(page.getByText('Агент сводок: изменения записаны (1 файл)')).toBeVisible();
    expect(await readFile(page, path)).toContain('**Зависли:** нет.');
});

test('декомпозиция на задаче: две подзадачи-черновика на утверждение', async ({ page }) => {
    await openTask(page);
    await runOnTask(page, 'Агент декомпозиции');
    await openQueue(page, 1);
    const card = page.getByRole('article', { name: /^Агент декомпозиции:/ });
    await expect(card.getByRole('region', { name: /^tasks\/_drafts\// })).toHaveCount(2);
    await expect(
        card.locator('.proposals__line--add', { hasText: 'blocked_by: [draft:' }),
    ).toHaveCount(1);
});
