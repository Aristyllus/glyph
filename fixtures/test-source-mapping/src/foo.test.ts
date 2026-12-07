import { foo } from './foo';
import { test } from 'vitest';

test('foo', () => { expect(foo).toBe(1); });
