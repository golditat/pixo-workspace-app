<script setup lang="ts">
import { FileText } from 'lucide-vue-next';
import { ref } from 'vue';

import AppHeader from './layout/AppHeader.vue';
import AppRail from './layout/AppRail.vue';
import AppShell from './layout/AppShell.vue';
import type { SectionId } from './layout/sections';
import { PxEmptyState } from './ui';

// Пока это пустой каркас: пространство, пользователь и документы появятся с M1 и M2.
const section = ref<SectionId>('docs');
const query = ref('');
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
