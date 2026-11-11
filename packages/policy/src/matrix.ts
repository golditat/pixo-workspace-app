import { type Access, type Role, ROLES } from '@pixo/core';

import { matchesAny } from './glob';
import { type RoleRules, roleRules } from './rules';

/** Ячейка матрицы: да, нет или оговорка («кроме ADR», «себя», «через PR»). */
export type MatrixCell = { kind: 'yes' } | { kind: 'no' } | { kind: 'note'; text: string };

export interface MatrixRow {
    label: string;
    cells: Record<Role, MatrixCell>;
}

const YES: MatrixCell = { kind: 'yes' };
const NO: MatrixCell = { kind: 'no' };
const note = (text: string): MatrixCell => ({ kind: 'note', text });

function writes(rules: RoleRules, path: string): boolean {
    return matchesAny(path, rules.paths.write) && !matchesAny(path, rules.paths.deny);
}

function cell(rules: RoleRules, row: string): MatrixCell {
    const observer = rules.role === 'observer';
    switch (row) {
        case 'read':
            return YES;
        case 'docs':
            if (!writes(rules, 'docs/a.md')) return observer ? NO : note('через PR');
            return writes(rules, 'docs/adr/a.md') ? YES : note('кроме ADR');
        case 'tasks': {
            if (!writes(rules, 'tasks/TASK-1.md')) return observer ? NO : note('через PR');
            const fields = rules.tasks.fields;
            return fields === null ||
                ['status', 'body', 'estimate'].every((f) => fields.includes(f))
                ? YES
                : note('частично');
        }
        case 'assignee':
            if (!writes(rules, 'tasks/TASK-1.md')) return observer ? NO : note('через PR');
            return rules.tasks.assignee === 'any'
                ? YES
                : rules.tasks.assignee === 'self'
                  ? note('себя')
                  : note('через PR');
        case 'priority': {
            if (observer) return NO;
            const fields = rules.tasks.fields;
            const all =
                fields === null || ['score', 'pin', 'sprint'].every((f) => fields.includes(f));
            return all && writes(rules, 'sprints/S.md') ? YES : note('через PR');
        }
        case 'agents':
            return rules.role === 'admin' || rules.role === 'lead'
                ? YES
                : rules.role === 'developer'
                  ? note('свои')
                  : NO;
        default:
            return rules.role === 'admin'
                ? note('утверждает')
                : rules.role === 'lead'
                  ? note('предлагает')
                  : NO;
    }
}

const ROWS: [string, string][] = [
    ['read', 'Читать и комментировать'],
    ['docs', 'Править документы'],
    ['tasks', 'Задачи: статус, описание, оценка'],
    ['assignee', 'Назначать исполнителя'],
    ['priority', 'Приоритет и спринты'],
    ['agents', 'Принимать предложения агентов'],
    ['config', 'Роли и агенты'],
];

/**
 * «Что может каждая роль» (экран 7): из правил ролей с донастройкой `access.yml`, так что правка
 * `roles` сразу видна. Строки — как на макете.
 */
export function roleMatrix(access: Access | null): MatrixRow[] {
    const rules = Object.fromEntries(
        ROLES.map((role) => [role, roleRules(role, access?.roles?.[role])]),
    ) as Record<Role, RoleRules>;
    return ROWS.map(([key, label]) => ({
        label,
        cells: Object.fromEntries(ROLES.map((role) => [role, cell(rules[role], key)])) as Record<
            Role,
            MatrixCell
        >,
    }));
}
