import { describe, expect, it } from 'vitest';

import {
    activeSprints,
    branchCommand,
    codeChip,
    type CodeEvent,
    codeForTask,
    codePhrase,
    DEFAULT_STATUSES,
    gitStatusMove,
    messengerLines,
    messengerText,
    taskIdsIn,
} from '../../src';

const event = (patch: Partial<CodeEvent>): CodeEvent => ({
    kind: 'mr',
    repo: 'pixo/pixo-backend',
    ref: '!12',
    title: 'TASK-0142: выплаты',
    url: 'https://gitlab.example/mr/12',
    state: 'open',
    author: 'ivan-petrov',
    time: 1_000,
    tasks: ['TASK-0142'],
    ...patch,
});

describe('кодовые репозитории', () => {
    it('номера задач в ветках и заголовках', () => {
        expect(taskIdsIn('feature/TASK-0142-sbp')).toEqual(['TASK-0142']);
        expect(taskIdsIn('fix task-142 и TASK-0139, TASK-0142')).toEqual([
            'TASK-0142',
            'TASK-0139',
        ]);
        expect(taskIdsIn('MYTASK-0142, TASK-01420x')).toEqual([]);
        expect(taskIdsIn('PX-7 готово', 'PX')).toEqual(['PX-0007']);
    });

    it('события задачи, плашка, фразы, команда ветки', () => {
        const list = [
            event({ kind: 'branch', ref: 'feature/TASK-0142-sbp', state: null, time: 1 }),
            event({ time: 5 }),
            event({ ref: '!13', tasks: ['TASK-0139'] }),
        ];
        expect(codeForTask(list, 'TASK-0142').map((e) => e.kind)).toEqual(['mr', 'branch']);
        expect(codeChip(codeForTask(list, 'TASK-0142'))).toEqual({
            text: 'MR !12 · открыт',
            url: 'https://gitlab.example/mr/12',
        });
        expect(codeChip([list[0]!])).toBeNull();
        expect(codePhrase(list[0]!)).toBe('создал ветку feature/TASK-0142-sbp в pixo-backend');
        expect(codePhrase(event({ state: 'merged' }))).toBe(
            'смёржил MR !12 в pixo-backend: «TASK-0142: выплаты»',
        );
        expect(codePhrase(event({ kind: 'commit', ref: 'abc1234', title: 'fix' }))).toBe(
            'коммит abc1234 в pixo-backend: «fix»',
        );
        expect(branchCommand('TASK-0142', 'Выплаты исполнителям через СБП')).toBe(
            'git checkout -b feature/TASK-0142-vyplaty-ispolnitelyam-cherez-sbp',
        );
        expect(branchCommand('TASK-1', '!!!')).toBe('git checkout -b feature/TASK-1');
    });

    it('правило статусов: только вперёд; закрыть задачу, которую ждут, нельзя', () => {
        const branch = event({ kind: 'branch', ref: 'feature/x', state: null });
        const open = event({});
        const merged = event({ state: 'merged' });
        const move = (status: string, events: CodeEvent[], blocking = false) =>
            gitStatusMove({ status, blocking }, events, DEFAULT_STATUSES);
        expect(move('todo', [branch])).toEqual({
            to: 'in-progress',
            reason: 'создана ветка feature/x в pixo-backend',
        });
        expect(move('in-progress', [branch, open])).toEqual({
            to: 'in-review',
            reason: 'открыт MR !12 в pixo-backend',
        });
        expect(move('in-review', [merged])?.to).toBe('done');
        expect(move('in-review', [merged], true)).toBeNull();
        expect(move('todo', [merged], true)?.to).toBe('in-progress');
        expect(move('in-review', [branch])).toBeNull();
        expect(move('done', [open])).toBeNull();
        expect(move('нет', [open])).toBeNull();
        // Переход запрещён transitions — шаг пропускается.
        expect(
            gitStatusMove({ status: 'todo', blocking: false }, [open], DEFAULT_STATUSES, {
                todo: ['in-progress'],
            })?.to,
        ).toBe('in-progress');
    });
});

describe('сообщения в чат команды', () => {
    const task = (extra: string) =>
        `---\nid: TASK-0142\ntitle: Выплаты\ntype: feature\n${extra}---\nТело.\n`;

    it('назначение, статус в активном спринте, упоминание', () => {
        const lines = messengerLines({
            changes: new Map([
                [
                    'tasks/TASK-0142.md',
                    {
                        before: task('status: todo\nsprint: S1\n'),
                        after: task('status: in-progress\nassignee: maria-smirnova\nsprint: S1\n'),
                    },
                ],
                [
                    'tasks/TASK-0150.md',
                    {
                        before: task('status: todo\nsprint: S0\n').replace('0142', '0150'),
                        after: task('status: done\nsprint: S0\n').replace('0142', '0150'),
                    },
                ],
                [
                    'comments/TASK-0142/20261111T100000Z-ivan-petrov.md',
                    {
                        before: null,
                        after: '---\nauthor: ivan-petrov\ncreated: 2026-11-11T10:00:00Z\n---\n@margarita-p глянь, пожалуйста. @ivan-petrov\n',
                    },
                ],
                ['tasks/TASK-0160.md', { before: task(''), after: null }],
            ]),
            statuses: DEFAULT_STATUSES,
            activeSprints: new Set(['S1']),
            author: 'ivan-petrov',
        });
        expect(lines).toEqual([
            'ivan-petrov упомянул @margarita-p в TASK-0142: «@margarita-p глянь, пожалуйста. @ivan-petrov»',
            'TASK-0142 «Выплаты»: исполнитель — @maria-smirnova (ivan-petrov)',
            'TASK-0142 «Выплаты»: К работе → В работе (ivan-petrov)',
        ]);
        expect(messengerText('Pixo', lines.slice(0, 1), 'https://x/commit')).toBe(
            'Pixo: изменения в main\n• ivan-petrov упомянул @margarita-p в TASK-0142: «@margarita-p глянь, пожалуйста. @ivan-petrov»\nhttps://x/commit',
        );
    });

    it('активные спринты по файлам', () => {
        expect(
            activeSprints(
                new Map([
                    ['sprints/S1.md', '---\nid: S1\nstatus: active\n---\n'],
                    ['sprints/S0.md', '---\nid: S0\nstatus: closed\n---\n'],
                    ['docs/a.md', '---\nstatus: active\n---\n'],
                ]),
            ),
        ).toEqual(new Set(['S1']));
    });
});
