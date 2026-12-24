<script setup lang="ts">
// Диалог: свободные окна на дату. По умолчанию правится недельная сетка этого дня недели;
// «только в этот день» — исключение (отпуск, разовый созвон).
import { type Availability, type DayKey,dayKeyOf } from '@pixo/core';
import { Plus, X } from 'lucide-vue-next';
import { ref } from 'vue';

import { useAvailabilityStore } from '../stores/availability';
import { PxButton } from '../ui';

const { date } = defineProps<{ date: string }>();

const emit = defineEmits<{
    save: [schedule: Availability];
    close: [];
}>();

const store = useAvailabilityStore();
const dayKey: DayKey = dayKeyOf(date);
const mine = store.mine;

const onlyThisDay = ref(mine.exceptions[date] !== undefined);

/** Редактируемые окна: исключение даты или недельная сетка дня. */
const source = onlyThisDay.value ? (mine.exceptions[date] ?? []) : (mine.week[dayKey] ?? []);
const windows = ref<[string, string][]>(
    source.map((w) => [String(w[0]), String(w[1])] as [string, string]),
);

const newStart = ref('');
const newEnd = ref('');
const error = ref<string | null>(null);

function addWindow(): void {
    const start = newStart.value;
    const end = newEnd.value;
    if (!start || !end || end <= start) {
        error.value = 'Укажите интервал: конец позже начала, формат ЧЧ:ММ';
        return;
    }
    const added: [string, string] = [start, end];
    windows.value = [...windows.value, added].sort((a, b) => a[0].localeCompare(b[0]));
    newStart.value = '';
    newEnd.value = '';
    error.value = null;
}

function removeWindow(index: number): void {
    windows.value = windows.value.filter((_, i) => i !== index);
}

function save(): void {
    const schedule: Availability = {
        ...mine,
        exceptions: { ...mine.exceptions },
        week: { ...mine.week },
    };
    if (onlyThisDay.value) schedule.exceptions[date] = windows.value;
    else schedule.week[dayKey] = windows.value;
    // Чистим пустые исключения, чтобы файл не рос.
    for (const key of Object.keys(schedule.exceptions))
        if (key === date && windows.value.length === 0) schedule.exceptions[key] = [];
    emit('save', schedule);
}
</script>

<template>
    <div
        class="dialog-backdrop"
        @click.self="emit('close')"
    >
        <div
            class="dialog"
            role="dialog"
            :aria-label="`Свободное время на ${date}`"
        >
            <h2 class="dialog__title">Свободное время — {{ date }}</h2>
            <label class="dialog__only">
                <input
                    v-model="onlyThisDay"
                    type="checkbox"
                />
                Только в этот день (не повторять каждую неделю)
            </label>

            <div
                v-if="windows.length > 0"
                class="dialog__list"
            >
                <span
                    v-for="(window, index) in windows"
                    :key="`${window[0]}-${index}`"
                    class="dialog__window"
                >
                    {{ window[0] }}–{{ window[1] }}
                    <button
                        type="button"
                        class="dialog__remove"
                        :aria-label="`Убрать ${window[0]}–${window[1]}`"
                        @click="removeWindow(index)"
                    >
                        <X
                            :size="14"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </button>
                </span>
            </div>
            <p
                v-else
                class="dialog__empty"
            >
                Свободных окон нет — день занят целиком.
            </p>

            <form
                class="dialog__add"
                @submit.prevent="addWindow"
            >
                <input
                    v-model="newStart"
                    class="dialog__time"
                    type="time"
                    aria-label="Начало"
                    required
                />
                <span aria-hidden="true">–</span>
                <input
                    v-model="newEnd"
                    class="dialog__time"
                    type="time"
                    aria-label="Конец"
                    required
                />
                <PxButton
                    type="submit"
                    size="sm"
                >
                    <template #icon>
                        <Plus
                            :size="14"
                            :stroke-width="2"
                            aria-hidden="true"
                        />
                    </template>
                    Добавить окно
                </PxButton>
            </form>
            <p
                v-if="error"
                class="dialog__error"
            >
                {{ error }}
            </p>

            <div class="dialog__actions">
                <PxButton
                    size="sm"
                    @click="save"
                >
                    Сохранить
                </PxButton>
                <PxButton
                    variant="ghost"
                    size="sm"
                    @click="emit('close')"
                >
                    Отмена
                </PxButton>
            </div>
        </div>
    </div>
</template>

<style scoped>
.dialog-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: var(--space-48) var(--space-16);
    background: rgb(0 0 0 / 40%);
}

.dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
    width: min(28rem, 100%);
    padding: var(--space-20);
    background: var(--surface);
    border-radius: var(--radius-14);
    box-shadow: 0 12px 40px rgb(0 0 0 / 25%);
}

.dialog__title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.dialog__only {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    font: var(--text-small);
    color: var(--text-2);
}

.dialog__list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}

.dialog__window {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    padding: var(--space-4) var(--space-10);
    font: var(--text-small);
    font-weight: 700;
    color: var(--success-text, var(--ink));
    background: var(--success-soft, var(--primary-tint));
    border-radius: var(--radius-pill);
}

.dialog__remove {
    display: inline-flex;
    padding: 0;
    color: inherit;
    cursor: pointer;
    background: none;
    border: 0;
}

.dialog__empty {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.dialog__add {
    display: flex;
    gap: var(--space-8);
    align-items: center;
}

.dialog__time {
    padding: var(--space-6) var(--space-10);
    font: var(--text-small);
    color: var(--ink);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-8);
}

.dialog__error {
    margin: 0;
    font: var(--text-small);
    color: var(--danger-text);
}

.dialog__actions {
    display: flex;
    gap: var(--space-12);
    justify-content: flex-end;
}
</style>
