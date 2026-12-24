<script setup lang="ts">
// Календарь доступности команды (этап 2): свои свободные окна редактируешь сам,
// руководитель видит зелёные окна по каждому и общие окна для созвона.
import { dayKeyOf } from '@pixo/core';
import { ChevronLeft, ChevronRight, Users } from 'lucide-vue-next';
import { computed, ref } from 'vue';

import { DAY_LABELS, useAvailabilityStore } from '../stores/availability';
import { useWorkspaceStore } from '../stores/workspace';

const workspace = useWorkspaceStore();
import { currentIdentity } from '../identity';
import { PxButton, PxCard } from '../ui';
import AvailabilityDialog from './AvailabilityDialog.vue';

const store = useAvailabilityStore();
const me = currentIdentity();

/** Понедельник показанной недели (дата). */
const weekStart = ref(todayMonday());
const selectedDate = ref<string | null>(null);
const dialogOpen = ref(false);

/** Режим руководителя: общие окна для созвона. */
const meetingDate = ref(new Date().toISOString().slice(0, 10));
const meetingDuration = ref(60);
const meetingMembers = ref<string[]>([]);

function todayMonday(): string {
    const today = new Date().toISOString().slice(0, 10);
    // getUTCDay: 0 = воскресенье; неделя начинается с понедельника.
    const offset = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    return shift(today, -offset);
}

function shift(date: string, days: number): string {
    const next = new Date(`${date}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + days);
    return next.toISOString().slice(0, 10);
}

/** Понедельник недели, в которую попадает дата. */


/** Семь дат показанной недели, с понедельника. */
const weekDates = computed<string[]>(() => {
    const start = weekStart.value;
    return Array.from({ length: 7 }, (_, i) => shift(start, i));
});

function moveWeek(days: number): void {
    weekStart.value = shift(weekStart.value, days);
}

const memberLogins = computed(() => [
    ...new Set([me.login, ...workspace.members.map((m) => m.login)]),
]);


const membersWithUnknown = computed(() => {
    const known = new Set(memberLogins.value);
    const files = Object.keys(store.schedules).filter((login) => !known.has(login));
    return [
        ...memberLogins.value,
        ...files,
    ];
});

function isToday(date: string): boolean {
    return date === new Date().toISOString().slice(0, 10);
}

function openDay(date: string): void {
    if (date < new Date().toISOString().slice(0, 10)) return;
    selectedDate.value = date;
    dialogOpen.value = true;
}

/** Для созвона считаем всех, кого отметили; пусто — всю команду. */
const meetingLogins = computed(() =>
    meetingMembers.value.length > 0 ? meetingMembers.value : membersWithUnknown.value,
);

const commonSlots = computed(() => store.slotsFor(meetingLogins.value, meetingDate.value, meetingDuration.value));

function save(schedule: Parameters<typeof store.saveMine>[0]): void {
    void store.saveMine(schedule);
    dialogOpen.value = false;
}
</script>

<template>
    <div class="calendar">
        <PxCard class="calendar__head">
            <div class="calendar__nav">
                <h1 class="calendar__title">Свободное время команды</h1>
                <div class="calendar__week-nav">
                    <PxButton
                        variant="ghost"
                        size="sm"
                        aria-label="Предыдущая неделя"
                        @click="moveWeek(-7)"
                    >
                        <template #icon>
                            <ChevronLeft
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </template>
                    </PxButton>
                    <button
                        type="button"
                        class="calendar__today"
                        @click="weekStart = todayMonday()"
                    >
                        Неделя {{ weekStart }}
                    </button>
                    <PxButton
                        variant="ghost"
                        size="sm"
                        aria-label="Следующая неделя"
                        @click="moveWeek(7)"
                    >
                        <template #icon>
                            <ChevronRight
                                :size="16"
                                :stroke-width="1.8"
                                aria-hidden="true"
                            />
                        </template>
                    </PxButton>
                </div>
            </div>
            <p class="calendar__hint">
                Зелёное — свободное время. Клик по своей строке — заполнить график; чужие строки —
                только просмотр.
            </p>
            <div
                class="calendar__grid"
                role="table"
                aria-label="Свободное время по участникам"
            >
                <div class="calendar__row calendar__row--head">
                    <span class="calendar__member" />
                    <span
                        v-for="date in weekDates"
                        :key="date"
                        class="calendar__day-head"
                        :class="{ 'calendar__day-head--today': isToday(date) }"
                    >
                        {{ DAY_LABELS[dayKeyOf(date)] }} {{ date.slice(8) }}.{{ date.slice(5, 7) }}
                    </span>
                </div>
                <div
                    v-for="login in membersWithUnknown"
                    :key="login"
                    class="calendar__row"
                    data-test="member-row"
                >
                    <span class="calendar__member">
                        <Users
                            v-if="login === me.login"
                            :size="14"
                            :stroke-width="1.8"
                            aria-hidden="true"
                        />
                        {{ login }}<template v-if="login === me.login"> (вы)</template>
                    </span>
                    <button
                        v-for="date in weekDates"
                        :key="date"
                        type="button"
                        class="calendar__cell"
                        :class="{ 'calendar__cell--own': login === me.login }"
                        :disabled="login !== me.login || date < new Date().toISOString().slice(0, 10)"
                        :title="login === me.login ? 'Изменить окна на этот день' : undefined"
                        :aria-label="login === me.login ? `Изменить окна на ${date}` : undefined"
                        @click="openDay(date)"
                    >
                        <span
                            v-for="window in store.windows(login, date)"
                            :key="`${date}-${window[0]}`"
                            class="calendar__chip"
                        >
                            {{ window[0] }}–{{ window[1] }}
                        </span>
                        <span
                            v-if="store.windows(login, date).length === 0"
                            class="calendar__cell-empty"
                        >·</span>
                    </button>
                </div>
            </div>
        </PxCard>

        <PxCard class="calendar__head calendar__meeting">
            <div class="calendar__nav">
                <h2 class="calendar__title">Окно для созвона</h2>
                <div class="calendar__meeting-form">
                    <input
                        v-model="meetingDate"
                        class="calendar__field"
                        type="date"
                        aria-label="Дата созвона"
                    />
                    <select
                        v-model.number="meetingDuration"
                        class="calendar__field"
                        aria-label="Длительность"
                    >
                        <option :value="30">30 минут</option>
                        <option :value="60">1 час</option>
                        <option :value="90">1,5 часа</option>
                        <option :value="120">2 часа</option>
                    </select>
                </div>
            </div>
            <p class="calendar__hint">
                Общие зелёные окна всех участников ({{ meetingLogins.length }} чел.) на выбранную
                дату.
            </p>
            <div
                v-if="commonSlots.length > 0"
                class="calendar__slots"
                data-test="common-slots"
            >
                <span
                    v-for="slot in commonSlots"
                    :key="`${slot[0]}-${slot[1]}`"
                    class="calendar__chip calendar__chip--big"
                >
                    {{ slot[0] }}–{{ slot[1] }}
                </span>
            </div>
            <p
                v-else
                class="calendar__hint"
            >
                Общего окна нет — попросите участников заполнить график или выберите другую дату.
            </p>
        </PxCard>

        <AvailabilityDialog
            v-if="dialogOpen && selectedDate"
            :date="selectedDate"
            @save="save"
            @close="dialogOpen = false"
        />
    </div>
</template>

<style scoped>
.calendar {
    display: flex;
    flex-direction: column;
    gap: var(--space-20);
    max-width: var(--content-max);
}

.calendar__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-12);
}

.calendar__nav {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-12);
    align-items: center;
    justify-content: space-between;
}

.calendar__title {
    margin: 0;
    font: var(--text-card-title);
    color: var(--ink);
}

.calendar__week-nav {
    display: flex;
    gap: var(--space-8);
    align-items: center;
}

.calendar__today {
    padding: 0 var(--space-12);
    font: var(--text-small);
    font-weight: 700;
    color: var(--text-strong);
    cursor: pointer;
    background: var(--surface-subtle);
    border: 0;
    border-radius: var(--radius-pill);
}

.calendar__hint {
    margin: 0;
    font: var(--text-small);
    color: var(--text-muted);
}

.calendar__grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}

.calendar__row {
    display: grid;
    grid-template-columns: minmax(9rem, 1.2fr) repeat(7, 1fr);
    gap: var(--space-4);
    align-items: stretch;
}

.calendar__member {
    display: inline-flex;
    gap: var(--space-6);
    align-items: center;
    font: var(--text-small);
    font-weight: 700;
    color: var(--ink);
    overflow-wrap: anywhere;
}

.calendar__day-head {
    font: var(--text-caption);
    font-weight: 800;
    color: var(--text-muted);
}

.calendar__day-head--today {
    color: var(--primary);
}

.calendar__cell {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-height: var(--control-sm);
    padding: var(--space-4);
    cursor: default;
    background: var(--bg-page);
    border: 0;
    border-radius: var(--radius-8);
}

.calendar__cell--own {
    cursor: pointer;
}

.calendar__cell--own:hover {
    background: var(--primary-tint);
}

.calendar__chip {
    padding: var(--space-2) var(--space-8);
    font: var(--text-caption);
    font-weight: 700;
    color: var(--success-text, var(--ink));
    background: var(--success-soft, var(--primary-tint));
    border-radius: var(--radius-pill);
}

.calendar__chip--big {
    font: var(--text-small);
    padding: var(--space-6) var(--space-12);
}

.calendar__cell-empty {
    color: var(--border);
    text-align: center;
}

.calendar__meeting-form {
    display: flex;
    gap: var(--space-8);
    align-items: center;
}

.calendar__field {
    padding: var(--space-6) var(--space-10);
    font: var(--text-small);
    color: var(--ink);
    background: var(--surface);
    border: var(--line) solid var(--border);
    border-radius: var(--radius-8);
}

.calendar__slots {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
}
</style>
