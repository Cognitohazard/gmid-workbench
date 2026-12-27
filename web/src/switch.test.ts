// What the Design tab shows of a switch: closed without a current, off, and of a transistor that lacks a load.

import { describe, expect, it } from 'vitest';
import type { sheetFile } from '@gmid/mostab-core';
import { linesOf, shown, wired, words } from './filevalues.fixtures';
import { openEntries } from './filerows';
import { htmlPlain } from './labels';

type FileSheet = sheetFile.FileSheet;

/** A track-and-hold with its clock at `ck`. The voltage of its output is typed where `out` has one. */
const trackAndHold = (
  { ck, out }: { ck: number; out?: number },
  transistor: object = {},
): FileSheet =>
  ({
    ...{ formatVersion: 3, title: 'track-and-hold', ports: ['in', 'ck'] },
    imposed: { in: 0.6, ck, ...(out === undefined ? {} : { out }) },
    transistors: [
      { ...wired('M1', 'n', 'in ck out gnd'), L: 5e-7, W: 1e-6, region: 'triode', ...transistor },
    ],
    elements: [{ name: 'CH', kind: 'C', between: ['out', 'gnd'], value: 1e-12 }],
  }) as FileSheet;

const openIn = ({ rows }: ReturnType<typeof shown>): string | undefined => {
  const open = openEntries(rows);
  if (!open) return undefined;
  const names = open.items.map(({ quantityHtml, nameHtml }) =>
    htmlPlain(quantityHtml ? `${quantityHtml} of ${nameHtml}` : nameHtml),
  );
  return `${open.kind}: ${names.join(', ')}`;
};

describe('a closed switch without a current', () => {
  it('names the node that gives the voltage of its output', () => {
    const { values } = shown(trackAndHold({ ck: 1.5 }));
    expect(values.voltages.voltageOf('out')).toBe(0.6);
    expect(['in', 'ck', 'out'].map(values.restsOn)).toEqual([undefined, undefined, 'in']);
  });

  it('says in the list of a number that no current flows', () => {
    const { values } = shown(trackAndHold({ ck: 1.5 }));
    const listOf = (name: string) => {
      const value = values.valueFor(name);
      return value && 'html' in value && value.list ? linesOf(value.list()!) : undefined;
    };
    expect(listOf('V(out)')).toEqual([
      'V(out) |  | 600 mV',
      'V(in) | 600 mV',
      'No current flows into V(out).',
    ]);
    expect(listOf('M1.id')).toEqual(['ID | of M1 | 0 A', 'M1 carries no current.']);
    expect(listOf('M1.gm')).toEqual(['gm | of M1 | 0 S', 'M1 carries no current.']);
    expect(listOf('M1.vds')).toEqual([
      'VDS | of M1 | 0 V',
      'V(in) - V(out)',
      'V(in) | 600 mV',
      'V(out) | 600 mV',
    ]);
  });

  it('has nothing to name where the voltage of its output is typed', () => {
    const { values } = shown(trackAndHold({ ck: 1.5, out: 0.6 }));
    expect(values.restsOn('out')).toBeUndefined();
  });

  it('can have no width from a gm', () => {
    const at = shown(trackAndHold({ ck: 1.5 }, { W: undefined, gm: 1e-3 }));
    expect(openIn(at)).toBe('to correct: gm of M1');
    expect([...at.rows.messages].map(([id, { html }]) => [id, htmlPlain(html)])).toEqual([
      ['transistors.0.gm', "M1 carries no current, so gm can't set W. Type W."],
    ]);
  });
});

describe('a transistor that lacks a load', () => {
  it('asks for one in its row', () => {
    const { values } = shown(trackAndHold({ ck: 1.5 }, { region: undefined }));
    expect(values.missesOf('M1')).toMatchObject([
      {
        status: 'fail',
        says: 'M1 carries no current. Connect a load to V(out), or set the region of M1 to triode.',
      },
    ]);
  });
});

describe('a switch that is off', () => {
  it('leaves the voltage of the node behind it to set, and says why there', () => {
    const at = shown(trackAndHold({ ck: 0 }));
    expect(openIn(at)).toBe('left to set: V(out)');
    const { path, field } = at.rows.outside.find(({ nodes }) => nodes?.includes('out'))!;
    expect(path).toEqual(['imposed', 'out']);
    expect([...at.rows.heldNotes]).toEqual([
      [field.id, 'M1 is off, so V(out) holds its charge. Type its voltage.'],
    ]);
  });

  it('says that it is off beside a typed voltage, below its table and in it', () => {
    const below = shown(trackAndHold({ ck: 0, out: 0.4 }));
    expect(openIn(below)).toBeUndefined();
    expect(below.rows.heldNotes.size).toBe(0);
    expect(below.values.offIn('M1')).toEqual(['off']);
    expect(words(below.values.valueFor('M1.id'))).toBe(
      'not calculated, because M1 is off and this point is outside its table',
    );
    const inside = trackAndHold({ ck: 0.05, out: 0.4 });
    const { values } = shown({ ...inside, imposed: { ...inside.imposed, in: 0.4, out: 0 } });
    expect(values.offIn('M1')).toEqual(['off']);
    expect(values.voltages.saturationOf('M1')).toEqual({ isOff: true });
  });
});
