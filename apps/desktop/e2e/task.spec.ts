import { expect, type Page, test } from '@playwright/test';

// Экран 3 на fixtures/workspace-demo: карточка задачи и лента активности (без RICE и PR).

// Время в ленте — как на макете, по Москве.
test.use({ timezoneId: 'Europe/Moscow' });

function tree(page: Page) {
    return page.getByRole('tree', { name: 'Файлы пространства' });
}

async function openTask(page: Page, label = 'TASK-0142 · Выплаты исполнителям через СБП') {
    await page.goto('/');
    await tree(page).getByText('tasks', { exact: true }).click();
    await tree(page).getByText(label).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

function read(page: Page, path: string) {
    return page.evaluate((file) => window.__pixoWorkspace?.read(file), path);
}

test('экран 3: шапка, описание, документы, свойства и блокер — как на макете', async ({ page }) => {
    await openTask(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Выплаты исполнителям через СБП',
    );
    await expect(page.locator('.task-view__meta')).toContainText('TASK-0142');
    await expect(page.locator('.task-view__meta')).toContainText('фича');
    await expect(page.locator('.task-view__meta')).toContainText('В работе');

    const steps = page.getByRole('list', { name: 'Статус задачи' });
    await expect(steps.getByRole('listitem')).toHaveText([
        'Бэклог',
        'К работе',
        '3 В работе',
        '4 На ревью',
        '5 Готово',
    ]);
    await expect(steps.locator('[aria-current="step"]')).toHaveText('3 В работе');

    await expect(page.getByText('Критерии: 2 из 4')).toBeVisible();
    await expect(page.locator('.task-view__fact').nth(1)).toHaveText(
        /^\s*Спринт: (ещё \d+ д|последний день)/,
    );
    // Блоков RICE и PR в P-14 нет.
    await expect(page.getByText(/RICE|PR #/)).toHaveCount(0);

    await expect(page.locator('.task-view__text')).toContainText(
        'После подписания акта отправлять исполнителю выплату',
    );
    await expect(page.locator('.task-view__text').getByRole('button')).toHaveText(
        'СБП — спецификация',
    );
    await expect(page.locator('.task-view__criterion')).toHaveCount(4);
    await expect(page.locator('.task-view__doc')).toHaveText([
        'СБП — спецификация',
        'Расчёт комиссии',
        'ADR-007 · Провайдер выплат',
    ]);

    const props = page.getByRole('complementary', { name: 'Свойства задачи' });
    for (const [name, value] of [
        ['Исполнитель', 'ivan-petrov'],
        ['Эпик', 'EPIC-007'],
        ['Спринт', '2026-S22'],
        ['Оценка', '5 SP'],
        ['Срок', 'до 12 ноября'],
    ] as const) {
        await expect(props.locator('.task-view__prop').filter({ hasText: name })).toContainText(
            value,
        );
    }
    const blocker = props.locator('.task-view__blocker');
    await expect(blocker).toContainText('TASK-0139');
    await expect(blocker).toContainText('Проверка реквизитов исполнителя');
    await expect(blocker).toContainText('На ревью');
    await blocker.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Проверка реквизитов исполнителя',
    );
});

test('лента: комментарии людей и агента, изменения из истории файла', async ({ page }) => {
    await openTask(page);
    const feed = page.getByRole('list', { name: 'Лента активности' });
    // В демо у задачи одна версия — «коммит» демо-данных.
    await expect(feed.locator('.task-view__event').filter({ hasText: 'Pixo Demo' })).toContainText(
        'создал задачу',
    );
    await expect(feed.locator('.task-view__event-head').first()).toContainText(
        'maria-smirnova · 28 октября, 16:40',
    );
    const maria = feed.locator('.task-view__event').filter({ hasText: 'maria-smirnova' }).first();
    await expect(maria.locator('.task-view__bubble')).toContainText(
        'Для повторов предлагаю брать интервалы из ADR-007 · Провайдер выплат',
    );
    const agent = feed.locator('.task-view__event').filter({ hasText: 'Агент статусов' });
    await expect(agent.locator('.task-view__bubble--agent')).toContainText(
        'Перевёл задачу в «В работе»',
    );
    // У ivan-petrov в ленте ещё и MR из кодового репозитория (P-37) — берём комментарий.
    await expect(
        feed
            .locator('.task-view__event')
            .filter({ hasText: 'ivan-petrov' })
            .filter({ has: page.locator('.task-view__bubble') }),
    ).toContainText('согласен, беру интервалы оттуда');
});

test('статус и критерий меняют ровно свои строки, лента пишет фразу', async ({ page }) => {
    await openTask(page);
    const before = (await read(page, 'tasks/TASK-0142.md')) ?? '';
    await page
        .getByRole('list', { name: 'Статус задачи' })
        .getByRole('button', { name: 'На ревью' })
        .click();
    await expect(page.locator('.task-view__meta')).toContainText('На ревью');
    const after = (await read(page, 'tasks/TASK-0142.md')) ?? '';
    const changed = before.split('\n').filter((line, i) => line !== after.split('\n')[i]);
    expect(changed).toEqual(['status: in-progress', expect.stringMatching(/^updated: /)]);
    const feed = page.getByRole('list', { name: 'Лента активности' });
    await expect(feed).toContainText('сменил статус: В работе → На ревью');

    await page.getByRole('checkbox', { name: 'Исполнитель получает уведомление и чек' }).check();
    await expect(page.getByText('Критерии: 3 из 4')).toBeVisible();
    expect(await read(page, 'tasks/TASK-0142.md')).toContain(
        '- [x] Исполнитель получает уведомление и чек',
    );
    await expect(feed).toContainText('отметил критерии приёмки: +1');
});

test('из «Готово» — только в «В работе» (transitions)', async ({ page }) => {
    await openTask(page);
    const steps = page.getByRole('list', { name: 'Статус задачи' });
    await steps.getByRole('button', { name: 'Готово' }).click();
    await expect(steps.locator('[aria-current="step"]')).toHaveText('5 Готово');
    await expect(steps.getByRole('button', { name: 'На ревью' })).toBeDisabled();
    await expect(steps.getByRole('button', { name: 'В работе' })).toBeEnabled();
});

test('комментарий — новый файл в comments/<ID>/ и сразу в ленте', async ({ page }) => {
    await openTask(page);
    await page.getByRole('combobox', { name: 'Комментарий' }).fill('Проверил на тестовом стенде');
    await page.getByRole('button', { name: 'Отправить комментарий' }).click();
    const feed = page.getByRole('list', { name: 'Лента активности' });
    await expect(feed.locator('.task-view__event').last()).toContainText(
        'Проверил на тестовом стенде',
    );
    await expect(page.getByRole('combobox', { name: 'Комментарий' })).toHaveValue('');
    const files = await page.evaluate(async () => {
        const snapshot = (await window.__pixoWorkspace?.snapshot()) ?? [];
        return snapshot.map((e) => e.path).filter((p) => p.startsWith('comments/TASK-0142/'));
    });
    expect(files).toHaveLength(4);
    const created = files.find((f) => f.endsWith('-margarita-p.md')) ?? '';
    expect(created).toMatch(/^comments\/TASK-0142\/\d{8}T\d{6}Z-margarita-p\.md$/);
    expect(await read(page, created)).toMatch(
        /^---\nauthor: margarita-p\ncreated: .+Z\n---\nПроверил/,
    );
});

test('правка задачи: название и описание меняются, разделы целы', async ({ page }) => {
    await openTask(page);
    const before = (await read(page, 'tasks/TASK-0142.md')) ?? '';
    await page.getByRole('button', { name: 'Изменить название и описание' }).click();
    const title = page.locator('#task-title');
    const description = page.locator('#task-description');
    await expect(title).toHaveValue('Выплаты исполнителям через СБП');
    await title.fill('Выплаты через СБП — ревизия');
    await description.fill('Описание переписано из приложения.');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
        'Выплаты через СБП — ревизия',
    );
    await expect(page.locator('.task-view__text')).toContainText(
        'Описание переписано из приложения.',
    );
    const after = (await read(page, 'tasks/TASK-0142.md')) ?? '';
    expect(after).toContain('title: Выплаты через СБП — ревизия');
    expect(after).toContain('## Критерии приёмки');
    expect(taskCardCriteria(after)).toEqual(taskCardCriteria(before));
});

function taskCardCriteria(text: string): string[] {
    return text
        .split('## Критерии приёмки')[1]
        ?.split('\n')
        .filter((line) => /^\s*[-*]\s+\[/.test(line))
        .map((line) => line.replace(/^\s*[-*]\s+\[[ xX]\]\s+/, '')) as string[];
}

test('исходник задачи — в редакторе, назад — к карточке', async ({ page }) => {    await openTask(page);
    await page.getByRole('button', { name: 'Markdown' }).click();
    await expect(page.locator('.cm-content')).toBeVisible();
    await page.getByRole('button', { name: 'Карточка задачи' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Выплаты исполнителям через СБП',
    );
});

test('свойства: исполнитель, спринт и подзадача меняются из панели', async ({ page }) => {
    await openTask(page);
    const before = (await read(page, 'tasks/TASK-0142.md')) ?? '';
    await page
        .getByRole('complementary', { name: 'Свойства задачи' })
        .getByRole('button', { name: 'Изменить' })
        .click();
    await page.locator('.task-view__props-form').getByLabel('Исполнитель').selectOption('maria-smirnova');
    await page
        .locator('.task-view__props-form')
        .getByLabel('Спринт')
        .selectOption({ label: '2026-S22' });
    await page
        .locator('.task-view__props-form')
        .getByLabel('Часть задачи (подзадача)')
        .selectOption({ index: 1 });
    await page.locator('.task-view__props-form').getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.locator('.task-view__list')).toContainText('maria-smirnova');
    const after = (await read(page, 'tasks/TASK-0142.md')) ?? '';
    expect(after).toContain('assignee: maria-smirnova');
    expect(after).toMatch(/parent: TASK-\d+/);
    expect(after).toContain('## Критерии приёмки');
    const changed = before.split('\n').filter((line, i) => line !== after.split('\n')[i]);
    // Поля могут переупорядочиться по TASK_FIELD_ORDER — проверяем, что менялись только поля.
    expect(changed.filter((line) => !/^[a-z_]+:/.test(line))).toEqual([]);
});
