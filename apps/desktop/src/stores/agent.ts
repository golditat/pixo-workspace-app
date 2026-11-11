import type { AgentKind } from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';

import { createAgent, loadAgentChoice, pickAgent, saveAgentChoice } from '../agent/agent';

/** Локальный агент человека (P-29): какие установлены, какой выбран. Выбор — на этом компьютере. */
export const useAgentStore = defineStore('agent', () => {
    const runner = shallowRef(createAgent());
    const installed = ref<AgentKind[]>([]);
    const detected = ref(false);
    const choice = ref<AgentKind | null>(loadAgentChoice());
    const kind = computed(() => pickAgent(choice.value, installed.value));

    async function detect(): Promise<void> {
        try {
            installed.value = await runner.value.detect();
        } catch {
            installed.value = [];
        }
        detected.value = true;
    }

    function choose(next: AgentKind): void {
        choice.value = next;
        saveAgentChoice(next);
    }

    return { runner, installed, detected, kind, detect, choose };
});
