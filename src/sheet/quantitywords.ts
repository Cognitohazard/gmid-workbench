// The words, the unit and the symbol of each quantity that a transistor has: "drain current", "A" and "I_D". Pure; zero
// DOM.

import { BASE_QUANTITIES, namespaceUnit } from '../namespace';

export interface QuantityWords {
  readonly one: string;
  readonly many: string;
  readonly unit?: string;
  readonly symbol?: string;
}

/** The plain words and the unit for each quantity a table is read at or a device is sized by:
 *  one table, so a sentence can say "a length of 5 µm" and "the table holds lengths". The reasons of
 *  a sheet file have the symbol, where it differs from the words. */
export const QUANTITY_WORDS: Record<string, QuantityWords> = {
  vgs: { one: 'gate-source voltage', many: 'gate-source voltages', unit: 'V', symbol: 'V_GS' },
  vds: { one: 'drain-source voltage', many: 'drain-source voltages', unit: 'V', symbol: 'V_DS' },
  vsb: { one: 'source-body voltage', many: 'source-body voltages', unit: 'V', symbol: 'V_SB' },
  l: { one: 'length', many: 'lengths', unit: 'm', symbol: 'L' },
  W: { one: 'width', many: 'widths', unit: 'm', symbol: 'W' },
  id: { one: 'drain current', many: 'drain currents', unit: 'A', symbol: 'I_D' },
  gm: { one: 'transconductance', many: 'transconductances', unit: 'S', symbol: 'gm' },
  gm_id: { one: 'gm/ID', many: 'values of gm/ID', symbol: 'gm/ID' },
  vstar: { one: 'V*', many: 'values of V*', unit: 'V' },
};
export const quantityWords = (q: string): QuantityWords =>
  QUANTITY_WORDS[q] ?? {
    ...{ one: q, many: `values of ${q}`, unit: namespaceUnit(q) },
    ...(SYMBOLS.has(q) ? { symbol: SYMBOLS.get(q) } : {}),
  };
/** The symbols of the quantities that have no plain words. */
const SYMBOLS: ReadonlyMap<string, string> = new Map([
  // A capacitance or a charge, such as C_gd.
  ...BASE_QUANTITIES.filter(({ unit }) => unit === 'F' || unit === 'C').map(
    ({ key }) => [key, `${key[0].toUpperCase()}_${key.slice(1)}`] as const,
  ),
  ['id_w', 'I_D/W'],
  ['gm_gds', 'gm/gds'],
  ['ft', 'f_T'],
  ['ro', 'r_o'],
]);
