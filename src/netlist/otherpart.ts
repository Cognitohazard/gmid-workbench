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

/** The type of a bipolar transistor that the name of a model states, as in `npn13G2` and `vpnp_10x10`. A
 *  `pnpn` is a thyristor. */
export const bipolarInName = (model: string): 'npn' | 'pnp' | undefined =>
  /(?<![np])(?:npn|pnp)(?![np])/i.exec(model)?.[0].toLowerCase() as 'npn' | 'pnp' | undefined;

/** The terminals of a bipolar transistor in the order of a SPICE line, with the port names that state them. */
const BIPOLAR = [
  ['collector', /^c(ol(l(ector)?)?)?$/i],
  ['base', /^b(ase)?$/i],
  ['emitter', /^e(mit(ter)?)?$/i],
  ['substrate', /^s(ub(s(trate)?)?)?$/i],
] as const;

/** The nodes of a call of a bipolar transistor in the order collector, base, emitter and substrate, by the
 *  names of its `ports`. A terminal that no port names is at the next node that is left. `assumed` then has
 *  what each node of the line is read as. Undefined where the call is no bipolar transistor. */
export function bipolarCall(
  model: string,
  nodes: readonly string[],
  ports: readonly string[] = [],
): { nodes: string[]; assumed?: string[] } | undefined {
  if (!bipolarInName(model) || nodes.length < 3 || nodes.length > 4) return undefined;
  const terminals = BIPOLAR.slice(0, nodes.length);
  const named = terminals.map(([, name]) => ports.findIndex((port) => name.test(port)));
  const left = [...nodes.keys()].filter((i) => !named.includes(i));
  const order = named.map((i) => (i < 0 ? left.shift()! : i));
  return {
    nodes: order.map((i) => nodes[i]),
    // The three nodes with a name tell which one the substrate is.
    ...(named.slice(0, 3).includes(-1)
      ? { assumed: [...nodes.keys()].map((i) => terminals[order.indexOf(i)][0]) }
      : {}),
  };
}

/** The names of the ports of a MOS transistor, in the order drain, gate, source and body. */
const MOS = [
  /^d(rain)?$/i,
  /^g(ate)?$/i,
  /^s(ou?rce|rc)?$/i,
  /^b(ulk|ody)?$|^sub(strate)?$/i,
] as const;

/** The nodes of a call of a MOS transistor in the order drain, gate, source and body, by the names of the
 *  `ports`. Undefined where these names do not say it. */
export function mosCall(nodes: readonly string[], ports: readonly string[]): string[] | undefined {
  const named = MOS.map((name) => ports.findIndex((port) => name.test(port)));
  return ports.length === MOS.length && !named.includes(-1)
    ? named.map((i) => nodes[i])
    : undefined;
}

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
    const kind = bipolarInName(type ?? '') ?? 'bipolar';
    return { name, kind, c, b, e, ...(s === undefined ? {} : { s }) };
  }
  return boxOf(name, terminals, model);
}
