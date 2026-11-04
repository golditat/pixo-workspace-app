import { expect, type Page, test } from '@playwright/test';

// Список задач (M3) на fixtures/workspace-demo: фильтр, колонки, сортировка, группы, массовые
// действия и виды. Веб-сборка работает от имени margarita-p.

async function openList(page: Page): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('radio', { name: 'Список' }).click();
    await expect(page.getByRole('table')).toBeVisible();
}

function ids(page: Page) {
    return page.locator('.task-list__row .task-list__cell--id');
}

function filter(page: Page) {
    return page
        .getByRole('searchbox', { name: 'Фильтр' })
        .or(page.getByRole('textbox', { name: 'Фильтр' }));
}

function read(page: Page, path: string) {
    return page.evaluate((file) => window.__pixoWorkspace?.read(file), path);
}

test('все задачи, включая бэклог и черновик; сортировка по колонке', async ({ page }) => {
    await openList(page);
    await expect(ids(page)).toHaveCount(16);
    await expect(page.getByRole('table')).toContainText('Новая');
    await page.getByRole('button', { name: 'Балл' }).click();
    await expect(page.getByRole('columnheader', { name: 'Балл' })).toHaveAttribute(
        'aria-sort',
        'descending',
    );
    await expect(ids(page).first()).toHaveText('TASK-0139');
    await page.getByRole('button', { name: 'Балл' }).click();
    await expect(ids(page).first()).toHaveText('TASK-0163');
});

test('фильтр из ТЗ и ошибки мини-языка', async ({ page }) => {
    await openList(page);
    await filter(page).fill('status:in-progress assignee:ivan-petrov tag:сбп');
    await expect(ids(page)).toHaveText(['TASK-0142']);
    await filter(page).fill('assignee:@me');
    await expect(ids(page)).toHaveText(['TASK-0131', 'TASK-0136', 'TASK-0144']);
    await filter(page).fill('statu:todo');
    await expect(page.getByText('Неизвестное поле «statu»')).toBeVisible();
    await filter(page).fill('нет-такой-задачи');
    await expect(page.getByText('Под фильтр ничего не подошло.')).toBeVisible();
});

test('колонки на выбор и группировка по полю', async ({ page }) => {
    await openList(page);
    await page.getByRole('button', { name: 'Колонки' }).click();
    await page
        .getByRole('group', { name: 'Колонки' })
        .getByRole('checkbox', { name: 'Теги' })
        .check();
    await page
        .getByRole('group', { name: 'Колонки' })
        .getByRole('checkbox', { name: 'Балл' })
        .uncheck();
    await expect(page.getByRole('columnheader', { name: 'Теги' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Балл' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Без групп' }).click();
    await page
        .getByRole('group', { name: 'Без групп' })
        .getByRole('button', { name: 'Исполнитель' })
        .click();
    const groups = page.locator('.task-list__group th');
    await expect(groups.first()).toContainText('alexey-k');
    await expect(groups.last()).toContainText('Без исполнителя');
});

test('массовое изменение: статус по правилам, один «коммит» на все файлы', async ({ page }) => {
    await openList(page);
    await filter(page).fill('status:todo,done');
    await page.getByRole('checkbox', { name: 'Выбрать все' }).check();
    await expect(page.getByText(/Выбрано 7 задач/)).toBeVisible();
    const toolbar = page.getByRole('toolbar', { name: 'Действия с выбранными' });
    await toolbar.getByRole('button', { name: 'Статус' }).click();
    await toolbar
        .getByRole('group', { name: 'Статус' })
        .getByRole('button', { name: 'На ревью' })
        .click();
    // К работе → На ревью — можно; из «Готово» — только в «В работе».
    await expect(page.getByText('Изменено 3 задачи одним коммитом')).toBeVisible();
    await expect(page.getByText(/Пропущены: TASK-0131: переход запрещён правилами/)).toBeVisible();
    for (const id of ['TASK-0147', 'TASK-0151', 'TASK-0155'])
        expect(await read(page, `tasks/${id}.md`)).toContain('status: in-review');
    expect(await read(page, 'tasks/TASK-0131.md')).toContain('status: done');
});

test('массово: исполнитель, спринт, тег', async ({ page }) => {
    await openList(page);
    await page.getByRole('checkbox', { name: 'Выбрать TASK-0160' }).check();
    await page.getByRole('checkbox', { name: 'Выбрать TASK-0163' }).check();
    const toolbar = page.getByRole('toolbar', { name: 'Действия с выбранными' });
    await toolbar.getByRole('button', { name: 'Исполнитель' }).click();
    await toolbar.getByRole('button', { name: 'alexey-k' }).click();
    await toolbar.getByRole('button', { name: 'Спринт' }).click();
    await toolbar.getByRole('button', { name: '2026-S23' }).click();
    await toolbar.getByRole('button', { name: 'Тег' }).click();
    await toolbar.getByRole('textbox', { name: 'Тег' }).fill('Акты');
    await toolbar.getByRole('button', { name: 'Добавить' }).click();
    const text = (await read(page, 'tasks/TASK-0163.md')) ?? '';
    expect(text).toContain('assignee: alexey-k');
    expect(text).toContain('sprint: 2026-S23');
    expect(text).toMatch(/tags: \[.*акты\]/);
});

test('виды: личный — в кэше, общий — файл views/*.yml; демо-вид применяется', async ({ page }) => {
    await openList(page);
    await page.getByRole('button', { name: 'Все задачи' }).click();
    const menu = page.getByRole('group', { name: 'Все задачи' });
    await menu.getByRole('button', { name: /^Спринт — в работе/ }).click();
    await expect(filter(page)).toHaveValue('sprint:2026-S22 is:open -status:todo');
    await expect(ids(page)).toHaveCount(5);
    await expect(page.locator('.task-list__group th').first()).toContainText('alexey-k');

    await filter(page).fill('type:bug');
    await page.getByRole('button', { name: 'Спринт — в работе' }).click();
    const views = page.getByRole('group', { name: 'Спринт — в работе' });
    await views.getByRole('textbox', { name: 'Сохранить текущий вид' }).fill('Баги команды');
    await views.getByRole('checkbox', { name: /Общий/ }).check();
    await views.getByRole('button', { name: 'Сохранить вид' }).click();
    const file = (await read(page, 'views/bagi-komandy.yml')) ?? '';
    expect(file).toMatch(
        /^version: 1\nname: Баги команды\nfilter: type:bug\ncolumns: \[id, title, status, assignee, estimate, score\]\nsort: \{ field: score, order: desc \}\ngroup: assignee\n$/,
    );

    await filter(page).fill('assignee:@me');
    await page.getByRole('button', { name: 'Баги команды' }).click();
    const again = page.getByRole('group', { name: 'Баги команды' });
    await again.getByRole('textbox', { name: 'Сохранить текущий вид' }).fill('Моё');
    await again.getByRole('button', { name: 'Сохранить вид' }).click();
    const saved = await page.evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith('pixo.views')),
    );
    expect(saved).toHaveLength(1);

    await page.reload();
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('radio', { name: 'Список' }).click();
    await page.getByRole('button', { name: 'Все задачи' }).click();
    await page
        .getByRole('group', { name: 'Все задачи' })
        .getByRole('button', { name: /^Моё/ })
        .click();
    await expect(ids(page)).toHaveText(['TASK-0131', 'TASK-0136', 'TASK-0144']);
});

test('строка открывает карточку задачи', async ({ page }) => {
    await openList(page);
    await page.getByRole('button', { name: 'Выплаты исполнителям через СБП' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Выплаты исполнителям через СБП',
    );
    await page.getByRole('button', { name: 'Доска' }).click();
    await expect(page.getByRole('table')).toBeVisible();
});
