import { describe, expect, it } from 'vitest';

import { checkWorkspace, DEMO_DIR, extractLinks, readWorkspace } from '../src';

const demo = readWorkspace(DEMO_DIR);

function broken(patch: Record<string, string | undefined>): string[] {
    const files = new Map(demo);
    for (const [path, text] of Object.entries(patch)) {
        if (text === undefined) files.delete(path);
        else files.set(path, text);
    }
    return checkWorkspace(files).map((i) => `${i.path}: ${i.message}`);
}

function replace(path: string, from: string, to: string): Record<string, string> {
    return { [path]: (demo.get(path) ?? '').replace(from, to) };
}

describe('проверка целостности ловит ошибки', () => {
    it.each([
        ['нет workspace.yml', { 'workspace.yml': undefined }, 'Нет workspace.yml'],
        ['битый YAML', { 'access.yml': 'members: [' }, 'access.yml'],
        [
            'файл не по схеме',
            replace('tasks/TASK-0142.md', 'status: in-progress', 'status: archived'),
            'status',
        ],
        [
            'неканонический файл всё равно round-trip',
            replace('tasks/TASK-0142.md', 'type: feature', 'type:   feature'),
            '__none__',
        ],
        [
            'нет спринта',
            replace('tasks/TASK-0142.md', 'sprint: 2026-S22', 'sprint: 2026-S99'),
            'Нет спринта 2026-S99',
        ],
        [
            'нет блокера',
            replace('tasks/TASK-0142.md', 'blocked_by: [TASK-0139]', 'blocked_by: [TASK-0999]'),
            'нет задачи TASK-0999',
        ],
        [
            'эпик — несуществующая задача',
            replace('tasks/TASK-0142.md', 'epic: EPIC-007', 'epic: TASK-0998'),
            'epic: нет задачи',
        ],
        [
            'исполнитель не в access.yml',
            replace('tasks/TASK-0142.md', 'assignee: ivan-petrov', 'assignee: stranger'),
            'assignee: stranger',
        ],
        [
            'автор-агент без конфига',
            replace('tasks/TASK-0142.md', 'created_by: maria-smirnova', 'created_by: agent:ghost'),
            'created_by',
        ],
        [
            'битая ссылка',
            replace('docs/payouts/commission.md', '[[sbp-spec]]', '[[no-such-doc]]'),
            '[[no-such-doc]]',
        ],
        [
            'битая ссылка на задачу и черновик',
            replace(
                'docs/glossary.md',
                'Теги задач',
                '[[TASK-0999]] [[draft:01ABC]] [[docs/none]]',
            ),
            '[[draft:01ABC]]',
        ],
        [
            'комментарий к несуществующей задаче',
            {
                'comments/TASK-0999/20261028T134000Z-alexey-k.md': demo.get(
                    'comments/TASK-0161/20261027T101500Z-alexey-k.md',
                ),
            },
            'несуществующему',
        ],
        [
            'автор комментария неизвестен',
            replace(
                'comments/TASK-0161/20261027T101500Z-alexey-k.md',
                'author: alexey-k',
                'author: stranger',
            ),
            'author',
        ],
        [
            'ответ на несуществующий комментарий',
            replace(
                'comments/TASK-0142/20261029T080500Z-ivan-petrov.md',
                'reply_to: 20261028T134000Z-maria-smirnova',
                'reply_to: 20261028T000000Z-x',
            ),
            'reply_to',
        ],
        ['нет инструкции агента', { 'agents/triage.md': undefined }, 'Нет инструкции'],
        [
            'notify не участник',
            replace('agents/triage.yml', 'notify: [ivan-petrov]', 'notify: [stranger]'),
            'notify',
        ],
        [
            'владелец документа не участник',
            replace('docs/glossary.md', 'owner: ivan-petrov', 'owner: stranger'),
            'owner',
        ],
        [
            'артефакт с внешним скриптом',
            replace(
                'docs/payouts/payout-calculator.artifact.html',
                '<style>',
                '<script src="https://cdn.example.com/x.js"></script><style>',
            ),
            'script src',
        ],
        [
            'артефакт без метаданных',
            { 'docs/payouts/payout-calculator.artifact.html': '<html></html>' },
            'artifact-meta',
        ],
        [
            'цикл блокеров',
            replace(
                'tasks/TASK-0139.md',
                'related: [TASK-0161]',
                'blocked_by: [TASK-0142]\nrelated: [TASK-0161]',
            ),
            'Цикл blocked_by',
        ],
    ])('%s', (_name, patch, text) => {
        const issues = broken(patch).join('\n');
        if (text === '__none__') expect(issues).toBe('');
        else expect(issues).toContain(text);
    });

    it('неоднозначное короткое имя', () => {
        const issues = broken({ 'docs/archive/commission.md': '# Старый расчёт\n' }).join('\n');
        expect(issues).toContain('неоднозначная ссылка [[commission]]');
    });
});

describe('ссылки в Markdown', () => {
    it('находит ссылки, встраивания и заголовки, пропускает код', () => {
        const body = [
            'См. [[sbp-spec]], [[sbp-spec#Поток выплаты]] и [[TASK-0142|задачу]].',
            '![[payout-calculator.artifact]]',
            'Код: `[[не-ссылка]]`',
            '```',
            '[[тоже-не-ссылка]]',
            '```',
            '~~~~',
            '~~~',
            '[[и-это]]',
            '~~~~',
        ].join('\n');
        expect(extractLinks(body)).toEqual([
            'sbp-spec',
            'sbp-spec',
            'TASK-0142',
            'payout-calculator.artifact',
        ]);
    });
});
