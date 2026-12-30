// A sheet in an earlier format: the keys that such a file can have, and what each one says. Only the
// converter reads them. Pure; zero DOM.

import {
  BIAS_AXES,
  TERMINALS,
  type DeviceNodes,
  type Region,
  type SheetAxis,
  type SheetCheck,
  type SheetElement,
  type SheetEquation,
  type SheetSimplification,
} from '../../types';

/** The format version of a sheet with a netlist. A sheet that states none is an older one, without a
 *  netlist. */
export const OLD_VERSION = 2;

/** A value of a sheet. */
export interface OldValue {
  name: string;
  value: number;
  min?: number;
  max?: number;
  unit?: string;
  role?: 'spec' | 'choice';
  note?: string;
  label?: string;
  displayUnit?: string;
  /** What the value has to equal. The value is then searched for between `min` and `max`. */
  solveFor?: string;
  /** Two sides that have to be equal. The value is then searched for between `min` and `max`. */
  designConstraint?: { lhs: string; rhs: string; held?: boolean };
  /** What stays at its number of the design point when the conditions change, such as `V_a + casc__vgs`
   *  for a gate. The value then moves. `I_bias - p__id` says that the value is that current. */
  hold?: string;
  class?: OldClass;
  /** The value is +1 or -1, the sign of the voltages in the table of a p-channel transistor. */
  convention?: 'axis-sign';
  /** The search finds this length, the shortest or the longest that meets each requirement. */
  prefer?: 'min' | 'max';
  /** The values that the designer accepts. */
  range?: { min?: number; max?: number };
  found?: { value: number; for: string };
}

/** What sets a voltage: the designer, or a part of the circuit whose voltage the sheet types for now. */
export type OldClass = 'independent' | 'assumed';
export const OLD_CLASSES: ReadonlySet<string> = new Set<OldClass>(['independent', 'assumed']);

/** What a sheet states about its one transistor: the length and two other quantities, each as an
 *  expression, the voltages at its terminals, a diode connection, and the region that it must stay in. */
export interface OldGivens extends Partial<Record<string, unknown>> {
  L: string;
  diode?: boolean;
  region?: Region | 'none';
}

/** The keys of the givens that have an expression, a word or a flag. */
export const GIVEN_EXPRESSIONS: ReadonlySet<string> = new Set([
  ...['gm_id', 'ft', 'gm_gds', 'av0', 'vstar', 'vgs', 'gm', 'id', 'W'],
  ...BIAS_AXES,
]);
export const GIVEN_WORDS: ReadonlySet<string> = new Set(['region']);
export const GIVEN_FLAGS: ReadonlySet<string> = new Set(['diode']);
export const isGivenExpression = (key: string): boolean =>
  !GIVEN_WORDS.has(key) && !GIVEN_FLAGS.has(key);

/** A sheet inside a sheet: its own document, or the name of one in the library. */
export interface OldBlock {
  name: string;
  doc?: OldSheet;
  ref?: string;
  device?: string;
  /** What this sheet sets for the values of the block. */
  params?: Record<string, string>;
  /** The nodes of the block's one transistor, once or in several places. */
  nodes?: DeviceNodes | DeviceNodes[];
  /** The node of this sheet at each port of the block. A port with `null` is open. */
  ports?: Record<string, string | null>;
  simplifications?: SheetSimplification[];
}

/** One end of an operating range, with the expression that each value has there. */
export interface OldRangeEnd {
  name: string;
  set: Record<string, string>;
}

/** A sheet as an earlier file has it. */
export interface OldSheet {
  title: string;
  description?: string;
  /** The channel type of the sheet's own transistor. */
  polarity?: 'n' | 'p';
  params: OldValue[];
  givens?: OldGivens;
  equations: SheetEquation[];
  checks: SheetCheck[];
  blocks?: OldBlock[];
  /** What a sheet around this one can read. */
  provides?: string[];
  operatingRange?: OldRangeEnd[];
  operatingAxes?: SheetAxis[];
  formatVersion?: number;
  /** The nodes of the sheet's own transistor, or `none` for a sheet that is no circuit. */
  nodes?: DeviceNodes | DeviceNodes[] | 'none';
  /** The typed voltages of nodes. */
  levels?: Record<string, string>;
  elements?: SheetElement[];
  ports?: string[];
  /** Small-signal analyses, which nothing calculates. */
  analyses?: { name: string }[];
  /** The port that a loop outside the sheet drives to keep a node at its voltage. */
  feedback?: Record<string, string>;
  simplifications?: SheetSimplification[];
  /** The order in which the lengths with `prefer` are found. */
  findOrder?: string[];
}

/** Whether a sheet has a netlist, has none, or is in a format that this module does not describe. */
export function formatOf({
  formatVersion: v,
}: {
  formatVersion?: unknown;
}): 'earlier' | 2 | 'unknown' {
  if (v === undefined) return 'earlier';
  return v === OLD_VERSION ? OLD_VERSION : 'unknown';
}

export const holds = (p: OldValue): p is OldValue & { hold: string } =>
  typeof p.hold === 'string' && p.hold !== '';

/** A value that the search for a length finds. */
export const finds = (p: OldValue): p is OldValue & { prefer: 'min' | 'max' } =>
  p.prefer === 'min' || p.prefer === 'max';

/** The two sides that are equal at the value that `p` is searched for. */
export function solvedRelation(p: OldValue): { lhs: string; rhs: string } | undefined {
  const { lhs, rhs } = p.designConstraint ?? {};
  if (typeof lhs === 'string' && typeof rhs === 'string') return { lhs, rhs };
  return p.solveFor ? { lhs: p.name, rhs: p.solveFor } : undefined;
}

/** What a value that is searched for equals, where its relation has the value alone on one side. */
export function assignments(p: OldValue): string[] {
  const { lhs, rhs } = solvedRelation(p) ?? { lhs: '', rhs: '' };
  return [...(lhs.trim() === p.name ? [rhs] : []), ...(rhs.trim() === p.name ? [lhs] : [])];
}

/** Whether a value is the sign of the voltages in a table. */
export const isSign = (sheet: Pick<OldSheet, 'formatVersion'>, p: OldValue | undefined): boolean =>
  p?.convention === 'axis-sign' && formatOf(sheet) === OLD_VERSION;

/** The nodes of a transistor in each place that it has. A place without one of its nodes is left out. */
export const placesOf = (nodes: OldSheet['nodes']): DeviceNodes[] =>
  nodes === undefined || nodes === 'none'
    ? []
    : [nodes]
        .flat()
        .filter((on) => TERMINALS.every((terminal) => typeof on[terminal] === 'string'));

export const isDiode = ({ d, g }: DeviceNodes): boolean => typeof g === 'string' && g === d;
