// The choices that move the headroom of a transistor, and their order.

import type { SheetSensitivity } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { withSpaces } from './filevalues.fixtures';
import { firstOf, movesOf, moveText } from './voltagemoves';

const isLength = (param: string): boolean => param.startsWith('L_');

/** The row of a choice, with what 1 % more and 1 % less of it add to each headroom [V]. */
const row = (
  param: string,
  moves: Record<string, readonly [more: number, less: number]>,
  more: SheetSensitivity['more'] = { to: 1.01 },
  less: SheetSensitivity['less'] = { to: 0.99 },
): SheetSensitivity =>
  ({
    ...{ param, more, less },
    checks: Object.entries(moves).map(([id, [more, less]]) => ({
      ...{ id, more: { delta: more }, less: { delta: less } },
    })),
  }) as unknown as SheetSensitivity;

describe('the choices that move a headroom', () => {
  it('stand with the largest change first, and those without a change are left out', () => {
    const rows = [
      row('W', { 'M5.region': [1e-5, -1e-5] }),
      row('V_cm', { 'M5.region': [9e-3, -8e-3], 'M1.region': [-9e-3, 9e-3] }),
      row('gm_id', { 'M5.region': [-2e-3, 2.1e-3] }),
      row('CL', { 'M5.region': [0, 0] }),
      row('tiny', { 'M5.region': [1e-9, -1e-9] }),
      row('other', { 'M1.region': [1e-2, -1e-2] }),
    ];
    const moves = movesOf(rows, 'M5', isLength);
    expect(moves.map((m) => m.param)).toEqual(['V_cm', 'gm_id', 'W']);
    expect(moves.map((m) => withSpaces(moveText(m.volts)))).toEqual([
      ...['+9.00 mV', '−2.00 mV', '+0.01 mV'],
    ]);
  });

  it('have the change for 1 % less where the choice is at the high end of its range', () => {
    const rows = [row('V_cm', { 'M5.region': [NaN, -8e-3] }, { to: 'range' })];
    expect(movesOf(rows, 'M5', isLength)).toEqual([{ param: 'V_cm', volts: -8e-3, falls: true }]);
  });

  it('are followed by the lengths, at the next longer one, or at the next shorter one where none is longer', () => {
    const rows = [
      row('L_a', { 'M5.region': [0.002, -0.004] }, { to: 1.4e-6 }),
      row('L_b', { 'M5.region': [-0.03, 0.02] }, { to: 2e-6 }),
      row('L_c', { 'M5.region': [NaN, 0.01] }, { to: 'table' }, { to: 1e-6 }),
      row('L_d', { 'M5.region': [1e-6, -1e-6] }, { to: 2e-6 }),
      row('gm_id', { 'M5.region': [-0.002, 0.002] }),
    ];
    expect(movesOf(rows, 'M5', isLength)).toEqual([
      { param: 'gm_id', volts: -0.002 },
      { param: 'L_b', volts: -0.03, next: 2e-6 },
      { param: 'L_c', volts: 0.01, next: 1e-6 },
      { param: 'L_a', volts: 0.002, next: 1.4e-6 },
    ]);
  });

  it('show three of each group at first, so many other choices hide no length', () => {
    const moves = [5, 4, 3, 2].map((volts) => ({ param: `gm_id_${volts}`, volts }));
    const lengths = [9, 8, 7, 6].map((volts) => ({ param: `L_${volts}`, volts, next: 1e-6 }));
    expect(firstOf([...moves, ...lengths])).toEqual([...moves.slice(0, 3), ...lengths.slice(0, 3)]);
    expect(firstOf(moves.slice(0, 1))).toEqual(moves.slice(0, 1));
  });
});
