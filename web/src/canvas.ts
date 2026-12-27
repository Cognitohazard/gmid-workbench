// The circuit of a sheet file as the canvas shows it: the list that the drawing is made from, and what each
// part and each node of the drawing shows and leads to.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  ELEMENT_UNITS,
  GROUND,
  nodeVoltageName,
  sheetFile,
  type Circuit,
  type Part,
  type SheetElement,
} from '@gmid/mostab-core';
import { idOf, nodeRowId, type FieldView, type Item } from './filefields';
import {
  flowsText,
  noValueWords,
  type FileRows,
  type OutsideRow,
  type ShownValue,
} from './filerows';
import type { FileValues } from './filevalues';
import { escapeHtml, htmlPlain } from './labels';

/** What the canvas shows at each transistor. */
export const SHOWS = ['headroom', 'gm_id', 'id', 'W', 'off'] as const;
export type Show = (typeof SHOWS)[number];

/** The most letters of a number at a part and at a node, such as `762.8 nm` and `900 mV`, and at a transistor
 *  that conducts both ways, whose current can have a sign, such as `−112.3 µA`. They have the mean width of a
 *  letter, and a point and a space are narrower. */
const ROOM = { part: 7, node: 6, signed: 9 } as const;

type TransistorPart = Extract<Part, { readonly g: string }>;

export interface CanvasCircuit extends Circuit {
  /** The current sources that stand as a value at their port, each by the name of that port. A bias current
   *  comes from outside, so the port says all of it: `IB 5 µA`. */
  readonly fed: ReadonlyMap<string, string>;
  /** The parts that name too few nodes to be drawn. */
  readonly undrawn: readonly Item[];
}

/** What a part or the name of a node shows on the canvas. */
export interface CanvasLook {
  /** The id of the row that it leads to. */
  readonly row?: string;
  /** Whether something of it is left to set. */
  readonly isLeft: boolean;
  /** Whether something of it is to correct. */
  readonly isWrong: boolean;
  /** Whether its row has a note about the direction of its current. */
  readonly isNoted: boolean;
  /** Whether it stands outside the circuit, as a load does. */
  readonly isOutside: boolean;
  /** The number at it. Absent where no number belongs there. */
  readonly value?: ShownValue;
  /** Whether it has less headroom than the sheet asks for. */
  readonly isShort: boolean;
  /** What it is, for a screen reader, and what else there is to know about it. */
  readonly name: string;
  readonly notes: readonly string[];
}

/** The transistors that conduct both ways, also those inside a block. */
const bothWaysIn = ({ transistors, blocks }: sheetFile.LinedSheet): string[] => [
  ...transistors.filter((t) => t.bothWays).map((t) => t.name),
  ...blocks.flatMap(({ name, doc }) => (doc ? bothWaysIn(doc).map((t) => `${name}.${t}`) : [])),
];

/** Whether a part shows a number. A part without a law and a box have none. */
const hasValue = (p: Part): boolean => 'g' in p || ('between' in p && p.kind !== 'D');

/** The circuit with the words of the rows and room for the numbers. `lines` are those of the file that the
 *  rows are of. The drawing depends on the connections and the words, and on no number. */
export function canvasCircuit(lines: sheetFile.LinedSheet, rows: FileRows): CanvasCircuit {
  const { parts, ports, undrawn } = sheetFile.circuitOf(lines);
  const outside = new Map(rows.outside.flatMap((r) => (r.part ? [[r.part, r] as const] : [])));
  const place = placesOf(rows).partAt;

  const held = new Set([GROUND, ...rows.outside.filter((r) => !r.part).map((r) => r.path[1])]);
  const fed = new Map<string, string>();
  for (const p of parts) {
    if (!('between' in p) || !/^(bias|tail) current$/.test(outside.get(p.name)?.use ?? ''))
      continue;
    const [port, ...others] = p.between.filter((node) => !held.has(node));
    if (!others.length && ports.includes(port) && !fed.has(port)) fed.set(port, p.name);
  }
  const atPort = new Set(fed.values());
  const signed = new Set(bothWaysIn(lines));
  return {
    parts: parts
      .filter((p) => !atPort.has(p.name))
      .map((p) => {
        if (p.kind === 'box') return p;
        const word = outside.get(p.name)?.word;
        return {
          ...p,
          ...(hasValue(p) ? { room: signed.has(p.name) ? ROOM.signed : ROOM.part } : {}),
          ...(word === undefined ? {} : { label: word }),
        };
      }),
    ports,
    fed,
    rooms: Object.fromEntries(
      ports.filter((w) => w !== GROUND).map((w) => [w, fed.has(w) ? ROOM.part : ROOM.node]),
    ),
    undrawn: undrawn.map((name) => ({ nameHtml: escapeHtml(name), to: place(name)?.row ?? '' })),
  };
}

/** The row of a part or a node, with the fields that can be left to set in it. */
interface Place {
  readonly row: string;
  readonly fields: readonly (FieldView | undefined)[];
  /** The field that holds its value. A transistor and a block have none. */
  readonly field?: FieldView;
  readonly outside?: OutsideRow;
}

interface Places {
  /** The row of a part. One inside a block has that of the block. */
  readonly partAt: (name: string) => Place | undefined;
  readonly nodes: ReadonlyMap<string, Place>;
}

export function placesOf(rows: FileRows): Places {
  const outsideAt = (outside: OutsideRow): Place => ({
    row: idOf(outside.path.slice(0, 2)),
    fields: [outside.field, outside.range?.min, outside.range?.max],
    field: outside.field,
    outside,
  });
  const parts = new Map<string, Place>([
    ...rows.groups.flatMap(({ rows }) =>
      rows.map(({ name, path, length, width, setBy }): [string, Place] => [
        name,
        {
          row: idOf(path),
          fields: [
            typeof length === 'string' ? undefined : length,
            width?.factor,
            ...setBy.map((s) => s.field),
          ],
        },
      ]),
    ),
    ...rows.outside.flatMap((row): [string, Place][] =>
      row.part === undefined ? [] : [[row.part, outsideAt(row)]],
    ),
    ...rows.components.map(({ name, path, field }): [string, Place] => [
      name,
      { row: idOf(path), fields: [field], field },
    ]),
    ...rows.blocks.map(({ name, path, fields }): [string, Place] => [
      name,
      { row: idOf(path), fields },
    ]),
  ]);
  const nodes = new Map<string, Place>([
    ...rows.outside.flatMap((row): [string, Place][] =>
      row.part === undefined ? [[String(row.path[1]), outsideAt(row)]] : [],
    ),
    ...rows.nodes.flatMap((row): [string, Place][] =>
      row.outside
        ? []
        : [[row.name, { row: nodeRowId(row.name), fields: [row.field], field: row.field }]],
    ),
  ]);
  return { partAt: (name) => parts.get(name) ?? parts.get(name.split('.')[0]), nodes };
}

/** Stands at a number that the calculation says nothing about. */
const NOT_CALCULATED: ShownValue = { waitsFor: [] };

export interface CanvasLooks {
  /** Each part of the drawing, by its name. */
  readonly parts: ReadonlyMap<string, CanvasLook>;
  /** Each node that has a row, or that only the test bench has. */
  readonly nodes: ReadonlyMap<string, CanvasLook>;
}

/** What each part and each node shows. A value that is left to set has no number and says what is left. */
export function canvasLooks(
  { parts, fed }: CanvasCircuit,
  rows: FileRows,
  values: FileValues,
  show: Show,
): CanvasLooks {
  const { partAt, nodes } = placesOf(rows);

  const unsupported = new Set(rows.unsupported.map(({ nameHtml }) => htmlPlain(nameHtml)));

  /** The number that a field holds. */
  const numberIn = (view: FieldView | undefined): Pick<CanvasLook, 'value'> => {
    if (!view || view.state === 'empty') return {};
    const { number } = view;
    const typed = number === undefined ? undefined : { html: escapeHtml(number) };
    return { value: typed ?? values.valueIn(view) ?? NOT_CALCULATED };
  };

  /** The messages at the row of a part or a node, each as text. One is empty where its words stand at
   *  another row. */
  const mistakesAt = ({ row, fields }: Place): string[] =>
    [...rows.messages].flatMap(([id, { html }]) =>
      id === row || id.startsWith(`${row}.`) || fields.some((f) => f?.id === id)
        ? [htmlPlain(html)]
        : [],
    );

  const lookOf = (
    place: Place | undefined,
    name: string,
    {
      value,
      isShort = false,
      notes = [],
    }: Partial<Pick<CanvasLook, 'value' | 'isShort' | 'notes'>>,
  ): CanvasLook => {
    const left = place?.fields.filter((f) => f?.isLeft).map((f) => htmlPlain(f!.labelHtml)) ?? [];
    const mistakes = place ? mistakesAt(place) : [];
    const own = rows.directionNotes
      .filter(({ part }) => part === name)
      .map(({ message }) => htmlPlain(message.html));
    return {
      row: place?.row,
      isLeft: left.length > 0,
      isWrong: mistakes.length > 0,
      isNoted: own.length > 0,
      isOutside: place?.outside?.part !== undefined,
      value,
      isShort,
      name,
      notes: [
        ...mistakes.filter(Boolean),
        ...own,
        ...(left.length
          ? [`left to set: ${left.join(', ')}`]
          : value && !('html' in value)
            ? [noValueWords(value)]
            : []),
        ...notes,
      ],
    };
  };

  /** What stands at a transistor. One that is short of headroom says so with every choice of `show`. */
  const transistorLook = ({ name, kind, d, g, s }: TransistorPart): CanvasLook => {
    const flows =
      values.voltages.saturationOf(name)?.isAgainst &&
      sheetFile.againstDrawing({ nodes: { d, s }, polarity: kind === 'p' ? 'p' : 'n' });
    const isDiode = d === g;
    const headroom = isDiode ? undefined : values.headroomFor(name);
    const short = headroom?.shortOfHtml;
    const quantity = show === 'off' && short !== undefined ? 'headroom' : show;
    const value =
      quantity === 'off'
        ? undefined
        : quantity === 'headroom'
          ? headroom && (headroom.value ?? NOT_CALCULATED)
          : (values.valueFor(`${name}.${quantity}`) ?? NOT_CALCULATED);
    const has = headroom?.value && 'html' in headroom.value ? htmlPlain(headroom.value.html) : '';
    return lookOf(partAt(name), name, {
      value,
      isShort: short !== undefined,
      notes: [
        ...(short === undefined ? [] : [`headroom ${has}, and it needs ${htmlPlain(short)}`]),
        ...(isDiode && show === 'headroom' ? ['diode-connected, so it is in saturation'] : []),
        ...(flows ? [flowsText(flows)] : []),
      ],
    });
  };

  const partLooks = parts.map((p): [string, CanvasLook] => {
    if ('g' in p) return [p.name, transistorLook(p)];
    const place = partAt(p.name);
    const outside = place?.outside;
    // The row of a block has no field for the value of a component inside it.
    const kind =
      'between' in p && p.kind in ELEMENT_UNITS ? (p.kind as SheetElement['kind']) : undefined;
    return [
      p.name,
      lookOf(place, outside?.word ?? p.name, {
        ...(kind && !place?.field
          ? { value: values.componentFor(p.name, kind) ?? NOT_CALCULATED }
          : numberIn(place?.field)),
        notes: [
          ...(outside ? [`${p.name} in the netlist`] : []),
          ...(unsupported.has(p.name) ? ['not supported'] : []),
        ],
      }),
    ];
  });

  const nodeLooks = [...nodes].map(([node, own]): [string, CanvasLook] => {
    const source = fed.get(node);
    const place = (source !== undefined && partAt(source)) || own;
    const { field, outside } = place;
    const calculated = values.valueFor(nodeVoltageName(node)) ?? NOT_CALCULATED;
    const look = lookOf(place, node, {
      ...(field ? numberIn(field) : { value: calculated }),
      notes: outside ? [source === undefined ? outside.word : `${outside.word} ${source}`] : [],
    });
    return [node, { ...look, isOutside: false }];
  });
  // A node without a row has no part of the circuit on it. The lines there are as grey as the parts.
  const inCircuit = new Set<string>([GROUND, ...nodes.keys()]);
  const outside = parts
    .flatMap((p) => ('between' in p ? p.between : []))
    .filter((node) => !inCircuit.has(node) && !node.includes('.'));
  return {
    parts: new Map(partLooks),
    nodes: new Map([
      ...nodeLooks,
      ...outside.map((node): [string, CanvasLook] => [
        node,
        { ...lookOf(undefined, node, {}), isOutside: true },
      ]),
    ]),
  };
}
