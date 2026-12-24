// How a device table says that its transistor is written in a netlist: two lines of its header, which
// docs/mostab-format.md describes. `netlist-device` has one transistor as the process writes it, and
// `netlist-models` has the line that loads the models at the corner of the table. The export writes a
// netlist by them, and the import reads one by the same facts.

import { extraScalar } from '../corners';
import { axisSpan } from '../sheet/axisreads';
import type { SpiceCard, SpiceModelFacts } from '../sheet/spiceprocess';
import type { DeviceTable } from '../types';
import { unitByTable } from './circuit';
import { partOf } from './parts';
import { definition } from './read';
import { spiceNumberOf } from './text';

/** A transistor as the table of a device writes it. */
interface TableTransistor {
  readonly model: string;
  readonly card: SpiceCard;
  /** The parameters of the line that a netlist leaves out, because the layout sets them. */
  readonly leftOut: readonly string[];
}

/** What the two lines of a table say. */
export interface TableLines {
  readonly transistor?: TableTransistor;
  /** The line that loads the models, as it stands in the table. */
  readonly models?: string;
  /** The lines that cannot be read, each with the reason. */
  readonly unread: readonly {
    readonly key: string;
    readonly text: string;
    readonly reason: string;
  }[];
}

/** One transistor line, or why it cannot be read. `lengths` is the range of lengths of its table. */
function transistorOf(
  text: string,
  lengths: readonly [number, number] | undefined,
): TableTransistor | string {
  const part = partOf({ line: 1, text }, definition(''));
  const letter = text.charAt(0).toUpperCase();
  if (letter !== 'X' && letter !== 'M')
    return 'A transistor line starts with X for a subcircuit, or with M.';
  if ('reason' in part) return part.reason;
  const { name, nodes, model, given } = part;
  if (nodes.length !== 4 || !model) return `${name} needs four nodes and a model.`;
  const length = given.get('l');
  if (length === undefined) return `${name} has no length l.`;
  if (!given.has('w')) return `${name} has no width w.`;
  const value = spiceNumberOf(length);
  if (value === undefined) return `The length ${length} is not a number.`;
  // A suffix or an exponent is written for metres. A bare number can also be in microns.
  const unit = /^[\d.]+$/.test(length) ? unitByTable(value, lengths) : 1;
  if (unit === undefined)
    return `The unit of the length ${length} is not known. Write a length that the table has.`;
  const first = (...keys: string[]): string | undefined => keys.find((k) => given.has(k));
  const fingers = first('nf', 'ng');
  const names = { L: 'l', W: 'w', copies: first('m', 'multi') ?? 'm', ...(fingers && { fingers }) };
  const used: readonly string[] = Object.values(names);
  const leftOut = [...given.keys()].filter((k) => !used.includes(k));
  return { model, card: { letter, names, unit }, leftOut };
}

/** The two lines of a table. A line that cannot be read counts as missing. */
export function tableLines(table: DeviceTable): TableLines {
  const said = (key: string): string | undefined => extraScalar(table, key)?.toString().trim();
  const [text, models] = [said('netlist-device'), said('netlist-models')];
  const transistor = text === undefined ? undefined : transistorOf(text, axisSpan(table, 'l'));
  const loads = models !== undefined && /^\.(lib|include|inc|incl)\s+\S/i.test(models);
  return {
    ...(typeof transistor === 'object' ? { transistor } : {}),
    ...(loads ? { models } : {}),
    unread: [
      ...(typeof transistor === 'string'
        ? [{ key: 'netlist-device', text: text!, reason: transistor }]
        : []),
      ...(models !== undefined && !loads
        ? [{ key: 'netlist-models', text: models, reason: 'It is no .lib or .include line.' }]
        : []),
    ],
  };
}

/** What a table says of a model of a netlist whose transistors read it. The unit and the copies of its
 *  transistor line count only for the model that the line names, because the designer can also give the
 *  table to a model that another process writes in its own way. */
export function tableModelFacts(table: DeviceTable, model: string): SpiceModelFacts {
  const polarity = table.meta.polarity?.device;
  const lengths = axisSpan(table, 'l');
  const own = tableLines(table).transistor;
  const card = own?.model.toLowerCase() === model.toLowerCase() ? own.card : undefined;
  return {
    kind: 'mos',
    ...(polarity ? { polarity } : {}),
    ...(lengths ? { lengths } : {}),
    ...(card ? { unit: card.unit, copies: card.names.copies } : {}),
  };
}
