import { parseYaml } from '../format/yaml';
import { STATUS_TONES } from '../schema/workspace';

export type StatusTone = (typeof STATUS_TONES)[number];

export interface StatusInfo {
    id: string;
    label: string;
    tone: StatusTone;
    /** Задача в этом статусе закрыта (`final: true`): блокер снят, на доске — галочка. */
    final?: boolean;
}

/** Статусы по умолчанию — как в примере `workspace.yml` из ТЗ. */
export const DEFAULT_STATUSES: readonly StatusInfo[] = [
    { id: 'backlog', label: 'Бэклог', tone: 'neutral' },
    { id: 'todo', label: 'К работе', tone: 'primary' },
    { id: 'in-progress', label: 'В работе', tone: 'success' },
    { id: 'in-review', label: 'На ревью', tone: 'violet' },
    { id: 'done', label: 'Готово', tone: 'neutral', final: true },
];

/** Статусы пространства из `workspace.yml`; нет файла или списка — по умолчанию. */
export function workspaceStatuses(workspaceYml: string | null): StatusInfo[] {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const list = parsed?.success ? parsed.file.data.statuses : undefined;
    if (!Array.isArray(list)) return [...DEFAULT_STATUSES];
    return list.flatMap((item) => {
        const s = item as { id?: unknown; label?: unknown; tone?: unknown; final?: unknown };
        if (typeof s.id !== 'string') return [];
        const tone = (STATUS_TONES as readonly string[]).includes(String(s.tone))
            ? (s.tone as StatusTone)
            : 'neutral';
        const info: StatusInfo = {
            id: s.id,
            label: typeof s.label === 'string' ? s.label : s.id,
            tone,
        };
        if (s.final === true) info.final = true;
        return [info];
    });
}

/** Подпись и тон бейджа статуса; неизвестный статус — как есть, нейтральным. */
export function statusInfo(status: unknown, statuses: readonly StatusInfo[]): StatusInfo {
    const id = typeof status === 'string' ? status : '';
    return statuses.find((s) => s.id === id) ?? { id, label: id || '—', tone: 'neutral' };
}
