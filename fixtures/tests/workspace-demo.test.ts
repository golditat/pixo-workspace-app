import {
    canonicalMarkdown,
    detectFileKind,
    fieldOrderFor,
    parseMarkdown,
    parseYaml,
    type Workspace,
} from '@pixo/core';
import { describe, expect, it } from 'vitest';

import { checkWorkspace, DEMO_DIR, readWorkspace } from '../src';

const files = readWorkspace(DEMO_DIR);

function data(path: string): Record<string, unknown> {
    const text = files.get(path) ?? '';
    const parsed = path.endsWith('.yml') ? parseYaml(text) : parseMarkdown(text);
    if (!parsed.success) throw new Error(path);
    return parsed.file.data;
}

describe('workspace-demo', () => {
    it('все файлы проходят схемы, round-trip байт-в-байт и ссылки между файлами', () => {
        expect(checkWorkspace(files)).toEqual([]);
    });

    it('есть файлы каждого типа', () => {
        const kinds = new Set([...files.keys()].map(detectFileKind));
        for (const kind of [
            'workspace',
            'access',
            'agent',
            'task',
            'task-draft',
            'comment',
            'sprint',
            'doc',
            'artifact',
        ]) {
            expect(kinds, kind).toContain(kind);
        }
    });

    // Задачи, комментарии и спринты пишет приложение — они уже в каноническом виде.
    it.each([...files.keys()].filter((p) => /^(tasks|comments|sprints)\//.test(p)))(
        '%s — канонический',
        (path) => {
            const parsed = parseMarkdown(files.get(path) ?? '');
            if (!parsed.success) throw new Error(path);
            expect(canonicalMarkdown(parsed.file, fieldOrderFor(path))).toBe(files.get(path));
        },
    );
});

describe('workspace-demo совпадает с макетами', () => {
    it('доска: задачи спринта 2026-S22 по колонкам', () => {
        const columns: Record<string, string[]> = {};
        for (const path of files.keys()) {
            if (!/^tasks\/TASK-\d+\.md$/.test(path)) continue;
            const task = data(path);
            if (task.sprint !== '2026-S22') continue;
            (columns[String(task.status)] ??= []).push(String(task.id));
        }
        expect(columns).toEqual({
            todo: ['TASK-0147', 'TASK-0151'],
            'in-progress': ['TASK-0142', 'TASK-0158', 'TASK-0161'],
            'in-review': ['TASK-0139', 'TASK-0144'],
            done: ['TASK-0131', 'TASK-0133', 'TASK-0136'],
        });
    });

    it('спринт 2026-S22: 19 из 20 SP', () => {
        const estimates = [...files.keys()]
            .filter((p) => /^tasks\/TASK-\d+\.md$/.test(p))
            .map(data)
            .filter((t) => t.sprint === '2026-S22')
            .reduce((sum, t) => sum + (typeof t.estimate === 'number' ? t.estimate : 0), 0);
        expect(estimates).toBe(19);
        expect(data('sprints/2026-S22.md')).toMatchObject({
            capacity_sp: 20,
            status: 'active',
            end: '2026-11-12',
        });
    });

    it('бэклог: оценки RICE дают баллы с макета', () => {
        const value = (v: unknown) => (typeof v === 'number' ? v : (v as { value: number }).value);
        const rice = (id: string) => {
            const s = data(`tasks/${id}.md`).score as Record<string, unknown>;
            return Math.round(
                (value(s.reach) * value(s.impact) * value(s.confidence)) / value(s.effort),
            );
        };
        expect({
            'TASK-0139': rice('TASK-0139'),
            'TASK-0142': rice('TASK-0142'),
            'TASK-0151': rice('TASK-0151'),
            'TASK-0147': rice('TASK-0147'),
            'TASK-0155': rice('TASK-0155'),
            'TASK-0160': rice('TASK-0160'),
            'TASK-0163': rice('TASK-0163'),
        }).toEqual({
            'TASK-0139': 133,
            'TASK-0142': 128,
            'TASK-0151': 100,
            'TASK-0147': 90,
            'TASK-0155': 48,
            'TASK-0160': 23,
            'TASK-0163': 10,
        });
        expect(data('tasks/TASK-0158.md').pin).toEqual({
            rank: 1,
            reason: 'Срок аудита 15 ноября',
        });
    });

    it('4 оценки от ИИ', () => {
        let count = 0;
        for (const path of files.keys()) {
            if (!path.startsWith('tasks/')) continue;
            const score = (data(path).score ?? {}) as Record<string, unknown>;
            count += Object.values(score).filter((v) => typeof v === 'object').length;
        }
        expect(count).toBe(4);
    });

    it('документ «СБП — спецификация»: title для дерева, заголовок страницы в тексте', () => {
        const text = files.get('docs/payouts/sbp-spec.md') ?? '';
        expect(data('docs/payouts/sbp-spec.md')).toMatchObject({
            title: 'СБП — спецификация',
            owner: 'ivan-petrov',
        });
        expect(text).toContain('# Выплаты исполнителям через СБП');
    });

    it('обратные ссылки на «СБП — спецификация» из документов и спринта', () => {
        const linking = [...files.entries()]
            .filter(
                ([path, text]) =>
                    path !== 'docs/payouts/sbp-spec.md' && text.includes('[[sbp-spec]]'),
            )
            .map(([path]) => path)
            .filter((path) => !path.startsWith('tasks/'));
        expect(linking).toEqual(
            expect.arrayContaining([
                'docs/payouts/commission.md',
                'docs/payouts/requisites.md',
                'docs/adr/ADR-007-payout-provider.md',
                'sprints/2026-S22.md',
            ]),
        );
    });

    it('люди и агенты как на экранах доступа и агентов', () => {
        expect(data('access.yml').members).toEqual({
            'margarita-p': { role: 'admin' },
            'ivan-petrov': { role: 'lead' },
            'maria-smirnova': { role: 'developer' },
            'alexey-k': { role: 'developer' },
        });
        // Встроенные агенты (P-34) — те же, что в шаблоне пространства, все включены.
        for (const name of ['triage', 'statuses', 'decomposition', 'digest'])
            expect(data(`agents/${name}.yml`).enabled).toBe(true);
        expect(data('agents/triage.yml').policy).toMatchObject({
            'task.update.epic': 'review',
            '*': 'deny',
        });
        const ws = data('workspace.yml') as Workspace;
        // Раздел finance подключён (экран 7), но его файлов в демо нет — только запрет для ИИ.
        expect(ws.sections).toEqual([{ path: 'finance', repo: 'pixo/pixo-workspace-finance' }]);
        expect(files.get('.aiignore')).toContain('finance/**');
    });
});
