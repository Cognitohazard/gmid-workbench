// The transistors that a finding stops at because their current would flow against the way that the sheet draws it.
// Pure; zero DOM.

import { againstDrawing } from './lines';
import { partOfItem, type Cause, type ItemRef } from './states';
import type { TurnedDevice } from './proof';
import type { SheetTree } from './structure';
import { PATH_SEP, type AgainstPath } from './types';

/** A transistor by its path, with the nodes that its current flows between where that is against the drawing. */
export function turnedAt(tree: SheetTree, device: string): TurnedDevice {
  const line = tree.levels.get(device + PATH_SEP)?.line;
  const flows = line && againstDrawing(line);
  return { device, ...(flows ? { flows } : {}) };
}

/** A transistor that a finding stops at, and what says that its current flows against the drawing: the voltages of its
 *  nodes, or the negative current that its line states. Or nothing says so, and that direction was not tried. */
export interface TurnedIn extends TurnedDevice {
  readonly by: 'voltages' | 'current' | 'untried';
}

/** The transistors that a finding about the item `of` stops at, because their current would flow against their
 *  drawing. */
export function turnedBy(cause: Cause, of: ItemRef): readonly TurnedIn[] {
  const own = (by: TurnedIn['by'], flows?: AgainstPath): readonly TurnedIn[] =>
    flows ? [{ device: partOfItem(of), flows, by }] : [];
  const untried = (of: TurnedDevice): TurnedIn => ({ ...of, by: 'untried' });
  switch (cause.kind) {
    case 'exchanged':
      return own('voltages', cause.data);
    // A transistor whose table was read with the drain and the source exchanged conducts both ways.
    case 'outside-table':
      return cause.data.isExchanged ? [] : own('voltages', cause.data.flows);
    case 'cannot-evaluate':
      return own('current', cause.data.sizing?.against);
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range': {
      const { direction } = cause.data;
      return direction?.shown === false && direction.reason.kind === 'turned'
        ? [untried(direction.reason)]
        : [];
    }
    case 'no-point':
      return cause.data.notSearched?.kind === 'turned' ? [untried(cause.data.notSearched)] : [];
    case 'did-not-settle':
      return cause.data.why.kind === 'member' ? turnedBy(cause.data.why.failure, of) : [];
    case 'not-determined':
      return cause.data.noRoom?.flatMap(({ devices }) => devices.map(untried)) ?? [];
    default:
      return [];
  }
}
