// The addresses of a design: what each one names in its sheet. An address is the name of a value,
// `V(out)` for a node, `M1.gm_id` for a quantity of a transistor, and `CL.value` for a component. Each of
// them can be in a block, as in `bias.ref.L`.
//
// A number at an address stands for a key of the sheet, the one that a tie or an equation would have. So
// what an address names is the path of that key.
//
// Pure; zero DOM.

import { createEngine } from '../../expr';
import { FINGERS, namespaceUnit } from '../../namespace';
import { lineText, placeLine } from '../describe';
import { FINGER } from '../lines';
import { BIAS_AXES, GIVENS_KEYS, GROUND, PATH_SEP, TERMINALS, nameAt } from '../types';
import { at, entryOf, listOf, nodesOf, sheetOf } from './entries';
import { QUANTITIES, type FileSheet, type FileTransistor } from './form';
import { inParent } from './inparent';
import { nodeOfVoltage, nodeVoltage, readsAny } from './names';
import { rounded } from './scale';
import type { EntryPath } from './text';
import type { Refused } from './typed';

// ---------------------------------------------------------------------------------------------
// What an address names
// ---------------------------------------------------------------------------------------------

/** What an address names in one sheet: a key of the sheet, or something in one of its blocks. It is refused
 *  where the sheet has it and no number can be typed for it. */
export type Target = { readonly path: EntryPath } | InBlock | Refused;

/** An address in a block: the place of the block in its list, and the address in the sheet of it. */
export interface InBlock {
  readonly block: number;
  readonly rest: string;
}

const FIRST_PART = /^([A-Za-z_]\w*)\.(.+)$/;

/** The block of `sheet` that an address begins with. */
export function blockIn(sheet: FileSheet, address: string): InBlock | undefined {
  const [, name, rest] = FIRST_PART.exec(address) ?? [];
  const block = name === undefined ? -1 : listOf(sheet, 'blocks').findIndex((b) => b.name === name);
  return block < 0 ? undefined : { block, rest };
}

/** The sheet of a block as the sheet around it sees it. A second copy of a block has none of its own. */
export function insideOf(sheet: FileSheet, block: number): FileSheet | undefined {
  const b = listOf(sheet, 'blocks')[block];
  const inside = b.placed === undefined ? sheetOf(sheet, b) : undefined;
  return inside && inParent(inside);
}

/** Why a part that has the sizes of another one takes nothing of its own. */
export const placedRefusal = (name: string, first: string): Refused => ({
  refused: `${name} has the sizes of ${first}. Give it to ${first}.`,
});

/** Whether a transistor names a node, so that the circuit gives its voltages. */
export const hasNodes = (t: Partial<FileTransistor>): boolean =>
  TERMINALS.some((k) => t[k] !== undefined);

/** Whether the line of a transistor can state a quantity. A node gives V_DS and V_SB where there is one. */
const canState = (t: Partial<FileTransistor>, quantity: string): boolean =>
  ['L', FINGERS, FINGER].includes(quantity) ||
  (GIVENS_KEYS.has(quantity) && !(BIAS_AXES.includes(quantity) && hasNodes(t)));

/** The address of the limit of a requirement, which can't be that of a value. A design has the limit in
 *  `requirements`, under the id, and not at this address. */
export const limitOf = (id: string): string => `${id}${LIMIT}`;
export const isLimit = (address: string): boolean => address.endsWith(LIMIT);
const LIMIT = ':limit';

/**
 * What an address names in `sheet`, or undefined where the sheet has nothing of that name. The sheet of a
 * block has to be as the sheet around it sees it (inParent), and `isBlock` says that it is one.
 */
export function targetIn(sheet: FileSheet, address: string, isBlock = false): Target | undefined {
  const required = Object.keys(sheet.required ?? {});
  const value = entryOf(sheet, 'value', address);
  if (value?.[0] === 'params') return { path: [...value, 'value'] };
  // An equation has its expression already, so a number for it is one that the design must reach.
  if (value || required.includes(address)) return { path: ['required', address] };
  if (address === FINGER) return { path: [FINGER] };

  const node = nodeOfVoltage(address);
  if (node !== undefined) {
    if (isBlock && sheet.ports?.includes(node))
      return {
        refused: `${address} is the voltage of a port, which the sheet around the block sets.`,
      };
    if (Object.hasOwn(sheet.imposed ?? {}, node)) return { path: ['imposed', node] };
    if (node === GROUND || !nodesOf(sheet).has(node)) return undefined;
    const written = required.find((left) => nodeOfVoltage(left) === node);
    return { path: ['required', written ?? nodeVoltage(node)] };
  }

  const [, name, rest] = FIRST_PART.exec(address) ?? [];
  const part = entryOf(sheet, 'part', name);
  if (part) {
    const entry = at(sheet, part) as Partial<FileTransistor> & { kind?: string };
    const [list, i] = part;
    if (typeof entry.placed === 'string') return placedRefusal(name, entry.placed);
    if (list === 'blocks') return { block: i, rest };
    if (list === 'elements' && rest === 'value' && entry.kind !== 'unsupported')
      return { path: [...part, rest] };
    if (list === 'transistors' && canState(entry, rest)) return { path: [...part, rest] };
    if (list === 'transistors' && namespaceUnit(rest) !== undefined)
      return { path: ['required', address] };
  }
  const check = isLimit(address)
    ? entryOf(sheet, 'requirement', address.slice(0, -LIMIT.length))
    : undefined;
  return check && { path: [...check, 'rhs'] };
}

/** The path of the field that shows the number at an address, or undefined where the sheet has none. */
export function fieldPath(
  sheet: FileSheet,
  address: string,
  isBlock = false,
): EntryPath | undefined {
  const to = targetIn(sheet, address, isBlock);
  if (!to || 'refused' in to) return undefined;
  return 'block' in to ? ['blocks', to.block, 'params', to.rest] : to.path;
}

/** The address of the number in a field, which has the path of its key in the sheet. The number of a value
 *  has the name of the value. */
export function addressAt(sheet: FileSheet, [list, i, key, name]: EntryPath): string {
  if (list === 'imposed') return nodeVoltage(String(i));
  if (list === 'required' || list === FINGER) return String(i ?? list);
  const of = String(at(sheet, [list, i, list === 'checks' ? 'id' : 'name']));
  if (list === 'params') return of;
  return list === 'checks' ? limitOf(of) : `${of}${PATH_SEP}${String(name ?? key)}`;
}

/** An address as a sentence names it, such as "gm/ID of bias.ref" for `bias.ref.gm_id`. The value of a
 *  component has the name of the component. */
export const wordsOf = (address: string): string =>
  lineText(placeLine({ sheet: '', list: 'params', name: nameAt(address) }));

// ---------------------------------------------------------------------------------------------
// The numbers
// ---------------------------------------------------------------------------------------------

const NUMBERS = createEngine();
const NO_NAMES = { resolve: () => undefined };

/** The number that a value of a sheet is: a plain one, or an expression such as `20u/2` that reads no name.
 *  Undefined for any other value. */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || readsAny(value)) return undefined;
  try {
    const number = Number(NUMBERS.evaluate(value, NO_NAMES));
    return Number.isFinite(number) ? rounded(number) : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// The order of the sheet
// ---------------------------------------------------------------------------------------------

/** Where something stands among what a sheet has: numbers that are compared from the first one on. */
type Rank = readonly number[];

/** What a sheet has, in the order in which a design names it. */
const GROUP = { value: 0, node: 1, transistor: 2, component: 3, block: 4, none: 5 } as const;

/** Gives the rank of each name that a sheet has itself. */
type RankIn = (sheet: FileSheet, isBlock: boolean) => (name: string) => Rank | undefined;

const compared = (a: Rank, b: Rank): number => {
  const i = a.findIndex((x, k) => x !== b[k]);
  return i < 0 ? 0 : a[i] - (b[i] ?? -1);
};

/** Names in the order of the sheet, and those of its blocks after its own. One that the sheet doesn't have
 *  comes last. */
function sorted(
  sheet: FileSheet,
  names: readonly string[],
  rankIn: RankIn,
  isBlock = false,
): string[] {
  const rank = rankIn(sheet, isBlock);
  const inside = new Map<number, string[]>();
  const all: { rank: Rank; name: string }[] = [];
  for (const name of names) {
    const own = rank(name);
    const block = own ? undefined : blockIn(sheet, name);
    if (block) inside.set(block.block, [...(inside.get(block.block) ?? []), block.rest]);
    else all.push({ rank: own ?? [GROUP.none], name });
  }
  for (const [block, rests] of inside) {
    const of = insideOf(sheet, block);
    const { name } = listOf(sheet, 'blocks')[block];
    const inOrder = of ? sorted(of, rests, rankIn, true) : rests;
    inOrder.forEach((rest, i) =>
      all.push({ rank: [GROUP.block, block, 1, i], name: `${name}.${rest}` }),
    );
  }
  return all.sort((a, b) => compared(a.rank, b.rank)).map(({ name }) => name);
}

/** Addresses in the order of the sheet: its values, nodes, transistors and components. */
export const inSheetOrder = (sheet: FileSheet, addresses: readonly string[]): string[] =>
  sorted(sheet, addresses, (of, isBlock) => {
    const nodes = [...nodesOf(of)];
    const required = Object.keys(of.required ?? {});
    const transistors = listOf(of, 'transistors').map((t) => t.name);
    const equations = listOf(of, 'equations').map((e) => e.name);
    const quantities = ['L', FINGER, ...QUANTITIES.filter((q) => q !== 'L')];
    return (address) => {
      const to = targetIn(of, address, isBlock);
      if (!to || !('path' in to)) return undefined;
      const [list, i] = to.path;
      if (list === 'params') return [GROUP.value, 0, Number(i)];
      if (list === 'elements') return [GROUP.component, Number(i)];
      if (equations.includes(address)) return [GROUP.value, 1, equations.indexOf(address)];
      const node = nodeOfVoltage(address);
      if (node !== undefined) return [GROUP.node, nodes.indexOf(node)];
      const [, name, quantity] = FIRST_PART.exec(address) ?? [];
      if (transistors.includes(name))
        return [GROUP.transistor, transistors.indexOf(name), quantities.indexOf(quantity)];
      // What is no name, such as a difference of two voltages, comes after the nodes.
      return [GROUP.node, nodes.length, required.indexOf(address)];
    };
  });

/** The ids of requirements in the order of the sheet. */
export const checksInOrder = (sheet: FileSheet, ids: readonly string[]): string[] =>
  sorted(sheet, ids, (of) => {
    const checks = listOf(of, 'checks').map((c) => c.id);
    return (id) => (checks.includes(id) ? [GROUP.value, checks.indexOf(id)] : undefined);
  });

/** The addresses of transistors and of blocks in the order of the sheet. An empty one is the whole sheet. */
export const partsInOrder = (sheet: FileSheet, addresses: readonly string[]): string[] =>
  sorted(sheet, addresses, (of) => (name) => {
    if (name === '') return [GROUP.value];
    const [list, i] = entryOf(of, 'part', name) ?? [];
    return list === 'transistors'
      ? [GROUP.transistor, i!]
      : list === 'blocks'
        ? [GROUP.block, i!, 0]
        : undefined;
  });
