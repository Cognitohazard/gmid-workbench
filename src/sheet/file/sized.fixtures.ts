// Designs of sheet files that are sized at one condition and calculated again at a second one.

import { groupDevices } from '../../corners';
import { runTrials } from '../../corners/trial.fixtures';
import type { DeviceTable } from '../../types';
import { converted } from './circuits.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';
import { REFS, table } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import type { SheetDoc, SheetResult } from '../types';
import { numbersOf } from '../../grid';

const condition = (corner: string, share: number): DeviceTable => ({
  ...table,
  id: { device: 'dev', condition: { corner, temp: 27 } },
  grid: {
    ...table.grid,
    quantities: new Map(
      [...table.grid.quantities].map(([name, column]) => [
        name,
        ['id', 'gm', 'gds', 'gmb'].includes(name)
          ? numbersOf(column).map((x) => share * x)
          : column,
      ]),
    ),
  },
});
// The second one has less current at each voltage.
export const [device] = groupDevices([condition('tt', 1), condition('ss', 0.8)]);

/** The design point, and the same design at the slow condition. */
export function runs(sheet: SheetDoc | LinedSheet): readonly [SheetResult, SheetResult] {
  const [tt, ss] = device.keys;
  const all = runTrials(sheet, device, [tt, ss], () => device, REFS, tt);
  const at = (key: typeof tt): SheetResult => all.find((r) => r.key === key)!.result!;
  return [at(tt), at(ss)];
}
export const file = (f: FileSheet): readonly [SheetResult, SheetResult] =>
  runs(readSheet(f).lines!);

/** Each library sheet as a file, with its two results. */
const library = new Map<string, ReturnType<typeof file>>();
export function ofLibrary(path: string, doc: SheetDoc): ReturnType<typeof file> {
  const found = library.get(path) ?? file(converted(path, doc));
  library.set(path, found);
  return found;
}
