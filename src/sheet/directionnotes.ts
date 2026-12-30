// What the row of a transistor says where its current flows, or may flow, against the way that the sheet draws it.
// Pure; zero DOM.

import { turnedBy, type TurnedIn } from './against';
import { againstText, bodyText, needsOtherBody, t, turnText, type Line } from './describe';
import { flatCircuit } from './flat';
import { againstDrawing, canTurnRound, conductsOneWay, type LinedSheet } from './lines';
import {
  partOfItem,
  type Cause,
  type Item,
  type ItemRef,
  type NoSolutionRead,
  type SearchData,
  type UnevaluableAt,
} from './states';
import { treeOf } from './structure';
import type { NetlistAbout, OutsideTable } from '../types';
import {
  PATH_SEP,
  withDots,
  type CurrentPath,
  type RangeEndReport,
  type SheetResult,
} from './types';

export interface DirectionNote {
  /** The transistor, by its path. */
  readonly device: string;
  readonly says: Line;
  /** The nodes that its current flows between, or may flow between. One inside a block has the name of the block
   *  before its own. */
  readonly flows: CurrentPath;
  /** What helps: the other drawing of the transistor, where it is right for the whole sheet, and the mark that its
   *  current flows both ways. Only the drawing helps one that can't have the mark. Empty for one that has it. */
  readonly helps: readonly ('swap' | 'mark')[];
  /** The note says why the transistor has no size, as the finding about it does. */
  readonly isReason?: true;
}

type SearchRead = SearchData & Partial<Pick<NoSolutionRead, 'ends'>>;

const HELPS: Readonly<Record<TurnedIn['by'], DirectionNote['helps']>> = {
  voltages: ['swap', 'mark'],
  // The line states the current with a minus sign, so the other drawing would not help.
  current: ['mark'],
  untried: ['mark'],
};

/** The notes of a calculated sheet, at most one for each transistor. */
export function directionNotes(
  sheet: LinedSheet,
  { items = [], rangeEnds = [] }: Pick<SheetResult, 'items' | 'rangeEnds'>,
): DirectionNote[] {
  const { devices } = flatCircuit(treeOf(sheet).levels.values());
  const drawn = new Map(devices.map((d) => [d.name, d]));
  /** The current of a transistor. The row of a block has those of its transistors, so it names them. */
  const currentOf = (device: string): Line | undefined =>
    device.includes(PATH_SEP) ? t`The current of ${device}` : undefined;
  const noteOf = (
    device: string,
    helps: DirectionNote['helps'],
    sayWith: (flows: CurrentPath) => Line,
  ): DirectionNote[] => {
    const { line, on } = drawn.get(device) ?? {};
    const path = line && againstDrawing({ ...line, nodes: on });
    if (!path) return [];
    const flows = { from: withDots(path.from), to: withDots(path.to) };
    return [
      { device, flows, says: sayWith(flows), helps: conductsOneWay(line) ? ['swap'] : helps },
    ];
  };
  const against = ({ device, by }: Pick<TurnedIn, 'device' | 'by'>): DirectionNote[] => {
    const isKnown = by !== 'untried';
    return noteOf(device, HELPS[by], (flows) => againstText(flows, isKnown, currentOf(device))).map(
      (note) => ({ ...note, ...(isKnown ? { isReason: true } : {}) }),
    );
  };
  /** A transistor that has the mark and its body on one end. Its table has no V_SB below 0 V. */
  const onBody = (device: string, d: OutsideTable, isKnown = false): DirectionNote[] =>
    needsOtherBody(d) ? noteOf(device, [], (flows) => bodyText(device, d, flows, isKnown)) : [];

  const atPoints = (at: UnevaluableAt, path: readonly string[]): DirectionNote[] =>
    (at.where === 'one-point' ? [] : at.points)
      .flatMap(({ failed }) => failed)
      .flatMap(({ ref, cause }) =>
        cause.kind === 'outside-table'
          ? onBody([...path, partOfItem(ref)].join(PATH_SEP), cause.data)
          : [],
      );
  /** Where every current arrives at a node, or leaves it, one of them can flow in the other direction. */
  const atOneWay = ({ problem, devices: at = [] }: Partial<NetlistAbout>): DirectionNote[] =>
    problem === 'one-way'
      ? at
          .filter((device) => {
            const { line } = drawn.get(device) ?? {};
            return line && canTurnRound(line);
          })
          .flatMap((device) => against({ device, by: 'untried' }))
      : [];

  /** What the body of a marked transistor needs. */
  const bodiesIn = (cause: Cause, of: ItemRef): DirectionNote[] => {
    const { path } = of;
    switch (cause.kind) {
      case 'no-solution':
      case 'no-crossing':
      case 'none-in-range':
        return ((cause.data as SearchRead).ends ?? []).flatMap(({ steppedOutside: d }) =>
          d ? onBody([...path, d.device].join(PATH_SEP), d) : [],
        );
      case 'did-not-settle': {
        const { why } = cause.data;
        if (why.kind === 'member') return bodiesIn(why.failure, of);
        return why.kind === 'unevaluable' ? atPoints(why.at, path) : [];
      }
      case 'no-point': {
        const { outside } = cause.data;
        return outside ? onBody(outside.device, outside) : [];
      }
      case 'outside-table':
        return onBody(partOfItem(of), cause.data, true).map((note) => ({
          ...note,
          isReason: true,
        }));
      case 'cannot-evaluate': {
        const { unevaluable } = cause.data;
        return unevaluable ? atPoints(unevaluable.at, path) : [];
      }
      default:
        return [];
    }
  };
  const notesIn = (cause: Cause, of: ItemRef): DirectionNote[] => {
    if (cause.kind === 'turns-round')
      return cause.data.flatMap((turn) =>
        noteOf(turn.device, ['mark'], (flows) =>
          turnText({ ...turn, flows }, currentOf(turn.device)),
        ),
      );
    const structure = (cause.kind === 'not-determined' && cause.data.structure) || [];
    return [
      ...turnedBy(cause, of).flatMap(against),
      ...bodiesIn(cause, of),
      ...structure.flatMap(({ netlist = {} }) => atOneWay(netlist)),
    ];
  };
  const notesOf = (of: readonly Item[]): DirectionNote[] =>
    of.flatMap((i) => (i.status === 'failed' ? notesIn(i.cause, i) : []));
  const atDesign = notesOf(items);
  const all = atDesign.length
    ? atDesign
    : rangeEnds.flatMap(({ items: atEnd = [] }: RangeEndReport) => notesOf(atEnd));
  // What is known comes before what was not tried.
  const known = [...all].sort((a, b) => Number(!!b.isReason) - Number(!!a.isReason));
  return known.filter((note, i) => known.findIndex(({ device }) => device === note.device) === i);
}
