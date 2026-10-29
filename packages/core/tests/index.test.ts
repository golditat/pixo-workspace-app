import { describe, expect, it } from 'vitest';

import { FORMAT_VERSION, isSupportedFormatVersion } from '../src/index';

describe('версия формата', () => {
    it('текущая версия — 1', () => {
        expect(FORMAT_VERSION).toBe(1);
    });

    it('поддерживает версии от 1 до текущей', () => {
        expect(isSupportedFormatVersion(1)).toBe(true);
        expect(isSupportedFormatVersion(FORMAT_VERSION)).toBe(true);
    });

    it('отвергает будущие, нулевые и дробные версии', () => {
        expect(isSupportedFormatVersion(FORMAT_VERSION + 1)).toBe(false);
        expect(isSupportedFormatVersion(0)).toBe(false);
        expect(isSupportedFormatVersion(1.5)).toBe(false);
    });
});
