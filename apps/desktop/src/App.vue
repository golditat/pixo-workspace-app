<script setup lang="ts">
import { FileText } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';

import AppHeader, { type SyncTone } from './layout/AppHeader.vue';
import AppRail from './layout/AppRail.vue';
import AppShell from './layout/AppShell.vue';
import type { SectionId } from './layout/sections';
import { useSyncStore } from './stores/sync';
import { PxEmptyState } from './ui';

// Пока это пустой каркас: пространство, пользователь и документы появятся с M1 и M2.
const section = ref<SectionId>('docs');
const query = ref('');

const sync = useSyncStore();
onMounted(() => sync.start());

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
                @sync="sync.sync()"
            />
        </template>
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
    </AppShell>
</template>
