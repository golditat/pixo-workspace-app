import { emitFlow, emitScalar } from '../format/emit';
import { parseYaml, serializeYaml } from '../format/yaml';
import { type View, VIEW_KEY_ORDER, viewSchema } from '../schema/view';
import { slugify } from '../tree/ops';
import { FORMAT_VERSION } from '../version';

/** Вид списка: общий — файл `views/*.yml`, личный — только в кэше приложения. */
export interface SavedView extends View {
    /** `views/<имя>.yml` для общего; ключ в кэше — для личного. */
    id: string;
    shared: boolean;
}

/** Общий вид из файла; не прошёл схему — `null` (такой файл отклонит и policy-check). */
export function parseView(path: string, text: string): SavedView | null {
    const parsed = parseYaml(text);
    if (!parsed.success) return null;
    const result = viewSchema.safeParse(parsed.file.data);
    return result.success ? { ...result.data, id: path, shared: true } : null;
}

/** Текст файла вида. Существующий файл правится точечно, новый — канонически. */
export function serializeView(view: View, previous: string | null = null): string {
    const data: Record<string, unknown> = { version: FORMAT_VERSION, name: view.name.trim() };
    if (view.filter?.trim()) data.filter = view.filter.trim();
    if (view.columns) data.columns = view.columns;
    if (view.sort) data.sort = view.sort;
    if (view.group) data.group = view.group;
    if (previous !== null) {
        const parsed = parseYaml(previous);
        if (parsed.success) return serializeYaml({ ...parsed.file, data }, VIEW_KEY_ORDER);
    }
    // Новый файл — как в примерах: верхний уровень блоком, списки и объекты — в строку.
    return VIEW_KEY_ORDER.filter((key) => data[key] !== undefined)
        .map((key) => {
            const value = data[key];
            const text = typeof value === 'object' ? emitFlow(value) : emitScalar(value, 'block');
            return `${key}: ${text}\n`;
        })
        .join('');
}

/** Путь нового общего вида: транслит названия, без совпадений с существующими. */
export function viewPath(name: string, taken: ReadonlySet<string>): string {
    const base = slugify(name);
    let path = `views/${base}.yml`;
    for (let i = 2; taken.has(path); i += 1) path = `views/${base}-${i}.yml`;
    return path;
}
