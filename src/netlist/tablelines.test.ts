// A table that states how its transistor is written in a netlist: the two header lines as they are read,
// the netlist that the export writes by them, and that netlist read back.

import { describe, expect, it } from 'vitest';
import { importMostab } from '../import';
import { validate } from '../qa';
import { resolveSheetRefs, runSheet } from '../sheet';
import { REFS, atHalfMicron, wideTable } from '../sheet/library.fixtures';
import { spiceModelFacts } from '../sheet/spiceprocess';
import { sizedNetlist, spiceText, type SpiceTextOptions } from '../sheet/spice';
import type { DeviceTable } from '../types';
import { spiceCircuit } from './circuit';
import { readSpice } from './read';
import { tableLines, tableModelFacts } from './tablelines';

const table = wideTable();
const DEVICE = 'X1 d g s b nch_lvt_mac l=30n w=1u nf=1 multi=1';
const MODELS = ".lib '/pdk/models/top.l' tt";

/** The demo table, which holds lengths from 0.18 to 2 um, with these two lines in its header. */
const stating = (device?: string, models?: string, polarity: 'n' | 'p' = 'n'): DeviceTable => ({
  ...table,
  meta: {
    ...table.meta,
    polarity: { device: polarity, signedInput: false },
    extra: {
      ...(device === undefined ? {} : { 'netlist-device': device }),
      ...(models === undefined ? {} : { 'Netlist-Models': models }),
    },
  },
});
const reasons = (t: DeviceTable): string[] => tableLines(t).unread.map((u) => u.reason);

const doc = resolveSheetRefs(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
const net = sizedNetlist(doc, runSheet(doc, table));
/** The netlist of the 5T OTA with a table for each channel type. */
const written = (n?: DeviceTable, p = n, options: SpiceTextOptions = {}): string =>
  spiceText(net, {
    lines: (d) => {
      const t = d.polarity === 'p' ? p : n;
      return t && tableLines(t);
    },
    ...options,
  });
const linesOf = (text: string): string[] => text.split('\n').map((l) => l.replace(/ +/g, ' '));
const cards = (text: string): string[] => linesOf(text).filter((l) => /^[XM]/.test(l));
/** The comments as one line, so a sentence is found across a line break. */
const said = (text: string): string => text.replace(/\n\*\s+/g, ' ');

describe('the transistor line of a table', () => {
  it('gives the model, the letter, the names of the parameters and the unit', () => {
    expect(tableLines(stating(DEVICE, MODELS))).toEqual({
      transistor: {
        model: 'nch_lvt_mac',
        card: {
          letter: 'X',
          names: { L: 'l', W: 'w', fingers: 'nf', copies: 'multi' },
          unit: 1,
        },
        leftOut: [],
      },
      models: MODELS,
      unread: [],
    });
    const plain = tableLines(stating('m1 (D G S B) Nch W=1e-6 L=1e-6 NRD=0.1 M=2 SA=0.2u'));
    expect(plain.transistor).toEqual({
      model: 'Nch',
      card: { letter: 'M', names: { L: 'l', W: 'w', copies: 'm' }, unit: 1 },
      leftOut: ['nrd', 'sa'],
    });
  });

  it('is in metres with a suffix or an exponent, and a bare number is as the lengths of the table say', () => {
    const unit = (l: string): number | undefined =>
      tableLines(stating(`X1 d g s b nch l=${l} w=1`)).transistor?.card.unit;
    expect(['30n', '0.5u', '5e-7', '0.0000005'].map(unit)).toEqual([1, 1, 1, 1]);
    expect(['0.5', '1', '.25'].map(unit)).toEqual([1e-6, 1e-6, 1e-6]);
  });

  it('is said to be unreadable with the reason, and then counts as missing', () => {
    const cases: [string, string][] = [
      ['X1 d g s nch l=30n w=1u', 'X1 needs four nodes and a model.'],
      ['M1 d g s b l=30n w=1u', 'M1 needs four nodes and a model.'],
      ['X1 d g s b nch w=1u nf=1', 'X1 has no length l.'],
      ['X1 d g s b nch l=30n nf=1', 'X1 has no width w.'],
      ['R1 a b 1k', 'A transistor line starts with X for a subcircuit, or with M.'],
      ['X1 d g s b nch l=lmin w=1u', 'The length lmin is not a number.'],
      [
        'X1 d g s b nch l=300 w=1',
        'The unit of the length 300 is not known. Write a length that the table has.',
      ],
    ];
    for (const [line, reason] of cases) {
      const t = stating(line);
      expect([line, reasons(t)]).toEqual([line, [reason]]);
      expect(tableLines(t).transistor).toBeUndefined();
      const [found, ...more] = validate(t).filter((w) => w.location === 'netlist-device');
      expect(more).toEqual([]);
      expect(found).toMatchObject({ rule: 'unreadable-header', severity: 'warning' });
      expect(found.message).toContain(reason);
    }
    expect(reasons(stating(DEVICE, 'include "top.scs" section=tt'))).toEqual([
      'It is no .lib or .include line.',
    ]);
  });

  it('raises no warning where it can be read or is not there', () => {
    const about = (t: DeviceTable): unknown[] =>
      validate(t).filter((w) => w.location?.startsWith('netlist-'));
    expect(about(stating(DEVICE, MODELS))).toEqual([]);
    expect(about(stating())).toEqual([]);
  });

  it('comes through the import of a file', () => {
    const file = [
      '# device: nch_lvt',
      `# netlist-device: ${DEVICE}`,
      `# netlist-models: ${MODELS}`,
      'L,VGS,ID,GM',
      '3e-8,0.4,1e-6,2e-5',
      '3e-8,0.8,9e-6,2e-5',
    ].join('\n');
    const r = importMostab(file);
    if (!r.ok) throw new Error('the file did not import');
    const [t] = r.dataset.tables;
    expect(tableLines(t)).toMatchObject({ transistor: { model: 'nch_lvt_mac' }, models: MODELS });
  });
});

describe('a netlist written by the lines of its tables', () => {
  it('has the card of the process with the sizes of the sheet, and loads the models once', () => {
    const text = written(stating(DEVICE, MODELS), stating(DEVICE.replace('nch', 'pch'), MODELS));
    expect(cards(text)).toEqual([
      'XMbias vbn vbn 0 0 nch_lvt_mac l=0.5u w=1.03142u nf=1 multi=1',
      'XMtail tail vbn 0 0 nch_lvt_mac l=0.5u w=1.03142u nf=1 multi=1',
      expect.stringMatching(/^XMin out vinn tail 0 nch_lvt_mac l=0\.5u w=[\d.]+u nf=1 multi=\d+$/),
      expect.stringMatching(/^XMldr mir mir vdd vdd pch_lvt_mac l=0\.5u w=[\d.]+u nf=1 multi=\d+$/),
      expect.stringMatching(/^XMinr mir vinp tail 0 nch_lvt_mac l=0\.5u w=[\d.]+u nf=1 multi=\d+$/),
      expect.stringMatching(/^XMld out mir vdd vdd pch_lvt_mac l=0\.5u w=[\d.]+u nf=1 multi=\d+$/),
    ]);
    expect(linesOf(text).filter((l) => l.startsWith('.lib'))).toEqual([MODELS]);
    expect(text).toContain('*   set ngbehavior=hsa');
    expect(said(text)).toContain('m copies in parallel (multi=)');
    for (const absent of ['* process:', 'no models are loaded', 'leave out', 'the table has no'])
      expect(said(text)).not.toContain(absent);
  });

  it('writes the sizes in the unit of the line', () => {
    const bias = (l: string): string =>
      cards(written(stating(`M9 d g s b nch L=${l} W=1 M=1`, MODELS)))[0];
    expect(bias('0.5')).toBe('Mbias vbn vbn 0 0 nch l=0.5 w=1.03142 m=1');
    expect(bias('0.0000005')).toBe('Mbias vbn vbn 0 0 nch l=0.5u w=1.03142u m=1');
  });

  it('writes each different model line once, in the order of the devices', () => {
    const other = ".include '/pdk/models/pch.sp'";
    const text = written(stating(DEVICE, MODELS), stating(DEVICE, other));
    const loads = linesOf(text).filter((l) => /^\.(lib|include)/.test(l));
    expect(loads).toEqual([MODELS, other]);
  });

  it('names the parameters that it leaves out', () => {
    const text = written(stating(`${DEVICE} sa=0.2u nrd=0.1`, MODELS));
    expect(said(text)).toMatch(/the cards leave out these parameters .*: sa, nrd/);
    expect(cards(text).join()).not.toMatch(/sa=|nrd=/);
  });

  it('wins over the form of a process that the export knows', () => {
    const pdk = { pdk: () => 'sky130', corner: 'tt' };
    const text = written(stating(DEVICE, MODELS), stating(), pdk);
    expect(cards(text)[0]).toContain('nch_lvt_mac l=0.5u');
    // The p-channel devices have no line, so they are written as sky130 does and load its library.
    expect(cards(text).filter((c) => / L=0\.5 W=[\d.]+ nf=1 m=\d+$/.test(c))).toHaveLength(2);
    expect(text).toContain('.include sky130A/libs.tech/ngspice/corners/tt.spice');
    expect(said(text)).toContain(
      'ldr, ld: the table has no # netlist-device: line that can be read, so the card is as sky130 writes it',
    );
    expect(written(stating(), stating(), pdk)).toBe(spiceText(net, pdk));
  });

  it('says what is missing', () => {
    const none = said(written(stating(DEVICE)));
    expect(none).toContain(
      'no models are loaded for bias, tail, in, ldr, inr, ld: the table has no # netlist-models: line',
    );
    expect(none).not.toMatch(/^\.(lib|include)/m);

    // A line that cannot be read is as good as none.
    const some = written(stating(DEVICE, MODELS), stating('X1 d g s pch l=30n w=1u'));
    expect(
      cards(some).filter((c) => /^M\w+ .* pmos W=[\d.]+u L=0\.5u m=\d+$/.test(c)),
    ).toHaveLength(2);
    expect(said(some)).toContain(
      'ldr, ld: the table has no # netlist-device: line that can be read, so the card is a generic M card',
    );
    expect(said(some)).toContain('no models are loaded for ldr, ld:');

    const modelsOnly = written(stating(undefined, MODELS), undefined, { pdk: () => 'gf180mcu' });
    expect(modelsOnly).toContain(`\n${MODELS}\n`);
    expect(said(modelsOnly)).toContain('so the card is as gf180mcu writes it');
  });
});

describe('that netlist read back', () => {
  // Fifty times the width, so that a transistor has several copies of the width of the table.
  const wide = { ...net, devices: net.devices.map((d) => ({ ...d, W: d.W! * 50 })) };
  it.each([
    ['metres and multi', DEVICE],
    ['bare microns', 'X1 d g s b nch_lvt_mac l=0.5 w=1 m=1'],
    ['an M card', 'M1 d g s b nch_lvt_mac l=1u w=1u'],
  ])('has the sizes of the sheet: %s', (_, line) => {
    const n = stating(line, MODELS);
    const p = stating(line.replace('nch', 'pch'), MODELS, 'p');
    const text = spiceText(wide, { lines: (d) => tableLines(d.polarity === 'p' ? p : n) });
    expect(cards(text).some((c) => /(multi|m)=([2-9]|\d\d)$/.test(c))).toBe(true);
    const file = readSpice(text);
    const c = spiceCircuit(file, file.circuits[0].name, (m) =>
      tableModelFacts(m.startsWith('p') ? p : n, m),
    )!;
    expect([c.questions, c.notes, c.unread]).toEqual([[], [], []]);
    expect(c.transistors.map((t) => t.polarity)).toEqual(wide.devices.map((d) => d.polarity));
    // The export writes six significant figures.
    c.transistors.forEach((t, i) => {
      expect(t.L!.value! / wide.devices[i].L!).toBeCloseTo(1, 5);
      expect((t.W!.value! * t.copies.value!) / wide.devices[i].W!).toBeCloseTo(1, 5);
    });
  });

  it('counts the copies of both parameters, and says that it does not use one that no table names', () => {
    const file = readSpice('* t\nX1 d g 0 0 nch l=1u w=1u nf=1 multi=2 m=3\n.end');
    const read = (t = stating(DEVICE.replace('nch_lvt_mac', 'NCH'))) =>
      spiceCircuit(file, '', (m) => tableModelFacts(t, m))!;
    expect(read().transistors[0].copies.value).toBe(6);
    expect(read().notes).toEqual([]);
    const other = read(stating());
    expect(other.transistors[0].copies.value).toBe(3);
    expect(other.notes[0].reason).toContain('has the parameter multi, and the app does not use it');
  });

  it.each([
    ['of no known process', DEVICE, 'M1 d g 0 0 foo l=0.5 w=2'],
    [
      'of a process with another unit',
      DEVICE.replace('30n', '0.5').replace('1u', '1'),
      'X1 d g 0 0 nfet_03v3 L=0.5u W=2u',
    ],
  ])('keeps the unit of a model %s that is given to a table with a line', (_, line, card) => {
    const t = stating(line);
    expect(reasons(t)).toEqual([]);
    const [transistor] = spiceCircuit(readSpice(`* t\n${card}\n.end`), '', (m) => ({
      ...spiceModelFacts(m),
      ...tableModelFacts(t, m),
    }))!.transistors;
    expect(transistor.L!.value).toBeCloseTo(0.5e-6, 12);
    expect(transistor.W!.value).toBeCloseTo(2e-6, 12);
  });
});
