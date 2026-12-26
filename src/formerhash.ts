// The hash that the app gave a table before the hash of its values stood by itself (GridFacts.valuesHash). A
// design that was saved then names its table by it, so the import still calculates it. Nothing else uses it: two
// tables can share one, because it doesn't see two changes in the uppermost bits.
//
// Pure; zero DOM.

import { conditionOf } from './condition';
import { axisColumn, numbersOf } from './grid';
import type { DeviceTable } from './types';

/** The identity of a table as this hash reads it. */
function identityOf(t: DeviceTable): string {
  const { device } = t.id;
  const byName = Object.entries(conditionOf(t.id)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const { corner, temp } = conditionOf(t.id);
  if (typeof corner !== 'string' || typeof temp !== 'number')
    return `${device}|${JSON.stringify(byName)}|`;
  const rest = byName.filter(([n]) => n !== 'corner' && n !== 'temp');
  return `${device}|${corner}|${temp}|${rest.length ? `${JSON.stringify(rest)}|` : ''}`;
}

export function formerHash(t: DeviceTable): string {
  let h = 0x811c9dc5;
  const step = (x: number): void => {
    h = Math.imul(h ^ x, 0x01000193);
  };
  const text = (s: string): void => {
    for (let i = 0; i < s.length; i++) step(s.charCodeAt(i));
  };
  const column = (key: string, values: Float64Array): void => {
    text(`${key}:${values.length}`);
    const words = new Uint32Array(values.buffer, values.byteOffset, 2 * values.length);
    for (let i = 0; i < words.length; i++) step(words[i]);
  };
  const { filled: _filled, gateCapacitance: _gate, ...meta } = t.meta;
  text(`${identityOf(t)}${JSON.stringify(meta)}`);
  const { axes, quantities } = t.grid;
  for (const a of axes) column(a.name, a.values);
  for (const [key, values] of quantities) column(key, numbersOf(values));
  // The app stored the coordinates of every point then, after the other columns.
  for (const a of axes) column(a.name, axisColumn(t.grid, a.name)!);
  return (h >>> 0).toString(36);
}
