<script setup lang="ts">
import type { Answer } from '@pixo/search';
import { FileText, ListChecks, RotateCcw, Sparkles } from 'lucide-vue-next';

import { PxBanner, PxButton, PxSpinner } from '../ui';

// Вкладка «Спросить» (M5): ответ локального агента человека по фрагментам базы со сносками;
// сноска открывает файл на месте.
const {
    availability,
    agentLabel = null,
    state,
    answer,
    error = null,
} = defineProps<{
    /** Найден ли локальный агент; `unknown` — ещё ищем. */
    availability: 'unknown' | 'missing' | 'ready';
    agentLabel?: string | null;
    state: 'idle' | 'loading' | 'done' | 'error';
    answer: Answer | null;
    error?: string | null;
}>();

const emit = defineEmits<{
    ask: [];
    open: [path: string, line: number];
}>();

function sourceOf(note: number) {
    return answer?.sources.find((s) => s.note === note);
}
</script>

<template>
    <div class="ask">
        <p
            v-if="availability === 'missing'"
            class="ask__hint"
        >
            Отвечает ваш локальный агент — установите Claude Code, Codex CLI или Gemini CLI. Ключи
            ИИ приложению не нужны: агент работает по вашей подписке.
        </p>
        <div
            v-else-if="availability === 'unknown'"
            class="ask__loading"
            role="status"
        >
            <PxSpinner />
            Ищем локального агента…
        </div>

        <template v-else>
            <div
                v-if="state === 'idle'"
                class="ask__idle"
            >
                <p class="ask__hint">
                    Enter — ответ по 8 лучшим фрагментам базы со ссылками на источники. Файлы из
                    <code>.aiignore</code> агенту не отправляются.
                </p>
                <PxButton
                    size="sm"
                    @click="emit('ask')"
                >
                    <template #icon>
                        <Sparkles
                            :size="16"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Спросить
                </PxButton>
            </div>

            <div
                v-else-if="state === 'loading'"
                class="ask__loading"
                role="status"
            >
                <PxSpinner />
                Ищем фрагменты, отвечает {{ agentLabel ?? 'агент' }}…
            </div>

            <div
                v-else-if="state === 'error'"
                class="ask__error"
            >
                <PxBanner tone="danger">{{ error }}</PxBanner>
                <PxButton
                    size="sm"
                    variant="secondary"
                    @click="emit('ask')"
                >
                    <template #icon>
                        <RotateCcw
                            :size="16"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Повторить
                </PxButton>
            </div>

            <div
                v-else-if="answer"
                class="ask__answer"
                aria-live="polite"
            >
                <p
                    class="ask__text"
                    :class="{ 'ask__text--muted': answer.insufficient }"
                >
                    <template
                        v-for="(part, index) in answer.parts"
                        :key="index"
                        >{{ part.text
                        }}<button
                            v-for="note in part.notes"
                            :key="note"
                            type="button"
                            class="ask__note"
                            :aria-label="`Источник ${note}: ${sourceOf(note)?.title ?? ''}`"
                            :title="sourceOf(note)?.quote"
                            @mousedown.prevent
                            @click="
                                sourceOf(note) &&
                                emit('open', sourceOf(note)!.path, sourceOf(note)!.line)
                            "
                        >
                            {{ note }}
                        </button></template
                    >
                </p>
                <ol
                    v-if="answer.sources.length > 0"
                    class="ask__sources"
                    aria-label="Источники"
                >
                    <li
                        v-for="source in answer.sources"
                        :key="source.note"
                    >
                        <button
                            type="button"
                            class="ask__source"
                            :title="source.quote"
                            @mousedown.prevent
                            @click="emit('open', source.path, source.line)"
                        >
                            <span class="ask__source-note">{{ source.note }}</span>
                            <ListChecks
                                v-if="source.kind === 'task'"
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
                            <span class="ask__source-title">
                                {{ source.title }}
                                <span
                                    v-if="source.heading"
                                    class="ask__source-heading"
                                    >· {{ source.heading }}</span
                                >
                            </span>
                        </button>
                    </li>
                </ol>
            </div>

            <p class="ask__footer">
                <span v-if="answer && state === 'done'">
                    Ответ по {{ answer.used }} фрагментам базы ·
                </span>
                Отвечает {{ agentLabel ?? 'агент' }} на этом компьютере
            </p>
        </template>
    </div>
</template>

<style scoped>
.ask {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    padding: var(--space-4) var(--space-10);
}

.ask__idle,
.ask__error,
.ask__answer {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    align-items: flex-start;
}

.ask__hint,
.ask__footer {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.ask__footer {
    padding-top: var(--space-8);
    font: var(--text-caption);
    border-top: var(--line) solid var(--border);
}

.ask__loading {
    display: flex;
    gap: var(--space-10);
    align-items: center;
    font: var(--text-small);
    color: var(--text-2);
}

.ask__text {
    margin: 0;
    font: var(--text-body);
    color: var(--text-strong);
    white-space: pre-wrap;
}

.ask__text--muted {
    color: var(--text-2);
}

.ask__note {
    min-width: var(--space-20);
    padding: 0 var(--space-4);
    margin-left: var(--nudge);
    font: var(--text-caption);
    font-weight: 800;
    color: var(--primary-hover);
    vertical-align: super;
    cursor: pointer;
    background: var(--primary-soft);
    border: 0;
    border-radius: var(--radius-8);
}

.ask__note:hover,
.ask__note:focus-visible {
    color: var(--on-primary);
    background: var(--primary);
}

.ask__sources {
    display: flex;
    flex-direction: column;
    gap: var(--nudge);
    width: 100%;
    padding: 0;
    margin: 0;
    list-style: none;
}

.ask__source {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    width: 100%;
    min-height: var(--control-sm);
    padding: var(--space-6) var(--space-10);
    font: var(--text-small);
    color: var(--text-strong);
    text-align: left;
    cursor: pointer;
    background: transparent;
    border: 0;
    border-radius: var(--radius-10);
}

.ask__source:hover,
.ask__source:focus-visible {
    background: var(--primary-tint);
}

.ask__source svg {
    flex: 0 0 auto;
    color: var(--text-muted);
}

.ask__source-note {
    flex: 0 0 auto;
    min-width: var(--space-20);
    font-weight: 800;
    color: var(--primary-hover);
    text-align: center;
}

.ask__source-title {
    font-weight: 700;
}

.ask__source-heading {
    font-weight: 600;
    color: var(--text-muted);
}
</style>
