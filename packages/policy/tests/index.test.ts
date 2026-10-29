import { expect, it } from 'vitest';

import { PACKAGE_NAME } from '../src/index';

it('пакет подключается', () => {
    expect(PACKAGE_NAME).toBe('@pixo/policy');
});
