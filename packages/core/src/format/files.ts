import { ACCESS_KEY_ORDER } from '../schema/access';
import { AGENT_KEY_ORDER } from '../schema/agent';
import { COMMENT_FIELD_ORDER } from '../schema/comment';
import { DOC_FIELD_ORDER } from '../schema/doc';
import { detectFileKind, type FileKind } from '../schema/files';
import { SPRINT_FIELD_ORDER } from '../schema/sprint';
import { TASK_FIELD_ORDER } from '../schema/task';
import { VIEW_KEY_ORDER } from '../schema/view';
import { WORKSPACE_KEY_ORDER } from '../schema/workspace';
import { type ArtifactFile, parseArtifact, serializeArtifact } from './artifact';
import type { FormatIssue } from './issues';
import { type MarkdownFile, parseMarkdown, serializeMarkdown } from './markdown';
import { parseYaml, serializeYaml, type YamlFile } from './yaml';

/** Порядок полей при записи для каждого типа файла (кроме артефакта). */
export const FIELD_ORDER: Record<Exclude<FileKind, 'artifact'>, readonly string[]> = {
    workspace: WORKSPACE_KEY_ORDER,
    access: ACCESS_KEY_ORDER,
    agent: AGENT_KEY_ORDER,
    task: TASK_FIELD_ORDER,
    'task-draft': TASK_FIELD_ORDER,
    comment: COMMENT_FIELD_ORDER,
    sprint: SPRINT_FIELD_ORDER,
    doc: DOC_FIELD_ORDER,
    view: VIEW_KEY_ORDER,
};

/** Порядок полей для файла по его пути; файлы без схемы — без порядка (поля как в файле). */
export function fieldOrderFor(path: string): readonly string[] {
    const kind = detectFileKind(path);
    return kind === null || kind === 'artifact' ? [] : FIELD_ORDER[kind];
}

/** Заголовок документа: `title`, иначе первый `# ` в теле вне блоков кода, иначе имя файла. */
export function docTitle(path: string, file: Pick<MarkdownFile, 'data' | 'body'>): string {
    const { title } = file.data;
    if (typeof title === 'string' && title.trim() !== '') return title.trim();
    let fence: string | null = null;
    for (const line of file.body.split(/\r?\n/)) {
        const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
            // Блок закрывает ограждение из тех же символов и не короче открывающего.
            if (fence === null) fence = marker;
            else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
            continue;
        }
        if (fence !== null) continue;
        const heading = /^# +(.+?)\s*#*\s*$/.exec(line)?.[1];
        if (heading) return heading;
    }
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name.replace(/\.md$/, '');
}

/** Файл репозитория данных в разобранном виде. */
export type DataFile =
    | { format: 'markdown'; file: MarkdownFile }
    | { format: 'yaml'; file: YamlFile }
    | { format: 'artifact'; file: ArtifactFile };

export type DataFileParse =
    { success: true; value: DataFile } | { success: false; issues: FormatIssue[] };

/** Формат файла по расширению; `null` — не текстовый файл данных. */
export function dataFormatFor(path: string): DataFile['format'] | null {
    if (path.endsWith('.artifact.html')) return 'artifact';
    if (path.endsWith('.md')) return 'markdown';
    if (path.endsWith('.yml') || path.endsWith('.yaml')) return 'yaml';
    return null;
}

/** Читает файл репозитория данных. Схему не проверяет — это `checkFileData` и `checkArtifactHtml`. */
export function parseDataFile(path: string, text: string): DataFileParse {
    const format = dataFormatFor(path);
    if (format === 'artifact') {
        const result = parseArtifact(text);
        return result.success ? { success: true, value: { format, file: result.file } } : result;
    }
    if (format === 'markdown') {
        const result = parseMarkdown(text);
        return result.success ? { success: true, value: { format, file: result.file } } : result;
    }
    if (format === 'yaml') {
        const result = parseYaml(text);
        return result.success ? { success: true, value: { format, file: result.file } } : result;
    }
    return { success: false, issues: [{ message: `Неизвестный формат файла: ${path}` }] };
}

/** Записывает файл: без изменений — тот же текст байт-в-байт. */
export function serializeDataFile(path: string, value: DataFile): string {
    switch (value.format) {
        case 'artifact':
            return serializeArtifact(value.file);
        case 'markdown':
            return serializeMarkdown(value.file, fieldOrderFor(path));
        case 'yaml':
            return serializeYaml(value.file, fieldOrderFor(path));
    }
}
