import { describe, expect, it } from 'vitest';

import {
    DOC_TEMPLATES,
    docTemplate,
    type DocValues,
    planCreateFromTemplate,
    templateValues,
} from '../../src/docs/templates';
import { parseMarkdown } from '../../src/format/markdown';
import { checkFileData } from '../../src/schema/files';

const TODAY = '2026-12-10';
const EXISTING = new Set<string>();

describe('шаблоны документов с формой (E-03)', () => {
    it('каталог: отчёт, протокол встречи, спецификация, ADR; id уникальны', () => {
        expect(DOC_TEMPLATES.map((t) => t.id)).toEqual(['report', 'minutes', 'spec', 'adr']);
        expect(docTemplate('minutes')).toBe(DOC_TEMPLATES[1]);
        expect(docTemplate('нет')).toBeNull();
    });

    it('протокол: участники списком, дата подставляется, файл проходит проверку формата', () => {
        const values: DocValues = {
            participants: '- Мария\nИван\n\n- Анна',
            topic: 'синк по выплатам',
        };
        const plan = planCreateFromTemplate(
            'docs',
            'Синк 10 декабря',
            EXISTING,
            docTemplate('minutes')!,
            values,
            TODAY,
        );
        if ('error' in plan) throw new Error(plan.error);
        expect(plan.path).toBe('docs/sink-10-dekabrya.md');
        expect(plan.text).toContain('title: Синк 10 декабря');
        expect(plan.text).toContain('type: minutes');
        expect(plan.text).toContain('created: 2026-12-10');
        expect(plan.text).toContain('- Мария\n- Иван\n- Анна');
        expect(plan.text).toContain('# Встреча: синк по выплатам');
        expect(plan.text).toContain('## Решили');
        const parsed = parseMarkdown(plan.text);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        const check = checkFileData(plan.path, parsed.file.data);
        expect(check.success).toBe(true);
    });

    it('отчёт: автор обязателен; период попадает в заголовок, owner — в frontmatter', () => {
        const template = docTemplate('report')!;
        const missing = planCreateFromTemplate(
            'docs',
            'Отчёт',
            EXISTING,
            template,
            { period: 'декабрь' },
            TODAY,
        );
        expect(missing).toEqual({ error: 'Заполните «Владелец — логин»' });
        const plan = planCreateFromTemplate(
            'docs',
            '',
            EXISTING,
            template,
            { owner: 'maria-smirnova', period: 'декабрь' },
            TODAY,
        );
        if ('error' in plan) throw new Error(plan.error);
        expect(plan.path).toBe('docs/otchet.md');
        expect(plan.text).toContain('owner: maria-smirnova');
        expect(plan.text).toContain('# Отчёт — декабрь');
    });

    it('спецификация и ADR: текст формы попадает в тело, статус черновик', () => {
        const spec = planCreateFromTemplate(
            'docs',
            'Поиск по чату',
            EXISTING,
            docTemplate('spec')!,
            { summary: 'Полнотекст и смысловой поиск по документам' },
            TODAY,
        );
        if ('error' in spec) throw new Error(spec.error);
        expect(spec.text).toContain('type: spec');
        expect(spec.text).toContain('status: draft');
        expect(spec.text).toContain('Полнотекст и смысловой поиск');

        const adr = planCreateFromTemplate(
            'docs',
            'ADR провайдера выплат',
            new Set(['docs/adr-provaidera-vyplat.md']),
            docTemplate('adr')!,
            { context: 'Платежи идут через два шлюза' },
            TODAY,
        );
        if ('error' in adr) throw new Error(adr.error);
        // Путь занят — уникальный суффикс.
        expect(adr.path).toBe('docs/adr-provaidera-vyplat-2.md');
        expect(adr.text).toContain('Платежи идут через два шлюза');
        expect(adr.text).toContain('## Последствия');
    });

    it('дата без значения — сегодня; пустые необязательные не попадают в файл', () => {
        const template = docTemplate('minutes')!;
        const filled = templateValues(template, {}, TODAY);
        expect(filled.ok).toBe(false); // участники обязательны

        const plan = planCreateFromTemplate(
            'docs',
            'Встреча',
            EXISTING,
            template,
            { participants: 'Мария', date: '  ' },
            TODAY,
        );
        if ('error' in plan) throw new Error(plan.error);
        expect(plan.text).toContain('created: 2026-12-10');
        expect(plan.text).not.toContain(':  \n');
        expect(plan.text).toContain('# Встреча\n');
    });
});
