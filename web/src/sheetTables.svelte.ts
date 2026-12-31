// Which table each transistor of a sheet reads: the ones that the channel type binds, the ones that are missing
// or still to choose, and what the tables tell of the values that the designer typed.
//
// Call once during component init.

import {
  boundForRun,
  directionNotes,
  fingersAsked,
  isFingerProblem,
  lengthsBetween,
  namesOnTable,
  targetsBetweenLengths,
  typedOutside,
  unloadedDevice,
  unresolvedDevice,
  type AnyTable,
  type CharacterizedDevice,
  type LinedSheet,
  type NetlistDevice,
  type Verdict,
} from '@gmid/mostab-core';
import type { Calculation } from './calculationHost.svelte';
import { closedIn } from './designresults';
import { bindingModelName, describeBinding, shownAt, type Bench } from './families';
import type { FileHost } from './fileHost.svelte';
import { isTypedStill, type Known } from './filerows';
import { heldNodes } from './heldnodes';
import { exportTable, type ExportTable } from './netlistrows';
import { andWords } from './words';

/** The transistors that take a table, by name. */
export const partWords = (names: readonly string[]): string =>
  `transistor${names.length === 1 ? '' : 's'} ${andWords(names)}`;

export type SheetTables = ReturnType<typeof sheetTables>;

export function sheetTables(o: {
  readonly bench: () => Bench;
  /** The open sheet. */
  readonly files: FileHost;
  readonly calculation: Calculation;
}) {
  const bench = $derived(o.bench());
  const primary = $derived(bench.primary);
  const { files } = o;
  const { condText } = o.calculation;
  const { shownSheet, keys, holding, runs, homeRun, refKey, result } = $derived(o.calculation);
  /** A sheet with the devices that the run binds its transistors to, with the lists of those that it bound
   *  and of those that it leaves open. */
  const boundBy = (doc: LinedSheet): ReturnType<typeof boundForRun> =>
    primary ? boundForRun(doc, primary, bench.deviceOf) : { doc, bound: [], open: [] };
  const polar = $derived(boundBy(shownSheet));
  /** A block the run on screen bound by its type: named only where that run's result says so. */
  const boundAt = (path: string) =>
    result?.warnings.some((w) => w.rule === 'sheet-polarity-bound' && w.location === path)
      ? polar.bound.find((b) => b.path === path)
      : undefined;
  const openAt = (path: string) => polar.open.find((o) => o.path === path);
  /** The blocks the run bound by their type, one entry per device: the note names them together. */
  const boundGroups = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one derivation
    const by = new Map<string, { name: string; polarity: string; blocks: string[] }>();
    for (const b of polar.bound) {
      if (!boundAt(b.path)) continue;
      const g = by.get(b.binding) ?? { name: b.name, polarity: b.polarity, blocks: [] };
      g.blocks.push(b.path);
      by.set(b.binding, g);
    }
    return [...by.values()];
  });
  /** The bound note as text, for the copied results and the SPICE header. */
  const boundNote = (g: (typeof boundGroups)[number]) => {
    return `${partWords(g.blocks)} ${g.blocks.length === 1 ? 'is' : 'are'} sized on ${g.name}, the one ${g.polarity}-channel device loaded`;
  };
  /** The types several loaded devices have, with the blocks that declare one and name no device:
   *  the sheet head offers each candidate as one click that binds all of those blocks to it. */
  const unchosenTypes = $derived.by(() => {
    if (holding) return [];
    const several = polar.open.filter((o) => o.candidates.length > 1);
    return (['n', 'p'] as const).flatMap((t) => {
      const of = several.filter((o) => o.polarity === t);
      return of.length
        ? [{ type: `${t}-channel`, blocks: of.map((o) => o.path), candidates: of[0].candidates }]
        : [];
    });
  });
  /** Each device a block of the sized design names that has no table where the design is sized,
   *  with the blocks sized on it. The engine sized the design around them, so its verdict is
   *  undetermined for that reason (its own words follow); the panel leads with what to load. */
  const missingDevices = $derived.by((): { name: string; blocks: readonly string[] }[] => {
    const sized = runs.find((r) => r.design === 'sized');
    // Only a run the engine sized around the missing devices: one refused for another reason too
    // has no design to say this of, and reads as refused.
    if (holding || sized?.state !== 'not-evaluated' || !sized.result) return [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one derivation
    const by = new Map<string, string[]>();
    for (const i of sized.issues) {
      if (i.kind !== 'absent-condition' || !i.transistors) continue;
      if (closedIn(sized, bench.isClosed).includes(i)) continue;
      const name =
        i.missing === 'device'
          ? describeBinding(i.device)
          : `${i.device} at ${condText(sized.key)}`;
      by.set(name, [...(by.get(name) ?? []), ...i.transistors]);
    }
    return [...by].map(([name, blocks]) => ({ name, blocks }));
  });
  /** The channel types no loaded device of the primary's process has, with the blocks that
   *  declare them and name no device: the load prompt asks for a table of that type. */
  const missingTypes = $derived.by(
    (): { name: string; type: string; blocks: readonly string[] }[] => {
      if (holding) return [];
      const none = polar.open.filter((o) => o.candidates.length === 0);
      return (['n', 'p'] as const).flatMap((t) => {
        const blocks = none.filter((o) => o.polarity === t).map((o) => o.path);
        return blocks.length
          ? [{ name: `a ${t}-channel table`, type: `${t}-channel`, blocks }]
          : [];
      });
    },
  );
  /** Whether the load prompt names the transistor that failed, or the message at a finger width does. */
  const isPrompted = (f: Verdict['failed'][number]): boolean => {
    const problem = unresolvedDevice(f)?.problem;
    if (problem && isFingerProblem(problem)) return true;
    const hasPrompt = missingDevices.length || missingTypes.length || unchosenTypes.length;
    return !!hasPrompt && (!!unloadedDevice(f) || problem === 'unchosen');
  };
  /** The verdict without the transistors that the panel names already, so that no sentence about them stands
   *  there two times. */
  const promptedVerdict = <V extends Verdict | undefined>(v: V): V =>
    v && ({ ...v, failed: v.failed.filter((f) => !isPrompted(f)) } as V);
  /** The typed values that the run found outside a table where the design is sized, for the designer
   *  to correct. One that was typed again since that run waits for the next one. */
  const toCorrect = $derived(
    (homeRun?.result ? typedOutside(shownSheet, homeRun.result) : []).filter(
      (o) => o.path.length || isTypedStill(files.counted.file, o),
    ),
  );
  /** The table of a transistor of a sheet file at the condition on the screen. One that names no device
   *  reads the active one, if that has its type. */
  const tableOfTransistor = (transistor: string): AnyTable | undefined => {
    const transistors = 'transistors' in polar.doc ? polar.doc.transistors : [];
    const line = transistors.find(({ name }) => name === transistor);
    const own = openAt(transistor) ? undefined : primary;
    const device = line?.device === undefined ? own : bench.deviceOf(line.device);
    // Until a finger width is set, the smallest one stands for it.
    const asked = fingers?.find((a) => a.transistor === transistor);
    return device && shownAt(device, refKey, asked?.finger || undefined);
  };
  /** The finger width of each transistor of the sheet as it stands now, beside those that are loaded. */
  const fingers = $derived(primary && fingersAsked(files.counted.lines, primary, bench.deviceOf));
  const primaryPolarity = $derived(primary?.conditions[0]?.meta.polarity?.device);
  /** Whether a device is written with the sheet's own device, or bound to one of its own. A
   *  device of neither kind was sized on the sheet's table, of the other channel type. */
  const spiceNamed = (d: NetlistDevice): boolean =>
    !!d.device || (!!primary && primaryPolarity === d.polarity);
  /** The model a device is written with: the device its block is bound to, else the sheet's own
   *  device where the channel types agree, else a generic name, which the netlist says. */
  const spiceModel = (d: NetlistDevice): string | undefined =>
    spiceNamed(d) ? spiceTable(d) : undefined;
  /** The table a device is sized on: the device its block is bound to, else the sheet's own. */
  const spiceTable = (d: NetlistDevice): string | undefined =>
    d.device ? (bench.deviceOf(d.device)?.device ?? bindingModelName(d.device)) : primary?.device;
  /** The device whose tables a device is written from: the one its block is bound to, else the sheet's
   *  own; none for a device written under a generic name, which is not on a table of its own channel
   *  type. */
  const spiceDevice = (d: NetlistDevice): CharacterizedDevice | undefined =>
    d.device ? bench.deviceOf(d.device) : spiceNamed(d) ? primary : undefined;
  /** What the netlist reads of those tables, at the condition on screen, because each table loads the
   *  models at its own corner. */
  const spiceTableOf = (d: NetlistDevice): ExportTable | undefined => {
    const dev = spiceDevice(d);
    return dev && exportTable(dev, shownAt(dev, refKey, d.Wf), d.polarity);
  };
  /** The lengths of a sheet file that a table doesn't store at the conditions that are checked. */
  const betweenLengths = $derived(
    primary
      ? lengthsBetween(shownSheet, primary, keys, bench.deviceOf, { result: homeRun?.result })
      : [],
  );
  /** What the tables and the calculation tell of a sheet file. */
  const known = $derived<Known>({
    columnsOf: (transistor) => {
      const table = tableOfTransistor(transistor);
      return table && namesOnTable(table);
    },
    outside: toCorrect,
    unmet: homeRun?.result && targetsBetweenLengths(homeRun.result),
    held: homeRun?.result && heldNodes(homeRun.result),
    directions: homeRun?.result && directionNotes(shownSheet, homeRun.result),
    lengths: primary && { lengths: betweenLengths, keys, conditionName: condText },
    fingers,
  });
  /** Those of this sheet's own params, whose fields carry the message. */
  const outsideFields = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a new map for each result
    new Map(toCorrect.flatMap((o) => (o.path.length ? [] : [[o.param, o] as const]))),
  );

  return {
    boundBy,
    boundNote,
    promptedVerdict,
    tableOfTransistor,
    spiceModel,
    spiceTable,
    spiceTableOf,
    get boundGroups() {
      return boundGroups;
    },
    get missingDevices() {
      return missingDevices;
    },
    get missingTypes() {
      return missingTypes;
    },
    get unchosenTypes() {
      return unchosenTypes;
    },
    get toCorrect() {
      return toCorrect;
    },
    get outsideFields() {
      return outsideFields;
    },
    get known() {
      return known;
    },
  };
}
