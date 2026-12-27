// What the row of a transistor says where its current flows, or may flow, against the way that the sheet draws it.
// Pure; zero DOM.

import { againstText, bodyText, needsOtherBody, t, turnText, type Line } from './describe';
import { flatCircuit } from './flat';
import { againstDrawing, type LinedSheet } from './lines';
import type {
  Cause,
  Item,
  NoSolutionRead,
  SearchData,
  TurnedDevice,
  UnevaluableAt,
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
   *  current flows both ways. Empty for a transistor that has the mark. */
  readonly helps: readonly ('swap' | 'mark')[];
  /** The note says why the transistor has no size, as the finding about it does. */
  readonly isReason?: true;
}

type SearchRead = SearchData & Partial<Pick<NoSolutionRead, 'ends'>>;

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
    return [{ device, flows, says: sayWith(flows), helps }];
  };
  const against = (device: string, helps: DirectionNote['helps'], isKnown: boolean) =>
    noteOf(device, helps, (flows) => againstText(flows, isKnown, currentOf(device)));
  const untried = ({ device }: Pick<TurnedDevice, 'device'>): DirectionNote[] =>
    against(device, ['mark'], false);
  /** A transistor that has the mark and its body on one end. Its table has no V_SB below 0 V. */
  const onBody = (device: string, d: OutsideTable, isKnown = false): DirectionNote[] =>
    needsOtherBody(d) ? noteOf(device, [], (flows) => bodyText(device, d, flows, isKnown)) : [];

  const inSearch = ({ direction, ends }: SearchRead, path: readonly string[]): DirectionNote[] => [
    ...(direction?.shown === false && direction.reason.kind === 'turned'
      ? untried(direction.reason)
      : []),
    ...(ends ?? []).flatMap(({ steppedOutside: d }) =>
      d ? onBody([...path, d.device].join(PATH_SEP), d) : [],
    ),
  ];
  const atPoints = (at: UnevaluableAt, path: readonly string[]): DirectionNote[] =>
    (at.where === 'one-point' ? [] : at.points)
      .flatMap(({ failed }) => failed)
      .flatMap(({ ref, cause }) =>
        cause.kind === 'outside-table'
          ? onBody([...path, ...ref.path].join(PATH_SEP), cause.data)
          : [],
      );
  /** Where every current arrives at a node, or leaves it, one of them can flow in the other direction. A transistor
   *  that must be in saturation has one direction. */
  const atOneWay = ({ problem, devices: at = [] }: Partial<NetlistAbout>): DirectionNote[] =>
    problem === 'one-way'
      ? at
          .filter((device) => /^(triode|none)$/.test(drawn.get(device)?.line.region ?? ''))
          .flatMap((device) => untried({ device }))
      : [];

  const notesIn = (cause: Cause, path: readonly string[]): DirectionNote[] => {
    const own = path.join(PATH_SEP);
    const asReason = (notes: readonly DirectionNote[]): DirectionNote[] =>
      notes.map((note) => ({ ...note, isReason: true }));
    switch (cause.kind) {
      case 'exchanged':
        return asReason(against(own, ['swap', 'mark'], true));
      case 'no-solution':
      case 'no-crossing':
      case 'none-in-range':
        return inSearch(cause.data, path);
      case 'did-not-settle': {
        const { why } = cause.data;
        if (why.kind === 'member') return notesIn(why.failure, path);
        return why.kind === 'unevaluable' ? atPoints(why.at, path) : [];
      }
      case 'no-point': {
        const { outside } = cause.data;
        return outside ? onBody(outside.device, outside) : [];
      }
      case 'not-determined': {
        const { noRoom = [], structure = [] } = cause.data;
        return [
          ...noRoom.flatMap((at) => at.devices.flatMap(untried)),
          ...structure.flatMap(({ netlist = {} }) => atOneWay(netlist)),
        ];
      }
      case 'turns-round':
        return cause.data.flatMap((turn) =>
          noteOf(turn.device, ['mark'], (flows) =>
            turnText({ ...turn, flows }, currentOf(turn.device)),
          ),
        );
      case 'outside-table':
        return asReason(onBody(own, cause.data, true));
      case 'cannot-evaluate': {
        const { sizing, unevaluable } = cause.data;
        if (unevaluable) return atPoints(unevaluable.at, path);
        // The line states the current with a minus sign, so the other drawing would not help.
        const isAgainst =
          sizing?.isGiven && !sizing.flows && sizing.quantity === 'id' && sizing.value < 0;
        return isAgainst ? asReason(against(own, ['mark'], true)) : [];
      }
      default:
        return [];
    }
  };
  const notesOf = (of: readonly Item[]): DirectionNote[] =>
    of.flatMap((i) => (i.status === 'failed' ? notesIn(i.cause, i.path) : []));
  const atDesign = notesOf(items);
  const all = atDesign.length
    ? atDesign
    : rangeEnds.flatMap(({ items: atEnd = [] }: RangeEndReport) => notesOf(atEnd));
  // What is known comes before what was not tried.
  const isSure = ({ helps }: DirectionNote): boolean => helps.includes('swap');
  const known = [...all].sort((a, b) => Number(isSure(b)) - Number(isSure(a)));
  return known.filter((note, i) => known.findIndex(({ device }) => device === note.device) === i);
}
