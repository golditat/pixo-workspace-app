import type { FileConflict } from '@pixo/core';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import ConflictDialog from '../src/sync/ConflictDialog.vue';

const conflicts: FileConflict[] = [
    {
        path: 'tasks/TASK-0142.md',
        status: 'conflict',
        fields: [
            { path: 'status', base: 'todo', ours: 'in-progress', theirs: 'in-review' },
            { path: 'tags', base: [], ours: ['сбп'], theirs: undefined },
            { path: 'score.reach', base: 1, ours: { value: 2, source: 'ai' }, theirs: null },
        ],
        body: [{ index: 0, base: 'А\n', ours: 'Наше\n', theirs: 'Их\n' }],
        whole: null,
    },
    {
        path: 'docs/a.artifact.html',
        status: 'conflict',
        fields: [],
        body: [],
        whole: { ours: null, theirs: '<html>' },
    },
];

function mountDialog() {
    return mount(ConflictDialog, {
        props: { conflicts, open: true },
        attachTo: document.body,
    });
}

describe('диалог конфликта', () => {
    it('показывает поля «ваше / их», фрагменты текста и файлы целиком', () => {
        const dialog = mountDialog();
        const text = document.body.textContent ?? '';
        expect(text).toContain('Конфликт синхронизации');
        expect(text).toContain('Статус');
        expect(text).toContain('in-progress');
        expect(text).toContain('in-review');
        expect(text).toContain('score.reach');
        expect(text).toContain('{"value":2,"source":"ai"}');
        expect(text).toContain('— нет —');
        expect(text).toContain('Фрагмент текста 1');
        expect(text).toContain('Оба, сначала ваше');
        expect(text).toContain('Файл удалён');
        dialog.unmount();
    });

    it('«Применить» доступно, когда решено всё, и отдаёт выбор по файлам', async () => {
        const dialog = mountDialog();
        const apply = () =>
            [...document.body.querySelectorAll('button')].find((b) =>
                /Осталось|Применить/.test(b.textContent ?? ''),
            );
        expect(apply()?.textContent).toContain('Осталось решить: 5');
        expect(apply()?.hasAttribute('disabled')).toBe(true);

        const pick = async (name: string, value: string) => {
            const input = document.body.querySelector<HTMLInputElement>(
                `input[name="${name}"][value="${value}"]`,
            );
            input?.click();
            await dialog.vm.$nextTick();
        };
        await pick('tasks/TASK-0142.md|f|status', 'theirs');
        await pick('tasks/TASK-0142.md|f|tags', 'ours');
        await pick('tasks/TASK-0142.md|f|score.reach', 'ours');
        await pick('tasks/TASK-0142.md|b|0', 'both');
        await pick('docs/a.artifact.html|w', 'theirs');
        expect(apply()?.textContent).toContain('Применить и синхронизировать');
        apply()?.click();
        await dialog.vm.$nextTick();
        expect(dialog.emitted('resolve')?.[0]).toEqual([
            {
                'tasks/TASK-0142.md': {
                    fields: { status: 'theirs', tags: 'ours', 'score.reach': 'ours' },
                    body: { 0: 'both' },
                },
                'docs/a.artifact.html': { whole: 'theirs' },
            },
        ]);
        expect(dialog.emitted('update:open')?.at(-1)).toEqual([false]);
        dialog.unmount();
    });

    it('«Отложить» закрывает без решения; новые конфликты сбрасывают выбор', async () => {
        const dialog = mountDialog();
        document.body.querySelector<HTMLInputElement>('input[value="theirs"]')?.click();
        await dialog.vm.$nextTick();
        await dialog.setProps({ conflicts: [...conflicts] });
        expect(document.body.querySelector<HTMLInputElement>('input:checked')).toBeNull();
        const later = [...document.body.querySelectorAll('button')].find((b) =>
            b.textContent?.includes('Отложить'),
        );
        later?.click();
        await dialog.vm.$nextTick();
        expect(dialog.emitted('resolve')).toBeUndefined();
        expect(dialog.emitted('update:open')?.at(-1)).toEqual([false]);
        dialog.unmount();
    });
});
