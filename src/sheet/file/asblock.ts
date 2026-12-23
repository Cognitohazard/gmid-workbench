// What an old sheet has to know of a sheet that it uses as a block, read from the new file of that
// sheet. The converter asks it of each sheet that it has converted, and of each one that the library
// already has in the new format. Pure; zero DOM.

import type { LinedSheet } from '../lines';
import { GROUND, PROVIDE_SEP } from '../types';
import { expressionsOf, type Expression, type FileSheet, type FileSized } from './form';
import { MISMATCH, type Sized } from './mismatch';
import { nodeOfVoltage, reads, withDots } from './names';
import { readSheet } from './read';

/** Where a value of a block comes in from outside: the voltage of a port, or the current there. */
interface AtPort {
  readonly port: string;
  /** What the current is, such as `ref.id`. Absent for a voltage. */
  readonly current?: string;
}

export interface BlockSheet {
  /** The name in the new sheet of what an old parent reads as `block__name`. */
  readonly newName: (name: string) => string | undefined;
  /** The values that a parent can set. */
  readonly params: ReadonlySet<string>;
  /** The values that only the voltage or the current at a port reads. They count where the sheet is
   *  used alone, so a parent has none to set. */
  readonly atPort: ReadonlyMap<string, AtPort>;
  /** The transistors whose mismatch a parent can read, with what the sheet states of each. */
  readonly sized: readonly Sized[];
  /** The sheet as a part of the circuit of its parent. */
  readonly lines?: LinedSheet;
}

/** The sheet of a block. An old parent reads the quantities of the transistor `own` without its name. */
export function asBlock(file: FileSheet, own: string): BlockSheet {
  const provides = new Set(file.provides);
  return {
    newName: (name) =>
      [`${own}.${name}`, withDots(name), name.replaceAll(PROVIDE_SEP, '_')].find((as) =>
        provides.has(as),
      ),
    params: new Set(file.params?.map((p) => p.name)),
    atPort: valuesAtPorts(file),
    sized: (file.transistors ?? []).filter(
      (t): t is FileSized & Sized =>
        t.placed === undefined && MISMATCH.every((q) => provides.has(`${t.name}.${q}`)),
    ),
    lines: readSheet(inParent(file)).lines,
  };
}

function valuesAtPorts(file: FileSheet): Map<string, AtPort> {
  const { params = [], ports, imposed = {}, required = {}, elements = [], transistors = [] } = file;
  const outside: (AtPort & { value: Expression })[] = [
    ...Object.entries(imposed).map(([port, value]) => ({ port, value })),
    ...Object.entries(required).map(([left, value]) => ({
      port: nodeOfVoltage(left) ?? '',
      value,
    })),
    ...elements.flatMap((e) => {
      const port = e.kind === 'I' && e.testbench && e.between.find((node) => node !== GROUND);
      if (!port) return [];
      const by = transistors.find((t) => t.d === port);
      return [{ port, value: e.value, current: by ? `${by.name}.id` : e.name }];
    }),
  ];
  const others = expressionsOf(inParent(file));
  const found = new Map<string, AtPort>();
  for (const { name } of params) {
    const [first, ...more] = outside.filter(({ value }) => reads(String(value), name));
    if (!first || more.length || first.value !== name || !ports?.includes(first.port)) continue;
    const { value: _, ...at } = first;
    if (!others.some((x) => reads(String(x), name))) found.set(name, at);
  }
  return found;
}

/** A sheet without what belongs to its test bench: the marked parts and the voltages of its ports. */
function inParent(file: FileSheet): FileSheet {
  const { ports = [], imposed = {}, required = {}, elements, transistors, blocks } = file;
  const stays = (part: { testbench?: boolean }): boolean => !part.testbench;
  const inside = (node: string | undefined): boolean => !node || !ports.includes(node);
  return {
    ...file,
    imposed: Object.fromEntries(Object.entries(imposed).filter(([node]) => inside(node))),
    required: Object.fromEntries(
      Object.entries(required).filter(([left]) => inside(nodeOfVoltage(left))),
    ),
    elements: elements?.filter(stays) ?? [],
    transistors: transistors?.filter(stays) ?? [],
    blocks: blocks?.filter(stays) ?? [],
  };
}
