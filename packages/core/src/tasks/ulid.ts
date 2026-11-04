const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID — 26 символов: 10 на время (мс), 16 на случайность. Сортируется по времени создания. */
export function ulid(now: number = Date.now(), random: () => number = Math.random): string {
    let time = '';
    let t = Math.max(0, Math.floor(now));
    for (let i = 0; i < 10; i += 1) {
        time = CROCKFORD[t % 32] + time;
        t = Math.floor(t / 32);
    }
    let rest = '';
    for (let i = 0; i < 16; i += 1) rest += CROCKFORD[Math.floor(random() * 32) % 32];
    return time + rest;
}

export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
