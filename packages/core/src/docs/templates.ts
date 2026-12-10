/**
 * Шаблоны документов с формой (E-03): человек выбирает заготовку, заполняет несколько полей,
 * документ собирается по каноническому виду. Репозиторные `templates/*.md` никуда не деваются —
 * они по-прежнему копируются как есть, а формы — встроенные, для частых случаев.
 */

import { createMarkdown,serializeMarkdown } from '../format/markdown';
import { DOC_FIELD_ORDER } from '../schema/doc';
import { slugify, uniquePath } from '../tree/ops';

/** Новый документ из формы шаблона: путь и готовый текст (канонический frontmatter). */
export function planCreateFromTemplate(
    dir: string,
    title: string,
    existing: ReadonlySet<string>,
    template: DocTemplate,
    values: DocValues,
    today: string,
): { path: string; text: string } | { error: string } {
    const filled = templateValues(template, values, today);
    if (!filled.ok) return { error: filled.error };
    const clean = title.trim() || template.label;
    const built = template.build(filled.filled, today);
    const data = { ...built.data, title: clean };
    return {
        path: uniquePath(dir, slugify(clean), existing),
        text: serializeMarkdown(createMarkdown(data, built.body), DOC_FIELD_ORDER),
    };
}

export interface DocTemplateField {
    key: string;
    label: string;
    /** Однострочное, многострочное, дата (по умолчанию сегодня), список — по строке на элемент. */
    kind: 'line' | 'text' | 'date' | 'list';
    required?: boolean;
    placeholder?: string;
}

export interface DocTemplate {
    id: string;
    label: string;
    /** Одна строка — под названием шаблона в диалоге. */
    detail: string;
    fields: readonly DocTemplateField[];
    /** Собрать документ из заполненной формы. `today` — `YYYY-MM-DD`. */
    build(
        values: Readonly<Record<string, string>>,
        today: string,
    ): {
        data: Record<string, unknown>;
        body: string;
    };
}

export type DocValues = Readonly<Record<string, string>>;

/** Значения формы: пустые обязательные — ошибка; дата без значения — сегодня. */
export function templateValues(
    template: DocTemplate,
    values: DocValues,
    today: string,
): { ok: true; filled: Record<string, string> } | { ok: false; error: string } {
    const filled: Record<string, string> = {};
    for (const field of template.fields) {
        const raw = (values[field.key] ?? '').trim();
        if (!raw) {
            if (field.required) return { ok: false, error: `Заполните «${field.label}»` };
            if (field.kind === 'date') filled[field.key] = today;
            continue;
        }
        filled[field.key] = raw;
    }
    return { ok: true, filled };
}

const multiline = (value: string): string => value.trim();

/** Список: каждая строка — элемент; пустые строки пропадают. */
function listItems(value: string): string[] {
    return value
        .split('\n')
        .map((line) => line.replace(/^[-*]\s*/, '').trim())
        .filter(Boolean);
}

/** Отчёт: что сделали, что дальше, что тревожно. */
const REPORT: DocTemplate = {
    id: 'report',
    label: 'Отчёт',
    detail: 'Итоги периода: сделано, дальше, риски.',
    fields: [
        {
            key: 'owner',
            label: 'Владелец — логин',
            kind: 'line',
            required: true,
            placeholder: 'maria-smirnova',
        },
        { key: 'period', label: 'Период', kind: 'line', placeholder: 'декабрь 2026' },
    ],
    build(values, today) {
        return {
            data: { type: 'report', owner: values.owner, created: today },
            body: [
                `# Отчёт${values.period ? ` — ${values.period}` : ''}`,
                '',
                '## Сделано',
                '',
                '- ',
                '',
                '## Дальше',
                '',
                '- ',
                '',
                '## Риски и вопросы',
                '',
                '- ',
            ].join('\n'),
        };
    },
};

/** Протокол встречи: кто был, что решили, кто что делает. */
const MINUTES: DocTemplate = {
    id: 'minutes',
    label: 'Протокол встречи',
    detail: 'Участники, решения и договорённости — с датой.',
    fields: [
        { key: 'date', label: 'Дата', kind: 'date' },
        {
            key: 'participants',
            label: 'Участники',
            kind: 'list',
            required: true,
            placeholder: 'по одному в строке',
        },
        { key: 'topic', label: 'Тема', kind: 'line', placeholder: 'синк по выплатам' },
    ],
    build(values) {
        const participants = listItems(values.participants ?? '')
            .map((name) => `- ${name}`)
            .join('\n');
        return {
            data: { type: 'minutes', created: values.date },
            body: [
                `# Встреча${values.topic ? `: ${values.topic}` : ''}`,
                '',
                '## Участники',
                '',
                participants,
                '',
                '## Обсудили',
                '',
                '- ',
                '',
                '## Решили',
                '',
                '- ',
                '',
                '## Договорились',
                '',
                '- [ ] ',
            ].join('\n'),
        };
    },
};

/** Спецификация: зачем и как работает — из репозиторного шаблона `templates/spec.md`. */
const SPEC: DocTemplate = {
    id: 'spec',
    label: 'Спецификация',
    detail: 'Зачем, как работает, открытые вопросы.',
    fields: [
        {
            key: 'summary',
            label: 'Одной фразой — о чём',
            kind: 'text',
            placeholder: 'Что именно описывает документ',
        },
    ],
    build(values) {
        const summary = multiline(values.summary ?? '');
        return {
            data: { type: 'spec', status: 'draft' },
            body: [
                `# Название${summary ? `\n\n${summary}` : ''}`,
                '',
                '## Зачем',
                '',
                '',
                '## Как работает',
                '',
                '',
                '## Открытые вопросы',
                '',
                '- [ ] ',
            ].join('\n'),
        };
    },
};

/** ADR: номер считается по существующим решениям; контекст → решение → последствия. */
const ADR: DocTemplate = {
    id: 'adr',
    label: 'ADR',
    detail: 'Архитектурное решение: контекст, решение, последствия.',
    fields: [
        {
            key: 'context',
            label: 'Контекст — что происходит',
            kind: 'text',
            placeholder: 'Какую проблему решаем',
        },
    ],
    build(values) {
        const context = multiline(values.context ?? '');
        return {
            data: { type: 'adr', status: 'draft' },
            body: [
                '# ADR-000. Название решения',
                '',
                '## Контекст',
                '',
                context,
                '',
                '## Решение',
                '',
                '',
                '## Последствия',
                '',
                '- ',
            ].join('\n'),
        };
    },
};

export const DOC_TEMPLATES: readonly DocTemplate[] = [REPORT, MINUTES, SPEC, ADR];

export function docTemplate(id: string): DocTemplate | null {
    return DOC_TEMPLATES.find((t) => t.id === id) ?? null;
}
