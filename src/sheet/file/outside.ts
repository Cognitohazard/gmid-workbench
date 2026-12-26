// What stands outside the circuit of a sheet: the supply, the inputs, the bias currents and the loads.
// The connections of a voltage, a current or a component tell what it is for, so the screen can call it
// by its use and not by its name in the netlist. The word changes no number.
//
// Pure; zero DOM.

import { grouped } from '@gmid/circuit-drawing';
import { isMirrorInput, pairsIn } from '../bias';
import type { LinedSheet } from '../lines';
import { unionFind } from '../nodes';
import { GROUND, type SheetElement } from '../types';
import { entryOf, listOf, nodesOf } from './entries';
import { FIND, type FileElement, type FileSheet } from './form';
import { nodeOfVoltage, nodeVoltage } from './names';

/** What something outside the circuit is for. The last four claim nothing. */
export type OutsideWord =
  | 'supply'
  | 'reference'
  | 'input'
  | 'bias current'
  | 'tail current'
  | 'load current'
  | 'output capacitor'
  | 'load capacitor'
  | 'ESR'
  | 'voltage'
  | 'current'
  | 'capacitor'
  | 'resistor';

/** What the tool can find in place of a number. The application of the circuit sets a supply, a reference
 *  and a load, so the designer gives these. */
const FOUND: ReadonlySet<OutsideWord> = new Set<OutsideWord>([
  'input',
  'voltage',
  'bias current',
  'tail current',
]);
export const canBeFound = (word: OutsideWord): boolean => FOUND.has(word);

const PLAIN: Readonly<Record<SheetElement['kind'], OutsideWord>> = {
  V: 'voltage',
  I: 'current',
  C: 'capacitor',
  R: 'resistor',
};

export interface OutsideWords {
  /** The word for a voltage from a node to ground. */
  readonly ofVoltage: (node: string) => OutsideWord;
  /** The word for a component of the test bench. */
  readonly ofElement: (element: Pick<FileElement, 'kind' | 'between'>) => OutsideWord;
}

/** The two gate nodes of each differential pair. */
export const inputPairs = (lines: LinedSheet): [string, string][] =>
  pairsIn(lines).pairs.map(([a, b]) => [a.g, b.g]);

/** The held node whose voltage a held node has: another one that it follows, as in `V(inp)`, or itself. */
export function leadOf(file: FileSheet, node: string, seen: readonly string[] = []): string {
  const imposed = file.imposed ?? {};
  const other = nodeOfVoltage(String(imposed[node]));
  return other === undefined || seen.includes(other) || !Object.hasOwn(imposed, other)
    ? node
    : leadOf(file, other, [...seen, node]);
}

/** What holds a node: the name of a value, an expression, or its own voltage where that is a number. A node
 *  that takes the voltage of another one is held by what holds that one. */
function holderOf(file: FileSheet, node: string): unknown {
  const { imposed = {} } = file;
  if (!Object.hasOwn(imposed, node)) return undefined;
  const lead = leadOf(file, node);
  return typeof imposed[lead] === 'string' ? imposed[lead] : nodeVoltage(lead);
}

/** Whether a node is held at one number, so that another one can take it too. */
const isHeldAtNumber = (file: FileSheet, holder: unknown): boolean =>
  typeof holder === 'string' &&
  (nodeOfVoltage(holder) !== undefined || entryOf(file, 'value', holder) !== undefined);

/**
 * The inputs of each differential pair that one value holds, as the nodes of its gates in the order of the
 * sheet. One of them then takes the voltage of the other, or both have the name of the value, so a designer
 * moves the two inputs together. Two other nodes with one value are no inputs of one pair.
 */
export function tiedInputs(file: FileSheet, lines: LinedSheet): string[][] {
  const { find, union } = unionFind();
  const gates = new Set<string>();
  for (const [a, b] of inputPairs(lines)) {
    const [holder, other] = [a, b].map((node) => holderOf(file, node));
    const follows = holder !== undefined && leadOf(file, a) === leadOf(file, b);
    if (!follows && (holder !== other || !isHeldAtNumber(file, holder))) continue;
    union(a, b);
    gates.add(a).add(b);
  }
  const inOrder = [...nodesOf(file)].filter((node) => gates.has(node));
  return [...grouped(inOrder, find).values()];
}

/** The inputs of each differential pair that two values hold: the later node, with the earlier one whose
 *  value it can take. */
export function untiedInputs(file: FileSheet, lines: LinedSheet): Map<string, string> {
  const order = [...nodesOf(file)];
  const untied = new Map<string, string>();
  for (const pair of inputPairs(lines)) {
    const [first, second] = pair.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const [holder, other] = [first, second].map((node) => holderOf(file, node));
    if (holder === other || other === undefined || other === FIND) continue;
    if (isHeldAtNumber(file, holder) && !untied.has(second)) untied.set(second, first);
  }
  return untied;
}

/** The words for what stands outside the circuit of a sheet. `lines` are those of `file`, with the
 *  transistors of its blocks. */
export function outsideWords(file: FileSheet, lines: LinedSheet): OutsideWords {
  const { transistors, isHeld, isTail, pairs } = pairsIn(lines);
  const ports = new Set<unknown>(Array.isArray(file.ports) ? file.ports : []);
  const elements = (listOf(file, 'elements') as Partial<FileElement>[]).filter(
    (e): e is FileElement => e.kind !== undefined && Array.isArray(e.between),
  );

  /** Whether what flows out of the circuit can leave it at a node. */
  const isOutput = (node: string): boolean =>
    ports.has(node) &&
    !isHeld(node) &&
    transistors.some(({ nodes: { d, s } }) => d === node || s === node);

  const isLoadCurrent = ({ kind, between }: Pick<FileElement, 'kind' | 'between'>): boolean =>
    kind === 'I' &&
    between.some(isOutput) &&
    between.some(isHeld) &&
    !between.some((node) => isMirrorInput(node, transistors) || isTail(node));
  const loaded = new Set(
    elements
      .filter((e) => e.testbench && isLoadCurrent(e))
      .flatMap((e) => e.between.filter(isOutput)),
  );

  // The nodes that resistors join. A feedback divider takes the output back to a gate this way.
  const { find, union } = unionFind();
  for (const { kind, between } of elements)
    if (kind === 'R' && !between.some(isHeld)) union(...between);
  const isJoined = (a: string, b: string): boolean => a === b || find(a) === find(b);

  /** The end of a component that is not `node`. */
  const across = ({ between: [a, b] }: Pick<FileElement, 'between'>, node: string) =>
    a === node ? b : a;
  /** The capacitors from an output to a node, directly or through the resistor in series with it. */
  const loadsAt = (node: string): string[] =>
    elements
      .filter((e) => e.testbench && e.kind === 'C' && e.between.includes(node))
      .map((e) => across(e, node))
      .filter(isOutput);
  const toGround = (node: string): boolean =>
    isHeld(node) ||
    elements.some(
      (e) => e.testbench && e.kind === 'R' && e.between.includes(node) && isHeld(across(e, node)),
    );

  return {
    ofVoltage: (node) => {
      if (isHeld(node)) return 'supply';
      const other = pairs.flatMap(([a, b]) => (a.g === node ? [b.g] : b.g === node ? [a.g] : []));
      if (!other.length) return 'voltage';
      const isFedBack = other.some((gate) => [...loaded].some((out) => isJoined(gate, out)));
      return isFedBack ? 'reference' : 'input';
    },
    ofElement: (element) => {
      const { kind, between } = element;
      const [a, b] = between;
      if (kind === 'I') {
        const inner = between.filter((node) => !isHeld(node));
        if (inner.some((node) => isMirrorInput(node, transistors))) return 'bias current';
        if (inner.some(isTail)) return 'tail current';
        if (isLoadCurrent(element)) return 'load current';
      }
      if (kind === 'C') {
        const out = [a, b].find((node) => isOutput(node) && toGround(across(element, node)));
        if (out !== undefined) return loaded.has(out) ? 'output capacitor' : 'load capacitor';
      }
      if (kind === 'R') {
        const inner = [a, b].find((node) => !isHeld(node) && isHeld(across(element, node)));
        if (inner !== undefined && loadsAt(inner).length) return 'ESR';
      }
      return kind === 'V' && b === GROUND && isHeld(a) ? 'supply' : PLAIN[kind];
    },
  };
}
