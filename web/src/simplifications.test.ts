import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { opened, ota, shown } from './filevalues.fixtures';
import { htmlPlain } from './labels';
import { made, pairOf } from './pairs.fixtures';
import {
  drainOfDesign,
  freePlaces,
  ignoredIn,
  movedTo,
  placesToCover,
  statedPlaces,
  withoutStatement,
  type CoveredPlace,
} from './simplifications';

type FileSheet = sheetFile.FileSheet;

const IGNORED = 'no-channel-length-modulation';
const names = (places: readonly CoveredPlace[]): string[] => places.map(({ name }) => name);
const place = (file: FileSheet, name: string): CoveredPlace =>
  placesToCover(file).find((p) => p.name === name)!;

/** The OTA with its tail current source in a block. */
const withBlock = (): FileSheet => {
  const { transistors = [], ...rest } = ota();
  const M5 = transistors[4];
  return {
    ...rest,
    transistors: transistors.slice(0, 4),
    blocks: [
      { name: 'tail', ref: 'source', ports: { d: 'tail', vb: 'vb' }, params: { I: 'I_tail' } },
    ],
    sheets: [
      {
        name: 'source',
        sheet: {
          formatVersion: 3,
          title: 'source',
          params: [{ name: 'I', owner: 'spec', value: 1e-5, unit: 'A' }],
          ports: ['d', 'vb'],
          transistors: [{ ...M5, d: 'd', g: 'vb', id: 'I' }],
        },
      },
    ],
  } as unknown as FileSheet;
};

describe('where drain effects are ignored', () => {
  it('is the whole sheet, a block or a transistor', () => {
    const file = withBlock();
    expect(placesToCover(file).map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      'sheet the whole sheet',
      'block tail',
      ...['M1', 'M2', 'M3', 'M4'].map((name) => `transistor ${name}`),
    ]);
    // M3 is diode-connected, so its V_DS is its V_GS already.
    expect(names(freePlaces(file))).toEqual(['the whole sheet', 'tail', 'M1', 'M2', 'M4']);
    expect(statedPlaces(file)).toEqual([]);
  });

  it('leaves out a second placement, which has the statement of the first one', () => {
    const [M1] = ota().transistors!;
    const second = { ...M1, name: 'M9', placed: 'M1', L: undefined, gm_id: undefined };
    const file = ota({ transistors: [...ota().transistors!, second] });
    expect(names(placesToCover(file))).not.toContain('M9');
  });

  it('changes with each edit, and an edit leaves the rest of the sheet as it is', () => {
    const pair = pairOf(withBlock());
    const [whole, tail, M2] = ['the whole sheet', 'tail', 'M2'].map((name) =>
      place(pair.sheet, name),
    );
    const ignored = made(ignoredIn(pair, whole));
    expect(ignored.sheet).toEqual(pair.sheet);
    expect(sheetFile.filled(ignored).simplifications).toEqual([IGNORED]);

    const typed = made(ignoredIn(ignored, whole, 0.6));
    expect(sheetFile.filled(typed).simplifications).toEqual([{ name: IGNORED, vds: 0.6 }]);

    const inBlock = sheetFile.filled(made(movedTo(typed, whole, tail)));
    expect(inBlock.simplifications).toBeUndefined();
    expect(inBlock.blocks![0].simplifications).toEqual([{ name: IGNORED, vds: 0.6 }]);

    const inM2 = made(movedTo(made(movedTo(typed, whole, tail)), tail, M2));
    expect(names(statedPlaces(sheetFile.filled(inM2)))).toEqual(['M2']);
    expect(names(freePlaces(sheetFile.filled(inM2)))).not.toContain('M2');
    expect(made(withoutStatement(inM2, M2))).toEqual(pair);
  });

  it('shows a typed V_DS without a sign, also that of a p-channel transistor', () => {
    const [M1, M2, M3, M4, M5] = ota().transistors!;
    const at = (vds?: number | string): string[] => {
      const simplifications = [vds === undefined ? IGNORED : { name: IGNORED, vds }];
      const { rows } = opened(ota({ transistors: [M1, M2, M3, { ...M4, simplifications }, M5] }));
      return rows.simplified.map(({ held }) => `${htmlPlain(held.labelHtml)}: ${held.text}`);
    };
    expect(at()).toEqual(['VDS held in M4: ']);
    expect(at(-0.6)).toEqual(['VDS held in M4: 600 m']);
    expect(at('VDD/3')).toEqual(['VDS held in M4: VDD/3']);
  });

  it('says at the field that a V_DS can only be held at a typed value', () => {
    const { rows } = opened(ota({ simplifications: [{ name: IGNORED, vds: 'V(tail)' }] }));
    expect(rows.toCorrect.map(({ nameHtml }) => htmlPlain(nameHtml))).toEqual([
      'VDS held in the whole sheet',
    ]);
    expect(rows.messages.get('simplifications.0.vds')?.html).toBe(
      'The tool calculates V(tail), so only a typed value can stand here.',
    );
  });
});

describe('the V_DS that a typed value starts at', () => {
  it('is the size that the first transistor of the place has in the design', () => {
    const { counted, values } = shown(ota());
    const start = (name: string) =>
      drainOfDesign(counted.lines, place(counted.file, name), values.numberOf);
    const size = (name: string): number =>
      Number(Math.abs(values.numberOf(`${name}.vds`)!).toPrecision(3));
    expect(start('M4')).toBe(size('M4'));
    expect(start('M4')).toBeGreaterThan(0);
    expect(start('the whole sheet')).toBe(size('M1'));
  });

  it('is that of a transistor inside the block, and none without a design', () => {
    const { lines } = opened(withBlock()).counted;
    const of = { path: ['blocks', 0], kind: 'block', name: 'tail' } as const;
    const read: string[] = [];
    const none = drainOfDesign(lines, of, (name) => void read.push(name));
    expect(none).toBeUndefined();
    expect(read).toEqual(['tail.M5.vds']);
  });
});
