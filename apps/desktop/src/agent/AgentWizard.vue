<script setup lang="ts">
import {
    AGENT_DRAFT_SCHEMA,
    AGENT_RECIPES,
    type AgentForm,
    applyRecipe,
    generateAgentDraft,
} from '@pixo/core';
import { Sparkles, Wand2 } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';

import { useAgentStore } from '../stores/agent';
import { PxBanner, PxButton, PxInput, PxModal, PxSpinner } from '../ui';

// Мастер нового агента (E-01): каталог рецептов, черновик «словами» через локального агента
// или пустая форма. Дальше — обычная форма экрана и обязательный пробный запуск до MR.
const { open, taken } = defineProps<{
    open: boolean;
    taken: readonly string[];
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    create: [form: AgentForm];
    'create-scratch': [label: string];
}>();

const mode = ref<'recipe' | 'words' | 'scratch'>('recipe');
const words = ref('');
const running = ref(false);
const error = ref<string | null>(null);
const scratchLabel = ref('');

const agents = useAgentStore();

watch(
    () => open,
    (value) => {
        if (!value) return;
        mode.value = 'recipe';
        words.value = '';
        scratchLabel.value = '';
        error.value = null;
    },
);

const canFinish = computed(() =>
    mode.value === 'recipe'
        ? true
        : mode.value === 'words'
          ? words.value.trim().length >= 10 && !running.value
          : scratchLabel.value.trim().length > 0,
);

async function finish(): Promise<void> {
    error.value = null;
    if (mode.value === 'scratch') {
        emit('create-scratch', scratchLabel.value);
        emit('update:open', false);
        return;
    }
    if (mode.value === 'recipe') {
        // Рецепт всегда доступен: берём первый по клику на карточке (выбранный).
        emit('create', applyRecipe(pickedRecipe.value!, new Set(taken)));
        emit('update:open', false);
        return;
    }
    if (!agents.detected) await agents.detect();
    const kind = agents.kind;
    if (!kind) {
        error.value =
            'Не найден локальный агент: установите Claude Code или Codex CLI и перезапустите приложение';
        return;
    }
    running.value = true;
    try {
        const result = await generateAgentDraft(
            (prompt) =>
                agents.runner.run(kind, {
                    purpose: 'agent-draft',
                    prompt,
                    schema: AGENT_DRAFT_SCHEMA,
                    deny: [],
                    // Ответ — каркас конфига, инструменты не нужны.
                    tools: false,
                    timeout: 300,
                }),
            words.value,
            taken,
        );
        if (!result.ok) {
            error.value = result.error;
            return;
        }
        emit('create', result.form);
        emit('update:open', false);
    } catch (e) {
        error.value = e instanceof Error ? e.message : String(e);
    } finally {
        running.value = false;
    }
}

/** Выбранный рецепт: карточка — radio; по умолчанию первый. */
const picked = ref<string | null>(null);
const pickedRecipe = computed(() => AGENT_RECIPES.find((r) => r.id === picked.value) ?? null);
watch(
    () => open,
    (value) => {
        if (value) picked.value = AGENT_RECIPES[0]?.id ?? null;
    },
);
</script>

<template>
    <PxModal
        :open="open"
        title="Новый агент"
        size="lg"
        @update:open="emit('update:open', $event)"
    >
        <div class="agent-wizard">
            <div
                class="agent-wizard__modes"
                role="tablist"
                aria-label="Как создать агента"
            >
                <button
                    v-for="m in [
                        { id: 'recipe', label: 'Из рецепта' },
                        { id: 'words', label: 'Словами' },
                        { id: 'scratch', label: 'С нуля' },
                    ]"
                    :key="m.id"
                    type="button"
                    role="tab"
                    :aria-selected="mode === m.id"
                    class="agent-wizard__mode"
                    :class="{ 'agent-wizard__mode--on': mode === m.id }"
                    @click="mode = m.id as typeof mode"
                >
                    {{ m.label }}
                </button>
            </div>

            <div
                v-if="mode === 'recipe'"
                class="agent-wizard__recipes"
                role="radiogroup"
                aria-label="Рецепты агентов"
            >
                <label
                    v-for="recipe in AGENT_RECIPES"
                    :key="recipe.id"
                    class="agent-wizard__recipe"
                    :class="{ 'agent-wizard__recipe--on': picked === recipe.id }"
                >
                    <input
                        v-model="picked"
                        type="radio"
                        name="agent-recipe"
                        :value="recipe.id"
                        class="agent-wizard__radio"
                    />
                    <span class="agent-wizard__recipe-title">
                        <Sparkles
                            :size="14"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                        {{ recipe.title }}
                    </span>
                    <span class="agent-wizard__recipe-detail">{{ recipe.detail }}</span>
                </label>
            </div>

            <div
                v-else-if="mode === 'words'"
                class="agent-wizard__words"
            >
                <label
                    class="agent-wizard__label"
                    for="agent-wizard-words"
                >
                    Опишите, что агент должен делать, — по-русски, как коллеге
                </label>
                <textarea
                    id="agent-wizard-words"
                    v-model="words"
                    class="agent-wizard__textarea"
                    rows="6"
                    placeholder="Например: проверяй новые задачи, ставь теги и эпик по описанию, похожие на дубликаты — мне на ревью"
                />
                <p class="agent-wizard__hint">
                    Черновик собирает локальный агент: форма заполнится, всё можно поправить. Перед
                    сохранением — пробный запуск.
                </p>
            </div>

            <div v-else>
                <PxInput
                    v-model="scratchLabel"
                    label="Название"
                    placeholder="Например, Агент релизов"
                />
            </div>

            <PxBanner
                v-if="error"
                tone="danger"
            >
                {{ error }}
            </PxBanner>
        </div>

        <template #footer>
            <PxButton
                variant="ghost"
                @click="emit('update:open', false)"
            >
                Отмена
            </PxButton>
            <PxButton
                :disabled="!canFinish"
                @click="finish"
            >
                <PxSpinner v-if="running" />
                <Wand2
                    v-else
                    :size="14"
                    :stroke-width="2"
                    aria-hidden="true"
                />
                {{ running ? 'Придумываем…' : mode === 'words' ? 'Придумать' : 'Создать' }}
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.agent-wizard {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

.agent-wizard__modes {
    display: flex;
    gap: var(--space-2);
}

.agent-wizard__mode {
    border: var(--line) solid var(--border);
    border-radius: var(--radius-md);
    background: none;
    color: var(--text-secondary);
    padding: var(--space-2) var(--space-3);
    font: inherit;
    cursor: pointer;
}

.agent-wizard__mode + .agent-wizard__mode {
    margin-left: var(--space-1);
}

.agent-wizard__mode--on {
    border-color: var(--accent);
    background: var(--accent-weak);
    color: var(--text-primary);
}

.agent-wizard__recipes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
    max-height: var(--agent-wizard-max, 22rem);
    overflow: auto;
}

.agent-wizard__recipe {
    display: grid;
    grid-template-columns: auto 1fr;
    grid-template-rows: auto auto;
    gap: var(--space-1) var(--space-2);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-3);
    cursor: pointer;
}

.agent-wizard__recipe--on {
    border-color: var(--accent);
    background: var(--accent-weak);
}

.agent-wizard__radio {
    grid-row: 1 / span 2;
    align-self: start;
    margin-top: var(--space-1);
}

.agent-wizard__recipe-title {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    font-weight: var(--font-weight-semibold);
    color: var(--text-primary);
}

.agent-wizard__recipe-detail {
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
}

.agent-wizard__label {
    display: block;
    margin-bottom: var(--space-2);
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
}

.agent-wizard__textarea {
    width: 100%;
    border: var(--line) solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
    padding: var(--space-2) var(--space-3);
    resize: vertical;
}

.agent-wizard__hint {
    margin-top: var(--space-2);
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
}
</style>
