import { describe, expect, it } from 'vitest';

import { mergeFile } from '../../src';

const TASK = `---
id: TASK-0142
title: Выплаты исполнителям через СБП
type: feature
status: todo
assignee: ivan-petrov
created: 2026-10-20T09:14:00Z
updated: 2026-10-29T10:12:00Z
created_by: maria-smirnova
---
Описание.

## Критерии приёмки

- [ ] Выплата уходит после подписания акта
`;

const path = 'tasks/TASK-0142.md';

describe('слияние файла', () => {
    it('M1: соседние поля одной задачи с двух клиентов — без диалога', () => {
        const ours = TASK.replace('status: todo', 'status: in-progress').replace(
            'updated: 2026-10-29T10:12:00Z',
            'updated: 2026-11-04T08:00:00Z',
        );
        const theirs = TASK.replace('assignee: ivan-petrov', 'assignee: alexey-k').replace(
            'updated: 2026-10-29T10:12:00Z',
            'updated: 2026-11-04T07:00:00Z',
        );
        const result = mergeFile(path, TASK, ours, theirs);
        expect(result).toEqual({
            path,
            status: 'clean',
            text: TASK.replace('status: todo', 'status: in-progress')
                .replace('assignee: ivan-petrov', 'assignee: alexey-k')
                .replace('updated: 2026-10-29T10:12:00Z', 'updated: 2026-11-04T08:00:00Z'),
        });
    });

    it('поле и тело с разных сторон', () => {
        const ours = TASK.replace('status: todo', 'status: done');
        const theirs = TASK.replace('- [ ] Выплата', '- [x] Выплата');
        const result = mergeFile(path, TASK, ours, theirs);
        expect(result.status === 'clean' && result.text).toBe(
            TASK.replace('status: todo', 'status: done').replace('- [ ] Выплата', '- [x] Выплата'),
        );
    });

    it('одно поле и один абзац — что решить, и решение', () => {
        const ours = TASK.replace('status: todo', 'status: done').replace(
            'Описание.',
            'Наше описание.',
        );
        const theirs = TASK.replace('status: todo', 'status: in-review').replace(
            'Описание.',
            'Их описание.',
        );
        const result = mergeFile(path, TASK, ours, theirs);
        expect(result).toMatchObject({
            status: 'conflict',
            fields: [{ path: 'status', ours: 'done', theirs: 'in-review' }],
            body: [{ index: 0, ours: 'Наше описание.\n\n', theirs: 'Их описание.\n\n' }],
            whole: null,
        });
        const resolved = mergeFile(path, TASK, ours, theirs, {
            fields: { status: 'theirs' },
            body: { 0: 'ours' },
        });
        expect(resolved.status === 'clean' && resolved.text).toBe(
            TASK.replace('status: todo', 'status: in-review').replace(
                'Описание.',
                'Наше описание.',
            ),
        );
    });

    it('простые случаи: совпадают, меняла одна сторона', () => {
        expect(mergeFile(path, TASK, TASK, TASK)).toEqual({ path, status: 'clean', text: TASK });
        expect(mergeFile(path, TASK, TASK, 'их')).toEqual({ path, status: 'clean', text: 'их' });
        expect(mergeFile(path, TASK, 'наш', TASK)).toEqual({ path, status: 'clean', text: 'наш' });
        expect(mergeFile(path, TASK, null, TASK)).toEqual({ path, status: 'clean', text: null });
    });

    it('удалён с одной стороны и изменён с другой — выбор файла целиком', () => {
        const changed = TASK.replace('status: todo', 'status: done');
        expect(mergeFile(path, TASK, null, changed)).toEqual({
            path,
            status: 'conflict',
            fields: [],
            body: [],
            whole: { ours: null, theirs: changed },
        });
        expect(mergeFile(path, TASK, null, changed, { whole: 'ours' })).toEqual({
            path,
            status: 'clean',
            text: null,
        });
        expect(mergeFile(path, TASK, null, changed, { whole: 'theirs' })).toEqual({
            path,
            status: 'clean',
            text: changed,
        });
    });

    it('битый frontmatter и артефакт — выбор файла целиком', () => {
        expect(
            mergeFile(path, TASK, '---\na: [\n---\n', TASK.replace('todo', 'done')),
        ).toMatchObject({
            status: 'conflict',
            whole: { ours: '---\na: [\n---\n' },
        });
        expect(mergeFile('docs/a.artifact.html', 'a', 'b', 'c')).toMatchObject({
            status: 'conflict',
            whole: { ours: 'b', theirs: 'c' },
        });
    });

    it('новый файл с двух сторон — слияние полей от пустой базы', () => {
        const a = '---\ntitle: А\nstatus: draft\n---\nТекст\n';
        const b = '---\ntitle: А\nowner: ivan-petrov\n---\nТекст\n';
        const result = mergeFile('docs/new.md', null, a, b);
        expect(result.status === 'clean' && result.text).toBe(
            '---\ntitle: А\nowner: ivan-petrov\nstatus: draft\n---\nТекст\n',
        );
    });

    it('YAML-конфиг: по полям, комментарии их версии сохраняются', () => {
        const base = 'name: Pixo   # имя\nsprints:\n  capacity_sp: 20\n  length_days: 14\n';
        const ours = base.replace('capacity_sp: 20', 'capacity_sp: 25');
        const theirs = base.replace('length_days: 14', 'length_days: 10');
        const result = mergeFile('workspace.yml', base, ours, theirs);
        expect(result).toEqual({
            path: 'workspace.yml',
            status: 'clean',
            text: 'name: Pixo   # имя\nsprints:\n  capacity_sp: 25\n  length_days: 10\n',
        });
        expect(
            mergeFile('workspace.yml', base, base.replace('Pixo', 'A'), base.replace('Pixo', 'B')),
        ).toMatchObject({
            status: 'conflict',
            fields: [{ path: 'name' }],
        });
        expect(mergeFile('workspace.yml', base, 'a: [', base.replace('Pixo', 'B'))).toMatchObject({
            whole: { ours: 'a: [' },
        });
        expect(mergeFile('workspace.yml', base, '- 1\n', base.replace('Pixo', 'B'))).toMatchObject({
            status: 'conflict',
        });
    });
});
