import { readFrontmatter } from '../format/quick';
import {
    ARTIFACT_ENTITIES,
    ARTIFACT_MAX_BYTES,
    type ArtifactMeta,
    findJsonScript,
} from '../schema/artifact';

/**
 * Песочница артефактов (M7, P-38). Изоляцию даёт браузер: `<iframe sandbox="allow-scripts">` без
 * `allow-same-origin` (чужой origin — нет `parent.document`, cookie, localStorage) и CSP в самом
 * документе (нет сети). Здесь — документ для `srcdoc`, ответы моста данных и запись состояния.
 */

/** CSP артефакта — как в ТЗ. `connect-src` не задан: по `default-src 'none'` сеть закрыта. */
export const ARTIFACT_CSP =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";

/** Предел строк в ответе моста (M7). */
export const ARTIFACT_MAX_ROWS = 2000;

/** Атрибут `sandbox` у iframe: только скрипты. */
export const ARTIFACT_SANDBOX = 'allow-scripts';

/**
 * Библиотека-обёртка моста, которую хост вставляет в `srcdoc`: `workspace.tasks({ where, fields })`,
 * `workspace.sprints(…)`, `workspace.saveState(state)`, `workspace.state` — сохранённое состояние.
 * Ещё сообщает хосту высоту документа (`ws.resize`), чтобы рамка не прокручивалась.
 */
export const ARTIFACT_BRIDGE = `(() => {
  const pending = new Map();
  let next = 0;
  function send(message) {
    window.parent.postMessage(message, '*');
  }
  function request(type, body) {
    const id = 'q' + (next += 1);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send(Object.assign({ type, id }, body));
    });
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const data = event.data || {};
    const wait = pending.get(data.id);
    if (!wait) return;
    pending.delete(data.id);
    if (data.type === 'ws.result') wait.resolve(data.rows);
    else if (data.type === 'ws.saved') wait.resolve(Boolean(data.saved));
    else wait.reject(new Error(data.message || 'Отказ хоста'));
  });
  function query(entity, options) {
    const o = options || {};
    return request('ws.query', { entity, where: o.where || {}, fields: o.fields || null });
  }
  // Обёртка выполняется до разбора тела: состояние читается при первом обращении.
  let state;
  function readState() {
    if (state !== undefined) return state;
    try {
      const node = document.getElementById('artifact-state');
      state = node ? JSON.parse(node.textContent || 'null') : null;
    } catch (e) {
      state = null;
    }
    return state;
  }
  window.workspace = Object.freeze({
    query,
    tasks: (options) => query('tasks', options),
    sprints: (options) => query('sprints', options),
    saveState: (value) => request('ws.saveState', { state: value }).then((saved) => {
      if (saved) state = value;
      return saved;
    }),
    get state() { return readState(); },
  });
  // Высота содержимого — по <body> с полями: <html> не бывает ниже окна рамки.
  function resize() {
    const body = document.body;
    if (!body) return;
    const style = getComputedStyle(body);
    const height = Math.ceil(
      body.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom),
    );
    send({ type: 'ws.resize', height });
  }
  window.addEventListener('load', () => {
    resize();
    if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(document.body);
  });
})();`;

/** Документ для `srcdoc`: CSP и мост — первыми в `<head>`, до любых скриптов артефакта. */
export function sandboxDocument(html: string): string {
    const prelude =
        `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">` +
        `<script>${ARTIFACT_BRIDGE}</script>`;
    const head = /<head\b[^>]*>/i.exec(html);
    if (head)
        return (
            html.slice(0, head.index + head[0].length) +
            prelude +
            html.slice(head.index + head[0].length)
        );
    const htmlTag = /<html\b[^>]*>/i.exec(html);
    if (htmlTag) {
        const at = htmlTag.index + htmlTag[0].length;
        return `${html.slice(0, at)}<head>${prelude}</head>${html.slice(at)}`;
    }
    return `<head>${prelude}</head>${html}`;
}

export type ArtifactEntity = (typeof ARTIFACT_ENTITIES)[number];

/** Строка сущности — поля frontmatter задачи или спринта и путь файла. */
export type ArtifactRow = Record<string, unknown>;

/** Данные для моста: только чтение, файлы из `.aiignore` уже отброшены. */
export type ArtifactData = Record<ArtifactEntity, readonly ArtifactRow[]>;

/**
 * Строки для моста из файлов пространства: задачи (`tasks/*.md`, без черновиков) и спринты
 * (`sprints/*.md`). `hidden` — путь закрыт `.aiignore`.
 */
export function artifactData(
    files: ReadonlyMap<string, string>,
    hidden: (path: string) => boolean = () => false,
): ArtifactData {
    const tasks: ArtifactRow[] = [];
    const sprints: ArtifactRow[] = [];
    for (const [path, text] of files) {
        if (hidden(path)) continue;
        const into = /^tasks\/[^/]+\.md$/.test(path)
            ? tasks
            : /^sprints\/[^/]+\.md$/.test(path)
              ? sprints
              : null;
        if (!into) continue;
        const data = readFrontmatter(text)?.data;
        if (!data) continue;
        into.push({ ...data, path });
    }
    const byPath = (a: ArtifactRow, b: ArtifactRow) =>
        String(a.path) < String(b.path) ? -1 : String(a.path) > String(b.path) ? 1 : 0;
    return { tasks: tasks.sort(byPath), sprints: sprints.sort(byPath) };
}

export type BridgeReply =
    | { type: 'ws.result'; id: string; rows: ArtifactRow[]; truncated?: true }
    | { type: 'ws.error'; id: string; message: string };

function matches(row: ArtifactRow, where: Record<string, unknown>): boolean {
    return Object.entries(where).every(([field, expected]) => {
        const value = row[field];
        const wanted = Array.isArray(expected) ? expected : [expected];
        // Поле-список (tags, blocked_by) подходит, если в нём есть любое из значений.
        if (Array.isArray(value)) return wanted.some((w) => value.includes(w));
        return wanted.some((w) => w === value || (w === null && value === undefined));
    });
}

/**
 * Ответ на `ws.query` (M7): только сущности из `artifact-meta.data`, не больше 2 000 строк.
 * `where` — поле → значение или список значений; `fields` — какие поля вернуть. Записи нет.
 */
export function answerQuery(
    message: unknown,
    meta: ArtifactMeta,
    data: ArtifactData,
): BridgeReply | null {
    if (!message || typeof message !== 'object') return null;
    const m = message as Record<string, unknown>;
    if (m.type !== 'ws.query') return null;
    const id = typeof m.id === 'string' || typeof m.id === 'number' ? String(m.id) : '';
    const fail = (text: string): BridgeReply => ({ type: 'ws.error', id, message: text });
    const entity = m.entity;
    if (typeof entity !== 'string' || !(ARTIFACT_ENTITIES as readonly string[]).includes(entity))
        return fail(`Неизвестная сущность: ${String(entity)}`);
    if (!(meta.data ?? []).includes(entity as ArtifactEntity))
        return fail(`Сущность ${entity} не заявлена в artifact-meta.data`);
    const where =
        m.where && typeof m.where === 'object' && !Array.isArray(m.where)
            ? (m.where as Record<string, unknown>)
            : {};
    const fields = Array.isArray(m.fields)
        ? m.fields.filter((f): f is string => typeof f === 'string')
        : null;
    const found = data[entity as ArtifactEntity].filter((row) => matches(row, where));
    const rows = found
        .slice(0, ARTIFACT_MAX_ROWS)
        .map((row) =>
            fields
                ? Object.fromEntries(fields.filter((f) => f in row).map((f) => [f, row[f]]))
                : { ...row },
        );
    return found.length > ARTIFACT_MAX_ROWS
        ? { type: 'ws.result', id, rows, truncated: true }
        : { type: 'ws.result', id, rows };
}

/** JSON внутри `<script>`: `<` экранируется, чтобы текст не закрыл тег. */
function scriptJson(value: unknown): string {
    return JSON.stringify(value, null, 2).replace(/</g, '\\u003c');
}

/**
 * Записать состояние (AR-10) в `<script type="application/json" id="artifact-state">`: есть —
 * заменить содержимое, нет — вставить после `artifact-meta`. Вернёт `null`, если состояние не JSON
 * или файл выходит за 512 КБ.
 */
export function setArtifactState(html: string, state: unknown): string | null {
    let json: string;
    try {
        json = scriptJson(state);
    } catch {
        return null;
    }
    if (json === undefined) return null;
    const existing = findJsonScript(html, 'artifact-state');
    let next: string;
    if (existing) {
        next = `${html.slice(0, existing.contentStart)}\n${json}\n${html.slice(existing.contentEnd)}`;
    } else {
        const meta = findJsonScript(html, 'artifact-meta');
        const tag = `<script type="application/json" id="artifact-state">\n${json}\n</script>`;
        next = meta
            ? `${html.slice(0, meta.tagEnd)}\n${tag}${html.slice(meta.tagEnd)}`
            : /<\/head>/i.test(html)
              ? html.replace(/<\/head>/i, `${tag}\n</head>`)
              : `${tag}\n${html}`;
    }
    return new TextEncoder().encode(next).length > ARTIFACT_MAX_BYTES ? null : next;
}
