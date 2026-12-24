// How a device table says that its transistor is written in a netlist: two lines of its header, which
// docs/mostab-format.md describes. `netlist-device` has one transistor as the process writes it, and
// `netlist-models` has the line that loads the models at the corner of the table. The export writes a
// netlist by them, and the import reads one by the same facts. processlines.ts reads the same facts from
// lines of a netlist that the designer pastes.

import { extraScalar } from '../condition';
import { axisSpan } from '../sheet/axisreads';
import type { SpiceCard, SpiceModelFacts } from '../sheet/spiceprocess';
import type { AnyTable } from '../types';
import { unitByTable } from './circuit';
import { partOf } from './parts';
import { definition } from './read';
import { spiceNumberOf } from './text';
import type { PartLine } from './types';

/** The two languages of a netlist. */
export type Language = 'spice' | 'spectre';

/** A transistor as a line of its process writes it. */
interface TableTransistor {
  readonly model: string;
  readonly card: SpiceCard;
  /** The parameters of the line that a netlist leaves out, because the layout sets them. */
  readonly leftOut: readonly string[];
}

/** What the lines for a table say. */
export interface TableLines {
  readonly transistor?: TableTransistor;
  /** The line that loads the models as it is written, or several, each on a line of its own. */
  readonly models?: string;
  /** What the header of a netlist says about the models: where they come from, or why there are none. */
  readonly aboutModels?: string;
  /** The lines that cannot be read, each with the reason. */
  readonly unread: readonly {
    readonly key: string;
    readonly text: string;
    readonly reason: string;
  }[];
}

/** Whether a statement loads the models of a process. */
export const loadsModels = (text: string, language: Language): boolean =>
  (language === 'spectre' ? /^include\s+\S/ : /^\.(lib|include|inc|incl)\s+\S/i).test(text);

/** A line of a transistor as its parts, or why it cannot be read. Spectre lets a transistor have any name,
 *  and it states one as SPICE states the call of a subcircuit. */
export function transistorPart(text: string, language: Language): PartLine | { reason: string } {
  if (language === 'spice') return partOf({ line: 1, text }, definition(''));
  const part = partOf({ line: 1, text: `X${text}` }, definition(''));
  return 'reason' in part ? part : { ...part, text, name: part.name.slice(1) };
}

/** What a line says of its transistor without a table: all but the unit of its sizes. */
export interface TransistorLine extends Omit<TableTransistor, 'card'> {
  readonly card: Omit<SpiceCard, 'unit'>;
  /** The length as the line writes it, and its number. */
  readonly length: { readonly text: string; readonly value: number };
}

/** A line of a transistor with what the export needs of it, or why it can't be used. */
export function transistorLine(part: PartLine, language: Language): TransistorLine | string {
  const { name, nodes, model, given, text } = part;
  if (nodes.length !== 4 || !model) return `${name} needs four nodes and a model.`;
  // A simulator can write a value in brackets or in quotation marks.
  const length = given.get('l')?.replace(/^[('"{](.*)[)'"}]$/, '$1');
  if (length === undefined) return `${name} has no length l.`;
  if (!given.has('w')) return `${name} has no width w.`;
  const value = spiceNumberOf(length);
  if (value === undefined) return `The length ${length} is not a number.`;
  const first = (...keys: string[]): string | undefined => keys.find((k) => given.has(k));
  const fingers = first('nf', 'ng');
  // Spectre reads the letter case of a parameter.
  const written = (key: string): string =>
    (language === 'spectre' && new RegExp(`(?<!\\w)${key}(?=\\s*=)`, 'i').exec(text)?.[0]) || key;
  const keys = { L: 'l', W: 'w', copies: first('m', 'multi') ?? 'm', ...(fingers && { fingers }) };
  const used: readonly string[] = Object.values(keys);
  return {
    model,
    card: {
      letter: language === 'spice' && part.letter === 'X' ? 'X' : 'M',
      names: {
        L: written(keys.L),
        W: written(keys.W),
        copies: written(keys.copies),
        ...(fingers && { fingers: written(fingers) }),
      },
    },
    leftOut: [...given.keys()].filter((k) => !used.includes(k)),
    length: { text: length, value },
  };
}

/** That transistor with the unit of its sizes, or why the unit is not known. `lengths` is the range of
 *  lengths of its table. */
export function onLengths(
  { model, card, leftOut, length: { text, value } }: TransistorLine,
  lengths: readonly [number, number] | undefined,
): TableTransistor | string {
  // A suffix or an exponent is written for metres. A bare number can also be in microns.
  const unit = /^[\d.]+$/.test(text) ? unitByTable(value, lengths) : 1;
  if (unit === undefined)
    return `The unit of the length ${text} is not known. Write a length that the table has.`;
  return { model, card: { ...card, unit }, leftOut };
}

/** The transistor of a table, from the line in its header. */
function transistorOf(
  text: string,
  lengths: readonly [number, number] | undefined,
): TableTransistor | string {
  if (!/^[xm]/i.test(text)) return 'A transistor line starts with X for a subcircuit, or with M.';
  const part = transistorPart(text, 'spice');
  if ('reason' in part) return part.reason;
  const line = transistorLine(part, 'spice');
  return typeof line === 'string' ? line : onLengths(line, lengths);
}

/** The two lines of a table. A line that cannot be read counts as missing. */
export function tableLines(table: AnyTable): TableLines {
  const said = (key: string): string | undefined => extraScalar(table, key)?.toString().trim();
  const [text, models] = [said('netlist-device'), said('netlist-models')];
  const transistor = text === undefined ? undefined : transistorOf(text, axisSpan(table, 'l'));
  const loads = models !== undefined && loadsModels(models, 'spice');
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
export function tableModelFacts(table: AnyTable, model: string): SpiceModelFacts {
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
