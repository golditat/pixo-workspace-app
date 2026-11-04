import { accessSchema, memberRows, parseYaml, type Role } from '@pixo/core';
import { roleMatrix } from '@pixo/policy';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { currentIdentity } from '../identity';
import { type AccessHosting, createAccessHosting, type HostingOverview } from '../settings/hosting';
import { useWorkspaceStore } from './workspace';

/** Экран 7 «Участники и доступ»: роли из access.yml, участники и защита на хостинге, MR смены ролей. */
export const useAccessStore = defineStore('access', () => {
    const workspace = useWorkspaceStore();
    const me = currentIdentity();
    const accessYml = ref<string | null>(null);
    const workspaceYml = ref<string | null>(null);
    const overview = shallowRef<HostingOverview | null>(null);
    const loading = ref(false);
    const error = ref<string | null>(null);
    const hasPolicyCi = ref(false);
    let hosting: AccessHosting | null | undefined;

    function client(): AccessHosting | null {
        if (hosting === undefined)
            hosting = createAccessHosting(async (change) => {
                const text = workspace.port ? await workspace.port.read('access.yml') : null;
                if (text !== null) await workspace.save('access.yml', change(text));
            });
        return hosting;
    }

    const access = computed(() => {
        const parsed = accessYml.value ? parseYaml(accessYml.value) : null;
        const result = parsed?.success ? accessSchema.safeParse(parsed.file.data) : null;
        return result?.success ? result.data : null;
    });

    /** Подключённые разделы из workspace.yml: папка и репозиторий. */
    const sections = computed(() => {
        const parsed = workspaceYml.value ? parseYaml(workspaceYml.value) : null;
        const list = parsed?.success ? parsed.file.data.sections : undefined;
        return Array.isArray(list)
            ? list.flatMap((item) => {
                  const s = item as { path?: unknown; repo?: unknown };
                  return typeof s.path === 'string' && typeof s.repo === 'string'
                      ? [{ path: s.path, repo: s.repo }]
                      : [];
              })
            : [];
    });

    async function load(): Promise<void> {
        loading.value = true;
        error.value = null;
        try {
            accessYml.value = workspace.port ? await workspace.port.read('access.yml') : null;
            workspaceYml.value = workspace.port ? await workspace.port.read('workspace.yml') : null;
            const ci = workspace.port ? await workspace.port.read('.gitlab-ci.yml') : null;
            hasPolicyCi.value = ci !== null && ci.includes('policy-check');
            const host = client();
            overview.value = host ? await host.overview(sections.value.map((s) => s.repo)) : null;
            if (!host)
                error.value = 'Участники на хостинге видны, когда пространство подключено к GitLab';
        } catch (e) {
            error.value = e instanceof Error ? e.message : String(e);
        } finally {
            loading.value = false;
        }
    }

    const rows = computed(() =>
        memberRows({
            accessYml: accessYml.value,
            hosting: overview.value?.members ?? [],
            pending: overview.value?.pending ?? [],
            activity: overview.value?.activity ?? new Map(),
            workspace: workspace.name,
            sections: sections.value.map((s) => ({
                name: s.path,
                members: overview.value?.sections.get(s.repo) ?? new Set(),
            })),
        }),
    );
    const myRole = computed(() => access.value?.members[me.login]?.role ?? null);

    /** Предложить смену роли — MR в access.yml; утверждает админ. */
    async function changeRole(login: string, role: Role | null): Promise<string | null> {
        const host = client();
        if (!host || accessYml.value === null) return null;
        const mr = await host.proposeRole(accessYml.value, login, role, me.login);
        await load();
        return mr.url;
    }

    /** Пригласить: в проект на хостинге (Developer) и MR с ролью. */
    async function invite(login: string, role: Role): Promise<string | null> {
        const host = client();
        if (!host) return null;
        if (!(await host.invite(login))) throw new Error(`На хостинге нет пользователя ${login}`);
        return changeRole(login, role);
    }

    async function approve(number: number): Promise<void> {
        await client()?.approve(number);
        await load();
    }

    return {
        load,
        loading,
        error,
        rows,
        overview,
        sections,
        matrix: computed(() => roleMatrix(access.value)),
        myRole,
        me: me.login,
        canPropose: computed(() => myRole.value !== null && myRole.value !== 'observer'),
        canApprove: computed(() => myRole.value === 'admin'),
        hasCodeOwners: computed(() =>
            workspace.entries.some((e) => /^(\.gitlab\/|docs\/)?CODEOWNERS$/.test(e.path)),
        ),
        hasPolicyCi,
        changeRole,
        invite,
        approve,
    };
});
