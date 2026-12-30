// The forms of the parts of a circuit: the fields that the form of each part shows, and the change of the sheet
// that each field makes.

import { GROUND, sheetFile, type DeviceLookup } from '@gmid/mostab-core';
import { bindingWords, listedBinding, type DeviceOption } from './families';
import type { BlockRow, OutsideRow, TransistorRow } from './filerows';
import { nodeName } from './labels';
import type { PartField } from './PartForm.svelte';

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;
type Path = sheetFile.EntryPath;
type Change = sheetFile.Change;
type Texts = Readonly<Record<string, string>>;

/** The devices that have a table, and the one that a transistor names. */
interface Tables {
  readonly devices: readonly DeviceOption[];
  readonly deviceOf: DeviceLookup;
}

/** The node that a typed name stands for. */
export const nodeOf = (text: string): string => (text.toLowerCase() === GROUND ? GROUND : text);
const TERMINALS = [
  ['d', 'drain'],
  ['g', 'gate'],
  ['s', 'source'],
  ['b', 'body'],
] as const;
const TYPES = [
  ['n', 'n-channel'],
  ['p', 'p-channel'],
] as const;
const REGIONS = [
  ['saturation', 'saturation'],
  ['triode', 'triode'],
  ['none', 'none', 'works in either region, so none is required'],
] as const;
const BOTH_WAYS = 'both ways';

/** The devices that a transistor can have. Without one, the calculation takes the active device or the
 *  one device of its type. */
function deviceField(
  { devices, deviceOf }: Tables,
  type: unknown,
  stored: string,
  of?: string,
): PartField {
  const binding = listedBinding(stored, deviceOf);
  const loaded = devices.filter((d) => d.type === undefined || d.type === type);
  const isListed = !binding || loaded.some((d) => d.binding === binding);
  return {
    key: of ?? 'device',
    label: of === undefined ? 'table' : `table of ${of}`,
    value: binding,
    options: [
      ['', 'automatic'],
      ...loaded.map((d) => [d.binding, d.label] as const),
      ...(isListed ? [] : [[binding, bindingWords(binding, deviceOf)] as const]),
    ],
  };
}

export const transistorFields = (
  t: Partial<Record<string, unknown>>,
  tables: Tables,
): PartField[] => [
  { key: 'name', label: 'name', value: String(t.name) },
  { key: 'type', label: 'type', value: String(t.type), options: TYPES },
  ...TERMINALS.map(([key, label]) => ({
    key,
    label,
    value: typeof t[key] === 'string' ? nodeName(t[key]) : '',
    isNode: true,
  })),
  // A second placement has the region and the device of the first one, and a direction of its own.
  ...('placed' in t
    ? []
    : [
        {
          key: 'region',
          label: 'region',
          value: String(t.region ?? 'saturation'),
          options: REGIONS,
        },
      ]),
  {
    key: 'conducts',
    label: 'conducts',
    value: t.bidirectional ? BOTH_WAYS : '',
    options: [
      ['', t.type === 'p' ? 'source to drain' : 'drain to source'],
      [BOTH_WAYS, BOTH_WAYS],
    ],
  },
  ...('placed' in t
    ? []
    : [deviceField(tables, t.type, typeof t.device === 'string' ? t.device : '')]),
];
/** Why a transistor can't conduct both ways: `sized` is the one that has its region. */
const regionFirst = (sized: string): Change => ({
  refused: `A current turns round only in triode. Set the region of ${sized} to triode or none first.`,
});

export const blockFields = (row: BlockRow, tables: Tables): PartField[] =>
  row.tables.map(({ way, type, device }) => deviceField(tables, type, device, way));

export const endFields = ([a, b]: readonly string[]): PartField[] => [
  { key: '0', label: 'from', value: a && nodeName(a), isNode: true },
  { key: '1', label: 'to', value: b && nodeName(b), isNode: true },
];

/** The name of a node, and the port that a feedback loop around it drives. */
export function nodeFields(pair: Pair, name: string): PartField[] {
  const { port, ports = [] } = sheetFile.feedbackOf(pair, name) ?? {};
  const inputs = [...new Set([...(port ? [port] : []), ...ports])];
  const feedback = {
    key: 'feedback',
    label: 'feedback to',
    value: port ?? '',
    options: [['', 'nothing'] as const, ...inputs.map((p) => [p, p] as const)],
  };
  return [{ key: 'name', label: 'name', value: name }, ...(inputs.length ? [feedback] : [])];
}

/** The two nodes of the component at `path`. */
export const endsOf = (file: FileSheet, path: Path): readonly string[] =>
  (sheetFile.at(file, [...path.slice(0, 2), 'between']) ?? []) as string[];

/** The first name with this letter that no part has. */
export function freeName(file: FileSheet, letter: string): string {
  const taken = new Set(
    (['transistors', 'elements', 'blocks'] as const).flatMap((list) =>
      sheetFile.listOf(file, list).map(({ name }) => name),
    ),
  );
  let i = 1;
  while (taken.has(`${letter}${i}`)) i++;
  return `${letter}${i}`;
}

export function setTransistor(pair: Pair, row: TransistorRow, key: string, text: string): Change {
  if (key === 'name') return sheetFile.rename(pair, 'part', row.name, text);
  if (key === 'device') return sheetFile.setTable(pair, [row.name], text);
  if (key === 'region') return setRegion(pair, row, text);
  if (key === 'conducts') {
    const isMarked = text === BOTH_WAYS;
    return isMarked && sheetFile.regionOf(pair.sheet, row.name) === 'saturation'
      ? regionFirst(row.entry.placed ?? row.name)
      : sheetFile.setBothWays(pair, row.name, isMarked);
  }
  if (key !== 'type') return sheetFile.setKey(pair, [...row.path, key], nodeOf(text));
  // A device of the other type can't stay.
  const without = sheetFile.setTable(pair, [row.name], '');
  return 'pair' in without ? sheetFile.setKey(without.pair, [...row.path, key], text) : without;
}

function setRegion(pair: Pair, { name, path }: TransistorRow, region: string): Change {
  if (region !== 'saturation') return sheetFile.setKey(pair, [...path, 'region'], region);
  const marked = sheetFile
    .listOf(pair.sheet, 'transistors')
    .find((t) => t.bidirectional && (t.name === name || t.placed === name));
  if (!marked) return sheetFile.setKey(pair, [...path, 'region'], undefined);
  return {
    refused: `${marked.name} conducts both ways, and a current turns round only in triode. Set it to one way first.`,
  };
}

export function setElement(
  pair: Pair,
  path: Path,
  name: string,
  key: string,
  text: string,
): Change {
  if (key === 'name') return sheetFile.rename(pair, 'part', name, text);
  return sheetFile.setKey(pair, [...path, 'between', Number(key)], nodeOf(text));
}

/** Whether a node that has a typed voltage supplies the circuit. */
export const supplyField = (
  { supplies = [] }: FileSheet,
  [node]: readonly string[],
): PartField => ({
  key: 'supply',
  label: 'supply',
  value: supplies.includes(node) ? 'yes' : 'no',
  options: [
    ['yes', 'yes'],
    ['no', 'no'],
  ],
});

function setSupply(pair: Pair, node: string, isSupply: boolean): Change {
  const others = (pair.sheet.supplies ?? []).filter((n) => n !== node);
  return sheetFile.setKey(pair, ['supplies'], isSupply ? [...others, node] : others);
}

export function setOutside(pair: Pair, row: OutsideRow, key: string, text: string): Change {
  if (key === 'supply') return setSupply(pair, row.nodes![0], text === 'yes');
  if (key !== 'word') return setElement(pair, row.path.slice(0, 2), row.part!, key, text);
  return sheetFile.typeWord(pair, row.path, text);
}

export function addTransistor(pair: Pair, texts: Texts): Change {
  const { name, type, d, g, s, b, region, conducts, device } = texts;
  if (conducts && region === 'saturation') return regionFirst(name);
  const added = sheetFile.add(pair, 'transistors', {
    name,
    type: type === 'p' ? 'p' : 'n',
    d: nodeOf(d),
    g: nodeOf(g),
    s: nodeOf(s),
    b: nodeOf(b),
    ...(region === 'triode' || region === 'none' ? { region } : {}),
    ...(conducts ? { bidirectional: true } : {}),
  });
  return 'pair' in added && device ? sheetFile.setTable(added.pair, [name], device) : added;
}

export const addComponent = (pair: Pair, { name, kind, 0: from, 1: to, place }: Texts): Change =>
  sheetFile.add(pair, 'elements', {
    name,
    kind: kind as sheetFile.FileElement['kind'],
    between: [nodeOf(from), nodeOf(to)],
    ...(place === 'outside' ? { testbench: true } : {}),
  });
