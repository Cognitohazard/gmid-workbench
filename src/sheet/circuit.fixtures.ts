// Small circuits for the tests, written as a SPICE netlist is. Outside the vitest glob, and not
// exported from the package.

import type { FlatCircuit, FlatDevice, FlatElement, FlatSheet, FlatUnknown } from './flat';

/** A part that is not supported, on its nodes. */
export const notSupported = (name: string, nodes: readonly string[]): FlatUnknown => ({
  ...{ name, nodes, currentAt: nodes, voltageAt: [], leftOut: undefined },
});

/** A flat circuit from one entry for each part. A transistor is its channel type and its drain, gate,
 *  source and body nodes, such as `n out in gnd gnd`, or a list of such entries for one transistor
 *  placed several times. With its drain on its source node it is a capacitor. A component is its kind
 *  and its two nodes, such as `R vdd out`, and `idle` after them marks a resistor with no direct
 *  current. An `X` and its nodes is a part that is not supported. Only the fields that the wiring needs
 *  are there. */
export function flatOf(
  parts: Record<string, string | readonly string[]>,
  ports: readonly string[] = [],
): FlatCircuit {
  const doc = { ports, blocks: [] as const } as unknown as FlatSheet['doc'];
  const sheet = { inst: '', doc, rename: (w: string) => w } as FlatSheet;
  const devices: FlatDevice[] = [];
  const elements: FlatElement[] = [];
  const unsupported: FlatUnknown[] = [];
  for (const [name, part] of Object.entries(parts)) {
    const entries = (typeof part === 'string' ? [part] : part).map((e) => e.split(' '));
    const [kind, from, to, last] = entries[0];
    if (kind === 'n' || kind === 'p')
      devices.push({
        name,
        line: {
          polarity: kind,
          ...(from === entries[0][3] ? { capacitor: true } : {}),
        } as FlatDevice['line'],
        at: { path: `${name}__` } as FlatDevice['at'],
        wires: entries.map(([, d, g, s, b]) => ({ d, g, s, b })),
        inst: '',
      });
    else if (kind === 'X') unsupported.push(notSupported(name, entries[0].slice(1)));
    else
      elements.push({
        sheet,
        element: { name, kind, between: [from, to], value: '1' } as FlatElement['element'],
        from,
        to,
        idle: last === 'idle',
      });
  }
  return {
    sheets: [sheet],
    devices,
    unwired: [],
    halfWired: [],
    levels: [],
    toFind: [],
    elements,
    unsupported,
  };
}
