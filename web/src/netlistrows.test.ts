import type { Simulator } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import {
  asGivenText,
  draftOf,
  exampleOf,
  faultText,
  keptAfter,
  linesOf,
  processRow,
  rowTables,
  type ExportTable,
  type KeptLines,
  type LinesDraft,
  type ProcessRow,
} from './netlistrows';

const table = (name: string, more: Partial<ExportTable> = {}): ExportTable => ({
  name,
  polarity: name.startsWith('p') ? 'p' : 'n',
  pdk: 'mypdk',
  corners: ['tt', 'cold'],
  lengths: [0.18e-6, 2e-6],
  stated: { unread: [] },
  ...more,
});
const [N, P] = [table('nfet_lv'), table('pfet_lv')];
const card = { letter: 'X', names: { L: 'l', W: 'w', copies: 'm' }, unit: 1 } as const;
const stated = (model: string, models?: string): Partial<ExportTable> => ({
  stated: { transistor: { model, card, leftOut: [] }, ...(models ? { models } : {}), unread: [] },
});

const line = (model: string): string => `M1 (d g s b) ${model} l=180n w=2u`;
const LOAD = 'include "/pdk/top.scs" section=tt';
const LINES = [line('nmos_a'), line('pmos_a'), LOAD];

const rowsAt = (
  tables: ExportTable[],
  simulator: Simulator,
  kept?: KeptLines,
  draft?: LinesDraft,
  corner = 'tt',
): ProcessRow[] =>
  rowTables(tables, simulator).map((row) => processRow(row, simulator, corner, kept, draft));
const draft = (lines: string[], picks = {}): LinesDraft => ({ text: lines.join('\n'), picks });
/** The kept lines after a text is entered on the tables of a design. */
function entered(
  lines: string[],
  { tables = [N, P], kept, picks = {}, corner = 'tt' }: Partial<EnteredOn> = {},
): KeptLines | undefined {
  const text = draft(lines, picks);
  return keptAfter(rowsAt(tables, 'spectre', kept, text, corner)[0], text, kept);
}
interface EnteredOn {
  tables: ExportTable[];
  kept: KeptLines | undefined;
  picks: Record<string, string>;
  corner: string;
}
const modelsOf = (row: ProcessRow): (string | undefined)[] => row.facts.map((f) => f.model);

describe('the rows of a design', () => {
  it('are one for each process, and one for each table that names none', () => {
    const tables = [N, P, N, table('n_io', { pdk: undefined }), table('nfet_x', { pdk: 'other' })];
    expect(
      rowsAt(tables, 'spectre').map((r) => [r.of, r.name, r.tables.map((t) => t.name)]),
    ).toEqual([
      ['process', 'mypdk', ['nfet_lv', 'pfet_lv']],
      ['table', 'n_io', ['n_io']],
      ['process', 'other', ['nfet_x']],
    ]);
  });

  it('leave out a process that the tool has the data of, for ngspice only', () => {
    const known = [table('nfet', { pdk: 'sky130A' }), table('pfet', { pdk: 'sky130A' })];
    expect(rowsAt(known, 'ngspice')).toEqual([]);
    expect(rowsAt(known, 'hspice')).toMatchObject([
      { name: 'sky130A', left: ['nfet', 'pfet', 'models'], isComplete: false },
    ]);
  });

  it('ask only for what the headers of the tables do not say', () => {
    const lib = ".lib '/pdk/top.l' tt";
    const own = [table('nfet_lv', stated('nch', lib)), table('pfet_lv', stated('pch', lib))];
    expect(rowsAt(own, 'hspice')).toMatchObject([
      { asks: [], needsModels: false, isComplete: true, models: 'top.l, tt' },
    ]);
    // The lines of a header are in SPICE.
    expect(rowsAt(own, 'spectre')[0].left).toEqual(['nfet_lv', 'pfet_lv', 'models']);
    const [half] = rowsAt([table('nfet_lv', stated('nch')), P], 'hspice');
    expect(half).toMatchObject({ left: ['pfet_lv', 'models'], isComplete: false });
    expect(modelsOf(half)).toEqual(['nch', undefined]);
    expect(exampleOf(half)).toEqual([
      'X1 d g s b pmos_model l=1u w=1u',
      ".lib '/path/to/models.l' tt",
    ]);
  });
});

describe('the lines that are kept', () => {
  it('are those that the netlist uses, and the row reads the same from them', () => {
    const kept = entered(['// a comment', ...LINES, line('nmos_a'), 'R1 (a b) resistor r=1k']);
    expect(kept).toEqual({
      of: 'process',
      name: 'mypdk',
      simulator: 'spectre',
      transistors: LINES.slice(0, 2),
      models: [{ corner: 'tt', lines: [LOAD] }],
      picks: {},
      matches: { nfet_lv: 'nmos_a', pfet_lv: 'pmos_a' },
    });
    const [row] = rowsAt([N, P], 'spectre', kept);
    expect(row).toMatchObject({ isComplete: true, left: [], models: 'top.scs, tt' });
    expect(modelsOf(row)).toEqual(['nmos_a', 'pmos_a']);
    expect(linesOf(P, 'spectre', [row])).toMatchObject({
      transistor: { model: 'pmos_a' },
      models: LOAD,
    });
  });

  it('go with an empty field, and stay where a text has no line that can be used', () => {
    const kept = entered(LINES);
    expect(entered(['  '], { kept })).toBeUndefined();
    expect(entered(['hello'], { kept })).toBe(kept);
    expect(entered([".lib '/pdk/top.l' tt"], { kept })).toBe(kept);
  });

  it('give a model to no second table by themselves', () => {
    const hv = table('nfet_hv');
    const kept = entered(LINES);
    const [asked] = rowsAt([hv, P], 'spectre', kept);
    expect(asked).toMatchObject({ isComplete: false, left: [] });
    expect(asked.facts[0]).toEqual({ table: 'nfet_hv', model: undefined, choices: ['nmos_a'] });

    // The table of the first design keeps its model once the process has two.
    const both = entered([...LINES, line('nmos_b')], {
      tables: [hv, P],
      kept,
      picks: { nfet_hv: 'nmos_b' },
    });
    expect(both).toMatchObject({ picks: { nfet_hv: 'nmos_b' }, matches: kept!.matches });
    expect(modelsOf(rowsAt([N, P], 'spectre', both)[0])).toEqual(['nmos_a', 'pmos_a']);
  });

  it('do not answer for a second model that is pasted later', () => {
    const kept = entered(LINES);
    const two = draft([...LINES, line('nmos_b')]);
    const [row] = rowsAt([N, P], 'spectre', kept, two);
    expect(row.facts[0]).toEqual({
      table: 'nfet_lv',
      model: undefined,
      choices: ['nmos_a', 'nmos_b'],
    });
    expect(keptAfter(row, two, kept)!.matches).toEqual({ pfet_lv: 'pmos_a' });
  });
});

describe('the models at another corner', () => {
  const at = (corner: string, kept: KeptLines | undefined): ProcessRow =>
    rowsAt([N, P], 'spectre', kept, undefined, corner)[0];

  it('are loaded by the name of that corner, and the netlist says so', () => {
    const kept = entered(LINES);
    const ss = at('ss', kept);
    expect(ss).toMatchObject({ isComplete: true, models: 'top.scs, ss' });
    expect(linesOf(N, 'spectre', [ss])).toMatchObject({
      models: LOAD.replace('tt', 'ss'),
      aboutModels:
        'the lines that load the models are for tt, and here they have ss in the place of tt',
    });
    expect(at('tt', kept).aboutModels).toBeUndefined();
    // A click on edit keeps nothing of its own at ss.
    const same = draftOf(kept, 'ss');
    expect(entered(same.text.split('\n'), { kept, corner: 'ss' })).toEqual(kept);
  });

  it('are left to set where the lines do not show how to load them', () => {
    const kept = entered([...LINES.slice(0, 2), 'include "/pdk/top.scs" section=typ']);
    const ss = at('ss', kept);
    expect(ss).toMatchObject({ isComplete: false, left: ['models at ss'] });
    expect(ss.models).toBeUndefined();
    expect(linesOf(N, 'spectre', [ss])).toMatchObject({
      transistor: { model: 'nmos_a' },
      aboutModels:
        'no models are loaded: the line that loads them is for tt, and it does not show how to load them for ss',
    });
    // Each corner then has its own line.
    const both = entered([...LINES.slice(0, 2), 'include "/pdk/top.scs" section=slow'], {
      kept,
      corner: 'ss',
    });
    expect([at('tt', both).models, at('ss', both).models]).toEqual([
      'top.scs, typ',
      'top.scs, slow',
    ]);
  });

  it('are those of the design where the pasted lines name another corner', () => {
    const [row] = rowsAt([N, P], 'spectre', undefined, draft(LINES), 'ss');
    expect(row).toMatchObject({ isComplete: true, models: 'top.scs, ss' });
    const [moved, about] = [LOAD.replace('tt', 'ss'), 'here they have ss in the place of tt'];
    expect(linesOf(N, 'spectre', [row])).toMatchObject({
      models: moved,
      aboutModels: expect.stringContaining(about) as string,
    });
    const kept = entered(LINES, { corner: 'ss' });
    expect(kept!.models).toEqual([{ corner: 'tt', lines: [LOAD] }]);
    expect(draftOf(kept, 'ss').text).toBe([...LINES.slice(0, 2), moved].join('\n'));
    expect(at('tt', kept)).toMatchObject({ models: 'top.scs, tt' });
    expect(at('tt', kept).aboutModels).toBeUndefined();

    // The new lines take the place of those from before, also of those that were for this corner.
    const own = entered([...LINES.slice(0, 2), 'include "/old/ss.scs"'], { corner: 'ss' });
    expect(entered(LINES, { kept: own, corner: 'ss' })!.models).toEqual(kept!.models);
  });

  it('are left to set where one of the pasted lines is for no known corner', () => {
    const text = [...LINES, 'include "/pdk/res.scs" section=res_typ'];
    const [row] = rowsAt([N, P], 'spectre', undefined, draft(text), 'ss');
    expect(row).toMatchObject({ isComplete: false, left: ['models at ss'] });
    expect(linesOf(N, 'spectre', [row]).models).toBeUndefined();
    expect(linesOf(N, 'spectre', [row]).aboutModels).toContain('is for tt');
    expect(rowsAt([N, P], 'spectre', undefined, draft(text))[0].isComplete).toBe(true);
  });

  it('are used as given where no line names a corner, and the row and the netlist say so', () => {
    const typ = [...LINES.slice(0, 2), LOAD.replace('tt', 'typ')];
    const [row] = rowsAt([N, P], 'spectre', undefined, draft(typ), 'ss');
    expect(row).toMatchObject({ isComplete: true, isAsGiven: true, models: 'top.scs, typ' });
    expect(asGivenText(row)).toBe('used as given for ss, because no line names a corner');
    expect(linesOf(N, 'spectre', [row])).toMatchObject({
      models: typ[2],
      aboutModels:
        'the lines that load the models name no corner, so they are used as given, for ss',
    });
    expect(at('ss', entered(typ, { corner: 'ss' })).isAsGiven).toBe(true);
    // Nothing is said where one line names the corner, or where the tables name none.
    const [named] = rowsAt([N, P], 'spectre', undefined, draft([...typ, LOAD]));
    const [none] = rowsAt([N, P], 'spectre', undefined, draft(LINES), '');
    for (const r of [named, none]) {
      expect(r).toMatchObject({ isComplete: true, isAsGiven: false });
      expect(r.aboutModels).toBeUndefined();
    }
  });

  it('are for the corner that a table names in its own words', () => {
    const cold = LOAD.replace('tt', 'COLD');
    expect(entered([...LINES.slice(0, 2), cold], { corner: 'ss' })!.models).toEqual([
      { corner: 'cold', lines: [cold] },
    ]);
    // A section that is the name of no corner is for the corner that the lines were given at.
    const mos = LOAD.replace('tt', 'mos');
    expect(entered([...LINES.slice(0, 2), mos], { corner: 'ss' })!.models).toEqual([
      { corner: 'ss', lines: [mos] },
    ]);
  });
});

it('says in one line why a text cannot be used', () => {
  const [row] = rowsAt([N, P], 'spectre', undefined, draft(['.lib "a.l" tt']));
  expect(faultText(row.fault!)).toBe('.lib is HSPICE or ngspice');
  expect(faultText({ line: 2, reason: 'M9 has no length l.' })).toBe('Line 2: M9 has no length l.');
});
