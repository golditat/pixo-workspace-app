// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
    checkVersion,
    collectArtifacts,
    type LatestJson,
    mergeLatest,
    packageUrl,
    platformsOf,
    publish,
} from '../release/publish';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function bundle(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'pixo-release-'));
    dirs.push(dir);
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
    }
    return dir;
}

describe('файлы релиза', () => {
    it('платформы по имени и пути сборки', () => {
        expect(
            platformsOf(
                'target/universal-apple-darwin/release/bundle/macos/Pixo Workspace.app.tar.gz',
            ),
        ).toEqual(['darwin-aarch64', 'darwin-x86_64']);
        expect(
            platformsOf(
                'target/x86_64-apple-darwin/release/bundle/macos/Pixo Workspace.app.tar.gz',
            ),
        ).toEqual(['darwin-x86_64']);
        expect(platformsOf('target/release/bundle/macos/Pixo Workspace.app.tar.gz')).toEqual([
            'darwin-aarch64',
        ]);
        expect(platformsOf('bundle/appimage/pixo-workspace_0.1.0_amd64.AppImage')).toEqual([
            'linux-x86_64',
        ]);
        expect(platformsOf('bundle/nsis/Pixo Workspace_0.1.0_x64-setup.exe')).toEqual([
            'windows-x86_64',
        ]);
        expect(platformsOf('bundle/msi/Pixo Workspace_0.1.0_x64_en-US.msi')).toEqual([]);
    });

    it('обновления с подписями, установщики, без подписи — ошибка', () => {
        const dir = bundle({
            'nsis/Pixo Workspace_0.1.0_x64-setup.exe': 'exe',
            'nsis/Pixo Workspace_0.1.0_x64-setup.exe.sig': 'SIG-WIN\n',
            'msi/Pixo Workspace_0.1.0_x64_en-US.msi': 'msi',
            'deb/pixo_0.1.0_amd64.deb': 'deb',
            'other/readme.txt': 'x',
        });
        expect(collectArtifacts(dir).map((a) => [a.name, a.updater?.signature ?? null])).toEqual([
            ['pixo_0.1.0_amd64.deb', null],
            ['Pixo-Workspace_0.1.0_x64_en-US.msi', null],
            ['Pixo-Workspace_0.1.0_x64-setup.exe', 'SIG-WIN'],
        ]);
        expect(() => collectArtifacts(bundle({ 'appimage/a.AppImage': 'x' }))).toThrow(
            'Нет подписи a.AppImage.sig',
        );
    });

    it('latest.json: та же версия дополняется, новая — с нуля', () => {
        const mac = { signature: 'M', url: 'u-mac' };
        const win = { signature: 'W', url: 'u-win' };
        const previous: LatestJson = {
            version: '0.1.0',
            notes: 'Пилот',
            pub_date: 'd1',
            platforms: { 'darwin-aarch64': mac },
        };
        expect(
            mergeLatest(previous, {
                version: '0.1.0',
                date: 'd2',
                platforms: { 'windows-x86_64': win },
            }),
        ).toEqual({
            version: '0.1.0',
            notes: 'Пилот',
            pub_date: 'd2',
            platforms: { 'darwin-aarch64': mac, 'windows-x86_64': win },
        });
        expect(
            mergeLatest(previous, {
                version: '0.2.0',
                notes: 'Новое',
                date: 'd3',
                platforms: { 'windows-x86_64': win },
            }),
        ).toEqual({
            version: '0.2.0',
            notes: 'Новое',
            pub_date: 'd3',
            platforms: { 'windows-x86_64': win },
        });
        expect(mergeLatest(null, { version: '0.1.0', date: 'd', platforms: {} })).toEqual({
            version: '0.1.0',
            pub_date: 'd',
            platforms: {},
        });
    });

    it('версия тега совпадает с tauri.conf.json', () => {
        expect(checkVersion('v0.1.0', '{"version":"0.1.0"}')).toBe('0.1.0');
        expect(() => checkVersion('v0.2.0', '{"version":"0.1.0"}')).toThrow(
            'Тег v0.2.0, а в tauri.conf.json — 0.1.0',
        );
        expect(() => checkVersion('latest', '{}')).toThrow('не semver');
        expect(
            packageUrl('https://gitlab.com/', 'pixo_pro/workspace-releases', '0.1.0', 'a b.exe'),
        ).toBe(
            'https://gitlab.com/api/v4/projects/pixo_pro%2Fworkspace-releases/packages/generic/pixo-workspace/0.1.0/a%20b.exe',
        );
    });
});

describe('публикация в GitLab', () => {
    const base = 'https://gitlab.example';
    const project = 'pixo_pro/workspace-releases';

    function fakeGitlab(latest: string | null, failOn?: string) {
        const puts = new Map<string, string>();
        const doFetch = (
            url: string,
            init?: {
                method?: string;
                headers?: Record<string, string>;
                body?: Uint8Array | string;
            },
        ) => {
            if (init?.method === 'PUT') {
                expect(init.headers?.['PRIVATE-TOKEN']).toBe('glpat-release');
                if (failOn && url.endsWith(failOn))
                    return Promise.resolve({
                        ok: false,
                        status: 403,
                        text: () => Promise.resolve('forbidden'),
                    });
                puts.set(
                    url,
                    typeof init.body === 'string'
                        ? init.body
                        : Buffer.from(init.body ?? []).toString(),
                );
                return Promise.resolve({ ok: true, status: 201, text: () => Promise.resolve('') });
            }
            return Promise.resolve(
                latest === null
                    ? { ok: false, status: 404, text: () => Promise.resolve('') }
                    : { ok: true, status: 200, text: () => Promise.resolve(latest) },
            );
        };
        return { puts, doFetch };
    }

    const dir = () =>
        bundle({
            'appimage/pixo-workspace_0.1.0_amd64.AppImage': 'app',
            'appimage/pixo-workspace_0.1.0_amd64.AppImage.sig': 'SIG-LINUX',
            'nsis/Pixo Workspace_0.1.0_x64-setup.exe': 'exe',
            'nsis/Pixo Workspace_0.1.0_x64-setup.exe.sig': 'SIG-WIN',
        });

    it('файлы, затем latest.json с платформами из прошлой выкладки той же версии', async () => {
        const previous = JSON.stringify({
            version: '0.1.0',
            pub_date: 'd',
            platforms: { 'darwin-aarch64': { signature: 'M', url: 'u' } },
        });
        const { puts, doFetch } = fakeGitlab(previous);
        const lines: string[] = [];
        const latest = await publish({
            dir: dir(),
            version: '0.1.0',
            base,
            project,
            token: 'glpat-release',
            date: '2026-11-05T10:00:00Z',
            fetch: doFetch,
            log: (l) => lines.push(l),
        });
        expect(
            [...puts.keys()].map((u) =>
                u.replace(
                    `${base}/api/v4/projects/pixo_pro%2Fworkspace-releases/packages/generic/pixo-workspace/`,
                    '',
                ),
            ),
        ).toEqual([
            '0.1.0/pixo-workspace_0.1.0_amd64.AppImage',
            '0.1.0/Pixo-Workspace_0.1.0_x64-setup.exe',
            'latest/latest.json',
        ]);
        expect(Object.keys(latest.platforms).sort()).toEqual([
            'darwin-aarch64',
            'linux-x86_64',
            'windows-x86_64',
        ]);
        expect(latest.platforms['windows-x86_64']).toEqual({
            signature: 'SIG-WIN',
            url: packageUrl(base, project, '0.1.0', 'Pixo-Workspace_0.1.0_x64-setup.exe'),
        });
        expect(lines.at(-1)).toBe(
            'latest.json: 0.1.0 — darwin-aarch64, linux-x86_64, windows-x86_64',
        );
    });

    it('первая выкладка, битый latest.json, ошибки', async () => {
        const first = fakeGitlab(null);
        expect(
            Object.keys(
                (
                    await publish({
                        dir: dir(),
                        version: '0.1.0',
                        base,
                        project,
                        token: 'glpat-release',
                        fetch: first.doFetch,
                    })
                ).platforms,
            ),
        ).toHaveLength(2);
        const broken = fakeGitlab('не json');
        expect(
            (
                await publish({
                    dir: dir(),
                    version: '0.1.0',
                    base,
                    project,
                    token: 'glpat-release',
                    fetch: broken.doFetch,
                })
            ).version,
        ).toBe('0.1.0');
        const failing = fakeGitlab(null, 'latest.json');
        await expect(
            publish({
                dir: dir(),
                version: '0.1.0',
                base,
                project,
                token: 'glpat-release',
                fetch: failing.doFetch,
            }),
        ).rejects.toThrow('GitLab 403 при загрузке latest.json');
        await expect(
            publish({
                dir: bundle({ 'msi/a.msi': 'x' }),
                version: '0.1.0',
                base,
                project,
                token: 't',
                fetch: first.doFetch,
            }),
        ).rejects.toThrow('нет файлов обновления');
    });
});
