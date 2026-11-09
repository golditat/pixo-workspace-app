<script setup lang="ts">
import { ref, watch } from 'vue';

import { PxButton, PxInput, PxModal } from '../ui';

// Новый спринт (M4 п. 1): даты считаются сами по `sprints.length_days`, ёмкость — по умолчанию.
const { lengthDays, capacity } = defineProps<{
    lengthDays: number;
    capacity: number | null;
}>();

const emit = defineEmits<{ create: [goal: string, capacity: number | null] }>();
const open = defineModel<boolean>('open', { required: true });

const goal = ref('');
const ownCapacity = ref('');
const error = ref<string | null>(null);
watch(open, (value) => {
    if (!value) return;
    goal.value = '';
    ownCapacity.value = capacity === null ? '' : String(capacity);
    error.value = null;
});

function submit(): void {
    const text = ownCapacity.value.trim().replace(',', '.');
    const number = text === '' ? null : Number(text);
    if (number !== null && (!Number.isFinite(number) || number <= 0)) {
        error.value = 'Ёмкость — положительное число SP';
        return;
    }
    emit('create', goal.value, number);
    open.value = false;
}
</script>

<template>
    <PxModal
        v-model:open="open"
        title="Новый спринт"
    >
        <form
            id="sprint-create"
            class="new-sprint"
            @submit.prevent="submit"
        >
            <PxInput
                v-model="goal"
                label="Цель"
                placeholder="Умный подбор и экспорт актов"
                :hint="`Длина — ${lengthDays} дн., начнётся после последнего спринта. Статус — «Запланирован».`"
            />
            <PxInput
                v-model="ownCapacity"
                label="Ёмкость, SP"
                :error="error ?? undefined"
            />
        </form>
        <template #footer>
            <PxButton
                variant="ghost"
                @click="open = false"
            >
                Отмена
            </PxButton>
            <PxButton
                type="submit"
                form="sprint-create"
            >
                Создать спринт
            </PxButton>
        </template>
    </PxModal>
</template>

<style scoped>
.new-sprint {
    display: flex;
    flex-direction: column;
    gap: var(--space-16);
}
</style>
