import { expect, it } from 'vitest';
import { parseTimestamp, savings, toTimestamp } from '../../src/lib/format';
import { compareSemver } from '../../src/lib/updater';

it('timestamps never round to 1000 milliseconds', () => {
  expect(toTimestamp(1.9996, true)).toBe('00:00:02');
  expect(toTimestamp(59.9999, true)).toBe('00:01:00');
  expect(toTimestamp(754.2, true)).toBe('00:12:34.200');
  expect(parseTimestamp(toTimestamp(3661.5, true))).toBe(3661.5);
});

it('says when a file grew', () => {
  expect(savings(100, 40)).toBe('−60.0%');
  expect(savings(100, 150)).toBe('+50.0%');
});

it('orders versions, including pre-releases', () => {
  expect(compareSemver('3.0.0', '2.9.9')).toBeGreaterThan(0);
  expect(compareSemver('2.10.0', '2.9.0')).toBeGreaterThan(0);
  expect(compareSemver('3.0.0', '3.0.0')).toBe(0);
  expect(compareSemver('3.0.0-beta.1', '3.0.0')).toBeLessThan(0);
});
