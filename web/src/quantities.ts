// The list of the quantities that can set a transistor, which the Design tab and the sizing tool of the Viewer share.

import { availabilityOf, quantityLabel, SIZING_QUANTITIES, type AnyTable } from '@gmid/mostab-core';
import { SWEEP_AXIS } from './dashboard';
import { quantityWords } from './labels';
import { inList } from './viewernames';

/** The quantities that a designer sets a transistor by most, the first ones of the list. A switch has a V_GS and an
 *  on-resistance, and a transistor in saturation has a gm/ID. */
const USUAL = {
  saturation: ['gm_id', 'W', 'id', 'vgs', 'gm', 'vstar', 'ft', 'gm_gds', 'ro'],
  triode: ['W', 'ro', 'vgs'],
} as const;
export type UsualOf = keyof typeof USUAL;

/** The same expression as gm/gds. */
const SAME_AS_ANOTHER = 'av0';

export interface QuantityOption {
  readonly value: string;
  /** What the tooltip says. */
  readonly label: string;
  readonly nameHtml: string;
  readonly meaning?: string;
  readonly isApart?: boolean;
}

/** Whether a transistor can be set by a quantity on a table: the table gives a value for it. */
export const isGivenBy = (table: AnyTable, q: string): boolean =>
  q === 'W' || q === SWEEP_AXIS || availabilityOf(table, q)?.available === true;

/** The name of a quantity in a region. The output resistance of a switch is its on-resistance. */
export const nameIn = (q: string, region: UsualOf = 'saturation'): string =>
  q === 'ro' && region === 'triode' ? 'R<sub>on</sub>' : quantityWords(q);

/** What a quantity is in a region, in words. */
function meaningOf(q: string, region: UsualOf): string | undefined {
  if (q === 'ro') return region === 'triode' ? 'on-resistance' : 'output resistance';
  return q === 'W' ? 'channel width' : inList(quantityLabel(q));
}

/** The quantities of a table that can set a transistor, the usual ones of its region first. Without a table, all of
 *  them. */
export function quantityOptions(
  table: AnyTable | undefined,
  region: UsualOf = 'saturation',
): QuantityOption[] {
  const isGiven = (q: string): boolean => !table || isGivenBy(table, q);
  const usual: readonly string[] = USUAL[region];
  const rest = SIZING_QUANTITIES.filter((q) => !usual.includes(q) && q !== SAME_AS_ANOTHER);
  return [...usual, ...rest].filter(isGiven).map((q) => {
    const meaning = meaningOf(q, region);
    const name = nameIn(q, region);
    return {
      ...{ value: q, nameHtml: name },
      label: q === 'ro' ? `${meaning}: 1/gds at these voltages` : (meaning ?? q),
      ...(meaning ? { meaning } : {}),
      ...(q === rest.find(isGiven) ? { isApart: true } : {}),
    };
  });
}
