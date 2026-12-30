// The sizing of one transistor in the Viewer: what the designer typed, the size and the point that
// follow from it (fivevalues.ts), and what the table says about both. The fields (SizingFields.svelte)
// show it, and the charts draw its point and its length. All numbers come from the core.
//
// Call once during component init (it registers $effect).

import {
  availabilityOf,
  BIAS_AXES,
  conditionOf,
  deriveColumn,
  fallbackMessage,
  fixTable,
  formatEng,
  formatQuantity,
  independentOf,
  integratedNoise,
  metaScalars,
  numbersOf,
  mismatch,
  missingShort,
  NO_LENGTH_SWEEP,
  noiseSource,
  parseEng,
  parseSI,
  PER_WIDTH_KEYS,
  sheetFile,
  sizeDevice,
  SIZING_QUANTITIES,
  SIZER_READOUT,
  sizingTableErrors,
  sameLength,
  storedAround,
  tableErrorMarked,
  tableFallbacks,
  tableTempC,
  thermalNoise,
  unavailableText,
  UNIT_SPACE,
  widthCopies,
  widthInvariant,
  type AnyTable,
  type DeviceTable,
  type SizeResult,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import { alsoFits, limitFor, saidValue, unitIn } from './alsofits';
import { markedNoiseLabel } from './approx';
import { outsideText } from './correct';
import { GM_ID, LENGTH_AXIS, reduceForSizing, sizingBias, SWEEP_AXIS } from './dashboard';
import { commitEng, fieldText, markInvalid } from './eng';
import type { ErrorMark } from './errorHost.svelte';
import { errorText, estimateLine, gapText, reasonHtml } from './errortext';
import {
  compared,
  fiveValues,
  placeAxes,
  valueIn,
  valuesNeeded,
  type Fit,
  type FiveValues,
  type Limit,
  type Problem,
} from './fivevalues';
import { weakHint, type RowHint } from './hints';
import { axisUnit, qLabel } from './labels';
import { lengthNote, storedLengths } from './lengthnote';
import { isGivenBy } from './quantities';
import { loadJSON, saveJSON, SIZER_KEY } from './storage';

/** The quantities that always have a row, beside the length and the voltages. Any other one of the table can be added. */
export const OWN_ROWS = ['gm_id', 'id', 'W', 'vgs', 'vdsat', 'gm', 'ft', 'gm_gds', 'id_w'] as const;

/** The unit beside a field. gm/ID is a transconductance for each ampere there. */
export const fieldUnit = (q: string): string => (q === GM_ID ? 'S/A' : unitIn(q));
/** The unit that a value is written with: gm/ID is written as a plain number, never with a prefix. */
const writtenUnit = (q: string): string => (q === GM_ID ? '1/V' : unitIn(q));
/** A value of a quantity as its field shows it. */
export const valueInField = (q: string, v: number): string => fieldText(v, writtenUnit(q));

export type FieldState = 'typed' | 'bad' | 'solved' | 'open';

/** Where a sentence about the result stands: at the field of a quantity, at the end of the values of the
 *  point, or with the noise. */
type NotePlace = string;

// Field text is read with SI prefixes and may end in the field's unit: "10 µA", "10u", "8 M" (mega),
// "8 m" (milli). Empty is no value. Text that cannot be read is no value either, and reasonOf says why.
const parseNum = (s: string, unit?: string): number | undefined => {
  if (s.trim() === '') return undefined;
  try {
    return parseSI(s, unit);
  } catch {
    return undefined;
  }
};
export const reasonOf = (s: string, unit?: string): string | undefined => {
  if (s.trim() === '') return undefined;
  try {
    parseSI(s, unit);
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
};
/** A field's text in the form it was understood, or the text as typed when it cannot be read. */
export const understood = (text: string, unit: string): string => {
  const v = parseNum(text, unit);
  return v === undefined ? text : fieldText(v, unit);
};

const LIMIT_SIGN = /^\s*[<>≤≥=]/;
/** What a text such as `>= 60` asks of a quantity. Undefined where it is not a limit, or not a whole one. */
function limitIn(text: string, unit: string): Limit | undefined {
  if (!LIMIT_SIGN.test(text)) return undefined;
  const read = sheetFile.readRequirement(`x ${text}`);
  if ('refused' in read || read.limit === undefined || read.op === '==') return undefined;
  const v = parseNum(read.limit, unit);
  return v === undefined ? undefined : read.op === '>=' ? { min: v } : { max: v };
}
/** Why the text of a field is neither a value nor a limit. */
export function refusalOf(text: string, q: string): string | undefined {
  if (!LIMIT_SIGN.test(text)) return reasonOf(text, fieldUnit(q));
  const isLimit = limitIn(text, fieldUnit(q)) !== undefined;
  return isLimit || text.trim().length <= 2 ? undefined : 'Write a limit as >= or <= and a number.';
}

// The matching coefficients are PDK constants. Their fields take the usual units (mV·µm, %·µm), and the
// core takes SI (V·m, ·m). One factor each way: UI = SI × K, SI = UI ÷ K.
export const AVTH_UNIT = 'mV·µm';
export const ABETA_UNIT = '%·µm';
const AVT_UI_PER_SI = 1e9; // V·m → mV·µm
const ABETA_UI_PER_SI = 1e8; // ·m → %·µm (1 % = 0.01)
// Generic placeholders, used where the device declares no coefficient. The library sheets default to
// the same values.
const AVTH_GENERIC = '5'; // mV·µm
const ABETA_GENERIC = '1'; // %·µm
const toUi = (si: number, k: number): string => String(+(si * k).toPrecision(6));
const FCO_GENERIC = 1e6;

export const PLACEHOLDER_NOTE = 'placeholder: type your foundry’s value';
/** Where a coefficient comes from. A device may declare one and not the other, and a figure that rests
 *  on a generic placeholder is not this device's. */
export type CoefFrom = 'device' | 'entered' | 'generic';
export const COEF_WORDS: Record<CoefFrom, string> = {
  device: 'from the device',
  entered: 'entered',
  generic: PLACEHOLDER_NOTE,
};
type Coef = 'avth' | 'abeta';

/** A transistor of a sheet at its point: with the gate voltage and the width that the sheet calculated, or
 *  with a gm/ID in their place while the sheet has none for it. What is not known yet is absent. */
export interface SheetPoint {
  readonly L?: number;
  readonly id?: number;
  readonly vgs?: number;
  readonly W?: number;
  readonly gm_id?: number;
}

const namesIn = (saved: unknown): string[] =>
  Array.isArray(saved) ? saved.filter((q) => typeof q === 'string' && isKnownQuantity(q)) : [];
const isKnownQuantity = (q: string): boolean =>
  SIZING_QUANTITIES.includes(q) || [LENGTH_AXIS, ...BIAS_AXES].includes(q);
function limitsIn(saved: unknown): Record<string, Limit> {
  const isEnd = (v: unknown): boolean => v === undefined || Number.isFinite(v);
  return Object.fromEntries(
    Object.entries((saved ?? {}) as Record<string, Limit | null>).flatMap(([q, limit]) =>
      isKnownQuantity(q) && limit && isEnd(limit.min) && isEnd(limit.max) ? [[q, limit]] : [],
    ),
  );
}

export type Sizing = ReturnType<typeof createSizing>;

export function createSizing(o: {
  /** The table that the Viewer shows, which can come without its values. */
  head: () => AnyTable;
  /** The same table with its values, or undefined while they are read. */
  table: () => DeviceTable | undefined;
  /** The bias that the charts and the sizing share. A field writes it. */
  bias: () => Record<string, number>;
  /** The transistor of a sheet. It takes the place of the typed length and the typed pair. */
  of?: () => SheetPoint | undefined;
}) {
  const head = $derived(o.head());

  // What is typed survives a reload with the bench, as the user's own text.
  const saved = loadJSON(
    SIZER_KEY,
    (r) => (r && typeof r === 'object' ? (r as Record<string, unknown>) : null),
    () => null,
  );
  // Saved text is restored in the form the field shows. Text saved before the fields read SI prefixes
  // (no `si` mark) was read the SPICE way, where `M` is milli, and is restored in the meaning it had
  // then, so a reload never changes a value.
  const savedSpice = saved !== null && saved.si !== true;
  const restored = (k: string, fallback: string, unit: string): string => {
    const text = saved?.[k];
    if (typeof text !== 'string') return fallback;
    if (text.trim() === '') return text;
    try {
      return fieldText(savedSpice ? parseEng(text) : parseSI(text, unit), unit);
    } catch {
      return text;
    }
  };
  /** The other quantities that are saved with a text. */
  const savedNames = Object.keys(saved ?? {}).filter(
    (k) => SIZING_QUANTITIES.includes(k) && !(OWN_ROWS as readonly string[]).includes(k),
  );
  const text: Record<string, string> = $state(
    Object.fromEntries(
      [...OWN_ROWS, ...savedNames].map((k) => {
        const unit = writtenUnit(k);
        // 'gmId' is the name an earlier build stored gm/ID under.
        return [k, restored(k, k === GM_ID ? restored('gmId', '', unit) : '', unit)];
      }),
    ),
  );
  /** The least and the greatest value that the designer accepts of a quantity. */
  let limits = $state.raw<Record<string, Limit>>(limitsIn(saved?.limits));
  /** The rows that the designer added. */
  let added = $state.raw<string[]>(namesIn(saved?.rows));
  /** The length and the voltages whose value the designer released. */
  let released = $state.raw<string[]>(namesIn(saved?.open));
  let flo = $state(restored('flo', '1', 'Hz'));
  let fhi = $state(restored('fhi', '1 G', 'Hz'));

  // ── The length. Any length inside the table can be typed. A typed length stays when the table
  // changes, and a table that does not reach it is read at its shortest length, which the field says.
  const lengths = $derived(head.grid.axes.find((a) => a.name === LENGTH_AXIS)?.values);
  /** The typed length, or the last one that the tool read, where it is released. */
  let typedL = $state(typeof saved?.L === 'number' ? saved.L : undefined);
  /** `v` where this table reaches it, on the stored length where it is one but for rounding. */
  const reached = (v: number): number | undefined => {
    if (!lengths?.length) return undefined;
    const near = lengths.find((l) => sameLength(v, l));
    if (near !== undefined) return near;
    return v > lengths[0] && v < lengths[lengths.length - 1] ? v : undefined;
  };
  const ownL = $derived(
    (typedL === undefined ? undefined : reached(typedL)) ?? lengths?.[0] ?? NaN,
  );
  const L = $derived.by((): number => {
    const of = o.of?.();
    if (of) return (of.L === undefined ? undefined : reached(of.L)) ?? NaN;
    return five?.at[LENGTH_AXIS] ?? ownL;
  });
  const outsideL = (v: number): string =>
    outsideText(
      { quantity: 'l', value: v, held: [lengths![0], lengths![lengths!.length - 1]], reads: [] },
      { unit: 'm' },
    );
  const lNote = $derived(
    !o.of?.() &&
      !released.includes(LENGTH_AXIS) &&
      typedL !== undefined &&
      lengths?.length &&
      reached(typedL) === undefined
      ? `${outsideL(typedL)} The transistor is read at ${formatQuantity(L, 'm')}.`
      : undefined,
  );
  /** A length between two stored ones: what is said about it, and those two. */
  const between = $derived.by(() => {
    const around = storedAround([head], L);
    return around && { text: lengthNote({ length: L }), stored: storedLengths(around) };
  });
  /** Takes the value of the field of a length or a voltage: a number, a limit, or nothing. */
  function commitAxis(axis: string, el: HTMLInputElement): void {
    const limit = limitIn(el.value, axisUnit(axis));
    if (limit) {
      setLimit(axis, limit);
      release(axis);
      el.value = '';
    } else if (axis === LENGTH_AXIS) commitL(el);
    else commitBias(axis, el);
  }
  function commitL(el: HTMLInputElement): void {
    commitEng(
      el,
      released.includes(LENGTH_AXIS) ? undefined : L,
      (v) => {
        if (v === null) return release(LENGTH_AXIS);
        const at = lengths && reached(v);
        if (at !== undefined) useL(at);
        else if (lengths) {
          const now = released.includes(LENGTH_AXIS)
            ? ''
            : ` It is still ${formatQuantity(L, 'm')}.`;
          markInvalid(el, `${outsideL(v)}${now}`);
        }
      },
      true,
      'm',
    );
  }
  function useL(length: number): void {
    typedL = length;
    released = released.filter((a) => a !== LENGTH_AXIS);
  }

  // Only what the designer typed is stored. The coefficients and the noise corner come from each device.
  $effect(() => {
    saveJSON(SIZER_KEY, {
      ...text,
      ...{ flo, fhi, L: typedL, si: true },
      ...{ limits, rows: added, open: released },
    });
  });

  // ── The bias: every axis except the length and vgs, each at the value the charts read. A value past an
  // end of the table is read at that end, and the field says so.
  const held = $derived(sizingBias(head, o.bias()));
  const fixed = $derived.by((): Record<string, number> => {
    if (o.of?.() || !five) return held;
    return Object.fromEntries(Object.entries(five.at).filter(([axis]) => axis !== LENGTH_AXIS));
  });
  /** The value of an axis, vgs too, which the charts along another axis are held at. */
  const biasAt = (axis: string): number | undefined => fixed[axis] ?? o.bias()[axis];
  const clamps = $state<Record<string, { typed: number; at: number }>>({});
  /** The note at a bias field. It stands only while the bias sits where the clamp put it, on a table
   *  that ends there. */
  function biasNote(axis: string): string | undefined {
    const c = clamps[axis];
    const held = head.grid.axes.find((a) => a.name === axis)?.values;
    if (!c || !held || biasAt(axis) !== c.at || released.includes(axis)) return undefined;
    if (c.typed >= held[0] && c.typed <= held[held.length - 1]) return undefined;
    const unit = axisUnit(axis);
    return (
      `${axis} = ${formatQuantity(c.typed, unit)} is outside the table. The transistor is read at ` +
      `${axis} = ${formatQuantity(c.at, unit)}, where the table ends.`
    );
  }
  function commitBias(axis: string, el: HTMLInputElement): void {
    const held = head.grid.axes.find((a) => a.name === axis)?.values;
    const unit = axisUnit(axis);
    commitEng(
      el,
      released.includes(axis) ? undefined : biasAt(axis),
      (v) => {
        if (v === null) release(axis);
        if (v === null || !held) return;
        const at = Math.min(Math.max(v, held[0]), held[held.length - 1]);
        // Committing the value that the field was moved to, as it reads there, keeps the note.
        const was = clamps[axis];
        const same = was !== undefined && Math.abs(v - was.at) < 1e-9;
        if (!same) clamps[axis] = { typed: v, at };
        o.bias()[axis] = same ? was.at : at;
        released = released.filter((a) => a !== axis);
        el.value = fieldText(at, unit);
      },
      axis !== SWEEP_AXIS,
      unit,
    );
  }

  // ── What is typed. Five values fix a transistor, and what follows from the typed ones takes no typing.
  const axes = $derived(placeAxes(head));
  const isGiven = (q: string): boolean => isGivenBy(head, q);
  /** The quantities with a row, without the length and the voltages. */
  const rows = $derived([...OWN_ROWS, ...added].filter((q) => (q === 'vdsat' ? isGiven(q) : true)));
  const numbers = $derived(
    Object.fromEntries(rows.map((q) => [q, parseNum(text[q] ?? '', fieldUnit(q))])),
  );
  /** The quantities whose typed number counts. A table with less axes than the one before can fix with less. */
  const typed = $derived(
    independentOf(
      [
        ...axes.filter((a) => !released.includes(a)),
        ...rows.filter((q) => numbers[q] !== undefined && isGiven(q)),
      ],
      axes,
    ),
  );
  /** The typed values as text, so the transistor is calculated only when one of them changes. */
  const values = $derived(
    JSON.stringify(
      typed.map((q) => [q, numbers[q] ?? (q === LENGTH_AXIS ? ownL : held[q])] as const),
    ),
  );
  const five = $derived.by((): FiveValues | undefined => {
    const t = o.table();
    if (o.of?.() || !t || !lengths) return undefined;
    const of = Object.fromEntries(JSON.parse(values) as [string, number][]);
    // A value that is released stays where the charts were, until the others give it.
    const last = untrack(() => ({ ...held, [LENGTH_AXIS]: ownL }));
    return fiveValues(t, { values: of, limits }, last);
  });
  // A value that was found is where the charts stay when it is no longer found.
  $effect(() => {
    if (!five?.found) return;
    const { axis } = five.found;
    const v = five.at[axis];
    untrack(() => {
      if (axis === LENGTH_AXIS) typedL = v;
      else if (o.bias()[axis] !== v) o.bias()[axis] = v;
    });
  });
  const left = $derived(five?.left ?? valuesNeeded(axes) - typed.length);
  const isFixed = (q: string): boolean =>
    five?.isFixed(q) ?? independentOf([...typed, q], axes).length === typed.length;
  /** The state of a field. What the typed values fix is worked out, and takes no typing until one is released. */
  const stateOf = (q: string): FieldState => {
    if (typed.includes(q)) return sizing.outside?.key === q ? 'bad' : 'typed';
    // A quantity that the table has no value for sets nothing.
    if (isFixed(q) || !(axes.includes(q) || isGiven(q))) return 'solved';
    return refusalOf(text[q] ?? '', q) === undefined ? 'open' : 'bad';
  };
  function release(q: string): void {
    if (!axes.includes(q)) text[q] = '';
    else if (!released.includes(q)) released = [...released, q];
  }
  /** Takes the text of a field in the form it was understood, or as a limit. */
  function commit(q: string): void {
    const limit = limitIn(text[q], fieldUnit(q));
    if (limit) setLimit(q, limit);
    text[q] = limit ? '' : understood(text[q], writtenUnit(q));
  }
  /** Adds one end to the limits of a quantity, or takes the ends away that are undefined. */
  function setLimit(q: string, change: Limit): void {
    const { min, max } = { ...limits[q], ...change };
    const { [q]: _, ...others } = limits;
    const ends = { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
    limits = Object.keys(ends).length ? { ...others, [q]: ends } : others;
  }
  /** What is left to set: how many values, and up to three quantities that would give one. */
  const toSet = $derived.by(() => {
    const open = [...axes, 'gm_id', 'id', 'W', 'gm', 'gm_gds', 'ft', 'vgs'].filter(
      (q) => !isFixed(q) && (axes.includes(q) || isGiven(q)),
    );
    // Of several, the ones that are named give all of them together.
    const together = independentOf([...typed, ...open], axes).slice(typed.length);
    return { left, names: left === 1 ? open.slice(0, 3) : together.slice(0, left) };
  });
  /** Whether a length or a voltage is typed or was found. */
  const isPlaced = (axis: string): boolean =>
    !five || typed.includes(axis) || five.found?.axis === axis;
  /** The typed quantities that give a length, a voltage or a gm/ID that is not typed. */
  function settersOf(q: string): readonly string[] {
    if (!five?.fit || typed.includes(q) || !isFixed(q)) return [];
    if (five.found?.axis === q) return [five.found.by];
    if (q !== GM_ID) return [];
    const free = five.pair.filter(widthInvariant);
    return free.length ? free : five.pair;
  }

  /** What the row of a value that the typed ones fix only weakly says. A length or a voltage stays typed. */
  function hintAt(q: string): RowHint | undefined {
    const weak = five?.weak;
    return weak?.name === q ? weakHint(weak, (_, by) => !axes.includes(by)) : undefined;
  }
  /** Types the present number of a quantity in place of another typed one. */
  function typeInPlace(q: string, by: string): void {
    const v = axes.includes(q) ? undefined : result?.quantities[q];
    if (axes.includes(q)) released = released.filter((a) => a !== q);
    else if (v !== undefined) text[q] = valueInField(q, v);
    text[by] = '';
  }

  // ── The size.
  /** The table at the bias, over the length and vgs, which is the form that sizeDevice reads. */
  const slice = $derived.by(() => {
    if (five?.fit) return five.fit.slice;
    const t = o.table();
    return t && reduceForSizing(t, { ...o.bias(), ...fixed });
  });

  interface Sized {
    result?: SizeResult;
    /** The two values that set it. */
    supplied?: Readonly<Record<string, number>>;
    /** Why no size is possible, as text. */
    err?: string;
    /** The same, as safe HTML at the field that it is about. */
    outside?: { key: string; html: string };
    /** What to do about it, as safe HTML. */
    fix?: string;
    /** The least value to require in the place of a typed one, and its text. */
    atLeast?: { quantity: string; text: string };
  }
  /** The least and the greatest value of a quantity along the gate voltage, at one length. */
  function rangeAt(t: DeviceTable, k: string, l: number): [number, number] | undefined {
    const at = { ...fixed, [LENGTH_AXIS]: l };
    try {
      const all = deriveColumn(fixTable(t, at).grid, k, {
        ...metaScalars(t.meta),
        ...at,
      });
      const held = [...all].filter(Number.isFinite);
      return held.length ? [Math.min(...held), Math.max(...held)] : undefined;
    } catch {
      return undefined;
    }
  }
  /** Why there is no transistor with the typed values, at the field of the value that it is about. */
  function noSize(problem: Problem): Sized {
    const lengthsText = (ls: readonly number[]): string =>
      ls.map((l) => formatQuantity(l, 'm')).join(', ');
    switch (problem.kind) {
      case 'outside': {
        const { key, target, reach } = problem.error;
        const { held, L, gmId, beside } = reach;
        const words = outsideText(
          {
            quantity: key,
            value: target,
            held,
            reads: [{ device: head.id.device, held, L, gmId, beside }],
          },
          { unit: writtenUnit(key), at: 'this L' },
        );
        return {
          outside: { key: typed.includes(key) ? key : (five?.pair[0] ?? 'W'), html: words },
          fix: problem.works.length
            ? `works at L = ${lengthsText(problem.works)}`
            : 'no characterized length on this device supports it',
        };
      }
      case 'limit': {
        const q = problem.quantity;
        const { min, max } = limits[q];
        const ends = [
          ...(min === undefined ? [] : [`at least ${saidValue(q, min)}`]),
          ...(max === undefined ? [] : [`at most ${saidValue(q, max)}`]),
        ].join(' and ');
        const none =
          released.includes(LENGTH_AXIS) && !five?.fit
            ? 'No length of the table gives'
            : 'No transistor with these values has';
        return { outside: { key: q, html: `${none} a ${qLabel(q)} of ${ends}.` } };
      }
      case 'steps': {
        const q = problem.quantity;
        const text = saidValue(q, numbers[q]!);
        const html = `A found L comes in steps, so ${qLabel(q)} can't be exactly ${text}.`;
        return { outside: { key: q, html }, atLeast: { quantity: q, text } };
      }
      case 'not-found': {
        const q = problem.axis;
        const all = head.grid.axes.find((a) => a.name === q)!.values;
        const ends = [all[0], all[all.length - 1]].map((v) => saidValue(q, v));
        const html = `No ${qLabel(q)} from ${ends.join(' to ')} was found that gives these values together.`;
        return { outside: { key: q, html } };
      }
      case 'alike': {
        const q = problem.axis;
        const html = `${qLabel(GM_ID)} and ${qLabel(SWEEP_AXIS)} do not set ${qLabel(q)} here. Type another quantity in the place of one of them.`;
        return { outside: { key: q, html } };
      }
      case 'several-open': {
        const names = problem.axes.map(qLabel).join(' and ');
        const html = `Only one of ${names} is found at a time. Release another value, and type one of them.`;
        return { outside: { key: problem.axes[0], html } };
      }
      case 'refused':
        return { err: problem.text };
    }
  }
  /** Requires at least the typed value of a quantity, in the place of the value itself. */
  function requireAtLeast(q: string): void {
    setLimit(q, { min: numbers[q] });
    text[q] = '';
  }
  /** The size of the transistor of a sheet. Where it has none, the sheet says why. */
  function sizeOf({ id, vgs, W, gm_id }: SheetPoint): Sized {
    const pair = gm_id === undefined ? { vgs, W } : { gm_id, id };
    const isKnown = Object.values(pair).every((v) => v !== undefined) && Number.isFinite(L);
    if (!slice || !isKnown) return {};
    try {
      const at = sizeDevice({ table: slice, L, ...pair });
      return { result: at, supplied: { gm_id: at.gm_id, id: at.id } };
    } catch {
      return {};
    }
  }
  const sizing = $derived.by((): Sized => {
    const of = o.of?.();
    if (of) return sizeOf(of);
    if (!lengths) return { err: NO_LENGTH_SWEEP };
    if (five?.problem) return noSize(five.problem);
    if (!five?.fit || five.left) return {};
    const { fit, pair } = five;
    return {
      result: fit.result,
      supplied: Object.fromEntries(pair.map((q) => [q, valueIn(fit, q)!])),
    };
  });
  const result = $derived(sizing.result);
  /** Why the table gives no value for a figure, in the short form ("no cgg column"), or undefined
   *  where it gives one. */
  const missingOf = (k: string): string | undefined => {
    const a = availabilityOf(head, k);
    return a && !a.available ? missingShort(a) : undefined;
  };
  /** A value of the transistor by its name. While a value is left to set, only what the typed ones fix has one. */
  const valueOf = (k: string): number | undefined => {
    if (result) return k === SWEEP_AXIS ? result.vgs : result.quantities[k];
    return five?.fit && !five.problem && isFixed(k) ? valueIn(five.fit, k) : undefined;
  };

  // ── The other transistors that have the typed values.
  const stated = $derived(
    five?.pair.flatMap((q) => (five.fit ? [[q, valueIn(five.fit, q)!] as const] : [])) ?? [],
  );
  const others = $derived(result ? (five?.others ?? []) : []);
  const several = $derived(
    others.length && five?.fit ? compared([five.fit, ...others], stated) : undefined,
  );
  const comparison = $derived(several && alsoFits(several.fits, several.common));
  /** Takes another one by a limit on its gm/ID. */
  function useOther(fit: Fit): void {
    if (!several) return;
    const { fits, common } = several;
    const found = limitFor(fits[others.indexOf(fit) + 1], fits, common.axes);
    if (found) setLimit(found.quantity, { min: undefined, max: undefined, ...found });
  }

  /** Reads any expression at the sized point, from the table that the size came from: its value at the
   *  width of the table, as a chart draws it, and whether it grows with the width. Undefined where no
   *  size exists or the table gives no value. */
  const readAt = $derived(result && slice && readerAt(slice, L, result.vgs));
  function readerAt(t: DeviceTable, l: number, vgs: number) {
    const at = { ...fixed, [LENGTH_AXIS]: l, [SWEEP_AXIS]: vgs };
    const grid = fixTable(t, at).grid;
    const scalars: Record<string, number> = { ...metaScalars(t.meta), ...at };
    // The same point of a table twice as wide.
    const wide = {
      ...grid,
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never changed after it is made
      quantities: new Map(
        [...grid.quantities].map(([k, v]) => [
          k,
          PER_WIDTH_KEYS.has(k) ? numbersOf(v).map((x) => 2 * x) : v,
        ]),
      ),
    };
    const wideScalars = 'w' in scalars ? { ...scalars, w: 2 * scalars.w } : scalars;
    return (expr: string): { value: number; perWidth: boolean } | undefined => {
      try {
        const value = deriveColumn(grid, expr, scalars)[0];
        if (!Number.isFinite(value)) return undefined;
        const twice = deriveColumn(wide, expr, wideScalars)[0];
        return { value, perWidth: Math.abs(twice - value) > 1e-9 * Math.abs(value) };
      } catch {
        return undefined; // the chart says why the expression has no value
      }
    };
  }
  /** Reads any expression at the gm/ID and the current of the sized point, at each length between two:
   *  its least and its greatest value, at the width of the table. A length that does not reach this
   *  gm/ID is left out. */
  function readAlongLengths([from, to]: readonly [number, number]) {
    if (!result || !slice) return undefined;
    const { gm_id, id } = result;
    const inside = [...(lengths ?? [])].filter((l) => l > from && l < to);
    const readers = [from, ...inside, to].flatMap((l) => {
      try {
        return readerAt(slice, l, sizeDevice({ table: slice, L: l, gm_id, id }).vgs);
      } catch {
        return [];
      }
    });
    return (expr: string): readonly [number, number] | undefined => {
      const values = readers.flatMap((read) => read(expr)?.value ?? []);
      return values.length > 1 ? [Math.min(...values), Math.max(...values)] : undefined;
    };
  }
  /** The gm/ID at the place on the curve of this length where an expression has a value. Of several, it is
   *  the one nearest to the sized point. */
  function gmIdWhere(expr: string, value: number): number | undefined {
    if (!result || !slice) return undefined;
    const at = { ...fixed, [LENGTH_AXIS]: L };
    const { grid } = fixTable(slice, at);
    const read = (e: string) => deriveColumn(grid, e, { ...metaScalars(slice.meta), ...at });
    try {
      const [xs, gs] = [read(expr), read('gm_id')];
      let nearest: number | undefined;
      const isNearer = (g: number): boolean =>
        nearest === undefined || Math.abs(g - result.gm_id) < Math.abs(nearest - result.gm_id);
      for (let i = 1; i < xs.length; i++) {
        const t = (value - xs[i - 1]) / (xs[i] - xs[i - 1]);
        const g = gs[i - 1] + t * (gs[i] - gs[i - 1]);
        if (t >= 0 && t <= 1 && isNearer(g)) nearest = g;
      }
      return nearest;
    } catch {
      return undefined;
    }
  }
  /** The same reader at each other transistor that has the typed values. */
  const readOthers = $derived(
    others.map(({ at, slice, result }) => readerAt(slice, at[LENGTH_AXIS], result.vgs)),
  );
  /** Whether the transistor has a size at another gm/ID, with its present current. */
  function isInReach(gm_id: number): boolean {
    return !!result && !!sizeOf({ gm_id, id: result.id }).result;
  }
  /** The least and the greatest gm/ID of the table at this length. */
  const gmIds = $derived(slice && Number.isFinite(L) ? rangeAt(slice, 'gm_id', L) : undefined);

  // The sized W as copies in parallel near the characterization width, the layout the netlist export
  // writes for a transistor that no other one has to match (widthCopies): m copies of W/m, so the total
  // is the sized W. Each copy differs from the table width where W is not a whole multiple of it.
  const copies = $derived.by(() => {
    const wc = head.meta.W;
    if (!result || wc === undefined || result.W / wc < 1.5) return undefined;
    const [m] = widthCopies([result.W], wc, head.meta.minWidth);
    const each = result.W / m;
    const pct = (each / wc - 1) * 100;
    return { m, each, pctText: `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%` };
  });

  // ── Matching. The fields start from the coefficients that the device declares (meta.AVT, meta.ABETA),
  // else from a typical value, said to be one. A typed value holds until the device changes.
  const seeds = $derived({
    avth: head.meta.AVT !== undefined ? toUi(head.meta.AVT, AVT_UI_PER_SI) : AVTH_GENERIC,
    abeta: head.meta.ABETA !== undefined ? toUi(head.meta.ABETA, ABETA_UI_PER_SI) : ABETA_GENERIC,
  });
  let avth = $derived(seeds.avth);
  let abeta = $derived(seeds.abeta);
  const coefFrom = (field: string, seed: string, declared: boolean): CoefFrom =>
    field.trim() !== seed ? 'entered' : declared ? 'device' : 'generic';
  const from = $derived<Record<Coef, CoefFrom>>({
    avth: coefFrom(avth, seeds.avth, head.meta.AVT !== undefined),
    abeta: coefFrom(abeta, seeds.abeta, head.meta.ABETA !== undefined),
  });
  /** The coefficients among `reads` that are the generic placeholder: σ(Vth) reads A_Vth alone, σ(Vos)
   *  and σ(I)/I read both. */
  const genericIn = (reads: Coef[]): Coef[] => reads.filter((c) => from[c] === 'generic');
  /** What the matching figures rest on when a coefficient is neither the device's nor typed, as markup:
   *  the coefficients are named as their fields are. */
  const matchNote = $derived.by((): string | undefined => {
    const generic = genericIn(['avth', 'abeta']);
    if (!generic.length) return undefined;
    const one = generic.length === 1;
    const names = generic
      .map((c) => (c === 'avth' ? 'A<sub>VT</sub>' : 'A<sub>β</sub>'))
      .join(' and ');
    const values = generic
      .map((c) => (c === 'avth' ? `${AVTH_GENERIC}\u00a0mV·µm` : `${ABETA_GENERIC}\u00a0%·µm`))
      .join(', ');
    const reads =
      from.avth === 'generic' ? 'every σ above rests' : 'σ(V<sub>os</sub>) and σ(I)/I above rest';
    return (
      `${names} ${one ? 'is a generic placeholder' : 'are generic placeholders'} (${values}), ` +
      `not this device's: the device declares ${one ? 'no value' : 'neither'}, so ${reads} on ` +
      `${one ? 'a typical value' : 'typical values'}. Type your foundry's ` +
      `${one ? 'value' : 'values'} to replace ${one ? 'it' : 'them'}.`
    );
  });
  const mismatchOf = (r: SizeResult) => {
    const avthUi = parseNum(avth, AVTH_UNIT);
    const abetaUi = parseNum(abeta, ABETA_UNIT);
    if (avthUi === undefined || abetaUi === undefined) return undefined;
    // The core refuses a coefficient below zero and a size that is not positive. No figure is shown then.
    try {
      return mismatch(r.W, L, r.gm_id, {
        avth: avthUi / AVT_UI_PER_SI,
        abeta: abetaUi / ABETA_UI_PER_SI,
      });
    } catch {
      return undefined;
    }
  };
  const mism = $derived(result && mismatchOf(result));

  // ── Noise. The 1/f corner that the noise over the band reads, and where it comes from. The corner of
  // the table comes first: where it stores flicker and thermal drain noise (sfl, sth), the corner is
  // where the two are equal at the sized point, so it moves with the point. Next comes the device's
  // `# FCO:` header, one number for the table, and last a generic 1 MHz, said to be one. A typed value
  // replaces all three until the device changes. Where a source is passed over for the next one, `note`
  // says why.
  let fcoTyped = $derived.by((): string | undefined => (void head, undefined));
  const fcoAutoAt = (
    r: SizeResult | undefined,
  ): { value?: number; from: 'point' | 'header' | 'generic'; note?: string } => {
    const header = head.meta.FCO;
    const next = (note?: string) =>
      header !== undefined
        ? { value: header, from: 'header' as const, note }
        : { value: FCO_GENERIC, from: 'generic' as const, note };
    if (!head.grid.quantities.has('sfl') || !head.grid.quantities.has('sth')) return next();
    if (!r) return { from: 'point' }; // read once a point is sized
    const v = r.quantities.fco;
    if (v === undefined || !Number.isFinite(v) || v < 0)
      return next('the table gives no noise corner at the sized point');
    return {
      value: v,
      from: 'point',
      note:
        header === undefined
          ? undefined
          : `the device’s # FCO: header (${formatQuantity(header, 'Hz')}) is not used: the table’s own corner at the sized point is`,
    };
  };
  const fcoAuto = $derived(fcoAutoAt(result));
  const fco = $derived(
    fcoTyped ?? (fcoAuto.value !== undefined ? fieldText(fcoAuto.value, 'Hz') : ''),
  );
  /** The corner that the noise over the band reads, at full precision where it is the table's. */
  const fcAt = (r: SizeResult): number | undefined =>
    fcoTyped !== undefined ? parseNum(fcoTyped, 'Hz') : fcoAutoAt(r).value;
  /** Where the corner comes from, in the words of the noise lines and of the copied report. */
  const fcoSource = $derived(
    fcoTyped !== undefined
      ? 'entered'
      : fcoAuto.from === 'point'
        ? 'from the table at the sized point'
        : fcoAuto.from === 'header'
          ? 'from the device (# FCO:)'
          : 'generic 1\u00a0MHz, not from the device',
  );
  /** The line under the f_co field. */
  const fcoField = $derived(
    fcoTyped !== undefined
      ? fcoSource
      : fcoAuto.from === 'generic'
        ? PLACEHOLDER_NOTE
        : fcoAuto.from === 'header'
          ? 'from the device; type a value to override'
          : result
            ? 'from the table; type a value to override'
            : 'read from the table once a point is sized',
  );
  /** What the noise over the band carries on a corner that is neither the table's own nor typed. */
  const fcoNote = $derived.by((): string | undefined => {
    if (fcoTyped !== undefined) return undefined;
    if (fcoAuto.from === 'generic')
      return (
        `f_co is the generic 1\u00a0MHz — ${fcoAuto.note ?? 'the table stores no flicker noise (sfl and sth)'} ` +
        `and the device declares no # FCO: header, so the 1/f part of v_n,rms is not this device’s; ` +
        `type its corner to replace it`
      );
    return fcoAuto.note && `${fcoAuto.note}.`;
  });
  /** Where the γ of the thermal density comes from on this table: its own noise or the estimate, with
   *  each column or header whose absence made the noise fall back to a lesser form. */
  const noiseFrom = $derived(markedNoiseLabel(noiseSource(head.grid), tableFallbacks(head)));
  /** The input-referred thermal density at the sized gm, and the total over the band. The total is
   *  absent on a band or a corner that the core refuses. */
  const noiseOf = (r: SizeResult): { density: number; rms?: number } => {
    // The sized gmb where the table has one. Without it the density is vnth_m's fallback form, which
    // the label and the notes of the sizing say.
    const density = thermalNoise(r.gm, r.quantities.gamma, tableTempC(head), r.quantities.gmb);
    const [fc, lo, hi] = [fcAt(r), parseNum(flo, 'Hz'), parseNum(fhi, 'Hz')];
    if (fc === undefined || lo === undefined || hi === undefined) return { density };
    try {
      return { density, rms: integratedNoise(density ** 2, fc, lo, hi, r.quantities.ef) };
    } catch {
      return { density };
    }
  };
  const noise = $derived(result && noiseOf(result));

  // ── What the table owes to these numbers.
  /** The note on the slope of the flicker noise. It stands beside the noise as a mark, because the figure
   *  is an estimate, and not among the warnings. */
  const slopeNote = $derived(result?.readerNotes.find((n) => n.about === 'flicker-slope'));
  /** Each warning of the sizing with the field that it is about. What names no other field is about the
   *  gate voltage at which gm/ID is read. */
  const warned = $derived.by(() => {
    const r = result ?? (five?.problem ? undefined : five?.fit?.result);
    if (!r) return [];
    const placeOf = (w: string): NotePlace => {
      if (w === r.tooNarrow || w === r.partFinger) return 'W';
      if (r.readerNotes.some((n) => n.note === w)) return 'ft';
      const fallback = r.fallbacks.find((f) => fallbackMessage(f) === w);
      if (fallback) return fallback.drawn || fallback.quantity === 'corner' ? 'point' : 'noise';
      const lacking = SIZER_READOUT.find((k) => {
        const a = availabilityOf(head, k);
        return a && unavailableText(a) === w;
      });
      return lacking ?? 'gm_id';
    };
    return (
      r.warnings
        .filter((w) => !r.readerNotes.some((n) => n.note === w && n.about === 'flicker-slope'))
        // While a value is left to set, only what the typed ones fix is shown, so nothing is said about the rest.
        .filter((w) => result || (SIZING_QUANTITIES.includes(placeOf(w)) && isFixed(placeOf(w))))
        .map((w) => ({ text: w, at: placeOf(w), said: r.readerNotes.find((n) => n.note === w) }))
    );
  });
  const notesAt = (place: NotePlace) => warned.filter((w) => w.at === place);

  // How far each number can be off because of the spacing of the table points. This is one sizing, and up
  // to nine on shifted tables. It takes milliseconds, so it comes with the result.
  const tableErrors = $derived.by(() => {
    const t = o.table();
    if (!result || !t) return undefined;
    const near = result.others.length ? { near: result.vgs } : {};
    return sizingTableErrors({ table: t, L, ...near, ...sizing.supplied }, fixed, (r) => {
      const n = noiseOf(r);
      return {
        density: n.density,
        ...(n.rms === undefined ? {} : { rms: n.rms }),
        ...mismatchOf(r),
      };
    });
  });
  /** The marks whose reason is open, for the errors they explain. New errors close them. */
  let opened = $state.raw<{ of: unknown; names: readonly string[] }>({ of: null, names: [] });
  /** The mark of a number by its name in the errors, where its table error is large enough for one. `what`
   *  is its name as safe HTML. */
  function markOf(
    name: string,
    value: number | undefined,
    what: string,
    unit?: string,
  ): ErrorMark | undefined {
    const of = tableErrors;
    const error = of?.values[name];
    if (!of || !error || value === undefined || !tableErrorMarked(value, error)) return undefined;
    const names = opened.of === of ? opened.names : [];
    const open = names.includes(name);
    return {
      text: `±\u00a0${errorText(value, error, { unit })}`,
      near: false,
      open,
      toggle: () =>
        (opened = { of, names: open ? names.filter((n) => n !== name) : [...names, name] }),
      lines: () =>
        reasonHtml({
          what,
          value,
          error,
          unit,
          reads: of.reads,
          device: of.reads.find((r) => r.axis === error.most?.axis),
          alone: true,
        }),
      estimate: estimateLine(
        error,
        five?.found
          ? `${qLabel(five.found.axis)} as it was found and the two values that set the size`
          : 'the two values you set',
      ),
    };
  }
  /** What the errors leave out. */
  const errorNotes = $derived((tableErrors?.gaps ?? []).flatMap((g) => gapText(g, true) ?? []));

  /** The sized numbers as text for a notebook, a spreadsheet or a review: one name and value a line. */
  function report(): string {
    const r = result;
    if (!r) return '';
    const line = (k: string, v: string) => `${k}\t${v}`;
    /** A number with its unit and its table error, where it has a mark. */
    const num = (name: string, v: number, unit = ''): string => {
      const mark = markOf(name, v, '');
      return `${formatEng(v)}${unit}${mark ? ` ${mark.text.replaceAll(UNIT_SPACE, ' ')} table error` : ''}`;
    };
    const figure = (k: 'ft' | 'gm_gds', unit: string): string => {
      const v = r.quantities[k];
      return v === undefined ? `— (${missingOf(k) ?? 'not computed'})` : num(k, v, unit);
    };
    /** A σ line, with the placeholders it rests on named. */
    const sigma = (name: string, v: number, reads: Coef[]): string => {
      const generic = genericIn(reads).map((c) => (c === 'avth' ? 'A_Vth' : 'A_beta'));
      const why = `generic placeholder${generic.length > 1 ? 's' : ''}, not from the device`;
      return `${num(name, v, 'V')}${generic.length ? ` (${generic.join(' and ')} ${why})` : ''}`;
    };
    const condition = Object.entries(conditionOf(head.id)).map(([n, v]) =>
      n === 'corner' ? String(v) : n === 'temp' ? `${v}C` : `${n} ${v}`,
    );
    const assumed = head.meta.filled?.length ? ` (assumed: ${head.meta.filled.join(', ')})` : '';
    const rows = [
      line('device', [head.id.device, ...condition].join(' ') + assumed),
      line('L', `${formatEng(L)}m`),
      ...Object.entries(fixed).map(([k, v]) => line(k, `${formatEng(v)}${axisUnit(k)}`)),
      line('W', num('W', r.W, 'm')),
    ];
    if (copies)
      rows.push(
        line(
          'copies',
          `${copies.m} x ${formatEng(copies.each)}m = ${formatEng(r.W)}m (each ${copies.pctText} vs table W)`,
        ),
      );
    rows.push(
      line('vgs', num('vgs', r.vgs, 'V')),
      line('gm/ID', num('gm_id', r.gm_id)),
      line('ID', num('id', r.id, 'A')),
      line('gm', num('gm', r.gm, 'S')),
      line('fT', figure('ft', 'Hz')),
      line('gm/gds', figure('gm_gds', '')),
    );
    if (noise)
      rows.push(line('vn_th', `${num('density', noise.density, 'V/rtHz')} (noise: ${noiseFrom})`));
    if (noise?.rms !== undefined)
      rows.push(
        line(
          'vn_rms',
          `${num('rms', noise.rms, 'V')} (f_co ${formatEng(fcAt(r) ?? NaN)}Hz, ${fcoSource})`,
        ),
      );
    if (mism)
      rows.push(
        line('sigma_Vth', sigma('sigmaVth', mism.sigmaVth, ['avth'])),
        line('sigma_Vos', sigma('sigmaVos', mism.sigmaVos, ['avth', 'abeta'])),
      );
    for (const fit of others)
      rows.push(
        line('also fits', `W ${formatEng(fit.result.W)}m, gm/ID ${formatEng(fit.result.gm_id)}`),
      );
    // What the view says about these numbers goes with them.
    const said = [...r.warnings, lNote, between?.text, ...Object.keys(fixed).map(biasNote)];
    for (const w of said) if (w) rows.push(`# warning: ${w.replaceAll(UNIT_SPACE, ' ')}`);
    return rows.join('\n');
  }

  return {
    /** The text of each field that can be typed, by its quantity. */
    text,
    commit,
    commitAxis,
    release,
    /** The quantities with a row beside the ones that always have one. */
    get added() {
      return added;
    },
    add(q: string) {
      if (!rows.includes(q)) added = [...added, q];
      text[q] ??= '';
    },
    /** Takes an added row away, with its value and its limits. */
    remove(q: string) {
      text[q] = '';
      setLimit(q, { min: undefined, max: undefined });
      added = added.filter((a) => a !== q);
    },
    limitOf: (q: string): Limit | undefined => limits[q],
    setLimit,
    /** The length and the voltages that the table has as axes. */
    get axes() {
      return axes;
    },
    get rows() {
      return rows;
    },
    get toSet() {
      return toSet;
    },
    settersOf,
    hintAt,
    typeInPlace,
    isPlaced,
    /** The transistors that have the typed values beside the used one, and the words about them. */
    get others() {
      return others;
    },
    get compared() {
      return comparison;
    },
    useOther,
    get readOthers() {
      return readOthers;
    },
    get flo() {
      return flo;
    },
    set flo(v: string) {
      flo = v;
    },
    get fhi() {
      return fhi;
    },
    set fhi(v: string) {
      fhi = v;
    },
    get avth() {
      return avth;
    },
    set avth(v: string) {
      avth = v;
    },
    get abeta() {
      return abeta;
    },
    set abeta(v: string) {
      abeta = v;
    },
    get fco() {
      return fco;
    },
    set fco(v: string) {
      fcoTyped = v;
    },
    /** The table that the sizing reads. */
    get head() {
      return head;
    },
    /** The length of the transistor, or NaN on a table with no length sweep. */
    get L() {
      return L;
    },
    get lNote() {
      return lNote;
    },
    get between() {
      return between;
    },
    /** Takes a stored length in the place of the typed one. */
    useL,
    get fixed() {
      return fixed;
    },
    biasNote,
    commitBias,
    stateOf,
    get err() {
      return sizing.err;
    },
    /** What is wrong at the field of a quantity, as safe HTML. */
    outsideAt: (q: string): string | undefined =>
      sizing.outside?.key === q ? sizing.outside.html : undefined,
    get fix() {
      return sizing.fix;
    },
    /** The text of the least value to require of a quantity, where its typed value can't be reached exactly. */
    atLeastOf: (q: string): string | undefined =>
      sizing.atLeast?.quantity === q ? sizing.atLeast.text : undefined,
    requireAtLeast,
    get result() {
      return result;
    },
    valueOf,
    missingOf,
    get readAt() {
      return readAt;
    },
    readAlongLengths,
    gmIdWhere,
    isInReach,
    get gmIds() {
      return gmIds;
    },
    get copies() {
      return copies;
    },
    get noise() {
      return noise;
    },
    get noiseFrom() {
      return noiseFrom;
    },
    get fcoSource() {
      return fcoSource;
    },
    get fcoField() {
      return fcoField;
    },
    get fcoIsPlaceholder() {
      return fcoField === PLACEHOLDER_NOTE;
    },
    get fcoNote() {
      return fcoNote;
    },
    get slopeNote() {
      return slopeNote;
    },
    get mismatch() {
      return mism;
    },
    get coefFrom() {
      return from;
    },
    get matchNote() {
      return matchNote;
    },
    notesAt,
    markOf,
    get errorNotes() {
      return errorNotes;
    },
    report,
  };
}
