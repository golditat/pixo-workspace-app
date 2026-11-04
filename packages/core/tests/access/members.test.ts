import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    accessRoles,
    accessTitle,
    memberRows,
    parseAccessTitle,
    ROLE_LABELS,
    setMemberRole,
} from '../../src';

const ACCESS = readFileSync(
    join(__dirname, '../../../../fixtures/workspace-demo/access.yml'),
    'utf8',
);

describe('участники и доступ', () => {
    it('строки: роли, хостинг, разделы, приглашённые, без роли — в конце', () => {
        const rows = memberRows({
            accessYml: ACCESS,
            hosting: [
                { login: 'margarita-p', name: 'Маргарита П.', access: 'admin' },
                { login: 'ivan-petrov', name: 'Иван Петров', access: 'maintain' },
                { login: 'maria-smirnova', name: 'Мария Смирнова', access: 'write' },
                { login: 'alexey-k', name: 'Алексей К.', access: 'write' },
                { login: 'olga-design', name: 'Ольга', access: 'write' },
                { login: 'dmitry-ops', name: 'Дмитрий', access: 'write' },
            ],
            pending: [
                {
                    login: 'olga-design',
                    role: 'observer',
                    number: 330,
                    url: 'u',
                    author: 'ivan-petrov',
                },
            ],
            activity: new Map([['ivan-petrov', 5]]),
            workspace: 'pixo-workspace',
            sections: [{ name: 'finance', members: new Set(['margarita-p', 'ivan-petrov']) }],
        });
        expect(rows.map((r) => [r.login, r.role, r.hosting, r.pending?.number ?? null])).toEqual([
            ['margarita-p', 'admin', 'admin', null],
            ['ivan-petrov', 'lead', 'maintain', null],
            ['maria-smirnova', 'developer', 'write', null],
            ['alexey-k', 'developer', 'write', null],
            ['olga-design', 'observer', 'write', 330],
            ['dmitry-ops', null, 'write', null],
        ]);
        expect(rows[0]?.sections).toEqual([
            { name: 'pixo-workspace', locked: false },
            { name: 'finance', locked: true },
        ]);
        expect(rows[1]?.activity).toBe(5);
        expect(rows.find((r) => r.login === 'olga-design')?.invited).toBe(true);
        expect(rows[0]?.invited).toBe(false);
        expect(rows[5]?.name).toBe('Дмитрий');
        expect(ROLE_LABELS.observer).toBe('Наблюдатель');
    });

    it('роль из access.yml важнее, предложение без изменений не показывается', () => {
        const rows = memberRows({
            accessYml: ACCESS,
            hosting: [],
            pending: [{ login: 'alexey-k', role: 'developer', number: 1, url: '', author: 'x' }],
            workspace: 'w',
        });
        expect(rows.find((r) => r.login === 'alexey-k')).toMatchObject({
            pending: null,
            hosting: null,
            name: 'alexey-k',
        });
        expect(accessRoles('a: [').size).toBe(0);
        expect(accessRoles(null).size).toBe(0);
    });

    it('смена роли — точечная правка access.yml', () => {
        const next = setMemberRole(ACCESS, 'alexey-k', 'lead');
        const diff = ACCESS.split('\n').filter((line, i) => line !== next.split('\n')[i]);
        expect(diff).toHaveLength(1);
        expect(accessRoles(next).get('alexey-k')).toBe('lead');
        const added = setMemberRole(ACCESS, 'olga-design', 'observer');
        expect(accessRoles(added).get('olga-design')).toBe('observer');
        expect(added).toContain(
            '  alexey-k:       { role: developer }\n  olga-design:    { role: observer }\nroles:',
        );
        expect(setMemberRole('members:\n  a: { role: admin }\n', 'bob', 'lead')).toBe(
            'members:\n  a: { role: admin }\n  bob: { role: lead }\n',
        );
        expect(setMemberRole('members: { a: { role: admin } }\n', 'b', 'lead')).toContain('b:');
        const removed = setMemberRole(ACCESS, 'maria-smirnova', null);
        expect(accessRoles(removed).has('maria-smirnova')).toBe(false);
        expect(removed).toContain('roles:');
        expect(ACCESS.split('\n').length - removed.split('\n').length).toBe(1);
        expect(() => setMemberRole('a: [', 'x', 'lead')).toThrow('access.yml не читается');
    });

    it('заголовок MR смены роли', () => {
        expect(accessTitle('olga-design', 'observer')).toBe('access: olga-design → observer');
        expect(parseAccessTitle('access: olga-design → observer')).toEqual({
            login: 'olga-design',
            role: 'observer',
        });
        expect(parseAccessTitle(accessTitle('x', null))).toEqual({ login: 'x', role: null });
        expect(parseAccessTitle('access: x → king')).toBeNull();
        expect(parseAccessTitle('fix: other')).toBeNull();
    });
});
