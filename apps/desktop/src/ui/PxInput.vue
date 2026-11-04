<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue';

const {
    label = undefined,
    hideLabel = false,
    placeholder = undefined,
    hint = undefined,
    error = undefined,
    size = 'md',
    type = 'text',
    disabled = false,
    inputAttrs = {},
} = defineProps<{
    label?: string;
    // Подпись есть, но только для вспомогательных технологий (поле поиска в шапке).
    hideLabel?: boolean;
    placeholder?: string;
    hint?: string;
    // Текст ошибки под полем; поле красится в danger.
    error?: string;
    size?: 'sm' | 'md';
    type?: 'text' | 'search' | 'email' | 'url' | 'password';
    disabled?: boolean;
    // Атрибуты самого поля: role, aria-* для поля с подсказками (поиск Ctrl K).
    inputAttrs?: Record<string, string | boolean | undefined>;
}>();

const model = defineModel<string>({ default: '' });

defineSlots<{
    prefix?: () => unknown;
    suffix?: () => unknown;
}>();

const id = useId();
const noteId = `${id}-note`;
const note = computed(() => error ?? hint);

const input = useTemplateRef<HTMLInputElement>('input');

defineExpose({
    focus: () => input.value?.focus(),
});
</script>

<template>
    <div class="px-input">
        <label
            v-if="label"
            :for="id"
            class="px-input__label"
            :class="{ 'visually-hidden': hideLabel }"
        >
            {{ label }}
        </label>
        <div
            class="px-input__field"
            :class="[
                `px-input__field--${size}`,
                { 'px-input__field--error': error, 'px-input__field--disabled': disabled },
            ]"
        >
            <span
                v-if="$slots.prefix"
                class="px-input__affix"
            >
                <slot name="prefix" />
            </span>
            <input
                :id="id"
                ref="input"
                v-model="model"
                class="px-input__control"
                :type="type"
                :placeholder="placeholder"
                :disabled="disabled"
                :aria-invalid="error ? true : undefined"
                :aria-describedby="note ? noteId : undefined"
                v-bind="inputAttrs"
            />
            <span
                v-if="$slots.suffix"
                class="px-input__affix"
            >
                <slot name="suffix" />
            </span>
        </div>
        <p
            v-if="note"
            :id="noteId"
            class="px-input__note"
            :class="{ 'px-input__note--error': error }"
        >
            {{ note }}
        </p>
    </div>
</template>

<style scoped>
.px-input {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    min-width: 0;
}

.px-input__label {
    font: var(--text-small);
    font-weight: 600;
    color: var(--text-strong);
}

.px-input__field {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    height: var(--control-md);
    padding: 0 var(--space-12);
    color: var(--text-muted);
    background: var(--surface);
    border: var(--line) solid var(--border-control);
    border-radius: var(--radius-12);
    transition: border-color var(--motion-fast);
}

.px-input__field--sm {
    height: var(--control-sm);
}

.px-input__field:focus-within {
    border-color: var(--primary);
}

.px-input__field--error,
.px-input__field--error:focus-within {
    background: var(--danger-bg);
    border-color: var(--danger);
}

.px-input__field--disabled {
    background: var(--surface-subtle-2);
}

.px-input__control {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    font: var(--text-small);
    color: var(--text-strong);
    background: transparent;
    border: 0;
    outline: none;
}

.px-input__control::placeholder {
    color: var(--text-disabled);
}

.px-input__control:disabled {
    color: var(--text-disabled);
    cursor: not-allowed;
}

.px-input__affix {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
}

.px-input__note {
    margin: 0;
    font: var(--text-caption);
    color: var(--text-muted);
}

.px-input__note--error {
    color: var(--danger-text);
}
</style>
