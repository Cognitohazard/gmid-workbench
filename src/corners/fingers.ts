// The finger widths that a sheet asks for, beside those that are loaded for its transistors. This follows from
// the sheet and the loaded tables alone, so it can be said before anything is calculated.
//
// Pure; zero DOM.

import { isSameFinger } from '../finger';
import { fingerOf, fingersFrom } from '../sheet/fingers';
import type { LinedSheet } from '../sheet/lines';
import { treeOf } from '../sheet/structure';
import { blockPath, withFound } from '../sheet/types';
import {
  boundForRun,
  channelOf,
  fingersOf,
  type CharacterizedDevice,
  type DeviceLookup,
} from './index';

/** The finger width that a transistor has, and those that its device has tables for. */
export interface FingerAsked {
  /** The transistor, by its path (`bias.M3`). */
  readonly transistor: string;
  /** The name of its device. */
  readonly device: string;
  readonly type?: 'n' | 'p';
  /** Its finger width [m]. NaN where it has no value yet, and absent where nothing states one. */
  readonly finger?: number;
  /** What states it, by its path: the transistor itself, the one that it matches, or a sheet around it, which is
   *  empty for the top one. Absent where nothing does. */
  readonly by?: string;
  /** The finger widths [m] that its device has tables for, the narrowest first. */
  readonly loaded: readonly number[];
}

/** The finger width of each transistor of `doc`, in the order of the circuit. A transistor whose device is not
 *  loaded, or is still to be chosen, is left out, and so is one on tables that state no width. */
export function fingersAsked(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  deviceOf: DeviceLookup,
): FingerAsked[] {
  const { doc: sheet } = boundForRun(withFound(doc), primaryDevice, deviceOf);
  const from = fingersFrom(doc);
  return [...treeOf(sheet).levels.values()].flatMap(({ path, line }) => {
    if (!line || line.channel) return [];
    const device = line.device === undefined ? primaryDevice : deviceOf(line.device);
    const loaded = device ? fingersOf(device) : [];
    if (!device || !loaded.length) return [];
    const finger = fingerOf(line);
    const type = line.polarity ?? channelOf(device);
    const transistor = blockPath(path);
    const by = from.get(transistor);
    return [
      {
        transistor,
        device: device.device,
        ...(type ? { type } : {}),
        ...(finger === undefined ? {} : { finger }),
        ...(by === undefined ? {} : { by }),
        loaded,
      },
    ];
  });
}

/** Whether a transistor reads no table because of its finger width: it has none and there are several to
 *  choose from, or no table has the one that it has. */
export const lacksFinger = ({ finger, loaded }: FingerAsked): boolean =>
  finger === undefined ? loaded.length > 1 : !loaded.some((width) => isSameFinger(width, finger));
