/**
 * Локальный агент человека (P-29): приложение запускает его CLI в папке пространства только на
 * чтение и получает JSON по схеме. Ключей ИИ в приложении нет — агент работает по подписке
 * человека. Какой агент — выбирает сам человек; команды запуска зашиты в Rust (`agent.rs`).
 */

export const AGENT_KINDS = ['claude', 'codex', 'gemini'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export const AGENT_LABELS: Record<AgentKind, string> = {
    claude: 'Claude Code',
    codex: 'Codex CLI',
    gemini: 'Gemini CLI',
};

export function isAgentKind(value: unknown): value is AgentKind {
    return typeof value === 'string' && (AGENT_KINDS as readonly string[]).includes(value);
}

/** Последний JSON-объект в тексте: в блоке ```json или «голый» `{…}` с балансом скобок. */
export function extractJson(text: string): unknown {
    const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
    for (const block of fenced.reverse()) {
        try {
            return JSON.parse(block) as unknown;
        } catch {
            // следующий блок
        }
    }
    // С конца: ищем «{», от которого до парной «}» получается валидный JSON.
    for (
        let end = text.lastIndexOf('}');
        end !== -1;
        end = end === 0 ? -1 : text.lastIndexOf('}', end - 1)
    ) {
        let depth = 0;
        for (let start = end; start >= 0; start -= 1) {
            const ch = text[start];
            if (ch === '}') depth += 1;
            else if (ch === '{') depth -= 1;
            if (depth === 0) {
                try {
                    return JSON.parse(text.slice(start, end + 1)) as unknown;
                } catch {
                    break;
                }
            }
        }
    }
    return undefined;
}

export type AgentOutput = { ok: true; value: unknown } | { ok: false; error: string };

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return undefined;
    }
}

/**
 * Ответ агента из его stdout:
 * - Claude Code (`--output-format json`): `structured_output`, иначе JSON из `result`;
 * - Gemini CLI (`--output-format json`): JSON из `response`;
 * - Codex CLI и прочее: последний JSON в тексте.
 */
export function parseAgentOutput(kind: AgentKind, stdout: string): AgentOutput {
    const text = stdout.trim();
    if (!text) return { ok: false, error: 'Агент ничего не ответил' };
    const whole = parseJson(text);
    if (kind === 'claude' && whole && typeof whole === 'object') {
        const result = whole as {
            is_error?: unknown;
            structured_output?: unknown;
            result?: unknown;
            subtype?: unknown;
        };
        if (result.is_error === true) {
            const message =
                typeof result.result === 'string' ? result.result : String(result.subtype);
            return { ok: false, error: `Агент вернул ошибку: ${message}` };
        }
        if (result.structured_output !== undefined)
            return { ok: true, value: result.structured_output };
        if (typeof result.result === 'string') return wrap(extractJson(result.result));
    }
    if (kind === 'gemini' && whole && typeof whole === 'object') {
        const response = (whole as { response?: unknown }).response;
        if (typeof response === 'string') return wrap(extractJson(response));
    }
    if (whole !== undefined && kind !== 'claude' && kind !== 'gemini')
        return { ok: true, value: whole };
    return wrap(extractJson(text));
}

function wrap(value: unknown): AgentOutput {
    return value === undefined
        ? { ok: false, error: 'В ответе агента нет JSON' }
        : { ok: true, value };
}

/** Подстановка `{{имя}}` в промпт; неизвестные метки остаются как есть. */
export function renderPrompt(template: string, vars: Readonly<Record<string, string>>): string {
    return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, name: string) =>
        Object.hasOwn(vars, name) ? (vars[name] as string) : all,
    );
}

/**
 * Пути из `.aiignore` — шаблоны запрета чтения для агента (правила .gitignore): `dir/` → `dir/**`,
 * без `/` — на любой глубине (`**\/имя`), ведущий `/` — от корня. `!` и пути с недопустимыми для
 * командной строки символами пропускаются.
 */
export function aiIgnoreDeny(text: string | null): string[] {
    if (!text) return [];
    const patterns: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith('!')) continue;
        let pattern = line.endsWith('/') ? `${line}**` : line;
        if (pattern.startsWith('/')) pattern = pattern.slice(1);
        else if (!line.replace(/\/$/, '').includes('/')) pattern = `**/${pattern}`;
        if (/^[\p{L}\p{N}_./*-]+$/u.test(pattern) && !pattern.includes('..'))
            patterns.push(pattern);
    }
    return [...new Set(patterns)];
}
