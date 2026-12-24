import { describe, it, expect } from 'vitest';
import {
  chosenLengths,
  familyFraction,
  middleValue,
  openingFamily,
  openingValues,
} from './familyscale';

const um = (...v: number[]) => v.map((x) => x * 1e-6);

describe('openingValues', () => {
  it('spreads four lengths evenly by logarithm, on stored lengths', () => {
    const l = um(0.15, 0.165, 0.18, 0.22, 0.25, 0.28, 0.4, 0.5, 0.56, 0.7, 1, 1.4, 2);
    expect(openingValues('l', l, 4)).toEqual(um(0.15, 0.4, 1, 2));
    expect(openingValues('l', um(0.28, 0.32, 0.4, 0.5, 0.7, 1, 1.4, 2), 4)).toEqual(
      um(0.28, 0.5, 1, 2),
    );
  });

  it('spreads any other family linearly, zero and negative values included', () => {
    expect(openingValues('vds', [0, 0.1, 0.2, 0.3, 0.6, 0.9], 4)).toEqual([0, 0.3, 0.6, 0.9]);
    expect(openingValues('vds', [-0.9, -0.6, -0.5, -0.3, 0], 4)).toEqual([-0.9, -0.6, -0.3, 0]);
  });

  it('gives four different values where the stored ones crowd together', () => {
    expect(openingValues('vsb', [1, 2, 3, 4, 100], 4)).toEqual([1, 3, 4, 100]);
  });

  it('gives every value of a family of four or fewer', () => {
    expect(openingValues('l', um(0.18, 0.5), 4)).toEqual(um(0.18, 0.5));
  });
});

describe('openingFamily', () => {
  it('opens on the values of the own table, and on others only in the places those leave', () => {
    const own = um(0.18, 0.25, 0.35, 0.5, 1, 2);
    const held = um(0.15, 0.18, 0.25, 0.35, 0.5, 1, 2, 4);
    expect(openingFamily('l', held, own, 4)).toEqual(openingValues('l', own, 4));
    expect(openingFamily('l', um(0.15, 0.18, 1, 4), um(0.18, 1), 4)).toEqual(um(0.15, 0.18, 1, 4));
  });
});

describe('chosenLengths', () => {
  const held = um(0.18, 0.5, 1, 2);
  it('keeps a choice of which a loaded table holds a length, and an empty one', () => {
    expect(chosenLengths(um(0.35, 1), held, held)).toEqual(um(0.35, 1));
    expect(chosenLengths([], held, held)).toEqual([]);
  });
  it('opens as new where there is no choice, or no table holds any of it', () => {
    expect(chosenLengths(undefined, held, held)).toEqual(held);
    expect(chosenLengths(um(0.35), held, held)).toEqual(held);
  });
});

describe('familyFraction and middleValue', () => {
  it('place a length by its logarithm and any other value linearly', () => {
    expect(familyFraction('l', 1e-6, 1e-7, 1e-5)).toBeCloseTo(0.5, 12);
    expect(familyFraction('vds', 0.3, 0, 1.2)).toBeCloseTo(0.25, 12);
    expect(familyFraction('l', 1e-6, 1e-6, 1e-6)).toBe(0.5);
  });

  it('find the stored length nearest the middle of the bar, never an end', () => {
    expect(middleValue('l', um(0.15, 0.25, 0.56, 1, 2))).toBe(0.56e-6);
    expect(middleValue('l', um(0.15, 2))).toBeNull();
  });
});
