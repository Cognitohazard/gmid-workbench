// The words of a comparison: one sentence for each difference, what each side has there, and the
// equations to look at again. The app and a script read the same words, and each name of the sheet or
// of the file is a segment of its own. No sentence says that an equation is right or wrong.

import { andLines, nm, quantityText, t, upperFirst, type Line } from '../sheet/describe';
import { PATH_SEP, namesOf, splitProvide, type SheetDoc } from '../sheet/types';
import {
  blocksOfComponent,
  deviceOfName,
  differencesIn,
  isSameCircuit,
  sizesDiffer,
  uncheckedDevices,
  uncheckedPorts,
  type ComparedComponent,
  type ComparedTransistor,
  type Comparison,
  type DeviceTypePair,
  type NodeDifference,
  type Size,
  type SizeDifference,
  type TerminalAt,
} from './compare';
import { equationsAt, sheetAt, type Reader } from './readers';

/** One difference as the reader is shown it. */
export interface DifferenceText {
  /** What differs, in one sentence. */
  readonly head: Line;
  /** What the sheet has there, and what the netlist has. */
  readonly sheet: readonly Line[];
  readonly netlist: readonly Line[];
  /** What to do, or what to look at again. */
  readonly look: readonly Line[];
}

/** How many words a list in a sentence may take before it counts the rest. */
const MAX_LIST = 9;
/** How many words a sentence may have. A name counts as one. */
const MAX_WORDS = 20;

const TERMINAL_WORDS = { d: 'drain', g: 'gate', s: 'source', b: 'body' } as const;
const plural = (word: string): string => (word === 'body' ? 'bodies' : `${word}s`);
const count = (n: number, word: string): string => `${n} ${n === 1 ? word : plural(word)}`;

const code = (text: string): Line => [{ kind: 'expr', text }];
const UNIT_OF: Readonly<Record<string, string>> = { R: 'Ω', C: 'F', L: 'H', V: 'V', I: 'A' };

/** A name of the netlist, as the file writes it. */
const inFile = (name: string): Line => [nm(name)];
/** A transistor of the sheet by its name. The device that a sheet sizes itself has none. */
export const transistorName = (name: string): Line => {
  const device = deviceOfName(name);
  return device ? [nm(name)] : t`the sheet's device${name.slice(device.length)}`;
};
/** A component of the sheet by its name, and the block that holds it. */
export const componentName = (full: string): Line => {
  const { blocks, name } = blocksOfComponent(full);
  return blocks.length ? t`${nm(name)} of ${nm(blocks.join(PATH_SEP))}` : [nm(name)];
};

/** A size with its unit, or the text of one that the file gives no number for. */
export const sizeText = (s: Size, unit: string): Line =>
  s.value === undefined ? code(s.text) : t`${quantityText(s.value, unit, 4)}`;

const ratioText = (r: number): string => `${quantityText(r, '1', 3)} ×`;

/** A component by its value and its nodes: `20 µA from vdd to vbn`. */
export function componentText(e: ComparedComponent, node: (key: string) => Line): Line {
  const [from, to = from] = e.nodes;
  const ends = t`from ${node(from)} to ${node(to)}`;
  return e.value ? t`${sizeText(e.value, UNIT_OF[e.kind] ?? '')} ${ends}` : ends;
}

const wordsIn = (l: Line): number =>
  l.reduce(
    (n, s) =>
      n + (s.kind === 'text' ? (s.text.match(/[^\s]*[\p{L}\p{N}][^\s]*/gu) ?? []).length : 1),
    0,
  );
/** A list that takes at most {@link MAX_LIST} words, and counts what it leaves out. */
function listed(items: readonly Line[]): Line {
  let n = items.length;
  const whole = (k: number): Line =>
    phrased(k < items.length ? [...items.slice(0, k), t`${String(items.length - k)} more`] : items);
  while (n > 1 && wordsIn(whole(n)) > MAX_LIST) n--;
  return whole(n);
}

/** Two device names without the library name that both start with, such as `sky130_fd_pr__`. */
function shortNames(a: string, b: string): [string, string] {
  const library = a.slice(0, a.lastIndexOf('__') + 2);
  return library.length > 2 && b.startsWith(library)
    ? [a.slice(library.length), b.slice(library.length)]
    : [a, b];
}

const commas = (ls: readonly Line[]): Line =>
  ls.reduce<Line>((acc, l, k) => (k ? t`${acc}, ${l}` : l), []);
const orLines = (ls: readonly Line[]): Line =>
  ls.length < 2 ? (ls[0] ?? []) : t`${commas(ls.slice(0, -1))} or ${ls[ls.length - 1]}`;
/** A list of phrases. Where one of them has an "and" of its own, a comma sets the last one apart, as
 *  in `the gates of a and b, and Cc`. */
const phrased = (ls: readonly Line[]): Line =>
  ls.length > 1 && ls.some((l) => l.some((s) => s.text.includes(' and ')))
    ? t`${commas(ls.slice(0, -1))}, and ${ls[ls.length - 1]}`
    : andLines(ls);

/** Terminals at one node as phrases: `the gates of ld1 and ld1o`, `Cc`. */
function phrases(at: readonly TerminalAt[]): Line[] {
  const of = (['g', 'd', 's', 'b'] as const).flatMap((k) => {
    const parts = [...new Set(at.filter((x) => x.terminal === k).map((x) => x.part))];
    const word = TERMINAL_WORDS[k];
    return parts.length
      ? [t`the ${parts.length > 1 ? plural(word) : word} of ${listed(parts.map(transistorName))}`]
      : [];
  });
  return [...of, ...at.filter((x) => x.terminal === 'end').map((x) => componentName(x.part))];
}

/** The lines of a part in the netlist, each up to its first named value: its nodes and its model. */
const quoted = (lines: readonly { text: string }[]): Line[] =>
  lines.map(({ text }) => code(text.split(/\s+\S+\s*=/)[0]));

/** The names of expressions, those of the sheet itself first. One name in several blocks is one item:
 *  `I_side of in, ld and ldr`. */
function readerNames(readers: readonly Reader[]): Line[] {
  const own = (r: Reader): Line => {
    const name = nm(r.label ?? r.name);
    return r.kind === 'check' ? t`the check ${name}` : [name];
  };
  const blocks = new Map<string, Reader[]>();
  for (const r of readers.filter((x) => x.block)) {
    const key = `${r.kind === 'check' ? 'check' : ''} ${r.name}`;
    blocks.set(key, [...(blocks.get(key) ?? []), r]);
  }
  return [
    ...readers.filter((r) => !r.block).map(own),
    ...[...blocks.values()].map(
      (rs) => t`${own(rs[0])} of ${andLines(rs.map((r) => [nm(r.block)]))}`,
    ),
  ];
}

/** The sentences that say which expressions read a part at these terminals. */
function lookAgain(doc: SheetDoc, at: readonly TerminalAt[], where: string): Line[] {
  if (!at.length) return [];
  const { direct, later } = equationsAt(doc, at);
  if (!direct.length) return [t`No equation reads a part ${where}.`];
  const one = direct.length === 1;
  return [
    t`Look at ${listed(readerNames(direct))} again, because ${one ? 'it reads' : 'they read'} a part ${where}.`,
    ...(later
      ? [
          t`${count(later, 'more result')} ${later === 1 ? 'reads' : 'read'} ${one ? 'it' : 'them'}.`,
        ]
      : []),
  ];
}

/** The expression that ties a size of a transistor to the size of another one, where the sheet writes
 *  it so: `K*bias__W`. It is that of the device, or the one that the sheet above passes to its block. */
function tieOf(doc: SheetDoc, part: string, of: 'W' | 'L', to: string): string | undefined {
  const path = deviceOfName(part).split(PATH_SEP).filter(Boolean);
  const above = path.slice(0, -1);
  const own = sheetAt(doc, path)?.givens?.[of];
  const block = sheetAt(doc, above)?.blocks?.find((b) => b.name === path[path.length - 1]);
  const passed = own === undefined ? undefined : block?.params?.[own];
  const reads = namesOf(passed).map((n) => splitProvide(n)?.[0]);
  return reads.some((b) => b && [...above, b].join(PATH_SEP) === deviceOfName(to))
    ? passed
    : undefined;
}

/** The sentence for each difference of a comparison, in the order to read them. `doc` is the sheet
 *  that was compared. */
export function differenceTexts(c: Comparison, doc: SheetDoc): DifferenceText[] {
  const byId = <T extends { id: string }>(xs: readonly T[]): ReadonlyMap<string, T> =>
    new Map(xs.map((x) => [x.id, x]));
  const sheet = byId(c.sheet);
  const netlist = byId(c.netlist);
  const sheetComponents = byId(c.components.sheet);
  const netlistComponents = byId(c.components.netlist);
  const nodes = new Map(c.nodes.map((n) => [n.key, n.name]));
  const inNetlist = (key: string): Line => [nm(nodes.get(key) ?? key)];
  const inSheet = (wire: string): Line => [nm(wire)];
  const sheetNode = new Map(c.nodePairs.map((p) => [p.netlist, p.sheet]));
  const supplies = new Set(c.ports.filter((p) => !p.signal).map((p) => p.port));
  const partner = new Map(c.pairs.map((p) => [p.sheet, p.netlist]));
  const found = new Set([...c.pairs, ...c.componentPairs].map((p) => p.sheet));

  /** Every terminal of the sheet at one of its nodes. */
  const atNode = (wire: string): TerminalAt[] => [
    ...c.sheet.flatMap((d) =>
      (['g', 'd', 's', 'b'] as const)
        .filter((k) => d.nodes[k] === wire)
        .map((terminal) => ({ part: d.id, terminal })),
    ),
    ...c.components.sheet
      .filter((e) => e.nodes.includes(wire))
      .map((e) => ({ part: e.id, terminal: 'end' as const })),
  ];

  const added = (id: string): DifferenceText => {
    const device = netlist.get(id);
    const part = device ?? netlistComponents.get(id)!;
    const known = (key: string): string[] => {
      const wire = sheetNode.get(key);
      return wire !== undefined && !supplies.has(wire) ? [wire] : [];
    };
    const ends = device
      ? (['d', 'g', 's'] as const).flatMap((k) =>
          known(device.nodes[k]).map((wire) => ({
            wire,
            text: t`a ${TERMINAL_WORDS[k]} at ${nm(wire)}`,
          })),
        )
      : [...new Set(netlistComponents.get(id)!.nodes.flatMap(known))].map((wire) => ({
          wire,
          text: t`a component at ${nm(wire)}`,
        }));
    return {
      head: t`${nm(id)} is only in the netlist.`,
      sheet: [t`no such part`],
      netlist: quoted(part.lines),
      look: [
        ...(device && c.unwired.length
          ? [
              t`It can be ${orLines(c.unwired.map(transistorName))}, which has no nodes in the sheet.`,
            ]
          : []),
        ...(ends.length
          ? [
              t`It adds ${andLines(ends.map((e) => e.text))}.`,
              ...lookAgain(doc, [...new Set(ends.map((e) => e.wire))].flatMap(atNode), 'there'),
            ]
          : []),
      ],
    };
  };

  const missing = (id: string): DifferenceText => {
    const d = sheet.get(id);
    return {
      head: upperFirst(
        c.read
          ? t`${d ? transistorName(id) : componentName(id)} is only in the sheet.`
          : t`${d ? transistorName(id) : componentName(id)} is only in the sheet, or in a line that was not read.`,
      ),
      sheet: [
        d
          ? t`${d.polarity}-channel, ${andLines(
              (['d', 'g', 's'] as const).map((k) => t`${TERMINAL_WORDS[k]} at ${nm(d.nodes[k])}`),
            )}`
          : componentText(sheetComponents.get(id)!, inSheet),
      ],
      netlist: [t`no such part`],
      look: [],
    };
  };

  const nodeText = (n: NodeDifference): DifferenceText => {
    const both = n.shared === 'sheet';
    const [name, far] = both ? [inSheet, inNetlist] : [inNetlist, inSheet];
    const [few, many] = [...n.groups].sort((a, b) => a.terminals.length - b.terminals.length);
    const joined = [
      t`node ${name(n.node)} has ${phrased(phrases([...few.terminals, ...many.terminals]))}`,
    ];
    const apart = [few, many].map(
      (g) =>
        t`node ${far(g.node)} has ${phrased(phrases(g.terminals))}${
          g.beside.length ? t`, with ${phrased(phrases(g.beside))}` : ''
        }`,
    );
    const between = n.between.map((id) => {
      const part = netlist.get(id) ?? netlistComponents.get(id);
      if (both && part) return t`${andLines(quoted(part.lines))} connects the two`;
      return t`${sheet.has(id) ? transistorName(id) : componentName(id)} connects the two`;
    });
    // At a supply, what did not move says nothing about what did.
    const at = both
      ? supplies.has(n.node)
        ? few.terminals
        : atNode(n.node)
      : [few, many].flatMap((g) => (supplies.has(g.node) ? g.terminals : atNode(g.node)));
    const other = both ? 'netlist' : 'sheet';
    const sharing = (who: Line): Line =>
      t`${who} share a node in the ${n.shared}, and not in the ${other}.`;
    const heads = [
      sharing(phrased(phrases([...few.terminals, ...many.terminals]))),
      sharing(phrased([...phrases(few.terminals), t`the rest of ${name(n.node)}`])),
      t`${name(n.node)} is one node in the ${n.shared} and two nodes in the ${other}.`,
    ];
    return {
      head: upperFirst(heads.find((h) => wordsIn(h) <= MAX_WORDS)!),
      sheet: both ? joined : [...apart, ...between],
      netlist: both ? [...apart, ...between] : joined,
      look: lookAgain(
        doc,
        at.filter((x) => found.has(x.part)),
        both ? 'at this node' : 'at one of these nodes',
      ),
    };
  };

  const misnamed = (wires: readonly string[]): DifferenceText => {
    const pairs = wires.map((w) => c.ports.find((p) => p.port === w)!);
    const holds = (key: string): Line => {
      const wire = sheetNode.get(key);
      const at = wire === undefined ? [] : phrases(atNode(wire));
      return t`node ${inNetlist(key)} has ${at.length ? phrased(at) : 'none of the parts that were found'}`;
    };
    return {
      head:
        wires.length > 1
          ? t`${andLines(wires.map(inSheet))} are exchanged.`
          : t`${nm(wires[0])} is on another node in the netlist.`,
      sheet: wires.map((w) => t`node ${nm(w)} has ${phrased(phrases(atNode(w)))}`),
      netlist: [...new Set(pairs.flatMap((p) => [p.named ?? p.node!, p.node!]))].map(holds),
      look: [
        wires.length > 1
          ? t`Exchange the names in the schematic or in the sheet.`
          : t`Correct the schematic, or choose the node of ${nm(wires[0])} in the list of ports.`,
      ],
    };
  };

  const otherDevice = (d: DeviceTypePair): DifferenceText => {
    const table = d.sheet ?? '';
    const [a, b] = shortNames(table, d.netlist);
    const one = d.parts.sheet.length === 1;
    const isOne = d.parts.netlist.length === 1;
    return {
      head: upperFirst(
        t`${listed(d.parts.sheet.map(transistorName))} ${one ? 'is' : 'are'} ${nm(a)} in the sheet and ${nm(b)} in the netlist.`,
      ),
      sheet: [t`sized on the table of ${nm(table)}`],
      netlist: [t`${listed(d.parts.netlist.map(inFile))} ${isOne ? 'is' : 'are'} ${nm(d.netlist)}`],
      look: [
        t`Size ${one ? 'it' : 'them'} on a table of ${nm(b)}, or change the device in the schematic.`,
      ],
    };
  };

  const sizeDifference = (d: SizeDifference): DifferenceText => {
    const [a, b] = [transistorName(d.part), transistorName(d.reference)];
    const drawn = [d.part, d.reference].flatMap((id) => netlist.get(partner.get(id) ?? '') ?? []);
    const own = [d.part, d.reference].flatMap((id) => sheet.get(id) ?? []);
    if (d.of === 'fingers') {
      const [wa, wb] = drawn.map((x) => sizeText(x.fingers![0].width, 'm'));
      return {
        head: upperFirst(
          t`${a} has fingers of ${wa} and ${b} of ${wb}, so their currents don't follow W.`,
        ),
        sheet: own.every((x) => x.W?.value !== undefined)
          ? [t`W of ${a} is ${ratioText(own[0].W!.value! / own[1].W!.value!)} ${b}`]
          : [],
        netlist: drawn.map(
          (x) =>
            t`${nm(x.id)} is ${andLines(
              x.fingers!.map((f) => t`${sizeText(f.count, '1')} × ${sizeText(f.width, 'm')}`),
            )}`,
        ),
        look: [t`Draw both with the same finger width.`],
      };
    }
    const of = d.of;
    const sizes = (xs: readonly ComparedTransistor[], name: (id: string) => Line): Line[] => [
      andLines(xs.map((x) => t`${name(x.id)} has ${sizeText(x[of]!, 'm')}`)),
    ];
    const tie = tieOf(doc, d.part, of, d.reference);
    return {
      head: upperFirst(
        d.relation === 'pair' || (of === 'L' && ratioText(d.ratio.sheet) === '1 ×')
          ? t`${a} and ${b} have the same ${of} in the sheet, and not in the netlist.`
          : t`${of} of ${a} is ${ratioText(d.ratio.sheet)} ${b} in the sheet and ${ratioText(d.ratio.netlist)} ${b} in the netlist.`,
      ),
      sheet: tie ? [code(`${of} = ${tie}`)] : sizes(own, transistorName),
      netlist: sizes(drawn, inFile),
      look: [],
    };
  };

  return [
    ...c.misnamed.map(misnamed),
    ...c.nodeDifferences.map(nodeText),
    ...c.onlyNetlist.map(added),
    ...c.extra.filter((x) => x.difference && x.side === 'netlist').map((x) => added(x.part)),
    ...c.onlySheet.map(missing),
    ...c.extra.filter((x) => x.difference && x.side === 'sheet').map((x) => missing(x.part)),
    ...c.deviceTypes.filter((d) => d.same === false).map(otherDevice),
    ...c.sizeDifferences.map(sizeDifference),
  ];
}

/** The parts that fit in more than one way: `tail and ld2 can each be M5 or M7.` */
export const undecidedText = (g: Comparison['undecided'][number]): Line =>
  upperFirst(
    t`${andLines(g.sheet.map(transistorName))} can ${g.sheet.length > 1 ? 'each ' : ''}be ${orLines(g.netlist.map(inFile))}.`,
  );

/** What to ask about two device names that can be one device: `Is nch_lvt in the sheet the same device
 *  as nch_lvt_mac in the netlist?` Without a table there is nothing to ask, and the text says so. */
export const deviceTypeText = (d: DeviceTypePair): Line =>
  d.sheet === undefined
    ? upperFirst(
        t`${listed(d.parts.sheet.map(transistorName))} ${d.parts.sheet.length === 1 ? 'has' : 'have'} no table, so the device is not compared.`,
      )
    : t`Is ${nm(d.sheet)} in the sheet the same device as ${nm(d.netlist)} in the netlist?`;

/** What was found, and what could not be compared, in sentences. */
export function foundTexts(c: Comparison): Line[] {
  const all = c.sheet.length;
  const found = all - c.onlySheet.length;
  const pairs = c.pairs.map((p) => ({
    sheet: c.sheet.find((d) => d.id === p.sheet)!,
    netlist: c.netlist.find((d) => d.id === p.netlist)!,
  }));
  const sized = pairs.flatMap((p) => {
    const differ = sizesDiffer(p.sheet, p.netlist);
    return differ === undefined ? [] : [{ id: p.sheet.id, differ }];
  });
  const other = sized.filter((x) => x.differ).length;
  const one = sized.length === 1 && transistorName(sized[0].id);
  const unsized = c.sheet.filter((d) => !d.W || !d.L);
  const size = unsized.every((d) => d.L) ? 'W' : 'W or L';
  const open = [
    ...new Set(
      c.notCompared.flatMap((r) =>
        r.missing.flatMap((m) => (m.side === 'netlist' ? [m.part] : [])),
      ),
    ),
  ];
  return [
    found < all
      ? t`${String(found)} of ${String(all)} transistors of the sheet are found.`
      : all === 1
        ? t`The transistor of the sheet is found.`
        : t`All ${String(all)} transistors of the sheet are found.`,
    ...(!sized.length
      ? []
      : one
        ? [other ? t`W or L of ${one} differs.` : t`W and L of ${one} are equal.`]
        : other === 0
          ? [t`W and L are equal in all ${String(sized.length)}.`]
          : [
              t`W or L differs in ${other === sized.length ? 'all' : `${other} of`} ${String(sized.length)}.`,
            ]),
    ...(unsized.length === 1
      ? [t`${transistorName(unsized[0].id)} has no ${size} yet, so its sizes are not compared.`]
      : unsized.length
        ? [
            t`${String(unsized.length)} of ${String(all)} transistors have no ${size} yet, so their sizes are not compared.`,
          ]
        : []),
    ...(open.length
      ? [
          t`${listed(open.map(inFile))} ${open.length === 1 ? 'has' : 'have'} no number for W or L, so ${open.length === 1 ? 'its' : 'their'} ratios are not compared.`,
        ]
      : []),
    ...c.unwired.map(
      (path) => t`${transistorName(path)} has no nodes in the sheet, so it is not compared.`,
    ),
  ].map(upperFirst);
}

/** The outcome in a few words, for the line under the checks. `same` is true only where nothing
 *  differs and nothing is left unchecked. */
export function comparisonOutcome(c: Comparison, file: string): { same: boolean; text: string } {
  if (c.state === 'another-circuit')
    return { same: false, text: `too different from ${file} to compare` };
  const n = differencesIn(c);
  if (n) return { same: false, text: `differs from ${file} in ${count(n, 'place')}` };
  if (c.undecidedDifference)
    return { same: false, text: `differs from ${file} in a place that is not decided` };
  if (isSameCircuit(c)) return { same: true, text: `same circuit as ${file}` };
  const ports = uncheckedPorts(c).length;
  const open = [
    ...(c.undecided.length ? ['not all transistors decided'] : []),
    ...(ports ? [`${count(ports, 'port')} not checked`] : []),
    ...(uncheckedDevices(c).length
      ? [`${count(uncheckedDevices(c).length, 'device type')} not checked`]
      : []),
    ...(c.notCompared.length || !c.sheet.every((d) => d.W && d.L)
      ? ['not all sizes compared']
      : []),
    ...(c.unwired.length ? [`${count(c.unwired.length, 'transistor')} without nodes`] : []),
    ...(c.read ? [] : ['not all lines read']),
  ];
  return { same: false, text: `same circuit as ${file}, ${open.join(', ')}` };
}
