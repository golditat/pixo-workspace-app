import {
    codeForTask,
    commentDir,
    createComment,
    createDraftTask,
    createMarkdown,
    detectFileKind,
    DOC_FIELD_ORDER,
    filterRows,
    LinkResolver,
    parseComment,
    parseMarkdown,
    readFrontmatter,
    serializeMarkdown,
    setTaskFields,
    TASK_FIELD_ORDER,
    taskRows,
} from '@pixo/core';
import { SearchIndex } from '@pixo/search';

import type { WorkspaceContext } from './context';
import { normalizePath, ToolError } from './fs';

/** Инструменты workspace-mcp (ТЗ, «Агенты»): логика без MCP — её зовут сервер и тесты. */

const SEARCH_LIMIT = 20;
const LIST_LIMIT = 500;

function taskPath(input: string): string {
    const value = input.trim();
    if (/^[A-Z][A-Z0-9]*-\d+$/.test(value)) return `tasks/${value}.md`;
    const draft = /^(?:draft:)?([0-9A-HJKMNP-TV-Z]{26})$/.exec(value);
    if (draft) return `tasks/_drafts/${draft[1]}.md`;
    const path = normalizePath(value);
    const kind = detectFileKind(path);
    if (kind !== 'task' && kind !== 'task-draft') throw new ToolError(`${value} — не задача`);
    return path;
}

function parsed(text: string): { frontmatter: Record<string, unknown>; body: string } {
    const result = readFrontmatter(text);
    return { frontmatter: result?.data ?? {}, body: result?.body ?? text };
}

/** Индекс поиска по файлам, которые можно читать; пересобирается после записей. */
export class Searcher {
    private index: SearchIndex | null = null;
    private version = -1;

    constructor(private readonly ctx: WorkspaceContext) {}

    get(version: number): SearchIndex {
        if (!this.index || this.version !== version) {
            const files = new Map<string, string>();
            for (const path of this.ctx.readable()) {
                if (!path.endsWith('.md')) continue;
                const text = this.ctx.fs.read(path);
                if (text !== null) files.set(path, text);
            }
            this.index = new SearchIndex();
            this.index.build(files);
            this.version = version;
        }
        return this.index;
    }
}

export class WorkspaceTools {
    private version = 0;
    private readonly searcher: Searcher;

    constructor(readonly ctx: WorkspaceContext) {
        this.searcher = new Searcher(ctx);
    }

    private options() {
        return {
            me: this.ctx.author,
            statuses: this.ctx.statuses,
            prioritization: this.ctx.prioritization,
        };
    }

    private save(tool: string, path: string, text: string, why: string) {
        const result = this.ctx.write(tool, path, text, why);
        this.version += 1;
        return result;
    }

    /** `search`: гибридный поиск (здесь — полнотекст), до 20 фрагментов. */
    async search(input: { query: string; limit?: number }) {
        const limit = Math.min(Math.max(input.limit ?? SEARCH_LIMIT, 1), SEARCH_LIMIT);
        const fragments = await this.searcher
            .get(this.version)
            .retrieve(input.query, this.options(), null, limit);
        return {
            fragments: fragments.map((f) => ({
                path: f.path,
                title: f.title,
                heading: f.heading,
                line: f.line,
                text: f.text,
            })),
        };
    }

    /**
     * Путь файла по пути или по ссылке, как в тексте: `sbp-spec`, `[[payouts/sbp-spec#Раздел]]`.
     * Ссылка разрешается только среди файлов, которые можно читать.
     */
    private resolve(input: string): string {
        const target = input
            .trim()
            .replace(/^!?\[\[/, '')
            .replace(/\]\]$/, '')
            .split('|')[0]!
            .split('#')[0]!
            .trim();
        const path = normalizePath(target);
        if (this.ctx.fs.read(path) !== null) return path;
        return new LinkResolver(this.ctx.readable()).resolve(target) ?? path;
    }

    /** `read_doc`: полный текст и разобранный frontmatter; путь или ссылка `[[…]]`. */
    readDoc(input: { path: string }) {
        const { path, text } = this.ctx.read(this.resolve(input.path));
        return { path, ...parsed(text), text };
    }

    /** `read_task`: по номеру, `draft:<ulid>` или пути; с комментариями, которые можно читать. */
    readTask(input: { id: string }) {
        const { path, text } = this.ctx.read(taskPath(input.id));
        const data = parsed(text);
        const id = typeof data.frontmatter.id === 'string' ? data.frontmatter.id : null;
        const dir = id ? `${commentDir(id)}/` : null;
        const comments = dir
            ? this.ctx
                  .readable()
                  .filter((p) => p.startsWith(dir) && p.endsWith('.md'))
                  .map((p) => parseComment(p, this.ctx.fs.read(p) ?? ''))
                  .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0))
                  .map((c) => ({
                      path: c.path,
                      author: c.author,
                      created: c.created,
                      ...(c.replyTo ? { reply_to: c.replyTo } : {}),
                      text: c.body,
                  }))
            : [];
        return { path, ...data, text, comments };
    }

    /** `list_tasks`: фильтр из M3, до 500 строк. */
    listTasks(input: { filter?: string; limit?: number }) {
        const texts = new Map<string, string>();
        for (const path of this.ctx.readable()) {
            const kind = detectFileKind(path);
            if (kind !== 'task' && kind !== 'task-draft') continue;
            const text = this.ctx.fs.read(path);
            if (text !== null) texts.set(path, text);
        }
        const rows = taskRows(texts, {
            statuses: this.ctx.statuses,
            prioritization: this.ctx.prioritization,
        });
        const { rows: found, errors } = filterRows(rows, input.filter ?? '', {
            me: this.ctx.author,
            statuses: this.ctx.statuses,
        });
        if (errors.length > 0) throw new ToolError(errors.map((e) => e.message).join('; '));
        const limit = Math.min(Math.max(input.limit ?? LIST_LIMIT, 1), LIST_LIMIT);
        return {
            total: found.length,
            tasks: found.slice(0, limit).map((r) => ({
                id: r.id,
                path: r.path,
                title: r.title,
                type: r.type,
                status: r.status,
                assignee: r.assignee,
                epic: r.epic,
                sprint: r.sprint,
                estimate: r.estimate,
                score: r.score,
                tags: r.tags,
            })),
        };
    }

    /** `create_task`: черновик; номер — при синхронизации или мёрдже. */
    createTask(input: {
        title: string;
        type: string;
        status?: string;
        body?: string;
        fields?: Record<string, unknown>;
        why: string;
    }) {
        const fields = { ...(input.fields ?? {}) };
        for (const key of ['id', 'created', 'updated', 'created_by', 'title', 'type', 'status'])
            delete fields[key];
        const draft = createDraftTask(
            {
                title: input.title.trim(),
                type: input.type,
                status: input.status ?? 'backlog',
                fields,
                body: input.body ?? '',
                createdBy: this.ctx.author,
            },
            this.ctx.now(),
        );
        const result = this.save('create_task', draft.path, draft.text, input.why);
        return { ...result, id: `draft:${draft.ulid}` };
    }

    /** `update_task`: поля (`null` — убрать) и тело; каждое поле — отдельное действие политики. */
    updateTask(input: {
        id: string;
        fields?: Record<string, unknown>;
        body?: string;
        why: string;
    }) {
        const { path, text } = this.ctx.read(taskPath(input.id));
        const patch: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(input.fields ?? {}))
            patch[key] = value === null ? undefined : value;
        let next =
            Object.keys(patch).length > 0 ? setTaskFields(text, patch, this.ctx.now()) : text;
        if (input.body !== undefined) {
            const file = parseMarkdown(next);
            if (!file.success) throw new ToolError(`${path} не читается`);
            const withBody = serializeMarkdown(
                { ...file.file, body: input.body },
                TASK_FIELD_ORDER,
            );
            // Тело изменилось — `updated` тоже (setTaskFields ставит его при любой правке поля).
            next =
                withBody === next ? next : setTaskFields(withBody, { updated: '' }, this.ctx.now());
        }
        return this.save('update_task', path, next, input.why);
    }

    /** `comment`: новый файл комментария к задаче или документу от имени агента. */
    comment(input: { target: string; text: string; reply_to?: string; why: string }) {
        const target = /^[A-Z][A-Z0-9]*-\d+$/.test(input.target.trim())
            ? input.target.trim()
            : normalizePath(input.target);
        if (target.includes('/') && detectFileKind(target) !== 'doc')
            throw new ToolError(`${input.target} — не задача и не документ`);
        const subject = target.includes('/') ? target : `tasks/${target}.md`;
        this.ctx.read(subject);
        const taken = new Set(
            this.ctx.fs.list().filter((p) => p.startsWith(`${commentDir(target)}/`)),
        );
        const comment = createComment(
            {
                target,
                author: this.ctx.author,
                body: input.text,
                ...(input.reply_to ? { replyTo: input.reply_to } : {}),
            },
            this.ctx.now(),
            taken,
        );
        return this.save('comment', comment.path, comment.text, input.why);
    }

    /**
     * `edit_doc`: правка раздела документа (`replace` или `append`); раздела нет — добавляется.
     * Документа нет — создаётся (`doc.create`): frontmatter с `title`, заголовок `#` и раздел.
     */
    editDoc(input: {
        path: string;
        section: string;
        content: string;
        mode?: 'replace' | 'append';
        title?: string;
        why: string;
    }) {
        const path = normalizePath(input.path);
        if (detectFileKind(path) !== 'doc') throw new ToolError(`${path} — не документ`);
        const problem = this.ctx.readProblem(path);
        if (problem) throw new ToolError(`Чтение запрещено: ${problem}`);
        const existing = this.ctx.fs.read(path);
        const text = existing ?? newDoc(path, input.title);
        const next = editSection(text, input.section, input.content, input.mode ?? 'replace');
        return this.save('edit_doc', path, next, input.why);
    }

    /** `write_artifact`: создать или обновить `*.artifact.html` (схема M7 проверяется при записи). */
    writeArtifact(input: { path: string; html: string; why: string }) {
        const path = normalizePath(input.path);
        if (!path.endsWith('.artifact.html'))
            throw new ToolError('Артефакт — файл *.artifact.html');
        return this.save('write_artifact', path, input.html, input.why);
    }

    /** `find_duplicates`: похожие задачи по названию и тексту (полнотекст; без самой задачи). */
    async findDuplicates(input: { id: string; limit?: number }) {
        const { path, text } = this.ctx.read(taskPath(input.id));
        const { frontmatter, body } = parsed(text);
        const query = [frontmatter.title, body.slice(0, 200)].filter(Boolean).join(' ');
        const fragments = await this.searcher
            .get(this.version)
            .retrieve(query, this.options(), null, SEARCH_LIMIT);
        const seen = new Set<string>([path]);
        const tasks: { path: string; title: string }[] = [];
        for (const f of fragments) {
            const kind = detectFileKind(f.path);
            if ((kind !== 'task' && kind !== 'task-draft') || seen.has(f.path)) continue;
            seen.add(f.path);
            tasks.push({ path: f.path, title: f.title });
        }
        return { tasks: tasks.slice(0, Math.min(input.limit ?? 5, 10)) };
    }

    /**
     * `git_events`: ветки, MR и коммиты задачи из кодовых репозиториев (P-37) — те, что приложение
     * загрузило к запуску. Репозитории не подключены — пустой список с пояснением.
     */
    gitEvents(input: { id: string }) {
        const id = input.id.trim();
        const events = codeForTask(this.ctx.events, id).map((e) => ({
            kind: e.kind,
            repo: e.repo,
            ref: e.ref,
            title: e.title,
            state: e.state,
            author: e.author,
            time: new Date(e.time).toISOString(),
            url: e.url,
        }));
        return this.ctx.events.length === 0
            ? { id, events, note: 'Кодовые репозитории не подключены или событий нет' }
            : { id, events };
    }
}

/** Новый документ: `title` во frontmatter и `#` в теле; без названия — имя файла. */
export function newDoc(path: string, title?: string): string {
    const name = title?.trim() || (path.split('/').pop() ?? path).replace(/\.md$/, '');
    return serializeMarkdown(createMarkdown({ title: name }, `# ${name}\n`), DOC_FIELD_ORDER);
}

/**
 * Раздел документа — заголовок с этим текстом (любого уровня) и всё до следующего заголовка того
 * же или более высокого уровня. Нет раздела — `## <название>` в конец. Frontmatter не трогается.
 */
export function editSection(
    text: string,
    section: string,
    content: string,
    mode: 'replace' | 'append',
): string {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const bodyStart = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
    const wanted = section
        .trim()
        .replace(/^#+\s*/, '')
        .toLowerCase();
    const block = content.replace(/\r?\n/g, eol).replace(/\s+$/, '');
    let fence = false;
    let start = -1;
    let level = 0;
    for (let i = bodyStart; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (/^\s*(```|~~~)/.test(line)) fence = !fence;
        if (fence) continue;
        const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
        if (heading && (heading[2] ?? '').toLowerCase() === wanted) {
            start = i;
            level = (heading[1] ?? '').length;
            break;
        }
    }
    if (start === -1) {
        const trimmed = text.replace(/\s+$/, '');
        return `${trimmed}${eol}${eol}## ${section.trim()}${eol}${eol}${block}${eol}`;
    }
    let end = lines.length;
    fence = false;
    for (let i = start + 1; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (/^\s*(```|~~~)/.test(line)) fence = !fence;
        if (fence) continue;
        const heading = /^(#{1,6})\s/.exec(line);
        if (heading && (heading[1] ?? '').length <= level) {
            end = i;
            break;
        }
    }
    const old = lines
        .slice(start + 1, end)
        .join(eol)
        .trim();
    const inner = mode === 'append' && old ? `${old}${eol}${eol}${block}` : block;
    const head = lines.slice(0, start + 1).join(eol);
    const tail = lines.slice(end).join(eol);
    return `${head}${eol}${eol}${inner}${eol}${tail ? `${eol}${tail}` : ''}`;
}
