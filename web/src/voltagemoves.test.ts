// The choices that move the headroom of a transistor, and their order.

import type { SheetSensitivity } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { withSpaces } from './filevalues.fixtures';
import { firstOf, movesOf, moveText } from './voltagemoves';

const row = (param: string, value: number, moves: Record<string, number>): SheetSensitivity =>
  ({
    ...{ param, value },
    checks: Object.entries(moves).map(([id, dMarginPerUnit]) => ({ id, dMarginPerUnit })),
  }) as unknown as SheetSensitivity;

describe('the choices that move a headroom', () => {
  it('stand with the largest change first, and those without a change are left out', () => {
    const rows = [
      row('L', 1e-6, { 'M5.region': 1e3 }),
      row('V_cm', 0.9, { 'M5.region': 1, 'M1.region': -1 }),
      row('gm_id', 10, { 'M5.region': -0.02 }),
      row('CL', 1e-12, { 'M5.region': 0 }),
      row('tiny', 1, { 'M5.region': 1e-7 }),
      row('other', 1, { 'M1.region': 1 }),
    ];
    const moves = movesOf(rows, 'M5');
    expect(moves.map((m) => m.param)).toEqual(['V_cm', 'gm_id', 'L']);
    expect(moves.map((m) => withSpaces(moveText(m.volts)))).toEqual([
      ...['+9.00 mV', '−2.00 mV', '+0.01 mV'],
    ]);
  });

  it('are followed by the lengths, with their change at the next length of the table', () => {
    const toNext = (param: string, next: SheetSensitivity['next'], deltaPlus?: number) =>
      ({
        ...{ param, value: 1e-6, next },
        checks:
          deltaPlus === undefined ? [] : [{ id: 'M5.region', dMarginPerUnit: NaN, deltaPlus }],
      }) as unknown as SheetSensitivity;
    const rows = [
      toNext('L_a', 1.4e-6, 0.002),
      toNext('L_b', 2e-6, -0.03),
      toNext('L_c', 'table'),
      toNext('L_d', 2e-6, 1e-6),
      row('gm_id', 10, { 'M5.region': -0.02 }),
    ];
    expect(movesOf(rows, 'M5')).toEqual([
      { param: 'gm_id', volts: -0.002 },
      { param: 'L_b', volts: -0.03, next: 2e-6 },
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
