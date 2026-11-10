import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    actionLabel,
    agentData,
    agentForm,
    agentProblems,
    agentSchema,
    agentYaml,
    latestTasks,
    launchEvent,
    newAgentForm,
    parseYaml,
    policyRows,
} from '../../src';

const DEMO = join(__dirname, '../../../../fixtures/workspace-demo');
const triageYml = readFileSync(join(DEMO, 'agents/triage.yml'), 'utf8');
const digestYml = readFileSync(join(DEMO, 'agents/digest.yml'), 'utf8');

function config(text: string) {
    const parsed = parseYaml(text);
    if (!parsed.success) throw new Error('битый yaml');
    return agentSchema.parse(parsed.file.data);
}

describe('форма агента', () => {
    it('из конфига: политика по строкам макета (неуказанные — по *), триггеры, доступ', () => {
        const form = agentForm('triage', config(triageYml), 'Инструкция');
        expect(form).toMatchObject({
            name: 'triage',
            label: 'Агент триажа',
            enabled: true,
            events: ['task.created'],
            schedule: '0 6 * * 1-5',
            manual: true,
            read: ['tasks/**', 'docs/**', 'comments/**'],
            write: ['tasks/**', 'comments/**'],
            maxChanges: 20,
            notify: ['ivan-petrov'],
            instructions: 'Инструкция',
        });
        expect(form.policy).toMatchObject({
            'task.update.tags': 'auto',
            'task.update.epic': 'review',
            'task.update.status': 'deny',
            'doc.edit': 'deny',
        });
        expect(policyRows(form)).toHaveLength(10);
        const digest = agentForm('digest', config(digestYml), '');
        expect(policyRows(digest).map((r) => r.label)).toContain('Создавать документы');
        expect(actionLabel('x.y')).toBe('x.y');
    });

    it('без правок файл не меняется; правка — точечно, комментарии на месте', () => {
        const form = agentForm('triage', config(triageYml), '');
        expect(agentYaml(form, triageYml)).toBe(triageYml);
        const edited = agentYaml(
            {
                ...form,
                enabled: false,
                policy: { ...form.policy, 'task.update.status': 'review' },
            },
            triageYml,
        );
        expect(edited).toContain('enabled: false');
        expect(edited).toContain('task.update.status: review');
        expect(edited).toContain('# кнопка на карточке задачи');
        expect(agentProblems(form, edited)).toEqual([]);
    });

    it('разрешённое действие добавляет инструменты; deny по умолчанию не пишется', () => {
        const form = agentForm('digest', config(digestYml), '');
        const data = agentData(
            { ...form, policy: { ...form.policy, 'comment.create': 'auto' } },
            parseYaml(digestYml).success
                ? (parseYaml(digestYml) as { file: { data: Record<string, unknown> } }).file.data
                : null,
        );
        expect(data.tools).toContain('comment');
        expect(data.policy).toEqual({
            'comment.create': 'auto',
            'doc.create': 'auto',
            'doc.edit': 'auto',
            '*': 'deny',
        });
    });

    it('новый агент: имя из названия, свободное; проверка формы', () => {
        const form = newAgentForm('Агент релизов', new Set(['agent-relizov']));
        expect(form.name).toBe('agent-relizov-2');
        const yaml = agentYaml(form, null);
        expect(yaml).toContain('instructions: agents/agent-relizov-2.md');
        expect(
            agentSchema.safeParse(
                parseYaml(yaml).success &&
                    (parseYaml(yaml) as { file: { data: unknown } }).file.data,
            ).success,
        ).toBe(true);
        expect(agentProblems(form, yaml)).toEqual([]);
        expect(newAgentForm('!!!', new Set()).name).toBe('agent');
        const bad = { ...form, name: 'Плохое', label: ' ', manual: false, read: [] };
        expect(agentProblems(bad, agentYaml(bad, null))).toEqual([
            'Имя файла агента — латиница, цифры и дефис',
            'Нужно название агента',
            'Нужен хотя бы один способ запуска',
            'Нужен хотя бы один путь в «Читает»',
        ]);
        // Ошибка схемы вне полей формы — с путём.
        expect(agentProblems(form, 'name: x\n')).toContain(
            'instructions: Invalid input: expected string, received undefined',
        );
    });

    it('пробный запуск: пять последних задач и текст события', () => {
        const texts = new Map(
            ['0001', '0002', '0003', '0004', '0005', '0006'].map((n, i) => [
                `tasks/TASK-${n}.md`,
                `---\nid: TASK-${n}\ntitle: Задача ${n}\ncreated: 2026-11-0${i + 1}T10:00:00Z\n---\n`,
            ]),
        );
        texts.set('tasks/_drafts/x.md', '---\nid: null\ntitle: Черновик\n---\n');
        const tasks = latestTasks(texts);
        expect(tasks.map((t) => t.id)).toEqual([
            'TASK-0006',
            'TASK-0005',
            'TASK-0004',
            'TASK-0003',
            'TASK-0002',
        ]);
        const event = launchEvent({ kind: 'trial', tasks: tasks.slice(0, 1), date: '2026-11-10' });
        expect(event).toContain('пробный запуск');
        expect(event).toContain('TASK-0006 «Задача 0006»');
        expect(event).toContain('Сегодня 2026-11-10');
        expect(launchEvent({ kind: 'trial', tasks: [] })).toContain('Задач в пространстве нет');
    });
});
