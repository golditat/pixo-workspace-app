<script setup lang="ts">
import type { TreeNode } from '@pixo/core';
import { Check, CircleAlert, Eye, EyeOff, GitBranch, Plus, WifiOff } from 'lucide-vue-next';
import { computed } from 'vue';

import type { SyncTone } from '../sync/types';
import { PxButton, PxIconButton } from '../ui';
import TreeItem from './TreeItem.vue';

const {
    name,
    tree,
    selected,
    expanded,
    showAll,
    canEdit,
    syncStatus = '',
    syncTone = 'ok',
} = defineProps<{
    // Имя рабочей копии: в шапке колонки заглавными, как на макете.
    name: string;
    tree: TreeNode[];
    selected: string | null;
    expanded: ReadonlySet<string>;
    showAll: boolean;
    canEdit: (node: TreeNode) => boolean;
    // Статус синхронизации внизу колонки: «Синхронизировано 2 минуты назад».
    syncStatus?: string;
    syncTone?: SyncTone;
}>();

const emit = defineEmits<{
    select: [path: string];
    toggle: [path: string, open?: boolean];
    rename: [node: TreeNode];
    remove: [node: TreeNode];
    move: [from: string, folder: string];
    create: [];
    'update:showAll': [value: boolean];
}>();

const statusIcon = computed(
    () => ({ none: null, ok: Check, offline: WifiOff, problem: CircleAlert })[syncTone],
);
</script>

<template>
    <div class="file-tree">
        <div class="file-tree__head">
            <div class="file-tree__title">
                <span class="file-tree__name">{{ name.toUpperCase() }}</span>
                <span class="file-tree__branch">
                    <GitBranch
                        :size="14"
                        :stroke-width="1.8"
                        aria-hidden="true"
                    />
                    main
                </span>
            </div>
            <div class="file-tree__tools">
                <PxIconButton
                    label="Создать документ"
                    variant="outline"
                    @click="emit('create')"
                >
                    <Plus
                        :size="18"
                        :stroke-width="2"
                    />
                </PxIconButton>
            </div>
        </div>
        <ul
            role="tree"
            aria-label="Файлы пространства"
            class="file-tree__list"
        >
            <TreeItem
                v-for="node in tree"
                :key="node.path"
                :node="node"
                :level="1"
                :selected="selected"
                :expanded="expanded"
                :can-edit="canEdit"
                @select="(path) => emit('select', path)"
                @toggle="(path, open) => emit('toggle', path, open)"
                @rename="(n) => emit('rename', n)"
                @remove="(n) => emit('remove', n)"
                @move="(from, folder) => emit('move', from, folder)"
            />
        </ul>
        <PxButton
            class="file-tree__show-all"
            variant="ghost"
            size="sm"
            :aria-pressed="showAll"
            @click="emit('update:showAll', !showAll)"
        >
            <template #icon>
                <EyeOff
                    v-if="showAll"
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                <Eye
                    v-else
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
            </template>
            {{ showAll ? 'Скрыть служебное' : 'Показать всё' }}
        </PxButton>
        <div
            v-if="syncStatus"
            class="file-tree__status"
            :class="`file-tree__status--${syncTone}`"
            role="status"
        >
            <component
                :is="statusIcon"
                v-if="statusIcon"
                :size="14"
                :stroke-width="1.8"
                aria-hidden="true"
            />
            <span>{{ syncStatus }}</span>
        </div>
    </div>
</template>

<style scoped>
.file-tree {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
}

.file-tree__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-4) var(--space-12) var(--space-8);
}

.file-tree__title {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.file-tree__name {
    overflow: hidden;
    font: var(--text-overline);
    color: var(--text-muted);
    text-overflow: ellipsis;
    letter-spacing: var(--tracking-overline);
    white-space: nowrap;
}

.file-tree__branch {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    font: var(--text-caption);
    color: var(--text-muted);
}

.file-tree__tools {
    display: flex;
    gap: var(--space-4);
    align-items: center;
}

.file-tree__list {
    flex: 1;
    min-height: 0;
    padding: 0;
    margin: 0;
    overflow: auto;
}

.file-tree__show-all {
    align-self: flex-start;
}

.file-tree__status {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-12) var(--space-8) 0;
    font: var(--text-caption);
    color: var(--text-muted);
    border-top: var(--line) solid var(--divider);
}

.file-tree__status--ok svg {
    color: var(--success-text);
}

.file-tree__status--offline,
.file-tree__status--problem {
    color: var(--warning-text);
}
</style>
