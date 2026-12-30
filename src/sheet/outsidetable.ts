// What a read of a transistor beyond its table says: the value that was asked for, what the table holds, and
// what sets the value. Pure; zero DOM.

import type { OutsideTable } from '../types';
import type { AgainstPath } from './types';

/** A read beyond a device's table, with the value on the sheet that sets the quantity it asked for, where that is
 *  one value the designer types. `setAbove` counts the sheets from the device's own up to the one that holds the
 *  value, and is absent where that is its own. */
export type SetOutside = OutsideTable & {
  readonly setBy?: string;
  readonly setAbove?: number;
};

/** Such a read with the nodes, for a voltage between two of them. */
export type OutsideTableData = SetOutside & {
  /** The voltage is that of the first node less that of the second one [V]. */
  readonly between?: readonly [NodeAt, NodeAt];
  /** What else the transistor is asked for beyond its table at the same point. */
  readonly also?: readonly OutsideTable[];
  /** The nodes that the current flows between, where it flows against the drawing. The voltage is then that of the
   *  channel (OutsideTable.isExchanged), or the V_DS of a transistor that conducts only as it is drawn. */
  readonly flows?: AgainstPath;
};

/** A node with its voltage [V], where that is known. */
export interface NodeAt {
  readonly node: string;
  readonly volts?: number;
}

type Read = Pick<OutsideTable, 'asked' | 'held'>;

/** How far a read lies outside what its table holds. Less than zero is inside. */
export const outsideBy = ({ asked, held }: Read): number =>
  Math.max(held[0] - asked, asked - held[1]);

/** Whether a read lies past the end nearer to zero, where the table starts. The V_DS of a p-channel transistor goes
 *  down. */
export const isAtStart = ({ asked, held }: Read): boolean =>
  asked < held[0] === Math.abs(held[0]) < Math.abs(held[1]);
