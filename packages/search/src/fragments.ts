import { docTitle, readFrontmatter, taskLabel } from '@pixo/core';

/** Тип найденного — для группировки результатов. */
export type SearchKind = 'task' | 'doc' | 'sprint' | 'template';

export const KIND_LABELS: Record<SearchKind, string> = {
    task: 'Задачи',
    doc: 'Документы',
    sprint: 'Спринты',
    template: 'Шаблоны',
};

/** Фрагмент для полнотекстового индекса. */
export interface Fragment {
    /** `путь#номер` — уникален в индексе. */
    id: string;
    path: string;
    kind: SearchKind;
    /** Название файла: «TASK-0142 · Выплаты…», «СБП — спецификация». */
    title: string;
    /** Заголовок раздела, в котором фрагмент. */
    heading: string;
    text: string;
    /** Строка начала фрагмента в файле (с 1) — открыть документ на нужном месте. */
    line: number;
}

/** Размер фрагмента документа (M5: «до ~800 символов»). */
export const FRAGMENT_SIZE = 800;

/** Что индексируем: Markdown, кроме комментариев (они — часть задачи) и инструкций агентов. */
export function kindOf(path: string): SearchKind | null {
    if (!path.endsWith('.md')) return null;
    if (path.startsWith('comments/') || path.startsWith('agents/')) return null;
    if (path.startsWith('tasks/')) return path.endsWith('/index.md') ? null : 'task';
    if (path.startsWith('sprints/')) return 'sprint';
    if (path.startsWith('templates/')) return 'template';
    return 'doc';
}

/** Длинный раздел — на куски по абзацам, абзац длиннее размера — по словам. */
function chunks(text: string, size: number): { text: string; offset: number }[] {
    const result: { text: string; offset: number }[] = [];
    let current = '';
    let start = 0;
    let lineOffset = 0;
    const push = () => {
        if (current.trim()) result.push({ text: current.trim(), offset: start });
        current = '';
    };
    for (const paragraph of text.split(/\n{2,}/)) {
        const lines = paragraph.split('\n').length;
        if (current && current.length + paragraph.length + 2 > size) push();
        if (!current) start = lineOffset;
        if (paragraph.length > size) {
            push();
            let piece = '';
            for (const word of paragraph.split(/(\s+)/)) {
                if (piece.length + word.length > size && piece.trim()) {
                    result.push({ text: piece.trim(), offset: lineOffset });
                    piece = '';
                }
                piece += word;
            }
            if (piece.trim()) result.push({ text: piece.trim(), offset: lineOffset });
        } else current += (current ? '\n\n' : '') + paragraph;
        lineOffset += lines + 1;
    }
    push();
    return result;
}

/**
 * Фрагменты файла: документ — по разделам `#…` до ~800 символов, задача — один фрагмент с телом и
 * комментариями. Блоки кода остаются внутри своего раздела.
 */
export function fragmentFile(
    path: string,
    text: string,
    comments: readonly string[] = [],
): Fragment[] {
    const kind = kindOf(path);
    if (!kind) return [];
    const parsed = readFrontmatter(text);
    const data = parsed?.data ?? {};
    const body = parsed?.body ?? text;
    const bodyLine = text.split('\n').length - body.split('\n').length + 1;
    if (kind === 'task') {
        const title = typeof data.title === 'string' ? data.title : '';
        return [
            {
                id: `${path}#0`,
                path,
                kind,
                title: `${taskLabel(data.id)} · ${title}`,
                heading: '',
                text: [title, body.trim(), ...comments].filter(Boolean).join('\n\n'),
                line: 1,
            },
        ];
    }
    const title =
        kind === 'sprint' || kind === 'template'
            ? path.slice(path.lastIndexOf('/') + 1, -3)
            : docTitle(path, { data, body });
    const sections: { heading: string; line: number; lines: string[] }[] = [
        { heading: '', line: bodyLine, lines: [] },
    ];
    let fence: string | null = null;
    body.split('\n').forEach((line, i) => {
        const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
            if (fence === null) fence = marker;
            else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        }
        const heading = fence === null && !marker ? /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line) : null;
        if (heading) sections.push({ heading: heading[1] ?? '', line: bodyLine + i, lines: [] });
        else sections.at(-1)?.lines.push(line);
    });
    const fragments: Fragment[] = [];
    for (const section of sections) {
        const content = section.lines.join('\n');
        const pieces = chunks(content, FRAGMENT_SIZE);
        if (pieces.length === 0 && section.heading) pieces.push({ text: '', offset: 0 });
        for (const piece of pieces) {
            fragments.push({
                id: `${path}#${fragments.length}`,
                path,
                kind,
                title,
                heading: section.heading,
                text: piece.text,
                line: section.line + (section.heading ? 1 : 0) + piece.offset,
            });
        }
    }
    if (fragments.length === 0)
        fragments.push({ id: `${path}#0`, path, kind, title, heading: '', text: '', line: 1 });
    return fragments;
}
