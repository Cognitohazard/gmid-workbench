// The sizing of one transistor in the Viewer: what the designer typed, the size and the point that
// follow from it, and what the table says about both. The fields (SizingFields.svelte) show it, and
// the charts draw its point and its length. All numbers come from the core.
//
// Call once during component init (it registers $effect).

import {
  availabilityOf,
  conditionOf,
  deriveColumn,
  fallbackMessage,
  fixTable,
  formatEng,
  formatQuantity,
  integratedNoise,
  LookupError,
  LookupRangeError,
  metaScalars,
  numbersOf,
  mismatch,
  missingShort,
  NO_LENGTH_SWEEP,
  noiseSource,
  parseEng,
  parseSI,
  PER_WIDTH_KEYS,
  sizeableLengths,
  sizeDevice,
  SIZER_READOUT,
  sizingTableErrors,
  storedAround,
  tableErrorMarked,
  tableFallbacks,
  tableTempC,
  thermalNoise,
  unavailableText,
  UNIT_SPACE,
  widthCopies,
  type AnyTable,
  type DeviceTable,
  type SizeResult,
} from '@gmid/mostab-core';
import { markedNoiseLabel } from './approx';
import { outsideText } from './correct';
import { LENGTH_AXIS, reduceForSizing, sizingBias, SWEEP_AXIS } from './dashboard';
import { commitEng, fieldText, markInvalid } from './eng';
import type { ErrorMark } from './errorHost.svelte';
import { errorText, estimateLine, gapText, reasonHtml } from './errortext';
import { axisUnit, qLabel } from './labels';
import { lengthNote, storedLengths } from './lengthnote';
import { loadJSON, saveJSON, SIZER_KEY } from './storage';

// The quantities that can be typed: any two of {gm/ID, fT, gm/gds} × {ID, gm, W}. The first three are
// operating-point selectors. Each pins vgs by itself, whatever the width. The others set the scale. So
// a target such as "fT ≥ 5 GHz" is typed directly, and gm/ID follows. They carry the names of the
// core's bind keys, so the typed text, the stored text and the query of sizeDevice agree. It is a
// subset of the core's BINDABLE: av0 is the same expression as gm/gds, V* follows from gm/ID by hand,
// and vgs ties a gate to another device, which this view does not have.
export const BIND_FIELDS = ['gm_id', 'ft', 'gm_gds', 'id', 'gm', 'W'] as const;
export type BindKey = (typeof BIND_FIELDS)[number];
const isBindKey = (k: string): k is BindKey => (BIND_FIELDS as readonly string[]).includes(k);

/** The unit beside each field. */
export const BIND_UNIT: Record<BindKey, string> = {
  gm_id: 'S/A',
  ft: 'Hz',
  gm_gds: 'V/V',
  id: 'A',
  gm: 'S',
  W: 'm',
};
/** The unit that a value is written with: gm/ID is written as a plain number, never with a prefix. */
const writtenUnit = (k: string): string =>
  k === 'gm_id' ? '1/V' : isBindKey(k) ? BIND_UNIT[k] : '';
/** A value of one of the six quantities as its field shows it. */
export const bindText = (k: BindKey, v: number): string => fieldText(v, writtenUnit(k));

export type FieldState = 'typed' | 'bad' | 'solved' | 'open';

/** Where a sentence about the result stands: at a field, at the end of the values of the point, or
 *  with the noise. */
type NotePlace = BindKey | 'point' | 'noise';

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
/** The same for one of the six quantities. */
export const understoodBind = (k: BindKey, text: string): string => {
  const v = parseNum(text, BIND_UNIT[k]);
  return v === undefined ? text : bindText(k, v);
};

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
  const bind: Record<BindKey, string> = $state(
    Object.fromEntries(
      BIND_FIELDS.map((k) => {
        const unit = writtenUnit(k);
        // 'gmId' is the name an earlier build stored gm/ID under.
        return [k, restored(k, k === 'gm_id' ? restored('gmId', '', unit) : '', unit)];
      }),
    ) as Record<BindKey, string>,
  );
  let flo = $state(restored('flo', '1', 'Hz'));
  let fhi = $state(restored('fhi', '1 G', 'Hz'));

  // ── The length. Any length inside the table can be typed. A typed length stays when the table
  // changes, and a table that does not reach it is read at its shortest length, which the field says.
  const lengths = $derived(head.grid.axes.find((a) => a.name === LENGTH_AXIS)?.values);
  let typedL = $state(typeof saved?.L === 'number' ? saved.L : undefined);
  /** `v` where this table reaches it, on the stored length where it is one but for rounding. */
  const reached = (v: number): number | undefined => {
    if (!lengths?.length) return undefined;
    const near = lengths.find((l) => Math.abs(l - v) <= 1e-9 * l);
    if (near !== undefined) return near;
    return v > lengths[0] && v < lengths[lengths.length - 1] ? v : undefined;
  };
  const L = $derived.by(() => {
    const of = o.of?.();
    if (of) return (of.L === undefined ? undefined : reached(of.L)) ?? NaN;
    return (typedL === undefined ? undefined : reached(typedL)) ?? lengths?.[0] ?? NaN;
  });
  const outsideL = (v: number): string =>
    outsideText(
      { quantity: 'l', value: v, held: [lengths![0], lengths![lengths!.length - 1]], reads: [] },
      { unit: 'm' },
    );
  const lNote = $derived(
    !o.of?.() && typedL !== undefined && lengths?.length && reached(typedL) === undefined
      ? `${outsideL(typedL)} The transistor is read at ${formatQuantity(L, 'm')}.`
      : undefined,
  );
  /** A length between two stored ones: what is said about it, and those two. */
  const between = $derived.by(() => {
    const around = storedAround([head], L);
    return around && { text: lengthNote({ length: L }), stored: storedLengths(around) };
  });
  function commitL(el: HTMLInputElement): void {
    commitEng(
      el,
      L,
      (v) => {
        if (v === null || !lengths) return;
        const at = reached(v);
        if (at !== undefined) typedL = at;
        else markInvalid(el, `${outsideL(v)} It is still ${formatQuantity(L, 'm')}.`);
      },
      false,
      'm',
    );
  }

  // Only what the designer typed is stored. The coefficients and the noise corner come from each device.
  $effect(() => {
    saveJSON(SIZER_KEY, { ...bind, flo, fhi, L: typedL, si: true });
  });

  // ── The bias: every axis except the length and vgs, each at the value the charts read. A value past an
  // end of the table is read at that end, and the field says so.
  const fixed = $derived(sizingBias(head, o.bias()));
  /** The value of an axis, vgs too, which the charts along another axis are held at. */
  const biasAt = (axis: string): number | undefined => fixed[axis] ?? o.bias()[axis];
  const clamps = $state<Record<string, { typed: number; at: number }>>({});
  /** The note at a bias field. It stands only while the bias sits where the clamp put it, on a table
   *  that ends there. */
  function biasNote(axis: string): string | undefined {
    const c = clamps[axis];
    const held = head.grid.axes.find((a) => a.name === axis)?.values;
    if (!c || !held || biasAt(axis) !== c.at) return undefined;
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
      biasAt(axis),
      (v) => {
        if (v === null || !held) return;
        const at = Math.min(Math.max(v, held[0]), held[held.length - 1]);
        // Committing the value that the field was moved to, as it reads there, keeps the note.
        const was = clamps[axis];
        const same = was !== undefined && Math.abs(v - was.at) < 1e-9;
        if (!same) clamps[axis] = { typed: v, at };
        o.bias()[axis] = same ? was.at : at;
        el.value = fieldText(at, unit);
      },
      false,
      unit,
    );
  }

  // ── The size.
  /** The table at the bias, over the length and vgs, which is the form that sizeDevice reads. */
  const slice = $derived.by(() => {
    const t = o.table();
    return t && reduceForSizing(t, o.bias());
  });
  const typed = $derived(BIND_FIELDS.filter((k) => parseNum(bind[k], BIND_UNIT[k]) !== undefined));
  /** The state of a field. Once two hold a number, the tool works out the other four, and they take no
   *  typing until one of the two is released. */
  const stateOf = (k: BindKey): FieldState =>
    typed.includes(k)
      ? sizing.outside?.key === k
        ? 'bad'
        : 'typed'
      : bind[k].trim() !== ''
        ? 'bad'
        : typed.length >= 2
          ? 'solved'
          : 'open';

  interface Sized {
    result?: SizeResult;
    supplied?: Partial<Record<BindKey, number>>;
    /** Why no size is possible: as text, or as safe HTML at the field that it is about. */
    err?: string;
    outside?: { key: BindKey; html: string };
    /** What to do about it, as safe HTML. */
    fix?: string;
  }
  type Supplied = Partial<Record<BindKey, number>>;
  /** The quantity of a typed pair that the core looks up in the table, with its value. */
  function lookedUp(s: Supplied): [BindKey, number] {
    const k = (['gm_id', 'ft', 'gm_gds'] as const).find((key) => s[key] !== undefined);
    if (k) return [k, s[k]!];
    if (s.W === undefined) return ['gm_id', s.gm! / s.id!];
    return s.id !== undefined ? ['id', s.id] : ['gm', s.gm!];
  }
  /** The least and the greatest value of a quantity along the gate voltage, at one length and for a
   *  transistor of width `W`, which only a current and a gm read. */
  function rangeAt(
    t: DeviceTable,
    k: BindKey,
    l: number,
    W?: number,
  ): [number, number] | undefined {
    const at = { ...fixed, [LENGTH_AXIS]: l };
    const grow = k === 'id' || k === 'gm' ? W! / t.meta.W! : 1;
    try {
      const all = deriveColumn(fixTable(t, at).grid, k, {
        ...metaScalars(t.meta),
        ...at,
      });
      const held = [...all].filter(Number.isFinite).map((v) => v * grow);
      return held.length ? [Math.min(...held), Math.max(...held)] : undefined;
    } catch {
      return undefined;
    }
  }
  /** The reason why a typed pair has no size at this length, at the field of the value that it is about,
   *  with the lengths that work. */
  function noSizeHere(e: LookupError, t: DeviceTable, s: Supplied, works: number[]): Sized {
    const [key, value] = lookedUp(s);
    const holds = ([lo, hi]: readonly [number, number]): boolean => value >= lo && value <= hi;
    const held =
      e instanceof LookupRangeError ? ([e.min, e.max] as const) : rangeAt(t, key, L, s.W);
    const name = qLabel(key);
    const at = key === 'id' || key === 'gm' ? 'this L and W' : 'this L';
    // A curve that rises and falls passes one value at several gate voltages, and the core reads none of
    // them. The lengths that hold the value there are named, so the reader does not take it for a
    // value that the device never has.
    const folds = `rises and falls along V<sub>GS</sub>`;
    const folded = works.length
      ? []
      : [...(lengths ?? [])].filter((l) => {
          const r = rangeAt(t, key, l, s.W);
          return r !== undefined && holds(r);
        });
    const list = (ls: readonly number[]): string =>
      ls.map((l) => formatQuantity(l, 'm')).join(', ');
    return {
      ...(held
        ? {
            outside: {
              key,
              html: holds(held)
                ? `At this L, ${name} ${folds}, so it does not set the operating point.`
                : outsideText(
                    { quantity: key, value, held, reads: [] },
                    { unit: writtenUnit(key), at },
                  ),
            },
          }
        : { err: e.message }),
      fix: works.length
        ? `works at L = ${list(works)}`
        : folded.length
          ? `The table has it at L = ${list(folded)}, but ${name} ${folds} there. Type another quantity.`
          : 'no characterized length on this device supports it',
    };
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
    if (!slice || typed.length !== 2) return {};
    const supplied = Object.fromEntries(typed.map((k) => [k, parseNum(bind[k], BIND_UNIT[k])]));
    const query = { table: slice, L, ...supplied };
    try {
      return { result: sizeDevice(query), supplied };
    } catch (e) {
      // Every failure at one length raises the same design question: at which length does this pair
      // work? The target can be out of reach of this length, or its curve can fold there (gm/gds
      // commonly folds near threshold). The answer runs the whole sizing at each length, so it never
      // names one that would fail in turn.
      if (!(e instanceof LookupError)) return { err: (e as Error).message };
      return noSizeHere(e, slice, supplied, sizeableLengths(query));
    }
  });
  const result = $derived(sizing.result);
  /** Why the table gives no value for a figure, in the short form ("no cgg column"), or undefined
   *  where it gives one. */
  const missingOf = (k: string): string | undefined => {
    const a = availabilityOf(head, k);
    return a && !a.available ? missingShort(a) : undefined;
  };
  /** A value of the sized transistor by its name. */
  const valueOf = (k: string): number | undefined =>
    k === 'vgs' ? result?.vgs : result?.quantities[k];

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
    const r = result;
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
    return r.warnings
      .filter((w) => w !== slopeNote?.note)
      .map((w) => ({ text: w, at: placeOf(w), said: r.readerNotes.find((n) => n.note === w) }));
  });
  const notesAt = (place: NotePlace) => warned.filter((w) => w.at === place);

  // How far each number can be off because of the spacing of the table points. This is one sizing, and up
  // to nine on shifted tables. It takes milliseconds, so it comes with the result.
  const tableErrors = $derived.by(() => {
    const t = o.table();
    if (!result || !t) return undefined;
    return sizingTableErrors({ table: t, L, ...sizing.supplied }, fixed, (r) => {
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
          gaps: of.gaps,
          device: of.reads.find((r) => r.axis === error.most?.axis),
          alone: true,
        }),
      estimate: estimateLine(true),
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
    // What the view says about these numbers goes with them.
    const said = [...r.warnings, lNote, between?.text, ...Object.keys(fixed).map(biasNote)];
    for (const w of said) if (w) rows.push(`# warning: ${w.replaceAll(UNIT_SPACE, ' ')}`);
    return rows.join('\n');
  }

  return {
    /** The text of each field that can be typed. */
    bind,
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
    commitL,
    /** Takes a stored length in the place of the typed one. */
    useL(stored: number) {
      typedL = stored;
    },
    get fixed() {
      return fixed;
    },
    biasNote,
    commitBias,
    get typed() {
      return typed;
    },
    stateOf,
    get err() {
      return sizing.err;
    },
    get outside() {
      return sizing.outside;
    },
    get fix() {
      return sizing.fix;
    },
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
