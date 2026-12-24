// The words of a comparison: one sentence for each difference, what each side has there, and the
// equations to look at again. The app and a script read the same words, and each name of the sheet or
// of the file is a segment of its own. No sentence says that an equation is right or wrong.

import { namesOf } from '../expr';
import { andLines, lineText, nm, quantityText, t, upperFirst, type Line } from '../sheet/describe';
import { asLines, inNamesOfSheet, type LinedSheet } from '../sheet/lines';
import { treeOf } from '../sheet/structure';
import { PATH_SEP, splitProvide, type SheetDoc } from '../sheet/types';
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
  type FingerDifference,
  type NodeDifference,
  type Size,
  type SizeDifference,
  type TerminalAt,
} from './compare';
import { equationsAt, pathOfBlocks, type Reader } from './readers';

/** One difference as a row of short cells, so that a reader sees both sides at once. */
export interface DifferenceRow {
  /** What differs: `gate of ld`, `W of tail`. */
  readonly what: Line;
  /** What the sheet has there, and what the netlist has. */
  readonly sheet: Line;
  readonly netlist: Line;
  /** The first expressions that read a part there, and how many more do. Absent where none does. */
  readonly look?: Line;
  /** Whether the head sentence of the difference says more than the row. */
  readonly headSaysMore: boolean;
}

/** One difference as the reader is shown it. */
export interface DifferenceText {
  readonly row: DifferenceRow;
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

/** Lines as a list that counts the rest: up to `whole` of them stand as they are, and of more than
 *  that the first `shown`. */
const counted = (items: readonly Line[], whole: number, shown: number): Line =>
  phrased(
    items.length > whole
      ? [...items.slice(0, shown), t`${String(items.length - shown)} more`]
      : items,
  );
/** Terminals as the cell of a row, in the order given: `gates of in and inr`, `gate of in and 3 more`. */
function terminalsCell(at: readonly TerminalAt[]): Line {
  const [a, b] = at;
  if (at.length === 2 && a.terminal === b.terminal && a.terminal !== 'end')
    return t`${plural(TERMINAL_WORDS[a.terminal])} of ${transistorName(a.part)} and ${transistorName(b.part)}`;
  const one = ({ part, terminal }: TerminalAt): Line =>
    terminal === 'end'
      ? componentName(part)
      : t`${TERMINAL_WORDS[terminal]} of ${transistorName(part)}`;
  return at.length ? counted(at.map(one), 2, 1) : t`no part that was found`;
}
/** Names as a short list: `V1, V4 and V2`, `l2, w2 and 9 more`. */
export const namesText = (names: readonly Line[]): Line => counted(names, 3, 2);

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

/** Which expressions read a part at these terminals, in sentences and as the short line of a row. */
function lookAgain(
  doc: LinedSheet,
  at: readonly TerminalAt[],
  where: string,
): { look: Line[]; short?: Line } {
  if (!at.length) return { look: [] };
  const { direct, later } = equationsAt(doc, at);
  if (!direct.length) return { look: [t`No equation reads a part ${where}.`] };
  const one = direct.length === 1;
  const first = [...direct]
    .sort((a, b) => Number(!!a.block) - Number(!!b.block))
    .slice(0, 2)
    .flatMap((r) => readerNames([r]));
  const rest = direct.length + later - first.length;
  const look = [
    t`Look at ${listed(readerNames(direct))} again, because ${one ? 'it reads' : 'they read'} a part ${where}.`,
    ...(later
      ? [
          t`${count(later, 'more result')} ${later === 1 ? 'reads' : 'read'} ${one ? 'it' : 'them'}.`,
        ]
      : []),
  ];
  return {
    look,
    short: t`look at ${phrased([...first, ...(rest ? [t`${count(rest, 'more result')}`] : [])])}`,
  };
}

/** The expression that ties a size of a transistor to the size of another one, where the sheet writes
 *  it so: `K*bias__W`. It is that of the device, or the one that the sheet above passes to its block. */
function tieOf(doc: LinedSheet, part: string, of: 'W' | 'L', to: string): string | undefined {
  const path = deviceOfName(part).split(PATH_SEP).filter(Boolean);
  const above = path.slice(0, -1);
  const { line, member } = treeOf(doc).levels.get(pathOfBlocks(path)) ?? {};
  const own = line?.states[of];
  const passed = line && inNamesOfSheet(line) ? own?.expr : own && member?.params?.[own.written];
  const reads = namesOf(passed).map((n) => splitProvide(n)?.[0]);
  return reads.some((b) => b && [...above, b].join(PATH_SEP) === deviceOfName(to))
    ? passed
    : undefined;
}

/** The sentence for each difference of a comparison, in the order to read them. `from` is the sheet
 *  that was compared. */
export function differenceTexts(c: Comparison, from: SheetDoc | LinedSheet): DifferenceText[] {
  const doc = asLines(from);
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

  const NO_PART = t`no such part`;
  const NOT_FOUND = t`not found`;
  const added = (id: string): DifferenceText => {
    const device = netlist.get(id);
    const component = netlistComponents.get(id);
    const part = (device ?? component)!;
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
      : [...new Set(component!.nodes.flatMap(known))].map((wire) => ({
          wire,
          text: t`a component at ${nm(wire)}`,
        }));
    const again = lookAgain(doc, [...new Set(ends.map((e) => e.wire))].flatMap(atNode), 'there');
    // A transistor of the sheet without nodes can be this one.
    const none = device && c.unwired.length ? NOT_FOUND : NO_PART;
    return {
      row: {
        what: [nm(id)],
        sheet: none,
        netlist: device
          ? t`${device.polarity}-channel transistor`
          : component?.value && component.nodes.length === 2
            ? componentText(component, inNetlist)
            : (quoted(part.lines)[0] ?? []),
        ...(again.short ? { look: again.short } : {}),
        headSaysMore: false,
      },
      head: t`${nm(id)} is only in the netlist.`,
      sheet: [none],
      netlist: quoted(part.lines),
      look: [
        ...(device && c.unwired.length
          ? [
              t`It can be ${orLines(c.unwired.map(transistorName))}, which has no nodes in the sheet.`,
            ]
          : []),
        ...(ends.length ? [t`It adds ${andLines(ends.map((e) => e.text))}.`, ...again.look] : []),
      ],
    };
  };

  const missing = (id: string): DifferenceText => {
    const d = sheet.get(id);
    const what = d ? transistorName(id) : componentName(id);
    const none = c.read ? NO_PART : NOT_FOUND;
    return {
      row: {
        what,
        sheet: d
          ? t`${d.polarity}-channel transistor`
          : componentText(sheetComponents.get(id)!, inSheet),
        netlist: none,
        headSaysMore: !c.read,
      },
      head: upperFirst(
        c.read
          ? t`${what} is only in the sheet.`
          : t`${what} is only in the sheet, or in a line that was not read.`,
      ),
      sheet: [
        d
          ? t`${d.polarity}-channel, ${andLines(
              (['d', 'g', 's'] as const).map((k) => t`${TERMINAL_WORDS[k]} at ${nm(d.nodes[k])}`),
            )}`
          : componentText(sheetComponents.get(id)!, inSheet),
      ],
      netlist: [none],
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
      t`${who} share a node in the ${n.shared}, not in the ${other}.`;
    const heads = [
      sharing(phrased(phrases([...few.terminals, ...many.terminals]))),
      sharing(phrased([...phrases(few.terminals), t`the rest of ${name(n.node)}`])),
      t`${name(n.node)} is one node in the ${n.shared} and two nodes in the ${other}.`,
    ];
    const again = lookAgain(
      doc,
      at.filter((x) => found.has(x.part)),
      both ? 'at this node' : 'at one of these nodes',
    );
    // Where one or two terminals sit apart from more others, the row says where they are on each side.
    // Otherwise it says that one node is two. It also says so where those few are at nodes of one name
    // on both sides, because the others are then the ones that moved.
    const apartFrom = few.terminals.length ? few : many;
    const isFew = few.terminals.length < Math.min(many.terminals.length, 3);
    const moved =
      isFew && lineText(name(n.node)).toLowerCase() !== lineText(far(apartFrom.node)).toLowerCase();
    const one = moved ? t`node ${name(n.node)}` : t`one node`;
    const split = moved
      ? t`node ${far(apartFrom.node)}`
      : t`nodes ${far(few.node)} and ${far(many.node)}`;
    return {
      row: {
        what: moved ? terminalsCell(apartFrom.terminals) : t`node ${name(n.node)}`,
        sheet: both ? one : split,
        netlist: both ? split : one,
        ...(again.short ? { look: again.short } : {}),
        headSaysMore: false,
      },
      head: upperFirst(heads.find((h) => wordsIn(h) <= MAX_WORDS)!),
      sheet: both ? joined : [...apart, ...between],
      netlist: both ? [...apart, ...between] : joined,
      look: again.look,
    };
  };

  const misnamed = (wires: readonly string[]): DifferenceText => {
    const pairs = wires.map((w) => c.ports.find((p) => p.port === w)!);
    /** The terminals at a node of the netlist, by the names of the sheet. */
    const atKey = (key: string): TerminalAt[] => {
      const wire = sheetNode.get(key);
      return wire === undefined ? [] : atNode(wire);
    };
    const holds = (key: string): Line => {
      const at = phrases(atKey(key));
      return t`node ${inNetlist(key)} has ${at.length ? phrased(at) : 'none of the parts that were found'}`;
    };
    /** One cell for all of these ports, with their terminals in the order of the ports. */
    const cell = (each: readonly (readonly TerminalAt[])[]): Line =>
      each.every((at) => at.length)
        ? terminalsCell(each.flat())
        : andLines(each.map(terminalsCell));
    return {
      row: {
        what: namesText(wires.map(inSheet)),
        sheet: cell(wires.map(atNode)),
        netlist: cell(pairs.map((p) => atKey(p.named ?? p.node!))),
        headSaysMore: false,
      },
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
      row: {
        what: t`device of ${counted(d.parts.sheet.map(transistorName), 2, 1)}`,
        sheet: [nm(a)],
        netlist: [nm(b)],
        headSaysMore: false,
      },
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

  /** How a transistor is drawn: `M1 is 4 × 1 µm`. */
  const fingersText = (x: ComparedTransistor, name: (id: string) => Line): Line =>
    t`${name(x.id)} is ${andLines(
      (x.fingers ?? []).map((f) => t`${sizeText(f.count, '1')} × ${sizeText(f.width, 'm')}`),
    )}`;

  const fingerDifference = ({
    sheet: own,
    netlist: widths,
    parts,
  }: FingerDifference): DifferenceText => {
    const inSheet = t`${quantityText(own, 'm', 4)}`;
    const [first, last] = [widths[0], widths.at(-1)!].map((w) => t`${quantityText(w, 'm', 4)}`);
    const drawn = widths.length > 1 ? t`${first} to ${last}` : first;
    const names = parts.sheet.map(transistorName);
    return {
      row: {
        what: t`finger width of ${counted(names, 2, 1)}`,
        sheet: inSheet,
        netlist: drawn,
        headSaysMore: false,
      },
      head: upperFirst(
        t`${listed(names)} ${names.length === 1 ? 'has' : 'have'} fingers of ${inSheet} in the sheet and of ${drawn} in the netlist.`,
      ),
      sheet: parts.sheet
        .flatMap((id) => sheet.get(id) ?? [])
        .map((x) => fingersText(x, transistorName)),
      netlist: parts.netlist
        .flatMap((id) => netlist.get(id) ?? [])
        .map((x) => fingersText(x, inFile)),
      look: [
        t`Draw fingers of about ${inSheet} in the schematic, or load tables for fingers of ${drawn}.`,
      ],
    };
  };

  const sizeDifference = (d: SizeDifference): DifferenceText => {
    const [a, b] = [transistorName(d.part), transistorName(d.reference)];
    const drawn = [d.part, d.reference].flatMap((id) => netlist.get(partner.get(id) ?? '') ?? []);
    const own = [d.part, d.reference].flatMap((id) => sheet.get(id) ?? []);
    if (d.of === 'fingers') {
      const [wa, wb] = drawn.map((x) => sizeText(x.fingers![0].width, 'm'));
      const inSheet = own[0]?.fingers?.[0].width;
      return {
        row: {
          what: t`finger width of ${a}`,
          sheet: inSheet ? sizeText(inSheet, 'm') : t`not stated`,
          netlist: t`${wa}, and ${wb} in ${b}`,
          headSaysMore: true,
        },
        head: upperFirst(
          t`${a} has fingers of ${wa} and ${b} of ${wb}, so their currents don't follow W.`,
        ),
        sheet: own.every((x) => x.W?.value !== undefined)
          ? [t`W of ${a} is ${ratioText(own[0].W!.value! / own[1].W!.value!)} ${b}`]
          : [],
        netlist: drawn.map((x) => fingersText(x, inFile)),
        look: [t`Draw both with the same finger width.`],
      };
    }
    const of = d.of;
    const sizes = (xs: readonly ComparedTransistor[], name: (id: string) => Line): Line[] => [
      andLines(xs.map((x) => t`${name(x.id)} has ${sizeText(x[of]!, 'm')}`)),
    ];
    const tie = tieOf(doc, d.part, of, d.reference);
    return {
      row: {
        what: t`${of} of ${a}`,
        sheet: t`${ratioText(d.ratio.sheet)} ${b}`,
        netlist: t`${ratioText(d.ratio.netlist)} ${b}`,
        headSaysMore: false,
      },
      head: upperFirst(
        d.relation === 'pair' || (of === 'L' && ratioText(d.ratio.sheet) === '1 ×')
          ? t`${a} and ${b} have the same ${of} in the sheet, not in the netlist.`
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
    ...c.fingerDifferences.map(fingerDifference),
  ];
}

/** The parts that fit in more than one way: `tail and ld2 can each be M5 or M7.` */
export const undecidedText = (g: Comparison['undecided'][number]): Line =>
  upperFirst(
    t`${andLines(g.sheet.map(transistorName))} can ${g.sheet.length > 1 ? 'each ' : ''}be ${orLines(g.netlist.map(inFile))}.`,
  );

/** What to ask about two device names that can be one device: `Is nch_lvt the same device as
 *  nch_lvt_mac?` The first is the table of the sheet, and the second the model of the netlist.
 *  Without a table there is nothing to ask, and the text says so. */
export const deviceTypeText = (d: DeviceTypePair): Line =>
  d.sheet === undefined
    ? upperFirst(
        t`${listed(d.parts.sheet.map(transistorName))} ${d.parts.sheet.length === 1 ? 'has' : 'have'} no table, so the device is not compared.`,
      )
    : t`Is ${nm(d.sheet)} the same device as ${nm(d.netlist)}?`;

/** The transistors that were found, those with sizes on both sides, and those whose sizes differ. */
function foundIn(c: Comparison) {
  const pairs = c.pairs.map((p) => ({
    sheet: c.sheet.find((d) => d.id === p.sheet)!,
    netlist: c.netlist.find((d) => d.id === p.netlist)!,
  }));
  const sized = pairs.flatMap((p) => {
    const differ = sizesDiffer(p.sheet, p.netlist);
    return differ === undefined ? [] : [{ id: p.sheet.id, differ }];
  });
  return {
    all: c.sheet.length,
    found: c.sheet.length - c.onlySheet.length,
    paired: pairs.length,
    sized,
    other: sized.filter((x) => x.differ).length,
  };
}

/** What of the transistors could not be compared, in sentences. */
export function notComparedTexts(c: Comparison): Line[] {
  const all = c.sheet.length;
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

/** What was found, and what could not be compared, in sentences. */
export function foundTexts(c: Comparison): Line[] {
  const { all, found, sized, other } = foundIn(c);
  const one = sized.length === 1 && transistorName(sized[0].id);
  return [
    ...[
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
    ].map(upperFirst),
    ...notComparedTexts(c),
  ];
}

const allOf = (n: number): string => (n === 2 ? 'both' : `all ${n}`);
const foundOf = (n: number, all: number): string =>
  n < all ? `${n} of ${all} found` : all === 1 ? 'found' : `${allOf(all)} found`;

/** The transistors in a few words: `all 6 found, W or L differs in 2 of 6`. It counts what could not
 *  be compared, and {@link notComparedTexts} has the reasons. */
export function transistorsSummary(c: Comparison): string {
  const { all, found, paired, sized, other } = foundIn(c);
  const without = paired - sized.length;
  const devices = c.deviceTypes
    .filter((d) => d.sheet === undefined)
    .reduce((n, d) => n + d.parts.sheet.length, 0);
  const of = other && other < sized.length ? `${other} of ${sized.length}` : allOf(sized.length);
  const where = all === 1 ? '' : ` in ${of}`;
  return [
    foundOf(found, all),
    ...(sized.length ? [`${other ? 'W or L differs' : 'W and L equal'}${where}`] : []),
    ...(without
      ? [without === paired ? 'sizes not compared' : `sizes of ${without} not compared`]
      : []),
    ...(devices ? [`device of ${devices} not compared`] : []),
    ...(c.unwired.length ? [`${c.unwired.length} without nodes in the sheet`] : []),
  ].join(', ');
}

/** The ports in a few words: `all 5 found, 2 not checked`. */
export function portsSummary(c: Comparison): string {
  const open = uncheckedPorts(c).length;
  const found = c.ports.filter((p) => p.by !== 'none').length;
  return `${foundOf(found, c.ports.length)}${open ? `, ${open} not checked` : ''}`;
}

/** The sources and loads that only one side has and that are no difference:
 *  `CL only in the sheet, V1 and V2 only in the netlist`. */
export function extraSummary(c: Comparison): Line {
  const on = (side: 'sheet' | 'netlist'): Line[] => {
    const names = c.extra
      .filter((x) => !x.difference && x.side === side)
      .map((x) => (side === 'sheet' ? componentName(x.part) : inFile(x.part)));
    return names.length ? [t`${namesText(names)} only in the ${side}`] : [];
  };
  return commas([...on('sheet'), ...on('netlist')]);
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
