import { describe, expect, it } from 'vitest';
import type { FileParam, FileSheet } from './form';
import { rangeFaults } from './ranges';
import { split } from './split';

/** The faults of a sheet with one value, each as the key of its field and its message. */
const faultsOf = (param: Partial<FileParam>): string[][] => {
  const params = [{ name: 'V_vdd', owner: 'spec', unit: 'V', ...param } as FileParam];
  const file: FileSheet = { formatVersion: 3, title: 't', params };
  return rangeFaults(split(file)).map(({ path, message }) => [path.join('.'), message]);
};

describe('the faults of a range', () => {
  it('are its two ends in the wrong order', () => {
    const message = 'The lowest value is above the highest.';
    expect(faultsOf({ value: 1.8, operatingRange: { min: 2.2, max: 1 } })).toEqual([
      ['params.0.operatingRange.min', message],
    ]);
    expect(faultsOf({ value: 'find', range: { min: 2.2, max: 1 } })).toEqual([
      ['params.0.range.min', message],
    ]);
  });

  it('are a design point that is not between them', () => {
    const message = '1.8\u00a0V is outside this range.';
    expect(faultsOf({ value: 1.8, operatingRange: { min: 2, max: 2.2 } })).toEqual([
      ['params.0.operatingRange.min', message],
    ]);
    expect(faultsOf({ value: 1.8, operatingRange: { min: 1, max: 1.5 } })).toEqual([
      ['params.0.operatingRange.max', message],
    ]);
  });

  it('are none in a range that is right, or that is not typed to its end', () => {
    expect(faultsOf({ value: 1.8, operatingRange: { min: 1.8, max: 1.8 } })).toEqual([]);
    const half = { operatingRange: { min: 1.6 } } as unknown as Partial<FileParam>;
    expect(faultsOf({ value: 1.8, ...half })).toEqual([]);
    expect(faultsOf({ value: 1.8, operatingRange: { min: '0.9*V0', max: 1 } })).toEqual([
      ['params.0.operatingRange.max', '1.8\u00a0V is outside this range.'],
    ]);
    // A choice can hold a number outside the range that the tool looks in.
    expect(faultsOf({ value: 5, owner: 'choice', range: { min: 1, max: 2 } })).toEqual([]);
  });
});
