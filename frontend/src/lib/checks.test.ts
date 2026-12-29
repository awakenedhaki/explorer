import { expect, test } from 'vitest';

import type { Check } from '../api/client';
import { checksHeading, inOrder, notReviewed } from './checks';

const check = (code: string, level: Check['level']): Check => ({
  code,
  level,
  title: code,
  message: '',
});

test('the heading counts the flags, and says nothing passed', () => {
  expect(checksHeading([])).toBe('Not flagged');
  expect(checksHeading([check('a', 'none')])).toBe('Not flagged');
  expect(checksHeading([check('a', 'none'), check('b', 'info'), check('c', 'warning')])).toBe(
    '2 to look at',
  );
});

test('flags come first, and the rest stays in order', () => {
  const given = [
    check('a', 'none'),
    check('b', 'info'),
    check('c', 'none'),
    check('d', 'warning'),
    check('e', 'info'),
  ];
  expect(inOrder(given).map((c) => c.code)).toEqual(['d', 'b', 'e', 'a', 'c']);
  expect(given.map((c) => c.code)).toEqual(['a', 'b', 'c', 'd', 'e']);
});

test('the rows that were not reviewed are named', () => {
  expect(notReviewed(['Quality control'])).toBe(
    'You have not reviewed the flags in Quality control.',
  );
  expect(notReviewed(['A', 'B', 'C'])).toBe('You have not reviewed the flags in A, B, and C.');
});
