// Публикация релиза Pixo Workspace в GitLab (пакеты generic проекта релизов) и latest.json для
// автообновления. Запуск: node release/publish.ts --dir <папка со сборкой> --version 0.1.0
// Переменные: GITLAB_RELEASES_TOKEN (api), GITLAB_RELEASES_PROJECT (pixo_pro/workspace-releases),
// GITLAB_URL (https://gitlab.com), RELEASE_NOTES (необязательно).
// Только встроенные модули Node: файл запускается node напрямую, без сборки.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Платформы Tauri updater. */
export type Platform = 'darwin-aarch64' | 'darwin-x86_64' | 'linux-x86_64' | 'windows-x86_64';

export interface Artifact {
    /** Путь к файлу. */
    path: string;
    /** Имя в пакете: без пробелов (GitLab не принимает пробелы в именах файлов пакетов). */
    name: string;
    /** Файл обновления: платформы и подпись; `null` — только для первой установки (dmg, msi, deb). */
    updater: { platforms: Platform[]; signature: string } | null;
}

export interface LatestJson {
    version: string;
    notes?: string;
    pub_date: string;
    platforms: Partial<Record<Platform, { signature: string; url: string }>>;
}

export const PACKAGE = 'pixo-workspace';

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : [full];
    });
}

/** Платформы файла обновления по имени и пути сборки; не файл обновления — пусто. */
export function platformsOf(path: string): Platform[] {
    const file = basename(path);
    const universal = path.includes('universal-apple-darwin');
    if (file.endsWith('.app.tar.gz')) {
        if (universal) return ['darwin-aarch64', 'darwin-x86_64'];
        return path.includes('x86_64-apple-darwin') || file.includes('x64')
            ? ['darwin-x86_64']
            : ['darwin-aarch64'];
    }
    if (file.endsWith('.AppImage')) return ['linux-x86_64'];
    if (file.endsWith('-setup.exe')) return ['windows-x86_64'];
    return [];
}

const INSTALLERS = ['.dmg', '.msi', '.deb', '.rpm'];

/** Что выкладывать: файлы обновлений с подписями и установщики для первой установки. */
export function collectArtifacts(dir: string): Artifact[] {
    const files = walk(dir);
    const artifacts: Artifact[] = [];
    for (const path of files) {
        const platforms = platformsOf(path);
        const name = basename(path).replace(/\s+/g, '-');
        if (platforms.length > 0) {
            const sig = `${path}.sig`;
            if (!files.includes(sig))
                throw new Error(
                    `Нет подписи ${basename(sig)} — сборка без TAURI_SIGNING_PRIVATE_KEY?`,
                );
            artifacts.push({
                path,
                name,
                updater: { platforms, signature: readFileSync(sig, 'utf8').trim() },
            });
        } else if (INSTALLERS.some((ext) => path.endsWith(ext))) {
            artifacts.push({ path, name, updater: null });
        }
    }
    return artifacts.sort((a, b) => a.name.localeCompare(b.name));
}

/** Адрес файла в пакете (публичный проект — без токена). */
export function packageUrl(base: string, project: string, version: string, name: string): string {
    return `${base.replace(/\/+$/, '')}/api/v4/projects/${encodeURIComponent(project)}/packages/generic/${PACKAGE}/${version}/${encodeURIComponent(name)}`;
}

/**
 * Новый latest.json: та же версия — платформы дополняются (Windows и Linux из CI, macOS со своего
 * Mac в любом порядке); новая — только новые платформы.
 */
export function mergeLatest(
    previous: LatestJson | null,
    next: { version: string; notes?: string; date: string; platforms: LatestJson['platforms'] },
): LatestJson {
    const keep = previous?.version === next.version ? previous.platforms : {};
    return {
        version: next.version,
        ...(next.notes
            ? { notes: next.notes }
            : previous?.version === next.version && previous.notes
              ? { notes: previous.notes }
              : {}),
        pub_date: next.date,
        platforms: { ...keep, ...next.platforms },
    };
}

/** Версия из тега `v0.1.0` или как есть; должна совпасть с tauri.conf.json. */
export function checkVersion(tag: string, confText: string): string {
    const version = tag.replace(/^v/, '');
    const conf = (JSON.parse(confText) as { version?: string }).version;
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error(`Версия «${tag}» — не semver`);
    if (conf !== version)
        throw new Error(`Тег ${tag}, а в tauri.conf.json — ${conf ?? 'нет версии'}`);
    return version;
}

type Fetch = (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: Uint8Array | string },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface PublishOptions {
    dir: string;
    version: string;
    base: string;
    project: string;
    token: string;
    notes?: string;
    date?: string;
    fetch?: Fetch;
    log?: (line: string) => void;
}

/** Выложить файлы, затем обновить `latest/latest.json` — клиенты увидят версию только после этого. */
export async function publish(options: PublishOptions): Promise<LatestJson> {
    const doFetch = options.fetch ?? (fetch as unknown as Fetch);
    const log = options.log ?? (() => {});
    const artifacts = collectArtifacts(options.dir);
    if (!artifacts.some((a) => a.updater))
        throw new Error(`В ${options.dir} нет файлов обновления`);
    const put = async (version: string, name: string, body: Uint8Array | string) => {
        const response = await doFetch(packageUrl(options.base, options.project, version, name), {
            method: 'PUT',
            headers: { 'PRIVATE-TOKEN': options.token },
            body,
        });
        if (!response.ok)
            throw new Error(
                `GitLab ${response.status} при загрузке ${name}: ${(await response.text()).slice(0, 200)}`,
            );
    };
    const platforms: LatestJson['platforms'] = {};
    for (const artifact of artifacts) {
        await put(options.version, artifact.name, readFileSync(artifact.path));
        log(`↑ ${artifact.name}`);
        for (const platform of artifact.updater?.platforms ?? [])
            platforms[platform] = {
                signature: artifact.updater?.signature ?? '',
                url: packageUrl(options.base, options.project, options.version, artifact.name),
            };
    }
    const current = await doFetch(
        packageUrl(options.base, options.project, 'latest', 'latest.json'),
    );
    let previous: LatestJson | null = null;
    if (current.ok) {
        try {
            previous = JSON.parse(await current.text()) as LatestJson;
        } catch {
            previous = null;
        }
    }
    const latest = mergeLatest(previous, {
        version: options.version,
        notes: options.notes,
        date: options.date ?? new Date().toISOString(),
        platforms,
    });
    await put('latest', 'latest.json', JSON.stringify(latest, null, 2));
    log(`latest.json: ${latest.version} — ${Object.keys(latest.platforms).sort().join(', ')}`);
    return latest;
}

function option(name: string): string | undefined {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1]?.endsWith('publish.ts')) {
    const token = process.env.GITLAB_RELEASES_TOKEN;
    const dir = option('--dir');
    const tag = option('--version');
    if (!token || !dir || !tag) {
        console.error('Нужны --dir, --version и GITLAB_RELEASES_TOKEN');
        process.exit(2);
    }
    const conf = readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8');
    publish({
        dir,
        version: checkVersion(tag, conf),
        base: process.env.GITLAB_URL ?? 'https://gitlab.com',
        project: process.env.GITLAB_RELEASES_PROJECT ?? 'pixo_pro/workspace-releases',
        token,
        notes: process.env.RELEASE_NOTES,
        log: (line) => console.log(line),
    }).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
}
