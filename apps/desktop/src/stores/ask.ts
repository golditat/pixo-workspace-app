import { AGENT_LABELS, aiIgnoreDeny } from '@pixo/core';
import {
    type Answer,
    ASK_PROMPT_PATH,
    ASK_SCHEMA,
    buildAskPrompt,
    emptyAnswer,
    fragmentSource,
    parseAgentAnswer,
} from '@pixo/search';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { useAgentStore } from './agent';
import { useSearchStore } from './search';
import { useWorkspaceStore } from './workspace';

/** Сколько ждём ответа агента на вопрос. */
const ASK_TIMEOUT = 180;

/**
 * «Спросить» (M5): вопрос → 8 лучших фрагментов (воркер поиска, без `.aiignore`) → локальный агент
 * человека без инструментов (только по фрагментам) → ответ со сносками. Нашлось ноль фрагментов —
 * агента не зовём.
 */
export const useAskStore = defineStore('ask', () => {
    const search = useSearchStore();
    const workspace = useWorkspaceStore();
    const agent = useAgentStore();
    /** Агент найден? `unknown` — ещё не искали. */
    const availability = computed<'unknown' | 'missing' | 'ready'>(() =>
        !agent.detected ? 'unknown' : agent.kind ? 'ready' : 'missing',
    );
    const agentLabel = computed(() => (agent.kind ? AGENT_LABELS[agent.kind] : null));
    const question = ref('');
    const state = ref<'idle' | 'loading' | 'done' | 'error'>('idle');
    const answer = shallowRef<Answer | null>(null);
    const error = ref<string | null>(null);
    let ticket = 0;

    async function ensureAgent(): Promise<void> {
        if (!agent.detected) await agent.detect();
    }

    async function ask(text: string): Promise<void> {
        const value = text.trim();
        await ensureAgent();
        const kind = agent.kind;
        if (!value || !kind) return;
        ticket += 1;
        const current = ticket;
        question.value = value;
        state.value = 'loading';
        answer.value = null;
        error.value = null;
        try {
            const fragments = await search.retrieve(value);
            let result: Answer | null;
            if (fragments.length === 0) result = emptyAnswer();
            else {
                const template = (await workspace.port?.read(ASK_PROMPT_PATH)) ?? null;
                const reply = await agent.runner.run(kind, {
                    purpose: 'ask',
                    prompt: buildAskPrompt(template, value, fragments),
                    schema: ASK_SCHEMA,
                    deny: aiIgnoreDeny(workspace.aiIgnore),
                    sources: fragments.map(fragmentSource),
                    tools: false,
                    timeout: ASK_TIMEOUT,
                });
                result = parseAgentAnswer(reply, fragments);
            }
            if (current !== ticket) return;
            if (!result) throw new Error('Ответ агента не по схеме — попробуйте ещё раз');
            answer.value = result;
            state.value = 'done';
        } catch (caught) {
            if (current !== ticket) return;
            error.value = caught instanceof Error ? caught.message : String(caught);
            state.value = 'error';
        }
    }

    function reset(): void {
        ticket += 1;
        question.value = '';
        state.value = 'idle';
        answer.value = null;
        error.value = null;
    }

    return {
        availability,
        agentLabel,
        question,
        state,
        answer,
        error,
        ensureAgent,
        ask,
        reset,
    };
});
