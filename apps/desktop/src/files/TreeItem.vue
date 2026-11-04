<script setup lang="ts">
import type { TreeNode } from '@pixo/core';
import { ChevronDown, ChevronRight, FileText, Folder, Pencil, Trash2 } from 'lucide-vue-next';
import { computed, ref } from 'vue';

defineOptions({ name: 'TreeItem' });

const { node, level, selected, expanded, canEdit } = defineProps<{
    node: TreeNode;
    level: number;
    selected: string | null;
    expanded: ReadonlySet<string>;
    // Можно ли переименовать, удалить и перетащить этот узел.
    canEdit: (node: TreeNode) => boolean;
}>();

const emit = defineEmits<{
    select: [path: string];
    toggle: [path: string, open?: boolean];
    rename: [node: TreeNode];
    remove: [node: TreeNode];
    move: [from: string, folder: string];
}>();

const isFolder = computed(() => node.kind === 'folder');
const isOpen = computed(() => isFolder.value && expanded.has(node.path));
const isSelected = computed(() => selected === node.path);
const editable = computed(() => canEdit(node));
const dropping = ref(false);

function activate(): void {
    if (isFolder.value) emit('toggle', node.path);
    else emit('select', node.path);
}

function onKeydown(event: KeyboardEvent): void {
    const actions: Record<string, () => void> = {
        Enter: activate,
        ' ': activate,
        ArrowRight: () => isFolder.value && emit('toggle', node.path, true),
        ArrowLeft: () => isFolder.value && emit('toggle', node.path, false),
        F2: () => editable.value && emit('rename', node),
        Delete: () => editable.value && emit('remove', node),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
}

function onDragStart(event: DragEvent): void {
    if (!editable.value || !event.dataTransfer) return;
    event.dataTransfer.setData('text/x-pixo-path', node.path);
    event.dataTransfer.effectAllowed = 'move';
}

function onDragOver(event: DragEvent): void {
    if (!isFolder.value || !event.dataTransfer?.types.includes('text/x-pixo-path')) return;
    event.preventDefault();
    dropping.value = true;
}

function onDrop(event: DragEvent): void {
    dropping.value = false;
    const from = event.dataTransfer?.getData('text/x-pixo-path');
    if (!isFolder.value || !from) return;
    event.preventDefault();
    emit('move', from, node.path);
}
</script>

<template>
    <li
        role="treeitem"
        :aria-level="level"
        :aria-expanded="isFolder ? isOpen : undefined"
        :aria-selected="isSelected"
        class="tree-item"
    >
        <div
            class="tree-item__row"
            :class="{
                'tree-item__row--selected': isSelected,
                'tree-item__row--hidden': node.hidden,
                'tree-item__row--drop': dropping,
            }"
            :style="{ '--tree-level': level - 1 }"
            :draggable="editable"
            @dragstart="onDragStart"
            @dragover="onDragOver"
            @dragleave="dropping = false"
            @drop="onDrop"
        >
            <button
                type="button"
                class="tree-item__main"
                :tabindex="isSelected || (level === 1 && !selected) ? 0 : -1"
                @click="activate"
                @keydown="onKeydown"
            >
                <span
                    class="tree-item__chevron"
                    aria-hidden="true"
                >
                    <ChevronDown
                        v-if="isOpen"
                        :size="14"
                        :stroke-width="1.8"
                    />
                    <ChevronRight
                        v-else-if="isFolder"
                        :size="14"
                        :stroke-width="1.8"
                    />
                </span>
                <Folder
                    v-if="isFolder"
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                <FileText
                    v-else
                    :size="16"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                <span class="tree-item__label">{{ node.label }}</span>
                <span
                    v-if="node.count !== undefined"
                    class="tree-item__count"
                    :aria-label="`${node.count} файлов`"
                >
                    {{ node.count }}
                </span>
            </button>
            <span
                v-if="editable"
                class="tree-item__actions"
            >
                <button
                    type="button"
                    class="tree-item__action"
                    :aria-label="`Переименовать «${node.label}»`"
                    tabindex="-1"
                    @click="emit('rename', node)"
                >
                    <Pencil
                        :size="14"
                        :stroke-width="1.8"
                        aria-hidden="true"
                    />
                </button>
                <button
                    type="button"
                    class="tree-item__action"
                    :aria-label="`Удалить «${node.label}»`"
                    tabindex="-1"
                    @click="emit('remove', node)"
                >
                    <Trash2
                        :size="14"
                        :stroke-width="1.8"
                        aria-hidden="true"
                    />
                </button>
            </span>
        </div>
        <ul
            v-if="isOpen && node.children.length > 0"
            role="group"
            class="tree-item__children"
        >
            <TreeItem
                v-for="child in node.children"
                :key="child.path"
                :node="child"
                :level="level + 1"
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
    </li>
</template>

<style scoped>
.tree-item {
    list-style: none;
}

.tree-item__children {
    padding: 0;
    margin: 0;
}

.tree-item__row {
    position: relative;
    display: flex;
    align-items: center;
    border-radius: var(--radius-10);
}

.tree-item__row:hover,
.tree-item__row:focus-within {
    background: var(--surface-subtle);
}

.tree-item__row--selected,
.tree-item__row--selected:hover,
.tree-item__row--selected:focus-within {
    background: var(--primary-soft);
}

.tree-item__row--drop {
    outline: var(--line-bold) dashed var(--primary-muted);
}

.tree-item__main {
    display: flex;
    flex: 1;
    gap: var(--space-6);
    align-items: center;
    min-width: 0;
    height: var(--tree-row);
    padding: 0 var(--space-10) 0 calc(var(--space-12) + var(--tree-indent) * var(--tree-level));
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-2);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-10);
}

.tree-item__row--selected .tree-item__main {
    font-weight: 800;
    color: var(--primary-hover);
}

.tree-item__row--hidden .tree-item__main {
    color: var(--text-muted);
}

.tree-item__chevron {
    display: inline-flex;
    flex: 0 0 auto;
    width: var(--tree-chevron);
    color: var(--text-muted);
}

.tree-item__label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.tree-item__count {
    font: var(--text-caption);
    font-weight: 700;
    color: var(--text-muted);
}

.tree-item__actions {
    display: none;
    gap: var(--space-4);
    padding-right: var(--space-6);
}

.tree-item__row:hover .tree-item__actions,
.tree-item__row:focus-within .tree-item__actions {
    display: flex;
}

.tree-item__action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--tree-action);
    height: var(--tree-action);
    padding: 0;
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-8);
}

.tree-item__action:hover {
    color: var(--ink);
    background: var(--surface);
}
</style>
