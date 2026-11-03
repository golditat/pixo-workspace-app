import {
    checkArtifactHtml,
    checkFileData,
    detectFileKind,
    type FileKind,
    parseDataFile,
    serializeDataFile,
    type Workspace,
} from '@pixo/core';

import type { WorkspaceFiles } from './files';

export interface WorkspaceIssue {
    path: string;
    message: string;
}

const TASK_ID = /^[A-Z][A-Z0-9]*-\d{4,}$/;
const LINK = /(!?)\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;

type Data = Record<string, unknown>;

function asStrings(value: unknown): string[] {
    if (typeof value === 'string') return [value];
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function basename(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

/** Ссылки `[[…]]` и `![[…]]` в Markdown вне блоков кода. */
export function extractLinks(body: string): string[] {
    const links: string[] = [];
    let fence: string | null = null;
    for (const line of body.split('\n')) {
        const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
            if (fence === null) fence = marker;
            else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
            continue;
        }
        if (fence !== null) continue;
        for (const match of line.replace(/`[^`]*`/g, '').matchAll(LINK)) {
            links.push((match[2] ?? '').trim());
        }
    }
    return links;
}

/**
 * Проверяет пространство целиком: каждый файл читается, проходит схему и записывается обратно
 * байт-в-байт; ссылки между файлами (спринты, задачи, люди, агенты, `[[…]]`) ведут в существующее.
 * Это проверка тестовых данных, а не логика приложения (её даст policy-check и граф ссылок).
 */
export function checkWorkspace(files: WorkspaceFiles): WorkspaceIssue[] {
    const issues: WorkspaceIssue[] = [];
    const add = (path: string, message: string) => issues.push({ path, message });

    const parsed = new Map<string, { kind: FileKind; data: Data; body: string }>();
    let workspace: Workspace | undefined;
    const workspaceText = files.get('workspace.yml');
    if (workspaceText === undefined) add('workspace.yml', 'Нет workspace.yml');
    else {
        const ws = parseDataFile('workspace.yml', workspaceText);
        if (ws.success && ws.value.format === 'yaml') workspace = ws.value.file.data as Workspace;
    }

    for (const [path, text] of files) {
        const kind = detectFileKind(path);
        if (kind === null) continue;
        const result = parseDataFile(path, text);
        if (!result.success) {
            for (const issue of result.issues) add(path, issue.message);
            continue;
        }
        if (serializeDataFile(path, result.value) !== text) add(path, 'Round-trip меняет файл');
        if (result.value.format === 'artifact') {
            const check = checkArtifactHtml(text);
            if (!check.success) for (const issue of check.issues) add(path, issue.message);
            continue;
        }
        const data = result.value.file.data;
        const check = checkFileData(path, data, workspace ? { workspace } : {});
        if (!check.success) {
            for (const issue of check.issues)
                add(path, `${issue.path.join('.')}: ${issue.message}`);
        }
        const body = result.value.format === 'markdown' ? result.value.file.body : '';
        parsed.set(path, { kind, data, body });
    }

    const access = parsed.get('access.yml')?.data;
    const members = new Set(Object.keys((access?.members as Data | undefined) ?? {}));
    const agents = new Set(
        [...files.keys()]
            .filter((p) => /^agents\/[^/]+\.yml$/.test(p))
            .map((p) => basename(p).slice(0, -4)),
    );
    const tasks = new Set(
        [...files.keys()]
            .filter((p) => /^tasks\/[^/]+\.md$/.test(p))
            .map((p) => basename(p).slice(0, -3)),
    );
    const isPerson = (login: string) => members.has(login);
    const isAuthor = (author: string) =>
        author.startsWith('agent:') ? agents.has(author.slice(6)) : isPerson(author);

    // Короткие имена файлов для ссылок: `sbp-spec` → docs/payouts/sbp-spec.md.
    const byName = new Map<string, string[]>();
    for (const path of files.keys()) {
        const name = basename(path).replace(/\.(md|html)$/, '');
        byName.set(name, [...(byName.get(name) ?? []), path]);
    }
    const resolve = (target: string): string | null => {
        if (TASK_ID.test(target)) return tasks.has(target) ? `tasks/${target}.md` : null;
        if (target.startsWith('draft:')) {
            const path = `tasks/_drafts/${target.slice(6)}.md`;
            return files.has(path) ? path : null;
        }
        if (target.includes('/')) {
            for (const path of [`${target}.md`, `docs/${target}.md`])
                if (files.has(path)) return path;
            return null;
        }
        const found = byName.get(target) ?? [];
        return found.length === 1 ? (found[0] ?? null) : null;
    };

    const blockedBy = new Map<string, string[]>();
    for (const [path, { kind, data, body }] of parsed) {
        for (const target of extractLinks(body)) {
            if (resolve(target) === null) add(path, `Битая или неоднозначная ссылка [[${target}]]`);
        }
        if (kind === 'task' || kind === 'task-draft') {
            if (typeof data.sprint === 'string' && !files.has(`sprints/${data.sprint}.md`)) {
                add(path, `Нет спринта ${data.sprint}`);
            }
            for (const key of ['blocked_by', 'related', 'parent', 'duplicate_of']) {
                for (const id of asStrings(data[key]))
                    if (!tasks.has(id)) add(path, `${key}: нет задачи ${id}`);
            }
            const epic = typeof data.epic === 'string' ? data.epic : undefined;
            if (epic && !epic.startsWith('EPIC-') && !tasks.has(epic))
                add(path, `epic: нет задачи ${epic}`);
            if (typeof data.assignee === 'string' && !isPerson(data.assignee)) {
                add(path, `assignee: ${data.assignee} нет в access.yml`);
            }
            if (typeof data.created_by === 'string' && !isAuthor(data.created_by)) {
                add(path, `created_by: неизвестный автор ${data.created_by}`);
            }
            if (typeof data.id === 'string') blockedBy.set(data.id, asStrings(data.blocked_by));
        }
        if (kind === 'comment') {
            const dir = path.slice('comments/'.length, path.lastIndexOf('/'));
            const target = dir.startsWith('docs/') ? `${dir}.md` : `tasks/${dir}.md`;
            if (!files.has(target)) add(path, `Комментарий к несуществующему ${target}`);
            if (typeof data.author === 'string' && !isAuthor(data.author)) {
                add(path, `author: неизвестный автор ${data.author}`);
            }
            if (typeof data.reply_to === 'string') {
                const sibling = `comments/${dir}/${data.reply_to}.md`;
                if (!files.has(sibling)) add(path, `reply_to: нет комментария ${data.reply_to}`);
            }
        }
        if (kind === 'agent') {
            if (typeof data.instructions === 'string' && !files.has(data.instructions)) {
                add(path, `Нет инструкции ${data.instructions}`);
            }
            for (const login of asStrings(data.notify)) {
                if (!isPerson(login)) add(path, `notify: ${login} нет в access.yml`);
            }
        }
        if (kind === 'doc' && typeof data.owner === 'string' && !isPerson(data.owner)) {
            add(path, `owner: ${data.owner} нет в access.yml`);
        }
    }

    for (const cycle of findCycles(blockedBy))
        add(`tasks/${cycle[0]}.md`, `Цикл blocked_by: ${cycle.join(' → ')}`);
    return issues;
}

/** Циклы в графе «задача → её блокеры». */
function findCycles(graph: Map<string, string[]>): string[][] {
    const cycles: string[][] = [];
    const state = new Map<string, 'visiting' | 'done'>();
    const stack: string[] = [];
    const visit = (node: string) => {
        state.set(node, 'visiting');
        stack.push(node);
        for (const next of graph.get(node) ?? []) {
            if (state.get(next) === 'visiting')
                cycles.push([...stack.slice(stack.indexOf(next)), next]);
            else if (!state.has(next)) visit(next);
        }
        stack.pop();
        state.set(node, 'done');
    };
    for (const node of graph.keys()) if (!state.has(node)) visit(node);
    return cycles;
}
