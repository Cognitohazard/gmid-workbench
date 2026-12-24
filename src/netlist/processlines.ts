// Lines of a netlist that already runs, as the designer pastes them: how a process writes its transistors
// and loads its models. The export writes a sized design by them. The text can be three lines or a whole
// netlist. Everything in it that is neither a transistor nor a line that loads models is passed over.

import { channelInName, spiceModelFacts } from '../sheet/spiceprocess';
import type { Simulator } from '../sheet/simulators';
import {
  loadsModels,
  onLengths,
  transistorLine,
  transistorPart,
  type Language,
  type TableLines,
  type TransistorLine,
} from './tablelines';
import { statements, wordsOf } from './text';

/** A device table that a transistor line is needed for. */
export interface ProcessTable {
  readonly name: string;
  readonly polarity: 'n' | 'p';
  /** The shortest and the longest length of the table [m]. They tell a length in metres from one in
   *  microns. */
  readonly lengths?: readonly [number, number];
}

/** Why a text can't be used as it is: a line with a mistake, or a word that only other simulators read. */
export type LinesFault =
  | { readonly line: number; readonly reason: string }
  | { readonly reason: string }
  | { readonly word: string; readonly of: readonly Simulator[] };

/** What pasted lines say of the tables of a process. */
export interface ProcessLines {
  /** The transistor and the models of each table, for `SpiceTextOptions.lines`. */
  readonly tables: ReadonlyMap<string, TableLines>;
  /** The models that each table can have, where only the designer can tell the right one. */
  readonly choices: ReadonlyMap<string, readonly string[]>;
  /** The tables with choices of which the designer has made none. */
  readonly asked: readonly string[];
  /** The tables that no line fits. */
  readonly missing: readonly string[];
  /** The lines that are used: the first one of each transistor model, and each one that loads models. */
  readonly transistors: readonly string[];
  readonly models: readonly string[];
  /** The first mistake, where a line is still missing. */
  readonly fault?: LinesFault;
}

export const languageOf = (simulator: Simulator): Language =>
  simulator === 'spectre' ? 'spectre' : 'spice';

/** The names of the subcircuits that a text defines. A call of one is a block and not a transistor. */
const definedIn = (text: string): ReadonlySet<string> =>
  new Set(
    [...text.matchAll(/^[ \t]*(?:inline[ \t]+)?\.?(?:subckt|macro)[ \t]+([^\s(]+)/gim)].map((m) =>
      m[1].toLowerCase(),
    ),
  );

/** Whether a statement is one transistor, or is meant as one and has a mistake. */
function isTransistorLine(text: string, language: Language, isFirst: boolean): boolean {
  const isM = /^m(?!odel\b)/i.test(text);
  if (language === 'spice' && !isM && !/^x/i.test(text)) return false;
  const hasSize = /(?<!\w)[lw]\s*=/i.test(text);
  const part = transistorPart(text, language);
  if ('reason' in part || part.nodes.length !== 4) return isM && hasSize;
  if ((spiceModelFacts(part.model!)?.kind ?? 'mos') !== 'mos') return false;
  // The first line can be the title of a netlist, which reads as a transistor where it starts with an M.
  return hasSize || (isM && !(isFirst && !part.given.size));
}

/** One transistor line that can be used, or the reason why not. */
interface ReadLine {
  readonly line: number;
  readonly text: string;
  readonly model?: string;
  readonly read: TransistorLine | string;
}

/** The transistor lines of a text, its lines that load models, and the word of another simulator. */
function linesIn(
  text: string,
  language: Language,
): { lines: ReadLine[]; models: string[]; other?: LinesFault } {
  const defined = definedIn(text);
  const lines: ReadLine[] = [];
  const models: string[] = [];
  // A Spectre file can hold parts in SPICE, which are not read.
  let isSpectre = language === 'spectre';
  for (const [i, st] of statements(text, language).entries()) {
    const switched = /^simulator\s+lang\s*=\s*(\w+)/i.exec(st.text);
    if (switched && language === 'spectre') isSpectre = switched[1].toLowerCase() === 'spectre';
    else if (language === 'spectre' && !isSpectre) continue;
    else if (loadsModels(st.text, language)) models.push(st.text);
    else if (language === 'spectre' && /^\.[a-z]/i.test(st.text))
      return { lines: [], models: [], other: { word: st.text.split(/\s/)[0], of: SPICE_ONLY } };
    else if (language === 'spice' && (switched || /^include\s+["']/i.test(st.text)))
      return {
        lines: [],
        models: [],
        other: { word: switched?.[0] ?? 'include', of: ['spectre'] },
      };
    else if (isTransistorLine(st.text, language, i === 0)) {
      const part = transistorPart(st.text, language);
      const model = 'reason' in part ? undefined : part.model;
      if (model && defined.has(model.toLowerCase())) continue;
      const read = 'reason' in part ? part.reason : transistorLine(part, language);
      lines.push({ ...st, ...(model ? { model } : {}), read });
    }
  }
  return { lines, models };
}
/** HSPICE comes first, because a process that the app doesn't know is seldom one for ngspice. */
const SPICE_ONLY: readonly Simulator[] = ['hspice', 'ngspice'];

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The model of a table, and the models that it can have where only the designer can tell. */
interface ModelOfTable {
  readonly model?: string;
  readonly choices?: readonly string[];
}

/**
 * The model of each table. A model that the designer picked wins, then the model with the name of the
 * table. Otherwise a model belongs to a table only where it is the only one of its channel type and the
 * table is too, and where no other table has it.
 */
function modelsOf(
  tables: readonly ProcessTable[],
  models: readonly string[],
  picked: Readonly<Record<string, string>>,
): Map<string, ModelOfTable> {
  const typeOf = (model: string): 'n' | 'p' | undefined =>
    spiceModelFacts(model)?.polarity ?? channelInName(model);
  return new Map(
    tables.map(({ name, polarity }) => {
      const pick = models.find((m) => m === picked[name]);
      const named = models.find((m) => same(m, name));
      if (named && (pick ?? named) === named) return [name, { model: named }];
      const able = models.filter((m) => (typeOf(m) ?? polarity) === polarity);
      const isOnly =
        able.length === 1 &&
        typeOf(able[0]) !== undefined &&
        tables.filter((t) => t.polarity === polarity).length === 1 &&
        !Object.entries(picked).some(([table, m]) => table !== name && m === able[0]);
      if (isOnly) return [name, { model: able[0] }];
      return [
        name,
        { ...(pick ? { model: pick } : {}), ...(able.length ? { choices: able } : {}) },
      ];
    }),
  );
}

/**
 * What the lines of a netlist say of the tables of a design. `simulator` is the one that runs the netlist,
 * and `picked` has the model of each table that the designer gave.
 */
export function processLines(
  text: string,
  simulator: Simulator,
  tables: readonly ProcessTable[],
  picked: Readonly<Record<string, string>> = {},
): ProcessLines {
  const { lines, models, other } = linesIn(text, languageOf(simulator));
  const byModel = new Map<string, { line: number; text: string; read: TransistorLine }>();
  const isRead = (model: string | undefined): boolean =>
    model !== undefined && [...byModel.keys()].some((m) => same(m, model));
  for (const { line, text, read } of lines)
    if (typeof read !== 'string' && !isRead(read.model))
      byModel.set(read.model, { line, text, read });

  // A line with a mistake does not count where another one of its model can be used.
  const faults: LinesFault[] = lines.flatMap(({ line, model, read }) =>
    typeof read === 'string' && !isRead(model) ? [{ line, reason: read }] : [],
  );
  const loads = models.length ? { models: models.join('\n') } : {};
  const said = new Map<string, TableLines>();
  const choices = new Map<string, readonly string[]>();
  const asked: string[] = [];
  const missing: string[] = [];
  const matched = modelsOf(tables, [...byModel.keys()], picked);
  for (const { name, lengths } of tables) {
    const { model, choices: able } = matched.get(name)!;
    const own = model === undefined ? undefined : byModel.get(model);
    const transistor = own && onLengths(own.read, lengths);
    if (typeof transistor === 'string') faults.push({ line: own!.line, reason: transistor });
    if (able) choices.set(name, able);
    if (able && model === undefined) asked.push(name);
    else if (typeof transistor !== 'object') missing.push(name);
    said.set(name, {
      ...(typeof transistor === 'object' ? { transistor } : {}),
      ...loads,
      unread: [],
    });
  }
  if (!byModel.size && !models.length && !faults.length && text.trim())
    faults.push({ reason: 'The text has no transistor line and no line that loads models.' });
  const [fault] = other ? [other] : missing.length || !models.length ? faults : [];
  return {
    tables: said,
    choices,
    asked,
    missing,
    transistors: [...byModel.values()].map((l) => l.text),
    models,
    ...(fault ? { fault } : {}),
  };
}

/** The file and the section that a line loads: `top.scs, tt`. */
export function loadedFile(line: string): string {
  const { path, section } = loadOf(line);
  return [path.replace(/^.*[\\/]/, ''), ...(section ? [section] : [])].join(', ');
}

function loadOf(line: string): { path: string; section?: string } {
  const [, path, ...rest] = wordsOf(line) ?? [];
  const section = rest.find((w) => w.key === 'section' || w.key === undefined);
  const plain = (s: string): string => s.replace(/^["']|["']$/g, '');
  return { path: plain(path?.text ?? line), ...(section ? { section: plain(section.text) } : {}) };
}

/** The usual names of the process corners. */
const USUAL_CORNERS = ['tt', 'ff', 'ss', 'sf', 'fs'];

/** The name of a corner as a word of its own, also between `_` or `-` as in `mos_tt`. */
const wordOf = (corner: string): RegExp =>
  new RegExp(
    `(?<![A-Za-z0-9])${corner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`,
    'gi',
  );
const hasWord = (text: string, corner: string): boolean => text.search(wordOf(corner)) >= 0;

/** The part of a line that can name a corner: its section, or in a line without one the last folder and
 *  the file name. The folders before them say where a site keeps its files. */
function cornerPart(line: string): string {
  const { path, section } = loadOf(line);
  return section ?? /[^\\/]*[\\/]?[^\\/]*$/.exec(path)![0];
}

/**
 * The corner that lines which load models name: the first one of `corners` and the usual names that is in a
 * line, or undefined where they name none. In `ss_hot` that is `ss_hot` and not `ss`, where both are corners.
 */
export function cornerNamed(
  lines: readonly string[],
  corners: readonly string[],
): string | undefined {
  const names = [...corners.filter(Boolean), ...USUAL_CORNERS];
  const inLines = new Set(
    lines.flatMap((line) => {
      const inLine = names.filter((name) => hasWord(cornerPart(line), name));
      return inLine.filter((n) => !inLine.some((m) => m.length > n.length && hasWord(m, n)));
    }),
  );
  return names.find((name) => inLines.has(name));
}

/**
 * The lines that load the models at the corner `from`, for the corner `to`, or undefined where they don't
 * show how. The name of the corner has to be a word of its own in the section, or in a line without one in
 * the last folder or the file name. Such a line stays as it is where nothing there reads as the corner.
 */
export function modelsAtCorner(
  lines: readonly string[],
  from: string,
  to: string,
): readonly string[] | undefined {
  if (same(from, to)) return lines;
  if (!from || !to) return undefined;
  // A name in capital letters stays in capital letters.
  const swap = (s: string): string =>
    s.replace(wordOf(from), (m) =>
      m === from ? to : m === from.toUpperCase() ? to.toUpperCase() : to,
    );
  let moved = false;
  const out: string[] = [];
  for (const line of lines) {
    const part = cornerPart(line);
    if (hasWord(part, from)) {
      const at = line.lastIndexOf(part);
      out.push(line.slice(0, at) + swap(part) + line.slice(at + part.length));
      moved = true;
    } else if (
      loadOf(line).section !== undefined ||
      part.toLowerCase().includes(from.toLowerCase())
    )
      return undefined;
    else out.push(line);
  }
  return moved ? out : undefined;
}
