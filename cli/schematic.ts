// The schematic of a netlist as SVG text, with a report on what the netlist left open. The reader of
// netlists and the circuit drawing do the work. Pure; zero DOM.

import { drawCircuit, svgOf, type Style } from '@gmid/circuit-drawing';
import { faultsOf } from '@gmid/circuit-drawing/readback';
import {
  circuitFromNetlist,
  spiceModelFacts,
  type PlainNetlist,
  type SpiceModelFacts,
} from '../src/netlist';

export interface SchematicOptions {
  /** The circuit to draw, by its name in the netlist. Without it, the reader selects one. */
  readonly circuit?: string;
  /** The channel type of models, by their names. */
  readonly types?: Readonly<Record<string, 'n' | 'p'>>;
  readonly style?: Style;
  /** Whether each part shows the size that the netlist gives it. */
  readonly sizes?: boolean;
}

/** What the reader says of the netlist, and what the drawing shows in another way than the netlist has
 *  it (`faultsOf`). */
export type SchematicReport = Pick<
  PlainNetlist,
  'circuit' | 'circuits' | 'untyped' | 'notes' | 'unread'
> & { readonly faults: readonly string[] };

export interface Schematic {
  /** Absent where there is nothing to draw. */
  readonly svg?: string;
  readonly report: SchematicReport;
  /** Why the caller did not get the drawing that it asked for. */
  readonly problem?: string;
}

/** Draw one circuit of a SPICE or CDL netlist. */
export function schematicOf(
  text: string,
  { circuit: name, types = {}, style, sizes }: SchematicOptions = {},
): Schematic {
  // SPICE compares names without letter case.
  const given = new Map(Object.entries(types).map(([model, type]) => [model.toLowerCase(), type]));
  const unused = new Set(given.keys());
  const facts = (model: string): SpiceModelFacts | undefined => {
    const polarity = given.get(model.toLowerCase());
    if (!polarity) return spiceModelFacts(model);
    unused.delete(model.toLowerCase());
    return { ...spiceModelFacts(model), kind: 'mos', polarity };
  };
  const read = (together: boolean): PlainNetlist =>
    circuitFromNetlist(text, {
      ...(name === undefined ? {} : { circuit: name }),
      facts,
      ...(sizes ? { sizes } : {}),
      together,
    });
  const plain = read(true);
  const { circuit, circuits, untyped, notes, unread } = plain;
  const report = {
    ...(circuit === undefined ? {} : { circuit }),
    circuits,
    untyped,
    notes,
    unread,
  };
  const missing =
    name !== undefined && circuit === undefined
      ? `The netlist has no circuit ${name}. The report lists its circuits.`
      : unused.size
        ? `The circuit has no transistor of the model ${[...unused].join(', ')}.`
        : !plain.parts.length
          ? 'The netlist has no part to draw. The report lists each line that was not read.'
          : undefined;
  if (missing !== undefined) return { report: { ...report, faults: [] }, problem: missing };

  const drawing = drawCircuit(plain, {}, style);
  // Each part of the netlist by itself, so the check also finds a part that a symbol does not count.
  const faults = faultsOf(drawing, read(false));
  return {
    svg: svgOf(drawing, { page: true }),
    report: { ...report, faults },
    ...(faults.length
      ? { problem: 'The drawing differs from the netlist. The report lists where, under faults.' }
      : {}),
  };
}
