import { expect, it } from 'vitest';
import { fileNameOf } from './export';

it('names a file by the title of what it holds, in every script', () => {
  expect(fileNameOf('5T OTA')).toBe('5t-ota');
  expect(fileNameOf('5T OTA kept 14:20')).toBe('5t-ota-kept-14-20');
  expect(fileNameOf('缓冲 (2)')).toBe('缓冲-2');
  expect(fileNameOf('…')).toBe('sheet');
});
