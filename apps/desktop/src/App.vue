<script setup lang="ts">
import { FileText } from 'lucide-vue-next';
import { computed, onMounted, ref, watch } from 'vue';

import AppHeader, { type SyncTone } from './layout/AppHeader.vue';
import AppRail from './layout/AppRail.vue';
import AppShell from './layout/AppShell.vue';
import type { SectionId } from './layout/sections';
import { useSyncStore } from './stores/sync';
import ConflictDialog from './sync/ConflictDialog.vue';
import { PxBanner, PxEmptyState } from './ui';

// Пока это пустой каркас: пространство, пользователь и документы появятся с M1 и M2.
const section = ref<SectionId>('docs');
const query = ref('');

const sync = useSyncStore();
onMounted(() => sync.start());

// Конфликт после синхронизации — сразу диалог; «Отложить» закрывает, «Решить» в шапке открывает снова.
const conflictOpen = ref(false);
watch(
    () => sync.conflicts,
    (conflicts) => (conflictOpen.value = conflicts.length > 0),
);

const syncTone = computed<SyncTone>(() => {
    const phase = sync.state?.phase;
    if (phase === 'offline') return 'offline';
    if (phase === 'conflict' || phase === 'rejected' || phase === 'error') return 'problem';
    return sync.state?.lastSyncedAt ? 'ok' : 'none';
});
</script>

<template>
    <AppShell>
        <template #rail>
            <AppRail
                v-model:active="section"
                user-name="Гость"
            />
        </template>
        <template #header>
            <AppHeader
                v-model:query="query"
                :breadcrumbs="['Pixo Workspace']"
                :pending-changes="sync.pending"
                :sync-status="sync.text"
                :sync-tone="syncTone"
                :syncing="sync.syncing"
                :sync-disabled="!sync.connected"
                :conflict="sync.conflicts.length > 0"
                @sync="sync.sync()"
                @resolve="conflictOpen = true"
            />
        </template>
        <div
            v-if="sync.notices.length > 0"
            class="app__notices"
        >
            <PxBanner
                v-for="(notice, index) in sync.notices"
                :key="`${index}-${notice}`"
                :tone="notice.startsWith('Номер') ? 'warning' : 'info'"
                closable
                @close="sync.dismissNotice(index)"
            >
                {{ notice }}
            </PxBanner>
        </div>
        <PxEmptyState
            title="Пространство не подключено"
            text="Подключение репозитория появится в следующих версиях."
        >
            <template #icon>
                <FileText
                    :size="24"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </template>
        </PxEmptyState>
        <ConflictDialog
            v-model:open="conflictOpen"
            :conflicts="sync.conflicts"
            @resolve="sync.resolve"
        />
    </AppShell>
</template>

<style scoped>
.app__notices {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    margin-bottom: var(--space-24);
}
</style>
