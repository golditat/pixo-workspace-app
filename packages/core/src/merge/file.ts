import { isPlainObject } from '../format/equal';
import { dataFormatFor } from '../format/files';
import { fieldOrderFor } from '../format/files';
import { parseMarkdown, serializeMarkdown } from '../format/markdown';
import { parseYaml, serializeYaml } from '../format/yaml';
import { detectFileKind } from '../schema/files';
import { type BodyChoice, type BodyConflict, mergeBody } from './body';
import { type FieldConflict, mergeValues, type Side } from './values';

/** Решения человека по одному файлу. */
export interface FileChoices {
    /** Поле → чья версия: `status`, `score.reach`. */
    fields?: Record<string, Side>;
    /** Номер конфликта в теле → чья версия или обе. */
    body?: Record<number, BodyChoice>;
    /** Файл целиком — когда по частям не слить (удалён, не разбирается, не Markdown/YAML). */
    whole?: Side;
}

export type MergeOutcome =
    | { path: string; status: 'clean'; text: string | null }
    | {
          path: string;
          status: 'conflict';
          fields: FieldConflict[];
          body: BodyConflict[];
          /** Только выбор файла целиком (удаление с одной стороны, битый файл, артефакт). */
          whole: { ours: string | null; theirs: string | null } | null;
      };

function wholeConflict(
    path: string,
    ours: string | null,
    theirs: string | null,
    choices: FileChoices,
): MergeOutcome {
    if (choices.whole)
        return { path, status: 'clean', text: choices.whole === 'ours' ? ours : theirs };
    return { path, status: 'conflict', fields: [], body: [], whole: { ours, theirs } };
}

function mergeMarkdown(
    path: string,
    base: string,
    ours: string,
    theirs: string,
    choices: FileChoices,
): MergeOutcome {
    const b = parseMarkdown(base);
    const o = parseMarkdown(ours);
    const t = parseMarkdown(theirs);
    if (!b.success || !o.success || !t.success) return wholeConflict(path, ours, theirs, choices);
    const data = mergeValues(b.file.data, o.file.data, t.file.data, choices.fields);
    const body = mergeBody(b.file.body, o.file.body, t.file.body, choices.body);
    if (data.conflicts.length > 0 || body.conflicts.length > 0) {
        return {
            path,
            status: 'conflict',
            fields: data.conflicts,
            body: body.conflicts,
            whole: null,
        };
    }
    // Пишем поверх их версии: что совпало с ней, останется байт-в-байт.
    const file = { ...t.file, data: data.value as Record<string, unknown>, body: body.text };
    return { path, status: 'clean', text: serializeMarkdown(file, fieldOrderFor(path)) };
}

function mergeYamlFile(
    path: string,
    base: string,
    ours: string,
    theirs: string,
    choices: FileChoices,
): MergeOutcome {
    const b = parseYaml(base);
    const o = parseYaml(ours);
    const t = parseYaml(theirs);
    if (!b.success || !o.success || !t.success) return wholeConflict(path, ours, theirs, choices);
    const data = mergeValues(b.file.data, o.file.data, t.file.data, choices.fields);
    if (data.conflicts.length > 0) {
        return { path, status: 'conflict', fields: data.conflicts, body: [], whole: null };
    }
    const value = isPlainObject(data.value) ? data.value : {};
    return {
        path,
        status: 'clean',
        text: serializeYaml({ ...t.file, data: value }, fieldOrderFor(path)),
    };
}

/**
 * Трёхстороннее слияние одного файла (M1): frontmatter и YAML — по полям, тело — по абзацам.
 * `null` — файла нет на этой стороне. Без конфликтов — готовый текст, иначе — что решить человеку.
 */
export function mergeFile(
    path: string,
    base: string | null,
    ours: string | null,
    theirs: string | null,
    choices: FileChoices = {},
): MergeOutcome {
    if (ours === theirs) return { path, status: 'clean', text: ours };
    if (ours === base) return { path, status: 'clean', text: theirs };
    if (theirs === base) return { path, status: 'clean', text: ours };
    if (ours === null || theirs === null) return wholeConflict(path, ours, theirs, choices);
    // Обе стороны добавили задачу с одним номером — это разные задачи, сливать их нельзя.
    if (base === null && detectFileKind(path) === 'task')
        return wholeConflict(path, ours, theirs, choices);
    const format = dataFormatFor(path);
    if (format === 'markdown') return mergeMarkdown(path, base ?? '', ours, theirs, choices);
    if (format === 'yaml') return mergeYamlFile(path, base ?? '', ours, theirs, choices);
    return wholeConflict(path, ours, theirs, choices);
}
