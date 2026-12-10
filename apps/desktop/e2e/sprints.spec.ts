import { dayMonth, localDate } from '@pixo/core';
import { expect, type Page, test } from '@playwright/test';

// Спринты (M4) на fixtures/workspace-demo: карточка, burndown, создание, закрытие, сборка.
// В веб-сборке пользователь — margarita-p (admin).

/** Новый спринт начинается после конца последнего (2026-S23 → 2026-11-27), но не раньше сегодня. */
function nextSprintDates(): { id: string; start: string; end: string; label: string } {
    const start = localDate() > '2026-11-27' ? localDate() : '2026-11-27';
    const end = new Date(`${start}T12:00:00`);
    end.setDate(end.getDate() + 13);
    const iso = end.toISOString().slice(0, 10);
    const year = start.slice(0, 4);
    return { id: `${year}-S24`, start, end: iso, label: `${dayMonth(start)} — ${dayMonth(iso)}` };
}

function read(page: Page, path: string) {
    return page.evaluate((file) => window.__pixoWorkspace?.read(file), path);
}

async function openActiveSprint(page: Page): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('button', { name: 'Открыть спринт 2026-S22' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Спринт 2026-S22' })).toBeVisible();
}

test('карточка спринта: цель, нагрузка, burndown и задачи', async ({ page }) => {
    await openActiveSprint(page);
    await expect(page.getByText('Выплаты через СБП и проверка реквизитов')).toBeVisible();
    await expect(page.getByText('19 из 20 SP')).toBeVisible();
    await expect(page.getByRole('img', { name: /^Burndown\./ })).toBeVisible();
    const tasks = page.getByRole('region', { name: 'Задачи' });
    await expect(tasks.locator('.sprint__label')).toHaveCount(10);
    await expect(page.getByRole('button', { name: 'Закрыть спринт' })).toBeVisible();
    await page.screenshot({ path: 'test-results/sprint.png', fullPage: true });
    // Задача из спринта — карточкой, назад — к спринту через «Доска».
    await tasks.getByRole('button', { name: /TASK-0139/ }).click();
    await expect(
        page.getByRole('heading', { level: 1, name: 'Проверка реквизитов исполнителя' }),
    ).toBeVisible();
    // Назад на доску, исходник спринта и обратно.
    await page.getByRole('button', { name: 'Доска', exact: true }).click();
    await page.getByRole('button', { name: 'Открыть спринт 2026-S22' }).click();
    await page.getByRole('button', { name: 'Markdown' }).click();
    await page.getByRole('button', { name: 'Карточка спринта' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Спринт 2026-S22' })).toBeVisible();
});

test('нельзя начать второй спринт, пока идёт первый', async ({ page }) => {
    await page.goto('/');
    await page
        .getByRole('treeitem', { name: /sprints|Спринты/ })
        .first()
        .click();
    await page.getByRole('treeitem', { name: /2026-S23/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Спринт 2026-S23' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Начать спринт' })).toBeDisabled();
    await expect(
        page.getByText('Уже идёт спринт 2026-S22 — сначала закройте его').first(),
    ).toBeVisible();
});

test('новый спринт с доски: даты по length_days, ёмкость по умолчанию', async ({ page }) => {
    const next = nextSprintDates();
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('button', { name: 'Новый спринт' }).click();
    const dialog = page.getByRole('dialog', { name: 'Новый спринт' });
    await expect(dialog.getByLabel('Ёмкость, SP')).toHaveValue('20');
    await dialog.getByLabel('Цель').fill('Акты в PDF');
    await dialog.getByRole('button', { name: 'Создать спринт' }).click();
    await expect(
        page.getByRole('heading', { level: 1, name: `Спринт ${next.id}` }),
    ).toBeVisible();
    await expect(page.getByText(next.label)).toBeVisible();
    const text = await read(page, `sprints/${next.id}.md`);
    expect(text).toContain(
        `start: ${next.start}\nend: ${next.end}\ngoal: Акты в PDF\ncapacity_sp: 20\nstatus: planned\n`,
    );
});

test('закрытие: перенос в бэклог и итоги; старт следующего; сборка из бэклога', async ({
    page,
}) => {
    await openActiveSprint(page);
    await page.getByRole('button', { name: 'Закрыть спринт' }).click();
    const dialog = page.getByRole('dialog', { name: 'Закрыть спринт 2026-S22' });
    await expect(dialog.getByText('Не завершено 7 — 19 SP.')).toBeVisible();
    await expect(dialog.getByLabel('В спринт 2026-S23')).toBeChecked();
    await expect(dialog.getByLabel('Сразу начать 2026-S23')).toBeChecked();
    await dialog.getByLabel('В бэклог').check();
    await expect(dialog.getByLabel('Сразу начать 2026-S23')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Закрыть спринт' }).click();
    await expect(page.getByText('Спринт 2026-S22 закрыт, итоги — в файле спринта')).toBeVisible();
    await expect(page.getByText('Закрыт', { exact: true })).toBeVisible();

    const closed = await read(page, 'sprints/2026-S22.md');
    expect(closed).toContain('status: closed');
    expect(closed).toContain('## Итоги\n\nСделано 0 SP из 20, перенесено 19 SP в бэклог.');
    expect(await read(page, 'tasks/TASK-0142.md')).not.toContain('sprint:');

    // Бэклог собирает следующий запланированный — S23.
    await page.getByRole('button', { name: 'Бэклог', exact: true }).first().click();
    await page.getByRole('button', { name: 'Собрать спринт 2026-S23' }).click();
    const assemble = page.getByRole('dialog', { name: 'Собрать спринт 2026-S23' });
    await expect(assemble.getByRole('listitem')).toHaveCount(5);
    await assemble.getByRole('button', { name: 'Добавить 5' }).click();
    await expect(page.getByText('В спринт 2026-S23 добавлено задач: 5')).toBeVisible();
    expect(await read(page, 'tasks/TASK-0142.md')).toContain('sprint: 2026-S23');
    await expect(page.getByRole('button', { name: 'Собрать спринт 2026-S23' })).toBeDisabled();

    // Начать S23 — активный снова один.
    await page.getByRole('button', { name: 'Документы', exact: true }).click();
    await page.getByRole('treeitem', { name: /2026-S23/ }).click();
    await page.getByRole('button', { name: 'Начать спринт' }).click();
    await expect(page.getByText('Идёт', { exact: true })).toBeVisible();
    expect(await read(page, 'sprints/2026-S23.md')).toContain('status: active');
    await expect(page.getByText('19 из 20 SP')).toBeVisible();
});

test('спринт в списке задач сверх ёмкости — предупреждение', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Задачи', exact: true }).click();
    await page.getByRole('radio', { name: 'Список' }).click();
    for (const id of ['TASK-0155', 'TASK-0160']) await page.getByLabel(`Выбрать ${id}`).check();
    const bulk = page.getByRole('toolbar', { name: 'Действия с выбранными' });
    await bulk.getByRole('button', { name: 'Спринт', exact: true }).click();
    await bulk.getByRole('button', { name: '2026-S22', exact: true }).click();
    await expect(page.getByText('Спринт 2026-S22: 23 из 20 SP — больше ёмкости')).toBeVisible();
});
