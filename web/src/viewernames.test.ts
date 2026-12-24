import { describe, expect, it } from 'vitest';
import {
  BASE_QUANTITIES,
  DERIVED_FORMS,
  deriveColumn,
  functionNames,
  metaScalars,
  mistakeIn,
  type DeviceTable,
} from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import { mistakeWords } from './typingwords';
import { viewerNames } from './viewernames';

/** `table` without one of its columns. */
function without(table: DeviceTable, column: string): DeviceTable {
  const quantities = new Map(table.grid.quantities);
  quantities.delete(column);
  return { ...table, grid: { ...table.grid, quantities } };
}

describe('the names that a chart expression can read', () => {
  const table = generateDemoDevice();

  it.each([
    ['the whole table', table],
    ['a table without cgg', without(table, 'cgg')],
    ['a table without gds', without(table, 'gds')],
  ])('all give a column on %s, and the ones it leaves out say why', (_, t) => {
    const names = viewerNames(t, 'vgs');
    expect(new Set(names.map((n) => n.name)).size).toBe(names.length);
    const axes = new Set(t.grid.axes.map((a) => a.name));
    for (const { name, call, unavailable } of names) {
      if (call) continue;
      // A chart reads one value of each axis but its sweep, which the whole table does not show.
      if (axes.has(name)) {
        expect(unavailable === undefined, name).toBe(name === 'vgs');
        continue;
      }
      const draw = (): unknown => deriveColumn(t.grid, name, metaScalars(t.meta));
      if (unavailable === undefined) expect(draw, name).not.toThrow();
      else expect(draw, name).toThrow();
    }
  });

  it('name each quantity of the namespace, readable or with the reason that it is not', () => {
    const names = new Set(viewerNames(table, 'vgs').map((n) => n.name));
    const columns = BASE_QUANTITIES.filter((q) => !q.axis).map((q) => q.key);
    for (const key of [...columns, ...DERIVED_FORMS.keys()]) expect(names, key).toContain(key);
  });

  it('answer gm2, which other texts call the slope of gm, with the name of that slope', () => {
    const gm2 = viewerNames(table, 'vgs').find((n) => n.name === 'gm2');
    expect(gm2?.unavailable).toBe('gm2 is not defined, and dgm is the slope of gm along V_GS');
  });

  it('say what a function gives, for each one that can be called on a column', () => {
    const calls = viewerNames(table, 'vgs').filter((n) => n.call);
    for (const { name, meaning } of calls) {
      expect(functionNames()).toContain(name);
      expect(meaning).toBeTruthy();
      const args = ['min', 'max', 'par'].includes(name) ? 'ro, 10k' : 'gm';
      expect(() => deriveColumn(table.grid, `${name}(${args})`), name).not.toThrow();
    }
    expect(calls.map((n) => n.name)).toEqual(expect.arrayContaining(['sqrt', 'log10', 'max']));
  });
});

describe('the message at a mistake', () => {
  it.each([
    ['2 gm', 'A * is missing.', ['add it']],
    ['gm && ro', '&& has no meaning here.', ['use and']],
    ['20*log(gm)', 'log has two meanings.', ['use log10', 'use ln']],
  ])('in %s is one short sentence, with a button for each correction', (line, text, buttons) => {
    const words = mistakeWords(mistakeIn(line, ['gm', 'ro'])!);
    expect(words.text).toBe(text);
    expect(words.fixes.map((f) => f.say)).toEqual(buttons);
  });
});
