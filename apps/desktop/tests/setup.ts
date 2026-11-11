// Node 25+ объявляет свой глобальный localStorage (без --localstorage-file он undefined) и перекрывает
// хранилище happy-dom. Для тестов — простое хранилище в памяти.
class MemoryStorage implements Storage {
    private items = new Map<string, string>();

    get length(): number {
        return this.items.size;
    }
    clear(): void {
        this.items.clear();
    }
    getItem(key: string): string | null {
        return this.items.get(key) ?? null;
    }
    key(index: number): string | null {
        return [...this.items.keys()][index] ?? null;
    }
    removeItem(key: string): void {
        this.items.delete(key);
    }
    setItem(key: string, value: string): void {
        this.items.set(key, String(value));
    }
}

if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    Object.defineProperty(globalThis, 'localStorage', {
        value: new MemoryStorage(),
        configurable: true,
    });
}
