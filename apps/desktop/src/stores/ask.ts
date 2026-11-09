import Anthropic from '@anthropic-ai/sdk';
import { type Answer, emptyAnswer, parseAnswer } from '@pixo/search';
import { defineStore } from 'pinia';
import { ref, shallowRef } from 'vue';

import { askErrorText, createAnswerer } from '../ask/answerer';
import { useSearchStore } from './search';
import { useWorkspaceStore } from './workspace';

/**
 * «Спросить» (M5): вопрос → 8 лучших фрагментов (воркер поиска, без `.aiignore`) → Claude API →
 * ответ со сносками. Нашлось ноль фрагментов — в API ничего не уходит.
 */
export const useAskStore = defineStore('ask', () => {
    const search = useSearchStore();
    const workspace = useWorkspaceStore();
    const answerer = shallowRef(createAnswerer());
    const key = ref<'unknown' | 'missing' | 'ready'>('unknown');
    const question = ref('');
    const state = ref<'idle' | 'loading' | 'done' | 'error'>('idle');
    const answer = shallowRef<Answer | null>(null);
    const error = ref<string | null>(null);
    let ticket = 0;

    async function checkKey(): Promise<void> {
        key.value = (await answerer.value.hasKey()) ? 'ready' : 'missing';
    }

    /** Сохранить ключ; не подошёл — исключение с текстом для формы. */
    async function saveKey(value: string): Promise<void> {
        await answerer.value.setKey(value);
        key.value = 'ready';
    }

    async function deleteKey(): Promise<void> {
        await answerer.value.deleteKey();
        key.value = 'missing';
    }

    async function ask(text: string): Promise<void> {
        const value = text.trim();
        if (!value || key.value !== 'ready') return;
        ticket += 1;
        const current = ticket;
        question.value = value;
        state.value = 'loading';
        answer.value = null;
        error.value = null;
        try {
            const fragments = await search.retrieve(value);
            const result =
                fragments.length === 0
                    ? emptyAnswer()
                    : parseAnswer(
                          await answerer.value.answer(value, fragments, workspace.ai.model),
                          fragments,
                      );
            if (current !== ticket) return;
            answer.value = result;
            state.value = 'done';
        } catch (caught) {
            if (current !== ticket) return;
            error.value = askErrorText(caught);
            state.value = 'error';
            if (caught instanceof Anthropic.AuthenticationError) key.value = 'missing';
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
        answerer,
        key,
        question,
        state,
        answer,
        error,
        checkKey,
        saveKey,
        deleteKey,
        ask,
        reset,
    };
});
