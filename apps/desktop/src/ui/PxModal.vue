<script setup lang="ts">
import { X } from 'lucide-vue-next';
import { nextTick, onBeforeUnmount, useId, useTemplateRef, watch } from 'vue';

const { title, size = 'md' } = defineProps<{
    title: string;
    size?: 'md' | 'lg';
}>();

const open = defineModel<boolean>('open', { default: false });

defineSlots<{
    default?: () => unknown;
    footer?: () => unknown;
}>();

const titleId = useId();
const dialog = useTemplateRef<HTMLElement>('dialog');
let returnFocus: HTMLElement | null = null;

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(): HTMLElement[] {
    return Array.from(dialog.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
}

function close(): void {
    open.value = false;
}

// Модалка держит фокус внутри себя и закрывается по Esc.
function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        event.stopPropagation();
        close();
        return;
    }
    if (event.key !== 'Tab') {
        return;
    }
    const items = focusables();
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) {
        event.preventDefault();
        return;
    }
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

watch(
    open,
    async (isOpen) => {
        if (isOpen) {
            returnFocus =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
            await nextTick();
            (focusables()[0] ?? dialog.value)?.focus();
        } else {
            returnFocus?.focus();
            returnFocus = null;
        }
    },
    { immediate: true },
);

onBeforeUnmount(() => returnFocus?.focus());
</script>

<template>
    <Teleport to="body">
        <Transition name="px-modal">
            <div
                v-if="open"
                class="px-modal"
                @mousedown.self="close"
            >
                <div
                    ref="dialog"
                    class="px-modal__dialog"
                    :class="`px-modal__dialog--${size}`"
                    role="dialog"
                    aria-modal="true"
                    :aria-labelledby="titleId"
                    tabindex="-1"
                    @keydown="onKeydown"
                >
                    <header class="px-modal__header">
                        <h2
                            :id="titleId"
                            class="px-modal__title"
                        >
                            {{ title }}
                        </h2>
                        <button
                            type="button"
                            class="px-modal__close"
                            aria-label="Закрыть"
                            @click="close"
                        >
                            <X
                                :size="20"
                                :stroke-width="2"
                                aria-hidden="true"
                            />
                        </button>
                    </header>
                    <div class="px-modal__body">
                        <slot />
                    </div>
                    <footer
                        v-if="$slots.footer"
                        class="px-modal__footer"
                    >
                        <slot name="footer" />
                    </footer>
                </div>
            </div>
        </Transition>
    </Teleport>
</template>

<style scoped>
.px-modal {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-24);
    background: var(--overlay);
}

.px-modal__dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
    width: 100%;
    max-width: var(--modal-md);
    max-height: 100%;
    padding: var(--space-28);
    overflow: auto;
    background: var(--surface);
    border-radius: var(--radius-28);
    box-shadow: var(--shadow-modal);
}

.px-modal__dialog--lg {
    max-width: var(--modal-lg);
}

.px-modal__dialog:focus-visible {
    outline: none;
}

.px-modal__header {
    display: flex;
    gap: var(--space-16);
    align-items: flex-start;
    justify-content: space-between;
}

.px-modal__title {
    margin: 0;
    font: var(--text-card-section);
    color: var(--ink);
    letter-spacing: var(--tracking-card-section);
}

.px-modal__close {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    margin: calc(-1 * var(--space-8));
    color: var(--text-muted);
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-12);
}

.px-modal__close:hover {
    color: var(--text-strong);
    background: var(--bg-page);
}

.px-modal__body {
    font: var(--text-body-lg);
    color: var(--text-strong);
}

.px-modal__footer {
    display: flex;
    gap: var(--space-12);
    justify-content: flex-end;
}

/* Появление по ДС: fade + подъём на 8px за 240 мс. */
.px-modal-enter-active,
.px-modal-leave-active {
    transition: opacity var(--motion-modal);
}

.px-modal-enter-active .px-modal__dialog,
.px-modal-leave-active .px-modal__dialog {
    transition: transform var(--motion-modal);
}

.px-modal-enter-from,
.px-modal-leave-to {
    opacity: 0;
}

.px-modal-enter-from .px-modal__dialog,
.px-modal-leave-to .px-modal__dialog {
    transform: translateY(var(--modal-shift));
}
</style>
