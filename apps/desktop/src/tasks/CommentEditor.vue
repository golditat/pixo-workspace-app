<script setup lang="ts">
import {
    type FieldCompletion,
    fieldCompletionAt,
    fieldOptions,
    type LinkOption,
    type MemberOption,
} from '@pixo/core';
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';

import { PxButton } from '../ui';

// Поле комментария: `@` подсказывает участников, `[[` — документы и задачи.
const {
    label,
    submitLabel,
    members = [],
    links = [],
    cancelable = false,
    hideLabel = false,
} = defineProps<{
    label: string;
    submitLabel: string;
    members?: readonly MemberOption[];
    links?: readonly LinkOption[];
    cancelable?: boolean;
    hideLabel?: boolean;
}>();

const emit = defineEmits<{ submit: [body: string]; cancel: [] }>();
const text = defineModel<string>({ default: '' });

const id = useId();
const field = useTemplateRef<HTMLTextAreaElement>('field');
const completion = ref<FieldCompletion | null>(null);
const active = ref(0);
const options = computed(() =>
    completion.value ? fieldOptions(completion.value, members, links) : [],
);
const open = computed(() => options.value.length > 0);

function update(): void {
    const el = field.value;
    completion.value = el ? fieldCompletionAt(el.value, el.selectionStart) : null;
    active.value = 0;
}

async function pick(index: number): Promise<void> {
    const el = field.value;
    const option = options.value[index];
    const at = completion.value;
    if (!el || !option || !at) return;
    const caret = el.selectionStart;
    text.value = text.value.slice(0, at.from) + option.insert + text.value.slice(caret);
    completion.value = null;
    await nextTick();
    const next = at.from + option.insert.length;
    el.focus();
    el.setSelectionRange(next, next);
}

function onKeydown(event: KeyboardEvent): void {
    if (open.value) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            active.value = (active.value + step + options.value.length) % options.value.length;
            return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            void pick(active.value);
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            completion.value = null;
            return;
        }
    }
    // Ctrl/⌘ + Enter — отправить.
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submit();
    } else if (event.key === 'Escape' && cancelable) {
        emit('cancel');
    }
}

function submit(): void {
    if (!text.value.trim()) return;
    emit('submit', text.value);
}

defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
    <form
        class="comment-editor"
        @submit.prevent="submit"
    >
        <label
            :for="id"
            class="comment-editor__label"
            :class="{ 'comment-editor__label--hidden': hideLabel }"
        >
            {{ label }}
        </label>
        <div class="comment-editor__field">
            <textarea
                :id="id"
                ref="field"
                v-model="text"
                class="comment-editor__textarea"
                placeholder="Напишите комментарий, @ — упомянуть, [[ — ссылка"
                role="combobox"
                aria-autocomplete="list"
                :aria-expanded="open"
                :aria-controls="`${id}-options`"
                :aria-activedescendant="open ? `${id}-option-${active}` : undefined"
                @input="update"
                @click="update"
                @keydown="onKeydown"
                @blur="completion = null"
            />
            <ul
                v-show="open"
                :id="`${id}-options`"
                class="comment-editor__options"
                role="listbox"
                :aria-label="completion?.kind === 'member' ? 'Участники' : 'Документы и задачи'"
            >
                <li
                    v-for="(option, index) in options"
                    :id="`${id}-option-${index}`"
                    :key="option.insert"
                    class="comment-editor__option"
                    :class="{ 'comment-editor__option--active': index === active }"
                    role="option"
                    :aria-selected="index === active"
                    @mousedown.prevent="pick(index)"
                >
                    <span class="comment-editor__option-label">{{ option.label }}</span>
                    <span class="comment-editor__option-detail">{{ option.detail }}</span>
                </li>
            </ul>
        </div>
        <div class="comment-editor__actions">
            <PxButton
                v-if="cancelable"
                variant="ghost"
                size="sm"
                @click="emit('cancel')"
            >
                Отмена
            </PxButton>
            <PxButton
                type="submit"
                :size="cancelable ? 'sm' : 'md'"
                :disabled="!text.trim()"
            >
                {{ submitLabel }}
            </PxButton>
        </div>
    </form>
</template>

<style scoped>
.comment-editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.comment-editor__label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.comment-editor__label--hidden {
    position: absolute;
    width: var(--line);
    height: var(--line);
    overflow: hidden;
    clip-path: inset(50%);
}

.comment-editor__field {
    position: relative;
}

.comment-editor__textarea {
    box-sizing: border-box;
    width: 100%;
    min-height: var(--comment-min);
    padding: var(--space-12) var(--space-14);
    font: var(--text-body);
    color: var(--text-strong);
    resize: vertical;
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
}

.comment-editor__textarea:focus-visible {
    outline: var(--line-bold) solid var(--primary);
    outline-offset: var(--line-bold);
}

.comment-editor__options {
    position: absolute;
    top: 100%;
    left: 0;
    z-index: 10;
    display: flex;
    flex-direction: column;
    min-width: var(--suggest-min);
    max-width: 100%;
    padding: var(--space-6);
    margin: var(--space-4) 0 0;
    list-style: none;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-12);
    box-shadow: var(--shadow-float);
}

.comment-editor__option {
    display: flex;
    gap: var(--space-12);
    align-items: baseline;
    justify-content: space-between;
    padding: var(--space-8) var(--space-10);
    cursor: pointer;
    border-radius: var(--radius-8);
}

.comment-editor__option--active {
    background: var(--primary-tint);
}

.comment-editor__option-label {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.comment-editor__option-detail {
    font: var(--text-caption);
    color: var(--text-muted);
}

.comment-editor__actions {
    display: flex;
    gap: var(--space-8);
    justify-content: flex-end;
}
</style>
