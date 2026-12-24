// The choices that move the headroom of a transistor, and their order.

import type { SheetSensitivity } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { withSpaces } from './filevalues.fixtures';
import { movesOf, moveText } from './voltagemoves';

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

  it('are those of the first placement for the second one', () => {
    const rows = [row('V_cm', 1, { 'in.region': 2 })];
    expect(movesOf(rows, 'in[1]').map((m) => withSpaces(moveText(m.volts)))).toEqual(['+20.0 mV']);
  });
});
