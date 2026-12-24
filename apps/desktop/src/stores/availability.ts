import {
    type Availability,
    type DayKey,
    findSlots,
    parseAvailability,
    serializeAvailability,
    type TimeWindow,
    windowsFor,
} from '@pixo/core';
import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';

import { currentIdentity } from '../identity';
import { useWorkspaceStore } from './workspace';

/** Дни недели по-русски для заголовков сетки. */
export const DAY_LABELS: Record<DayKey, string> = {
    mon: 'Пн',
    tue: 'Вт',
    wed: 'Ср',
    thu: 'Чт',
    fri: 'Пт',
    sat: 'Сб',
    sun: 'Вс',
};

/** Файл участника: `availability/<логин>.yml`. */
export function availabilityPath(login: string): string {
    return `availability/${login}.yml`;
}

/** Календарь доступности команды (этап 2): свои окна редактируешь сам, чужие — видишь. */
export const useAvailabilityStore = defineStore('availability', () => {
    const workspace = useWorkspaceStore();
    const me = currentIdentity();

    /** Разобранные расписания по логину. Файлы не `.md` — читаем сами из порта. */
    const schedules = ref<Record<string, Availability>>({});

    async function reload(): Promise<void> {
        const port = workspace.port;
        if (!port) return;
        const map: Record<string, Availability> = {};
        for (const entry of workspace.entries) {
            if (!/^availability\/[^/]+\.yml$/.test(entry.path)) continue;
            const login = entry.path.slice('availability/'.length, -'.yml'.length);
            const text = await port.read(entry.path);
            const parsed = text === null ? null : parseAvailability(text, login);
            if (parsed) map[login] = parsed;
        }
        schedules.value = map;
    }

    watch(
        () => workspace.entries,
        () => void reload(),
        { immediate: true },
    );

    /** Расписание участника: из файла или пустое (не заполнил). */
    function of(login: string): Availability {
        return (
            schedules.value[login] ?? {
                login,
                timezone: null,
                week: emptyWeek(),
                exceptions: {},
            }
        );
    }

    /** Окна участника на дату. */
    function windows(login: string, date: string): TimeWindow[] {
        return windowsFor(of(login), date);
    }

    /** Сохранить своё расписание: на диск и сразу в локальную карту (снимок обновится позже). */
    async function saveMine(schedule: Availability): Promise<void> {
        await workspace.save(availabilityPath(me.login), serializeAvailability(schedule));
        schedules.value = { ...schedules.value, [me.login]: schedule };
    }

    /** Общие окна выбранных участников на дату — для созвона. */
    function commonFor(logins: readonly string[], date: string): TimeWindow[] {
        return findSlots(
            logins.map((login) => of(login)),
            date,
            0,
        );
    }

    /** Слоты для созвона заданной длительности. */
    function slotsFor(logins: readonly string[], date: string, duration: number): TimeWindow[] {
        return findSlots(
            logins.map((login) => of(login)),
            date,
            duration,
        );
    }

    const mine = computed(() => of(me.login));

    return {
        schedules,
        mine,
        of,
        windows,
        saveMine,
        commonFor,
        slotsFor,
    };
});

export function emptyWeek(): Record<DayKey, TimeWindow[]> {
    return {
        mon: [],
        tue: [],
        wed: [],
        thu: [],
        fri: [],
        sat: [],
        sun: [],
    };
}
