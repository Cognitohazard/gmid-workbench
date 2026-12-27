// What stands under the row of a transistor whose current flows, or may flow, against the way that the sheet draws
// it, and what corrects one that can't conduct both ways.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import { lineText, sheetFile, type DirectionNote } from '@gmid/mostab-core';
import { idOf, type Message } from './filefields';
import { escapeHtml } from './labels';

const { at, entryOf } = sheetFile;

type Pair = sheetFile.Pair;
type AnyTransistor = Partial<sheetFile.FileSized & sheetFile.FilePlaced>;

/** What the designer should know about a part, which stands under the row with the id `row`. */
export interface PartNote {
  readonly part: string;
  readonly row: string;
  readonly message: Message;
  /** It says why the part has no size, so the banner leaves out the finding about that. */
  readonly isReason?: true;
}

/** What corrects a transistor that can't conduct both ways. Another region helps only one that can have the mark,
 *  and a second placement has the region of the first one. */
export function markFixes(pair: Pair, path: sheetFile.EntryPath): Message['fixes'] {
  const row = path.slice(0, 2);
  const t = at(pair.sheet, row) as AnyTransistor;
  const canMark = !sheetFile.conductsOneWay({ diode: t.diode, nodes: t });
  return [
    ...(canMark && t.placed === undefined
      ? [
          {
            html: 'require triode',
            change: () => sheetFile.setKey(pair, [...row, 'region'], 'triode'),
          },
        ]
      : []),
    {
      html: 'remove the mark',
      change: () => sheetFile.setBothWays(pair, String(t.name), false),
    },
  ];
}

/** The note at each transistor whose current flows, or may flow, against the drawing. The mark for both ways
 *  belongs to the sheet that has the transistor, so a transistor of a block has no button here. */
export function directionMessages(
  pair: Pair,
  file: sheetFile.FileSheet,
  directions: readonly DirectionNote[],
): PartNote[] {
  return directions.flatMap(({ device, says, flows, helps, isReason }): PartNote[] => {
    const [name, ...inside] = device.split('.');
    const path = entryOf(file, 'part', name);
    if (!path) return [];
    const note = (fixes: Message['fixes']): PartNote[] => [
      {
        ...{ part: device, row: idOf(path), isReason },
        message: { html: escapeHtml(lineText(says)), fixes },
      },
    ];
    if (inside.length) return note([]);
    const t = at(file, path) as AnyTransistor;
    // The result can be older than the sheet. A note about a transistor with the mark has nothing that helps.
    const now = sheetFile.againstDrawing({ nodes: t, polarity: t.type });
    const isOfNow = now?.from === flows.from && now.to === flows.to;
    if (!isOfNow || helps.length > 0 === !!t.bidirectional) return [];
    const isSaturated = sheetFile.regionOf(file, name) === 'saturation';
    const canMark = helps.includes('mark') && (!isSaturated || t.placed === undefined);
    return note([
      ...(helps.includes('swap')
        ? [{ html: 'swap drain and source', change: () => sheetFile.swapEnds(pair, name) }]
        : []),
      ...(canMark
        ? [
            {
              html: `mark as conducting both ways${isSaturated ? ', in triode' : ''}`,
              change: () => sheetFile.setBothWays(pair, name, true),
            },
          ]
        : []),
    ]);
  });
}
