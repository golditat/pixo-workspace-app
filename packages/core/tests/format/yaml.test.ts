import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
    AGENT_KEY_ORDER,
    canonicalYaml,
    parseYaml,
    serializeYaml,
    WORKSPACE_KEY_ORDER,
} from '../../src';
import { changedLines, readFixture } from './fixtures';

function load(text: string) {
    const result = parseYaml(text);
    if (!result.success) throw new Error(result.issues[0]?.message);
    return result.file;
}

type Obj = Record<string, unknown>;
const ws = readFixture('workspace.yml');

describe('точечная правка конфига', () => {
    it('скаляр в блоке: меняется одна строка, комментарий остаётся', () => {
        const file = load(ws);
        (file.data.ai as Obj).monthly_limit_rub = 15000;
        const out = serializeYaml(file, WORKSPACE_KEY_ORDER);
        expect(changedLines(ws, out)).toEqual({
            removed: ['  monthly_limit_rub: 10000      # [ЛИМИТ] — согласовать'],
            added: ['  monthly_limit_rub: 15000      # [ЛИМИТ] — согласовать'],
        });
    });

    it('скаляр внутри строчного объекта: выравнивание соседей сохраняется', () => {
        const file = load(ws);
        ((file.data.statuses as Obj[])[1] as Obj).label = 'Готово к работе';
        const out = serializeYaml(file, WORKSPACE_KEY_ORDER);
        expect(changedLines(ws, out).added).toEqual([
            '  - { id: todo,        label: Готово к работе,  tone: primary }',
        ]);
    });

    it('строка в кавычках остаётся в кавычках того же вида', () => {
        const file = load(ws);
        (file.data.prioritization as Obj).formula = 'reach * impact';
        ((file.data.integrations as Obj).messenger as Obj).chat = '-100500';
        const out = serializeYaml(file, WORKSPACE_KEY_ORDER);
        expect(out).toContain('  formula: "reach * impact"   # для custom');
        expect(out).toContain('messenger: { kind: telegram, chat: "-100500" }');
    });

    it('строка в одинарных кавычках', () => {
        const text = "name: 'Pixo'\n";
        const file = load(text);
        file.data.name = "Pixo's";
        expect(serializeYaml(file, [])).toBe("name: 'Pixo''s'\n");
    });

    it('простой скаляр, который нельзя оставить без кавычек, получает кавычки', () => {
        const file = load('name: Pixo\n');
        file.data.name = 'да: нет';
        expect(serializeYaml(file, [])).toBe('name: "да: нет"\n');
    });

    it('элемент строчного списка', () => {
        const file = load(ws);
        (file.data.types as string[])[2] = 'debt';
        expect(changedLines(ws, serializeYaml(file, WORKSPACE_KEY_ORDER)).added).toEqual([
            'types: [feature, bug, debt]   # фича, баг, техдолг',
        ]);
    });

    it('смена структуры переписывает только свой ключ верхнего уровня', () => {
        const file = load(ws);
        (file.data.statuses as Obj[]).push({ id: 'archived', label: 'Архив', tone: 'neutral' });
        const out = serializeYaml(file, WORKSPACE_KEY_ORDER);
        expect(parse(out)).toEqual(file.data);
        // Всё, кроме statuses, — как было, включая комментарии.
        expect(out).toContain('types: [feature, bug, chore]   # фича, баг, техдолг');
        expect(out).toContain('  monthly_limit_rub: 10000      # [ЛИМИТ] — согласовать');
        expect(out.split('statuses:')[0]).toBe(ws.split('statuses:')[0]);
    });

    it('новый ключ встаёт по порядку схемы, удалённый — пропадает', () => {
        const file = load(ws);
        delete file.data.transitions;
        file.data.agents = { enabled: false };
        const out = serializeYaml(file, WORKSPACE_KEY_ORDER);
        expect(parse(out)).toEqual(file.data);
        expect(out).not.toContain('transitions');
        expect(out.endsWith('agents:\n  enabled: false\n')).toBe(true);
    });

    it('несколько новых ключей — в порядке схемы, перед следующим существующим', () => {
        const file = load('version: 1\ntypes: [bug]\n');
        file.data.task_prefix = 'PX';
        file.data.name = 'Demo';
        expect(serializeYaml(file, WORKSPACE_KEY_ORDER)).toBe(
            'version: 1\nname: Demo\ntask_prefix: PX\ntypes: [bug]\n',
        );
    });

    it('новый ключ в файл без перевода строки в конце и неизвестный ключ — в конец', () => {
        const file = load('version: 1');
        file.data.extra = 'x';
        expect(serializeYaml(file, WORKSPACE_KEY_ORDER)).toBe('version: 1\nextra: x\n');
    });

    it('CRLF сохраняется', () => {
        const file = load('name: A\r\nlist:\r\n  - a\r\n');
        (file.data.list as string[]).push('b');
        file.data.name = 'B';
        expect(serializeYaml(file, [])).toBe('name: B\r\nlist:\r\n  - a\r\n  - b\r\n');
    });

    it('конфиг агента: правка политики сохраняет комментарии', () => {
        const text = readFixture('agents/triage.yml');
        const file = load(text);
        (file.data.policy as Obj)['task.update.epic'] = 'auto';
        (file.data.triggers as Obj[])[1] = { schedule: '0 7 * * 1-5' };
        const out = serializeYaml(file, AGENT_KEY_ORDER);
        expect(changedLines(text, out)).toEqual({
            removed: ['  - schedule: "0 6 * * 1-5"     # cron, UTC', '  task.update.epic: review'],
            added: ['  - schedule: "0 7 * * 1-5"     # cron, UTC', '  task.update.epic: auto'],
        });
    });

    it('блочный скаляр и многострочная строка переписывают ключ', () => {
        const file = load('note: |\n  строка\nname: A\n');
        file.data.note = 'другая\n';
        expect(serializeYaml(file, [])).toBe('note: |\n  другая\nname: A\n');
        const file2 = load('name: A\n');
        file2.data.name = 'две\nстроки';
        expect(parse(serializeYaml(file2, []))).toEqual({ name: 'две\nстроки' });
    });

    it('скаляр, ставший объектом, и ключ без значения', () => {
        const file = load('ai: off\nsprints:\n');
        file.data.ai = { model: 'm' };
        file.data.sprints = { length_days: 7 };
        const out = serializeYaml(file, []);
        expect(parse(out)).toEqual(file.data);
    });

    it('без изменений — исходный текст; новый файл — канонически', () => {
        expect(serializeYaml(load(ws), WORKSPACE_KEY_ORDER)).toBe(ws);
        expect(
            serializeYaml({ data: { name: 'A', version: 1 }, source: null }, WORKSPACE_KEY_ORDER),
        ).toBe('version: 1\nname: A\n');
        expect(canonicalYaml({ b: 1, a: 2 }, ['a'], '\r\n')).toBe('a: 2\r\nb: 1\r\n');
    });

    it('строчный корень переписывается канонически', () => {
        const file = load('{ a: 1, b: 2 }\n');
        file.data.a = 3;
        expect(serializeYaml(file, ['a', 'b'])).toBe('a: 3\nb: 2\n');
    });
});

describe('разбор конфига', () => {
    it('ошибка с номером строки', () => {
        const result = parseYaml('a: 1\nb: [\n');
        expect(result.success).toBe(false);
        expect(!result.success && result.issues[0]?.line).toBeGreaterThanOrEqual(2);
    });

    it('пустой файл — пустой объект, список — ошибка', () => {
        expect(parseYaml('')).toMatchObject({ success: true, file: { data: {} } });
        expect(parseYaml('- a\n').success).toBe(false);
    });
});
