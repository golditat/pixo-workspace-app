import { parseYaml } from '../format/yaml';

/** Настройки ИИ из `workspace.yml ai`: модель ответов и смысловой поиск. */
export interface AiSettings {
    /** Модель Claude для «Спросить» и оценок; нет — по умолчанию приложения. */
    model: string | null;
    /** `off` — модель эмбеддингов не качается, поиск только по словам. */
    embeddings: 'local' | 'off';
    monthlyLimitRub: number | null;
}

export const DEFAULT_AI: AiSettings = { model: null, embeddings: 'local', monthlyLimitRub: null };

/** `ai` из workspace.yml; нет файла, раздела или поле не того типа — значения по умолчанию. */
export function workspaceAi(workspaceYml: string | null): AiSettings {
    const parsed = workspaceYml ? parseYaml(workspaceYml) : null;
    const raw = parsed?.success ? parsed.file.data.ai : undefined;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_AI;
    const { model, embeddings, monthly_limit_rub: limit } = raw as Record<string, unknown>;
    return {
        model: typeof model === 'string' && model.trim() ? model.trim() : null,
        embeddings: embeddings === 'off' ? 'off' : 'local',
        monthlyLimitRub: typeof limit === 'number' && Number.isFinite(limit) ? limit : null,
    };
}
