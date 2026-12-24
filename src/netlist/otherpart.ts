// A part that is no MOS transistor, resistor, inductor, capacitor or source: the names of its terminals, and
// how it is drawn. A netlist and a sheet file both keep such a part by its terminals, so it has the same
// picture in both. Pure; zero DOM.

import type { Box, Part, Terminal } from '@gmid/circuit-drawing';

/** The names of the terminals in the order of a SPICE line, by the letter that the line starts with. A
 *  terminal without a name has its place in the line, from 1. */
const TERMINALS_OF: Readonly<Record<string, readonly string[]>> = {
  D: ['anode', 'cathode'],
  Q: ['c', 'b', 'e', 's'],
  J: ['d', 'g', 's'],
  Z: ['d', 'g', 's'],
};
export const terminalName = (kind: string, i: number): string =>
  TERMINALS_OF[kind]?.[i] ?? String(i + 1);

export const boxOf = (name: string, terminals: readonly Terminal[], text?: string): Box => ({
  name,
  kind: 'box',
  ...(text === undefined ? {} : { text }),
  terminals,
});

/** A diode or a bipolar transistor by the names of its terminals, and a box for any other part. A bipolar
 *  transistor is of the type that its `.model` line states, or else its name. */
export function otherPart(
  name: string,
  terminals: readonly Terminal[],
  model?: string,
  type = model,
): Part {
  const on: Partial<Record<string, string>> = Object.fromEntries(
    terminals.map((t) => [t.name, t.node]),
  );
  const { anode, cathode, c, b, e, s } = on;
  if (anode !== undefined && cathode !== undefined)
    return { name, kind: 'D', between: [anode, cathode] };
  if (c !== undefined && b !== undefined && e !== undefined) {
    const stated = /npn|pnp/i.exec(type ?? '')?.[0].toLowerCase() as 'npn' | 'pnp' | undefined;
    return { name, kind: stated ?? 'bipolar', c, b, e, ...(s === undefined ? {} : { s }) };
  }
  return boxOf(name, terminals, model);
}
