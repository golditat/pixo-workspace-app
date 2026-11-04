import { parseYaml, serializeYaml } from '../format/yaml';
import { ACCESS_KEY_ORDER, accessSchema, type Role, ROLES } from '../schema/access';

/** Подписи ролей — как на экране 7. */
export const ROLE_LABELS: Record<Role, string> = {
    admin: 'Админ',
    lead: 'Лид',
    developer: 'Разработчик',
    observer: 'Наблюдатель',
};

/** Участник проекта на хостинге. */
export interface HostingMember {
    login: string;
    name: string;
    /** Права на хостинге: `admin`, `maintain`, `write`, `read`… */
    access: string;
}

/** Открытый MR со сменой роли (`access/<логин>/<время>`): кому и какая роль предложена. */
export interface PendingRole {
    login: string;
    role: Role | null;
    number: number;
    url: string;
    author: string;
}

/** Строка таблицы «Участники». */
export interface MemberRow {
    login: string;
    name: string;
    /** Роль из `access.yml`; `null` — нет роли (policy-check отклоняет всё). */
    role: Role | null;
    /** Права на хостинге; `null` — в проекте на хостинге его нет. */
    hosting: string | null;
    /** Разделы, к которым есть доступ: основной и подключённые. */
    sections: { name: string; locked: boolean }[];
    /** Последняя активность, мс; `null` — не было. */
    activity: number | null;
    pending: PendingRole | null;
    /** Нового участника пригласили: роли в `access.yml` ещё нет, она в MR. */
    invited: boolean;
}

/** Роли участников из `access.yml`; файл не читается — пусто. */
export function accessRoles(accessYml: string | null): Map<string, Role> {
    const parsed = accessYml ? parseYaml(accessYml) : null;
    const result = parsed?.success ? accessSchema.safeParse(parsed.file.data) : null;
    return new Map(
        result?.success
            ? Object.entries(result.data.members).map(([login, m]) => [login, m.role])
            : [],
    );
}

/** Заголовок MR смены роли: `access: olga-design → observer` (`→ none` — убрать роль). */
export function accessTitle(login: string, role: Role | null): string {
    return `access: ${login} → ${role ?? 'none'}`;
}

export function parseAccessTitle(title: string): { login: string; role: Role | null } | null {
    const match = /^access: (\S+) → (\S+)$/.exec(title.trim());
    if (!match) return null;
    const role = match[2] === 'none' ? null : (match[2] as Role);
    if (role !== null && !ROLES.includes(role)) return null;
    return { login: match[1] ?? '', role };
}

export interface MemberRowsInput {
    accessYml: string | null;
    hosting: readonly HostingMember[];
    pending: readonly PendingRole[];
    /** Последняя активность по логину. */
    activity?: ReadonlyMap<string, number>;
    /** Имя основного репозитория и подключённые разделы с участниками на хостинге. */
    workspace: string;
    sections?: readonly { name: string; members: ReadonlySet<string> }[];
}

const ORDER: Record<Role, number> = { admin: 0, lead: 1, developer: 2, observer: 3 };

/**
 * Участники для экрана 7: роли из `access.yml`, права на хостинге, разделы, приглашённые
 * (ждут MR) и люди с доступом на хостинге без роли — в конце.
 */
export function memberRows(input: MemberRowsInput): MemberRow[] {
    const roles = accessRoles(input.accessYml);
    const hosting = new Map(input.hosting.map((m) => [m.login, m]));
    const pending = new Map(input.pending.map((p) => [p.login, p]));
    const logins = new Set([...roles.keys(), ...hosting.keys(), ...pending.keys()]);
    // Порядок внутри роли — как в access.yml, потом хостинг и предложения.
    const position = new Map([...logins].map((login, i) => [login, i]));
    const rows = [...logins].map((login): MemberRow => {
        const member = hosting.get(login);
        const proposal = pending.get(login) ?? null;
        return {
            login,
            name: member?.name ?? login,
            role: roles.get(login) ?? proposal?.role ?? null,
            hosting: member?.access ?? null,
            sections: [
                { name: input.workspace, locked: false },
                ...(input.sections ?? [])
                    .filter((s) => s.members.has(login))
                    .map((s) => ({ name: s.name, locked: true })),
            ],
            activity: input.activity?.get(login) ?? null,
            pending: proposal && roles.get(login) !== proposal.role ? proposal : null,
            invited: proposal !== null && !roles.has(login) && proposal.role !== null,
        };
    });
    const rank = (row: MemberRow) =>
        (row.role === null ? 9 : ORDER[row.role]) +
        (row.pending && !roles.has(row.login) ? 0.5 : 0);
    return rows.sort(
        (a, b) => rank(a) - rank(b) || (position.get(a.login) ?? 0) - (position.get(b.login) ?? 0),
    );
}

/**
 * Новый текст `access.yml`: роль участника (`null` — убрать из `members`). Добавление и удаление —
 * одной строкой в блоке `members` (с выравниванием соседей), смена роли — точечно; если файл
 * устроен иначе — общий путь через YAML. Результат всегда сверяется с ожидаемыми данными.
 */
export function setMemberRole(accessYml: string, login: string, role: Role | null): string {
    const parsed = parseYaml(accessYml);
    if (!parsed.success) throw new Error('access.yml не читается');
    const members = {
        ...((parsed.file.data.members as Record<string, { role: Role }> | undefined) ?? {}),
    };
    const existed = login in members;
    if (role === null) delete members[login];
    else members[login] = { role };
    const expected = { ...parsed.file.data, members };
    const same = (text: string) => {
        const check = parseYaml(text);
        return check.success && JSON.stringify(check.file.data) === JSON.stringify(expected);
    };
    if (!existed || role === null) {
        const text = editMemberLine(accessYml, login, role);
        if (text !== null && same(text)) return text;
    }
    return serializeYaml({ ...parsed.file, data: expected }, ACCESS_KEY_ORDER);
}

/** Строка участника в блоке `members:` — добавить в конец блока или удалить. */
function editMemberLine(text: string, login: string, role: Role | null): string | null {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((line) => /^members:\s*$/.test(line));
    if (start < 0) return null;
    let end = start + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end] ?? '')) end += 1;
    const block = lines.slice(start + 1, end);
    if (role === null) {
        const index = block.findIndex((line) =>
            new RegExp(`^\\s+${login.replace(/[.]/g, '\\.')}:`).test(line),
        );
        if (index < 0) return null;
        lines.splice(start + 1 + index, 1);
        return lines.join(eol);
    }
    const sample = /^(\s+)(\S+):(\s+)\{/.exec(block.at(-1) ?? '');
    const indent = sample?.[1] ?? '  ';
    const width = sample ? (sample[2] ?? '').length + 1 + (sample[3] ?? ' ').length : 0;
    const key = `${login}:`;
    lines.splice(
        end,
        0,
        `${indent}${key}${' '.repeat(Math.max(1, width - key.length))}{ role: ${role} }`,
    );
    return lines.join(eol);
}
