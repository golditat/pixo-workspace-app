<script setup lang="ts">
import type { SearchResult } from '@pixo/search';
import { FileText, ListChecks, Search, Sparkles } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue';

import { PxInput, PxKbd, PxSegmented } from '../ui';
import type { SemanticStatus } from './protocol';
import { semanticLabel } from './semantic-label';

// Поиск Ctrl K (M5): сначала совпадения по названию и номеру, затем по содержимому — по группам.
const { result, semantic = { state: 'off' } } = defineProps<{
    result: SearchResult | null;
    semantic?: SemanticStatus;
}>();
const emit = defineEmits<{ open: [path: string, line: number | null]; ask: [query: string] }>();
const query = defineModel<string>({ required: true });
/** Вкладка панели: результаты поиска или ответ «Спросить» (слот `ask`). */
const tab = defineModel<'find' | 'ask'>('tab', { default: 'find' });
const slots = defineSlots<{ ask?: (props: { close: () => void }) => unknown }>();

const id = useId();
const root = useTemplateRef<HTMLElement>('root');
const input = useTemplateRef<InstanceType<typeof PxInput>>('input');
const focused = ref(false);
const active = ref(0);

/** Все варианты по порядку показа — для стрелок. */
const options = computed(() => {
    if (!result) return [];
    return [
        ...result.titles.map((hit) => ({ path: hit.path, line: null as number | null })),
        ...result.groups.flatMap((g) => g.hits.map((hit) => ({ path: hit.path, line: hit.line }))),
    ];
});
const open = computed(
    () =>
        focused.value &&
        query.value.trim() !== '' &&
        (result !== null || (tab.value === 'ask' && slots.ask !== undefined)),
);

function close(): void {
    focused.value = false;
}

function askNow(): void {
    tab.value = 'ask';
    emit('ask', query.value);
}
const status = computed(() => semanticLabel(semantic));
const empty = computed(
    () => result !== null && result.titles.length === 0 && result.groups.length === 0,
);

function optionId(index: number): string {
    return `${id}-option-${index}`;
}

function choose(index: number): void {
    const option = options.value[index];
    if (!option) return;
    emit('open', option.path, option.line);
    focused.value = false;
    query.value = '';
}

function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        if (query.value) query.value = '';
        else focused.value = false;
        return;
    }
    // Клавиши — только из поля: Enter на кнопке сноски или вкладке — её собственный клик.
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.key === 'Enter' && query.value.trim() && slots.ask) {
        // Ctrl Enter (⌘ Enter) — спросить откуда угодно; на вкладке «Спросить» — просто Enter.
        if (tab.value === 'ask' || event.ctrlKey || event.metaKey) {
            event.preventDefault();
            askNow();
            return;
        }
    }
    if (tab.value === 'ask') return;
    if (!open.value || options.value.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        active.value = (active.value + step + options.value.length) % options.value.length;
    } else if (event.key === 'Enter') {
        event.preventDefault();
        choose(active.value);
    }
}

function onPointer(event: PointerEvent): void {
    if (root.value && !root.value.contains(event.target as Node)) focused.value = false;
}

// Ctrl K (⌘K на macOS) ставит курсор в поиск откуда угодно.
function onGlobalKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.value?.focus();
        focused.value = true;
    }
}

onMounted(() => {
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onGlobalKey);
});
onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onPointer);
    window.removeEventListener('keydown', onGlobalKey);
});

/** Результаты с порядковым номером варианта (для стрелок и aria-activedescendant). */
const titled = computed(() => (result?.titles ?? []).map((hit, index) => ({ hit, index })));
const grouped = computed(() => {
    let index = titled.value.length;
    return (result?.groups ?? []).map((group) => ({
        ...group,
        items: group.hits.map((hit) => ({ hit, index: index++ })),
    }));
});
</script>

<template>
    <div
        ref="root"
        class="search-box"
        @keydown="onKeydown"
        @focusin="focused = true"
    >
        <PxInput
            ref="input"
            v-model="query"
            type="search"
            size="sm"
            label="Поиск"
            hide-label
            placeholder="Поиск или вопрос к базе знаний"
            :input-attrs="{
                role: 'combobox',
                'aria-autocomplete': 'list',
                'aria-expanded': open,
                'aria-controls': `${id}-list`,
                'aria-activedescendant': open && options.length > 0 ? optionId(active) : undefined,
            }"
            @update:model-value="active = 0"
        >
            <template #prefix>
                <Search
                    :size="18"
                    :stroke-width="2"
                    aria-hidden="true"
                />
            </template>
            <template #suffix>
                <PxKbd>Ctrl K</PxKbd>
            </template>
        </PxInput>
        <div
            v-show="open"
            class="search-box__panel"
        >
            <PxSegmented
                v-if="slots.ask"
                v-model="tab"
                class="search-box__tabs"
                label="Поиск или вопрос"
                :options="[
                    { value: 'find', label: 'Найти' },
                    { value: 'ask', label: 'Спросить' },
                ]"
            />
            <slot
                v-if="tab === 'ask' && slots.ask"
                name="ask"
                :close="close"
            />
            <div
                v-else
                :id="`${id}-list`"
                class="search-box__results"
                role="listbox"
                aria-label="Результаты поиска"
            >
                <p
                    v-if="result && result.errors.length > 0"
                    class="search-box__error"
                >
                    {{ result.errors.map((e) => e.message).join('; ') }}
                </p>
                <p
                    v-if="empty"
                    class="search-box__empty"
                >
                    Ничего не нашлось
                </p>
                <div
                    v-if="titled.length > 0"
                    class="search-box__group"
                    role="group"
                    aria-label="По названию"
                >
                    <span class="search-box__label">По названию</span>
                    <template
                        v-for="{ hit, index } in titled"
                        :key="`t:${hit.path}`"
                    >
                        <div
                            :id="optionId(index)"
                            class="search-box__option"
                            :class="{ 'search-box__option--active': index === active }"
                            role="option"
                            :aria-selected="index === active"
                            @mousedown.prevent="choose(index)"
                            @mousemove="active = index"
                        >
                            <ListChecks
                                v-if="hit.kind === 'task'"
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
                            <span class="search-box__title">{{ hit.title }}</span>
                        </div>
                    </template>
                </div>
                <div
                    v-for="group in grouped"
                    :key="group.kind"
                    class="search-box__group"
                    role="group"
                    :aria-label="group.label"
                >
                    <span class="search-box__label">{{ group.label }}</span>
                    <template
                        v-for="{ hit, index } in group.items"
                        :key="`c:${hit.path}`"
                    >
                        <div
                            :id="optionId(index)"
                            class="search-box__option search-box__option--content"
                            :class="{ 'search-box__option--active': index === active }"
                            role="option"
                            :aria-selected="index === active"
                            @mousedown.prevent="choose(index)"
                            @mousemove="active = index"
                        >
                            <span class="search-box__title">
                                {{ hit.title }}
                                <span
                                    v-if="hit.heading"
                                    class="search-box__heading"
                                >
                                    · {{ hit.heading }}
                                </span>
                            </span>
                            <span class="search-box__snippet">
                                {{ hit.snippet.before
                                }}<mark class="search-box__mark">{{ hit.snippet.match }}</mark
                                >{{ hit.snippet.after }}
                            </span>
                        </div>
                    </template>
                </div>
            </div>
            <p
                v-if="status"
                class="search-box__status"
                role="status"
            >
                <Sparkles
                    :size="14"
                    :stroke-width="1.8"
                    aria-hidden="true"
                />
                {{ status }}
            </p>
        </div>
    </div>
</template>

<style scoped>
.search-box {
    position: relative;
    flex: 0 1 var(--search-w);
}

.search-box__panel {
    position: absolute;
    top: calc(100% + var(--space-6));
    right: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
    width: var(--search-panel-w);
    max-width: 90vw;
    max-height: var(--notifications-h);
    padding: var(--space-10);
    overflow-y: auto;
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-16);
    box-shadow: var(--shadow-float);
}

.search-box__results {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
}

.search-box__tabs {
    align-self: flex-start;
}

.search-box__group {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
}

.search-box__label {
    padding: var(--space-4) var(--space-10);
    font: var(--text-overline);
    color: var(--text-muted);
    letter-spacing: var(--tracking-overline);
    text-transform: uppercase;
}

.search-box__option {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    padding: var(--space-8) var(--space-10);
    color: var(--text-strong);
    cursor: pointer;
    border-radius: var(--radius-10);
}

.search-box__option svg {
    flex: 0 0 auto;
    color: var(--text-muted);
}

.search-box__option--content {
    flex-direction: column;
    gap: var(--space-4);
    align-items: flex-start;
}

.search-box__option--active {
    background: var(--primary-tint);
}

.search-box__title {
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
}

.search-box__heading {
    font-weight: 600;
    color: var(--text-muted);
}

.search-box__snippet {
    font: var(--text-caption);
    color: var(--text-2);
}

.search-box__mark {
    padding: 0 var(--nudge);
    font-weight: 800;
    color: var(--primary-hover);
    background: var(--primary-soft);
    border-radius: var(--radius-8);
}

.search-box__status {
    display: flex;
    gap: var(--space-6);
    align-items: center;
    padding: var(--space-8) var(--space-10) var(--space-4);
    margin: 0;
    font: var(--text-caption);
    color: var(--text-muted);
    border-top: var(--line) solid var(--border);
}

.search-box__empty,
.search-box__error {
    padding: var(--space-8) var(--space-10);
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.search-box__error {
    color: var(--danger-text);
}
</style>
