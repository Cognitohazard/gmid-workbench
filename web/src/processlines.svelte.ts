// The lines of a process that the designer pasted for the netlist export, and the simulator of the last
// netlist, as this browser keeps them. The lines hold a path of the designer's machine and names of the
// process, so they are in no sheet, no project file and no saved block.

import { SIMULATORS, type Simulator } from '@gmid/mostab-core';
import type { KeptLines, LinesOwner } from './netlistrows';
import { loadJSON, removeJSON, saveJSON, storedKey } from './storage';

const LINES_KEY = storedKey('gmid.processlines', 'the lines of your process for a netlist');
const SIMULATOR_KEY = storedKey('gmid.simulator', 'the simulator of the last netlist');

const isRecord = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const isSimulator = (x: unknown): x is Simulator =>
  typeof x === 'string' && Object.hasOwn(SIMULATORS, x);
const isTexts = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((t) => typeof t === 'string');

/** A stored entry, or nothing where it isn't one. */
function entryOf(raw: unknown): KeptLines[] {
  if (!isRecord(raw)) return [];
  const { of, name, simulator, transistors, models } = raw;
  if ((of !== 'process' && of !== 'table') || typeof name !== 'string') return [];
  if (!isSimulator(simulator) || !isTexts(transistors) || !Array.isArray(models)) return [];
  const isModels = (m: unknown): m is KeptLines['models'][number] =>
    isRecord(m) && typeof m.corner === 'string' && isTexts(m.lines);
  const modelNames = (x: unknown): Record<string, string> =>
    Object.fromEntries(
      Object.entries(isRecord(x) ? x : {}).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    );
  return [
    {
      of,
      name,
      simulator,
      transistors,
      models: models.filter(isModels),
      picks: modelNames(raw.picks),
      matches: modelNames(raw.matches),
    },
  ];
}

let kept = $state.raw<{ readonly lines: readonly KeptLines[]; readonly simulator: Simulator }>({
  lines: loadJSON(
    LINES_KEY,
    (raw) => (Array.isArray(raw) ? raw.flatMap(entryOf) : null),
    () => [],
  ),
  simulator: loadJSON<Simulator>(
    SIMULATOR_KEY,
    (raw) => (isSimulator(raw) ? raw : null),
    () => 'ngspice',
  ),
});

/** The lines of each process and simulator. */
export const allKept = (): readonly KeptLines[] => kept.lines;

const isOf = (l: KeptLines, { of, name }: LinesOwner, simulator: Simulator): boolean =>
  l.of === of && l.name === name && l.simulator === simulator;

export const keptFor = (owner: LinesOwner, simulator: Simulator): KeptLines | undefined =>
  kept.lines.find((l) => isOf(l, owner, simulator));

/** Keeps the lines of a process for a simulator in the place of those from before, or none. */
export function keepLines(
  owner: LinesOwner,
  simulator: Simulator,
  lines: KeptLines | undefined,
): void {
  if (lines === keptFor(owner, simulator)) return;
  const others = kept.lines.filter((l) => !isOf(l, owner, simulator));
  kept = { ...kept, lines: [...others, ...(lines ? [lines] : [])] };
  if (kept.lines.length) saveJSON(LINES_KEY, kept.lines);
  else removeJSON(LINES_KEY);
}

export const lastSimulator = (): Simulator => kept.simulator;
export function keepSimulator(simulator: Simulator): void {
  kept = { ...kept, simulator };
  saveJSON(SIMULATOR_KEY, simulator);
}

/** Forgets every line and the simulator. */
export function forgetProcessLines(): void {
  kept = { lines: [], simulator: 'ngspice' };
  removeJSON(LINES_KEY);
  removeJSON(SIMULATOR_KEY);
}
