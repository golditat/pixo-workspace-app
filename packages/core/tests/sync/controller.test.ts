import { describe, expect, it } from 'vitest';

import {
    AUTO_SYNC_MS,
    type Clock,
    debounce,
    IDLE_COMMIT_MS,
    SyncController,
    syncNotices,
    type SyncState,
    systemClock,
} from '../../src';
import { FakeGit } from './fake-git';

/** Ручные часы: таймеры срабатывают по `advance`. */
class ManualClock implements Clock {
    time = 1_000_000;
    private timers: { id: number; at: number; fn: () => void; every?: number }[] = [];
    private next = 1;

    now(): number {
        return this.time;
    }
    setTimeout(fn: () => void, ms: number): unknown {
        const id = this.next++;
        this.timers.push({ id, at: this.time + ms, fn });
        return id;
    }
    clearTimeout(handle: unknown): void {
        this.timers = this.timers.filter((t) => t.id !== handle);
    }
    setInterval(fn: () => void, ms: number): unknown {
        const id = this.next++;
        this.timers.push({ id, at: this.time + ms, fn, every: ms });
        return id;
    }
    clearInterval(handle: unknown): void {
        this.clearTimeout(handle);
    }
    get pending(): number {
        return this.timers.length;
    }
    async advance(ms: number): Promise<void> {
        const until = this.time + ms;
        for (;;) {
            const due = this.timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
            if (!due) break;
            this.time = due.at;
            if (due.every) due.at += due.every;
            else this.clearTimeout(due.id);
            due.fn();
            await flush();
        }
        this.time = until;
    }
}

async function flush(): Promise<void> {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

function setup(files: Record<string, string> = { 'docs/a.md': 'a' }) {
    const git = new FakeGit(files);
    const clock = new ManualClock();
    const states: SyncState[] = [];
    const controller = new SyncController({
        git,
        clock,
        clientVersion: '0.1.0',
        onChange: (s) => states.push(s),
    });
    return { git, clock, states, controller };
}

describe('контроллер синхронизации', () => {
    it('ручная синхронизация: syncing → idle, время и счётчик', async () => {
        const { git, clock, states, controller } = setup();
        git.work.set('docs/a.md', 'b');
        await controller.refresh();
        expect(controller.state.pending).toBe(1);
        const result = await controller.sync();
        expect(result).toEqual({ kind: 'synced', commits: 1, pushed: true });
        expect(states.map((s) => s.phase)).toContain('syncing');
        expect(controller.state).toMatchObject({
            phase: 'idle',
            pending: 0,
            lastSyncedAt: clock.time,
        });
    });

    it('повторный вызов во время синхронизации ждёт текущую', async () => {
        const { git, controller } = setup();
        const a = controller.sync();
        const b = controller.sync();
        expect(a).toBe(b);
        await a;
        expect(git.calls.filter((c) => c === 'fetch')).toHaveLength(1);
    });

    it('коммит через 60 с бездействия, без push; таймер сбрасывается новой правкой', async () => {
        const { git, clock, controller } = setup();
        git.work.set('docs/a.md', 'b');
        controller.noteEdit();
        await clock.advance(IDLE_COMMIT_MS - 1000);
        controller.noteEdit();
        await clock.advance(IDLE_COMMIT_MS - 1000);
        expect(git.commits).toHaveLength(0);
        await clock.advance(1000);
        expect(git.commits).toHaveLength(1);
        expect(git.calls).not.toContain('push');
        expect(controller.state.pending).toBe(1);
    });

    it('ручная синхронизация отменяет таймер бездействия', async () => {
        const { git, clock, controller } = setup();
        git.work.set('docs/a.md', 'b');
        controller.noteEdit();
        await controller.sync();
        await clock.advance(IDLE_COMMIT_MS);
        expect(git.commits).toHaveLength(1);
    });

    it('автосинхронизация раз в 2 минуты, выключается', async () => {
        const { git, clock, controller } = setup();
        controller.setAutoSync(true);
        await clock.advance(AUTO_SYNC_MS * 2);
        expect(git.calls.filter((c) => c === 'fetch')).toHaveLength(2);
        controller.setAutoSync(false);
        await clock.advance(AUTO_SYNC_MS * 2);
        expect(git.calls.filter((c) => c === 'fetch')).toHaveLength(2);
        controller.setAutoSync(true);
        controller.dispose();
        expect(clock.pending).toBe(0);
    });

    it('нет сети, конфликт, отказ, ошибка', async () => {
        const offline = setup();
        offline.git.offline = true;
        offline.git.work.set('docs/a.md', 'b');
        await offline.controller.sync();
        expect(offline.controller.state).toMatchObject({
            phase: 'offline',
            pending: 1,
            lastSyncedAt: null,
        });

        const conflict = setup();
        const path = 'tasks/TASK-0142.md';
        conflict.git.rebaseResults.push({ kind: 'conflict', paths: [path] });
        conflict.git.revisions.base.set(path, 'status: todo\n');
        conflict.git.revisions.ours.set(path, 'status: done\n');
        conflict.git.revisions.theirs.set(path, 'status: in-review\n');
        await conflict.controller.sync();
        expect(conflict.controller.state).toMatchObject({
            phase: 'conflict',
            conflictPaths: [path],
        });
        // Файл без frontmatter: конфликт в теле, один фрагмент.
        expect(conflict.controller.state.conflicts[0]).toMatchObject({
            body: [{ index: 0, ours: 'status: done\n', theirs: 'status: in-review\n' }],
        });
        // Решение копится и применяется при следующей синхронизации.
        conflict.git.rebaseResults.push({ kind: 'conflict', paths: [path] });
        conflict.git.ahead = 1;
        await conflict.controller.resolve({ [path]: { body: { 0: 'theirs' } } });
        expect(conflict.controller.state).toMatchObject({
            phase: 'idle',
            conflicts: [],
            conflictPaths: [],
        });
        expect(conflict.git.resolutions.at(-1)).toEqual({ [path]: 'status: in-review\n' });
        await conflict.controller.resolve({ 'a.md': { fields: { x: 'ours' } } });
        await conflict.controller.resolve({ 'a.md': { body: { 0: 'both' } } });

        const rejected = setup();
        rejected.git.ahead = 1;
        rejected.git.pushResults.push({ kind: 'rejected', reason: 'protected branch' });
        await rejected.controller.sync();
        expect(rejected.controller.state).toMatchObject({
            phase: 'rejected',
            message: 'protected branch',
        });

        const broken = setup();
        broken.git.fetch = () => Promise.reject(new Error('repository not found'));
        expect(await broken.controller.sync()).toBeNull();
        expect(broken.controller.state).toMatchObject({
            phase: 'error',
            message: 'repository not found',
        });

        const idleBroken = setup();
        // Ошибка-строка (не Error) тоже должна дойти до интерфейса текстом.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        idleBroken.git.changes = () => Promise.reject('диск недоступен');
        idleBroken.controller.noteEdit();
        await idleBroken.clock.advance(IDLE_COMMIT_MS);
        expect(idleBroken.controller.state).toMatchObject({
            phase: 'error',
            message: 'диск недоступен',
        });
    });

    it('коммит по бездействию не мешает идущей синхронизации', async () => {
        const { git, clock, controller } = setup();
        git.work.set('docs/a.md', 'b');
        let release: () => void = () => {};
        git.fetch = () => new Promise<void>((resolve) => (release = resolve));
        const running = controller.sync();
        git.work.set('docs/a.md', 'c');
        controller.noteEdit();
        await clock.advance(IDLE_COMMIT_MS);
        expect(git.commits).toHaveLength(1);
        release();
        await running;
    });

    it('восстанавливает время последней синхронизации', () => {
        const git = new FakeGit();
        const controller = new SyncController({ git, clientVersion: '0', lastSyncedAt: 42 });
        expect(controller.state.lastSyncedAt).toBe(42);
        controller.dispose();
    });
});

describe('debounce', () => {
    it('вызывает один раз после паузы, отменяется', async () => {
        const clock = new ManualClock();
        const calls: string[] = [];
        const save = debounce((text: string) => calls.push(text), 500, clock);
        save('а');
        await clock.advance(300);
        save('аб');
        await clock.advance(499);
        expect(calls).toEqual([]);
        await clock.advance(1);
        expect(calls).toEqual(['аб']);
        save('абв');
        save.cancel();
        save.cancel();
        await clock.advance(1000);
        expect(calls).toEqual(['аб']);
    });

    it('системные часы', async () => {
        const calls: number[] = [];
        const fn = debounce(() => calls.push(systemClock.now()), 1);
        fn();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(calls).toHaveLength(1);
        const id = systemClock.setInterval(() => {}, 1000);
        systemClock.clearInterval(id);
    });
});

describe('уведомления о номерах', () => {
    it('новые номера и перенумерация', () => {
        expect(
            syncNotices(
                [
                    { draft: 'a', id: 'TASK-0164' },
                    { draft: 'b', id: 'TASK-0166' },
                ],
                [{ draft: 'b', from: 'TASK-0165', to: 'TASK-0166' }],
            ),
        ).toEqual([
            'Номер TASK-0165 оказался занят — задача получила TASK-0166',
            'Новая задача получила номер TASK-0164',
        ]);
        expect(syncNotices([], [])).toEqual([]);
    });
});

describe('группы в контроллере', () => {
    it('группа коммитится одним коммитом по бездействию и при синхронизации, затем забывается', async () => {
        const { git, clock, controller } = setup({ 'docs/a.md': 'a', 'docs/b.md': 'b' });
        git.work.set('docs/a.md', 'a2');
        git.work.set('docs/b.md', 'b2');
        controller.group({ paths: ['docs/a.md', 'docs/b.md'], summary: 'docs: rename' });
        await clock.advance(IDLE_COMMIT_MS);
        expect(git.commits.map((c) => c.message.split('\n')[0])).toEqual(['docs: rename']);

        git.work.set('docs/a.md', 'a3');
        git.work.set('docs/b.md', 'b3');
        controller.group({ paths: ['docs/a.md', 'docs/b.md'], summary: 'вторая' });
        await controller.sync();
        expect(git.commits.map((c) => c.message.split('\n')[0])).toEqual([
            'docs: rename',
            'вторая',
        ]);

        git.work.set('docs/a.md', 'a4');
        await controller.sync();
        expect(git.commits.at(-1)?.message.split('\n')[0]).toBe('docs: edit a');
    });
});
