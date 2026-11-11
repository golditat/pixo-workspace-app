import {
    canonicalYaml,
    COMMENT_FIELD_ORDER,
    createMarkdown,
    DOC_FIELD_ORDER,
    serializeMarkdown,
    SPRINT_FIELD_ORDER,
    TASK_FIELD_ORDER,
    WORKSPACE_KEY_ORDER,
} from '@pixo/core';

import type { WorkspaceFiles } from './files';

export interface LargeOptions {
    /** Сколько файлов всего; по умолчанию 10 000 (бюджеты НФТ). */
    files?: number;
    /** Зерно генератора: одно зерно — одинаковые файлы байт-в-байт. */
    seed?: number;
}

/** Детерминированный генератор случайных чисел (mulberry32). */
export function createRandom(seed: number) {
    let state = seed >>> 0;
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    const chance = (p: number) => next() < p;
    return { next, int, pick, chance };
}

type Random = ReturnType<typeof createRandom>;

const PEOPLE = [
    'margarita-p',
    'ivan-petrov',
    'maria-smirnova',
    'alexey-k',
    'olga-design',
    'dmitry-ops',
    'anna-qa',
    'pavel-back',
    'elena-front',
    'sergey-data',
    'nina-pm',
    'oleg-mobile',
] as const;
const DEVELOPERS = PEOPLE.slice(2);
const AGENTS = ['triage', 'statuses', 'decomposition', 'digest'] as const;
const AREAS = [
    'payouts',
    'safe-deal',
    'mediation',
    'matching',
    'chat',
    'billing',
    'mobile',
    'infra',
] as const;
const TAGS = [
    'выплаты',
    'сбп',
    'претензии',
    'подбор',
    'чат',
    'безопасность',
    'мобильное',
    'отчёты',
] as const;
const STATUSES = ['backlog', 'todo', 'in-progress', 'in-review', 'done'] as const;
const STATUS_WEIGHTS = [0.3, 0.15, 0.1, 0.05, 0.4];
const TYPES = ['feature', 'bug', 'chore'] as const;
const DOC_TYPES = ['spec', 'adr', 'runbook', 'note', 'postmortem'] as const;
const WORDS = (
    'выплата исполнитель заказчик акт приёмка комиссия сделка претензия медиатор проект чат ' +
    'уведомление подписка ставка банк реквизиты телефон срок таймер отчёт страница сервис ' +
    'очередь повтор ошибка проверка данные доступ шифрование аудит спринт задача оценка'
).split(' ');

const EPOCH = Date.UTC(2025, 10, 3);
const DAY = 86_400_000;

function iso(ms: number): string {
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function sentence(random: Random): string {
    const words = Array.from({ length: random.int(6, 14) }, () => random.pick(WORDS));
    const text = words.join(' ');
    return `${text[0]?.toUpperCase() ?? ''}${text.slice(1)}.`;
}

function paragraph(random: Random, sentences: number): string {
    return Array.from({ length: sentences }, () => sentence(random)).join(' ');
}

function taskId(n: number): string {
    return `TASK-${String(n).padStart(4, '0')}`;
}

/** Части пространства при заданном числе файлов; сумма = `files`. */
export function planLarge(files: number) {
    const fixed = 12; // workspace.yml, access.yml, CLAUDE.md, .aiignore, 4 агента × 2 файла
    const sprints = 26;
    const rest = Math.max(files - fixed - sprints, 0);
    const tasks = Math.max(Math.round(rest * 0.4), 1);
    const drafts = Math.round(rest * 0.01);
    const artifacts = Math.round(rest * 0.01);
    const comments = Math.round(rest * 0.25);
    const docs = Math.max(rest - tasks - drafts - artifacts - comments, 0);
    return { fixed, sprints, tasks, drafts, artifacts, comments, docs };
}

/** Генерирует большое пространство в памяти. Все файлы проходят схемы и round-trip. */
export function generateLargeWorkspace(options: LargeOptions = {}): WorkspaceFiles {
    const total = options.files ?? 10_000;
    if (total < 60) throw new RangeError('Нужно хотя бы 60 файлов');
    const random = createRandom(options.seed ?? 1);
    const plan = planLarge(total);
    const files: WorkspaceFiles = new Map();
    const md = (
        path: string,
        data: Record<string, unknown>,
        body: string,
        order: readonly string[],
    ) => files.set(path, serializeMarkdown(createMarkdown(data, body), order));

    files.set(
        'workspace.yml',
        canonicalYaml(
            {
                version: 1,
                name: 'Pixo Large',
                task_prefix: 'TASK',
                statuses: [
                    { id: 'backlog', label: 'Бэклог', tone: 'neutral' },
                    { id: 'todo', label: 'К работе', tone: 'primary' },
                    { id: 'in-progress', label: 'В работе', tone: 'success' },
                    { id: 'in-review', label: 'На ревью', tone: 'violet' },
                    { id: 'done', label: 'Готово', tone: 'neutral', final: true },
                ],
                types: [...TYPES],
                prioritization: {
                    framework: 'rice',
                    fields: {
                        reach: { label: 'Охват', min: 0 },
                        impact: { label: 'Влияние', enum: [0.25, 0.5, 1, 2, 3] },
                        confidence: { label: 'Уверенность', enum: [0.5, 0.8, 1] },
                        effort: { label: 'Усилия', min: 0.5 },
                    },
                },
                sprints: { length_days: 14, capacity_sp: 40 },
            },
            WORKSPACE_KEY_ORDER,
        ),
    );
    files.set(
        'access.yml',
        canonicalYaml(
            {
                members: Object.fromEntries(
                    PEOPLE.map((login, i) => [
                        login,
                        { role: i === 0 ? 'admin' : i === 1 ? 'lead' : 'developer' },
                    ]),
                ),
            },
            ['members', 'roles'],
        ),
    );
    files.set('CLAUDE.md', '# Правила для агентов\n\nСгенерированное пространство для замеров.\n');
    files.set('.aiignore', 'finance/**\n**/secrets/**\n**/*.key\n');
    for (const name of AGENTS) {
        files.set(
            `agents/${name}.yml`,
            canonicalYaml(
                {
                    name: `Агент ${name}`,
                    enabled: true,
                    instructions: `agents/${name}.md`,
                    triggers: [{ manual: true }],
                    access: { read: ['tasks/**', 'docs/**'] },
                    tools: ['search', 'read_task'],
                    policy: { '*': 'deny' },
                },
                ['name', 'enabled', 'instructions', 'triggers', 'access', 'tools', 'policy'],
            ),
        );
        files.set(`agents/${name}.md`, `${paragraph(random, 2)}\n`);
    }

    const sprintIds: string[] = [];
    for (let i = 0; i < plan.sprints; i += 1) {
        const id = `2026-S${String(i + 1).padStart(2, '0')}`;
        sprintIds.push(id);
        const start = EPOCH + i * 14 * DAY;
        const status =
            i < plan.sprints - 2 ? 'closed' : i === plan.sprints - 2 ? 'active' : 'planned';
        md(
            `sprints/${id}.md`,
            {
                id,
                start: iso(start).slice(0, 10),
                end: iso(start + 13 * DAY).slice(0, 10),
                goal: sentence(random),
                capacity_sp: 40,
                status,
            },
            `## Цели\n\n${paragraph(random, 2)}\n`,
            SPRINT_FIELD_ORDER,
        );
    }

    const docNames: string[] = [];
    for (let i = 1; i <= plan.docs; i += 1) docNames.push(`doc-${String(i).padStart(5, '0')}`);
    const docPath = (i: number) => `docs/${AREAS[i % AREAS.length]}/${docNames[i] ?? ''}.md`;

    for (let n = 1; n <= plan.tasks; n += 1) {
        const id = taskId(n);
        const created = EPOCH + random.int(0, 360) * DAY + random.int(0, 86_399) * 1000;
        const status = weighted(random, STATUSES, STATUS_WEIGHTS);
        const data: Record<string, unknown> = {
            id,
            title: sentence(random).slice(0, 150),
            type: random.pick(TYPES),
            status,
        };
        if (random.chance(0.8)) data.assignee = random.pick(DEVELOPERS);
        if (random.chance(0.5)) data.epic = `EPIC-${String(random.int(1, 30)).padStart(3, '0')}`;
        if (n > 10 && random.chance(0.1)) data.parent = taskId(random.int(1, n - 1));
        if (status !== 'backlog' && random.chance(0.7)) data.sprint = random.pick(sprintIds);
        if (random.chance(0.7)) data.estimate = random.pick([0.5, 1, 2, 3, 5, 8, 13]);
        if (random.chance(0.2)) data.due = iso(created + random.int(7, 60) * DAY).slice(0, 10);
        // Блокеры только среди более ранних задач — циклов нет.
        if (n > 10 && random.chance(0.15)) data.blocked_by = uniqueIds(random, n, random.int(1, 2));
        if (n > 10 && random.chance(0.2)) data.related = uniqueIds(random, n, random.int(1, 3));
        if (random.chance(0.6)) data.tags = [...new Set([random.pick(TAGS), random.pick(TAGS)])];
        if (random.chance(0.6)) {
            data.score = {
                reach: random.int(10, 1000),
                impact: random.pick([0.25, 0.5, 1, 2, 3]),
                confidence: random.chance(0.2)
                    ? { value: random.pick([0.5, 0.8, 1]), source: 'ai' }
                    : random.pick([0.5, 0.8, 1]),
                effort: random.pick([0.5, 1, 2, 3, 5, 8]),
            };
        }
        if (n <= 5) data.pin = { rank: n, reason: sentence(random) };
        data.created = iso(created);
        data.updated = iso(created + random.int(0, 30) * DAY);
        data.created_by = random.chance(0.1) ? `agent:${random.pick(AGENTS)}` : random.pick(PEOPLE);
        const links =
            plan.docs > 0 && random.chance(0.5)
                ? `\n\nСм. [[${docNames[random.int(0, plan.docs - 1)] ?? ''}]].`
                : '';
        md(
            `tasks/${id}.md`,
            data,
            `${paragraph(random, random.int(1, 6))}${links}\n\n## Критерии приёмки\n\n- [ ] ${sentence(random)}\n- [x] ${sentence(random)}\n`,
            TASK_FIELD_ORDER,
        );
    }

    for (let i = 0; i < plan.drafts; i += 1) {
        const ulid = ulidFor(random);
        const created = iso(EPOCH + 365 * DAY + i * 60_000);
        md(
            `tasks/_drafts/${ulid}.md`,
            {
                id: null,
                title: sentence(random).slice(0, 150),
                type: 'feature',
                status: 'backlog',
                created,
                updated: created,
                created_by: random.pick(PEOPLE),
            },
            `${paragraph(random, 2)}\n`,
            TASK_FIELD_ORDER,
        );
    }

    let commentClock = EPOCH;
    for (let i = 0; i < plan.comments; i += 1) {
        commentClock += random.int(1, 3600) * 1000;
        const stamp = iso(commentClock).replace(/[-:]/g, '');
        const author = random.chance(0.1) ? `agent:${random.pick(AGENTS)}` : random.pick(PEOPLE);
        const onDoc = plan.docs > 0 && random.chance(0.2);
        const dir = onDoc
            ? `docs/${docPath(random.int(0, plan.docs - 1)).slice(5, -3)}`
            : taskId(random.int(1, plan.tasks));
        md(
            `comments/${dir}/${stamp}-${author.replace(':', '-')}.md`,
            { author, created: iso(commentClock) },
            `${paragraph(random, random.int(1, 3))}\n`,
            COMMENT_FIELD_ORDER,
        );
    }

    for (let i = 0; i < plan.docs; i += 1) {
        const body = [
            `# ${sentence(random).slice(0, -1)}`,
            paragraph(random, random.int(2, 8)),
            `## ${sentence(random).slice(0, -1)}`,
            paragraph(random, random.int(2, 10)),
            `Задачи: [[${taskId(random.int(1, plan.tasks))}]], [[${taskId(random.int(1, plan.tasks))}]].`,
            i > 0 ? `Связано с [[${docNames[random.int(0, i - 1)] ?? ''}]].` : '',
        ]
            .filter(Boolean)
            .join('\n\n');
        const data: Record<string, unknown> = random.chance(0.8)
            ? {
                  title: sentence(random).slice(0, -1),
                  type: random.pick(DOC_TYPES),
                  owner: random.pick(PEOPLE),
                  status: 'active',
              }
            : {};
        md(docPath(i), data, `${body}\n`, DOC_FIELD_ORDER);
    }

    for (let i = 0; i < plan.artifacts; i += 1) {
        const area = AREAS[i % AREAS.length] ?? 'payouts';
        const meta = {
            title: `Дашборд ${i + 1}`,
            kind: 'dashboard',
            data: ['tasks'],
            prompt: [sentence(random)],
            created_by: random.pick(PEOPLE),
        };
        files.set(
            `docs/${area}/dashboard-${String(i + 1).padStart(4, '0')}.artifact.html`,
            `<!doctype html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<script type="application/json" id="artifact-meta">\n${JSON.stringify(meta, null, 2)}\n</script>\n</head>\n<body>\n<div id="root"></div>\n<script>workspace.tasks({ status: 'in-progress' });</script>\n</body>\n</html>\n`,
        );
    }

    return files;
}

function weighted<T>(random: Random, items: readonly T[], weights: readonly number[]): T {
    let roll = random.next();
    for (const [i, item] of items.entries()) {
        roll -= weights[i] ?? 0;
        if (roll < 0) return item;
    }
    return items[items.length - 1] as T;
}

function uniqueIds(random: Random, below: number, count: number): string[] {
    const ids = new Set<string>();
    while (ids.size < count) ids.add(taskId(random.int(1, below - 1)));
    return [...ids];
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulidFor(random: Random): string {
    return Array.from({ length: 26 }, (_, i) => (i === 0 ? '0' : random.pick([...CROCKFORD]))).join(
        '',
    );
}
