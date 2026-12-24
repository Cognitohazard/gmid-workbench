<script lang="ts">
  import {
    tableTempC,
    conditionOf,
    sizeDevice,
    sizeableLengths,
    LookupError,
    LookupRangeError,
    mismatch,
    thermalNoise,
    integratedNoise,
    tableFallbacks,
    noiseSource,
    formatEng,
    formatQuantity,
    UNIT_SPACE,
    parseEng,
    parseSI,
    type DeviceTable,
    type SizeResult,
    NO_LENGTH_SWEEP,
    availabilityOf,
    missingShort,
    widthCopies,
    sizingTableErrors,
    tableErrorMarked,
  } from '@gmid/mostab-core';
  import { markedNoiseLabel } from './approx';
  import ErrorMark from './ErrorMark.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import type { ErrorMark as Mark } from './errorHost.svelte';
  import { errorText, estimateLine, gapText, reasonHtml, typeset } from './errortext';
  import Help from './Help.svelte';
  import ReaderMark from './ReaderMark.svelte';
  import { CONTROL_HELP } from './help';
  import { axisUnit, markNames, qLabel, unavailableNames } from './labels';
  import { sizingBias, reduceForSizing, LENGTH_AXIS } from './dashboard';
  import { sizeMark } from './sizemark.svelte';
  import { untrack } from 'svelte';
  import { loadJSON, saveJSON, SIZER_KEY } from './storage';
  import { copyText } from './export';
  import { fieldMark, fieldText, markInvalid, valueText } from './eng';

  // The sizer reads only the active device and the dashboard's shared bias; everything
  // below (geometry, noise, matching) is a pure function of those two. App renders this only
  // while its view is shown.
  let {
    device,
    sharedBias,
    deviceName,
  }: {
    device: DeviceTable;
    sharedBias: Record<string, number>;
    /** The table being sized, as the header names it beside L. It is the bench's active table,
     *  chosen where every view chooses it. */
    deviceName?: string;
  } = $props();

  // The entered sizing problem survives close/reopen and a reload alongside the bench
  // — losing the typed numbers to a refresh was a top usability friction. Inputs are
  // stored verbatim as the user's text (no numbers, no interpretation).
  const saved = loadJSON(
    SIZER_KEY,
    (r) => (r && typeof r === 'object' ? (r as Record<string, unknown>) : null),
    () => null,
  );
  // Saved text is restored in the form the field shows. Text saved before the fields read SI
  // prefixes (no `si` mark) was read the SPICE way, where `M` is milli, and is restored in the
  // meaning it had then, so a reload never changes a value.
  const savedSpice = saved !== null && saved.si !== true;
  const sv = (k: string, fallback: string, unit?: string): string => {
    if (typeof saved?.[k] !== 'string') return fallback;
    const text = saved[k] as string;
    if (text.trim() === '') return text;
    try {
      return fieldText(savedSpice ? parseEng(text) : parseSI(text, unit), unit);
    } catch {
      return text;
    }
  };

  // ── Sizing panel (the "design" workflow): bind any two of {gm/ID, fT, gm/gds} ×
  // {ID, gm, W} at a chosen L → width, vgs, fT, and feasibility against the gm/ID
  // ceiling. The first group are operating-point selectors (width-invariant: each pins
  // vgs by itself), the second sets the scale — so a spec that arrives as "fT ≥ 5 GHz"
  // or "gain ≥ 40 dB" is entered directly instead of hand-iterating gm/ID toward it.
  // Keyed by the CORE bind key, so the entered text, the persisted blob, and the query
  // handed to sizeDevice all speak the same names — one list to extend (the display labels
  // stay a hand-kept sibling; presentation only). This is
  // a deliberate SUBSET of the core's BINDABLE: av0 is the same expression as gm/gds, and
  // V* is a hand conversion from gm/ID, so neither earns a seventh box. vgs is left out for a
  // different reason — it states that THIS gate is another device's gate, and this panel sizes
  // one device with no other in view, so there is nothing here to tie it to. Sheets, which
  // compose blocks, can bind all three.
  const BIND_FIELDS = ['gm_id', 'ft', 'gm_gds', 'id', 'gm', 'W'] as const;
  type BindKey = (typeof BIND_FIELDS)[number];
  // Each bindable quantity's unit, shown beside its label. A field's value reads in engineering
  // notation with its prefix only (fieldText); a ratio (1/V, V/V) as the number alone.
  const BIND_UNIT: Record<BindKey, string> = {
    gm_id: '1/V',
    ft: 'Hz',
    gm_gds: 'V/V',
    id: 'A',
    gm: 'S',
    W: 'm',
  };
  const bind: Record<string, string> = $state(
    // 'gmId' is the pre-rename name of this field; read it once so upgrading does not
    // silently blank a problem the user had entered (the persisting effect below fires
    // on mount and would overwrite it before they could notice).
    Object.fromEntries(
      BIND_FIELDS.map((k) => [
        k,
        sv(k, k === 'gm_id' ? sv('gmId', '', BIND_UNIT[k]) : '', BIND_UNIT[k]),
      ]),
    ),
  );

  const lAxis = $derived(device.grid.axes.find((a) => a.name === LENGTH_AXIS));
  // Writable derived: user picks an L freely, but a device swap (new lAxis) re-derives
  // it back to the table's first characterized length.
  let sizeL = $derived(lAxis ? lAxis.values[0] : NaN);
  // Restore the chosen L only while it is still a node of this table's L axis
  // (a one-time init read, hence untrack — a device swap later re-derives sizeL).
  const savedL = saved?.L;
  if (typeof savedL === 'number' && untrack(() => lAxis)?.values.includes(savedL)) sizeL = savedL;

  // Bias for sizing: every axis except l/vgs, fixed at the dashboard's shared-bias slider value
  // (so you size at the operating point you're viewing), else a mid node. Shown in the panel so
  // the operating point of W/vgs/fT/gm-gds is never implicit.
  const sizingFixed = $derived(sizingBias(device, sharedBias)); // shown in the bias readout

  // sizeDevice/lookupByGmId need an [l × vgs] table; collapse the extra axes at the bias.
  const sizingTable = $derived(reduceForSizing(device, sharedBias));

  // Field text is read with SI prefixes and may end in the field's unit: "10 µA", "10u", "8 M"
  // (mega), "8 m" (milli). Empty is no value; text that cannot be read is no value either, and
  // reasonOf says why.
  const parseNum = (s: string, unit?: string): number | undefined => {
    if (s.trim() === '') return undefined;
    try {
      return parseSI(s, unit);
    } catch {
      return undefined;
    }
  };
  const reasonOf = (s: string, unit?: string): string | undefined => {
    if (s.trim() === '') return undefined;
    try {
      parseSI(s, unit);
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  };

  // The hint an empty field carries.
  const BIND_HINT: Record<BindKey, string> = {
    gm_id: '1/V',
    ft: 'Hz · e.g. 5G',
    gm_gds: 'V/V',
    id: 'A · e.g. 100u',
    gm: 'S',
    W: 'm · e.g. 10u',
  };
  /** The plain name a screen reader reads for each bindable quantity. */
  const BIND_NAME: Record<BindKey, string> = {
    gm_id: 'gm/ID',
    ft: 'fT',
    gm_gds: 'gm/gds',
    id: 'ID',
    gm: 'gm',
    W: 'W',
  };
  const POINT_FIELDS: readonly BindKey[] = ['gm_id', 'ft', 'gm_gds'];
  const SIZE_FIELDS: readonly BindKey[] = ['id', 'gm', 'W'];
  const unitOf = (k: string): string => BIND_UNIT[k as BindKey] ?? '';

  // The pair in force: the bindable fields that hold a number. Once two do, the other four are
  // what the sizer works out, and they take no typing until one of the two is released.
  const typed = $derived(BIND_FIELDS.filter((k) => parseNum(bind[k], BIND_UNIT[k]) !== undefined));
  const locked = $derived(typed.length >= 2);
  type FieldState = 'typed' | 'bad' | 'solved' | 'open';
  /** Why the table gives no value for a figure, in the short form a readout shows ("no cgg
   *  column"); undefined where it gives one. */
  const missingOf = (k: string): string | undefined => {
    const a = availabilityOf(sizingTable, k);
    return a && !a.available ? missingShort(a) : undefined;
  };
  /** The quantities and columns the sizer's sentences may name, typeset where they appear. */
  const names = $derived(unavailableNames(sizingTable));
  /** A figure as the readout shows it: its value, or "—" and why the table gives none. */
  const readout = (k: 'ft' | 'gm_gds', show: (v: number) => string): string => {
    const v = sizing.result?.quantities[k];
    return v === undefined ? `— (${missingOf(k) ?? 'not computed'})` : show(v);
  };
  /** The value the sizer reports for a bindable quantity. */
  const solvedOf = (r: SizeResult, k: BindKey): number =>
    k === 'ft' ? r.quantities.ft : k === 'gm_gds' ? r.quantities.gm_gds : r[k];
  const stateOf = (k: BindKey): FieldState =>
    typed.includes(k) ? 'typed' : bind[k].trim() !== '' ? 'bad' : locked ? 'solved' : 'open';

  const sizing = $derived.by(() => {
    if (!lAxis) return { hint: NO_LENGTH_SWEEP };
    const supplied: Record<string, number> = {};
    for (const k of BIND_FIELDS) {
      const v = parseNum(bind[k], BIND_UNIT[k]);
      if (v !== undefined) supplied[k] = v;
    }
    if (Object.keys(supplied).length !== 2) {
      return {
        hint: 'enter exactly two — an operating point (gm/ID, fT, gm/gds) and a size (ID, gm, W)',
      };
    }
    const query = { table: sizingTable, L: sizeL, ...supplied };
    try {
      return { result: sizeDevice(query), supplied };
    } catch (e) {
      // Every per-length failure raises the same design question — then at which length
      // DOES this bind work? — whether the target was out of the slice's reach or the curve
      // too folded to invert there (gm/gds commonly folds near threshold). Answering it is
      // how L gets picked, and the answer re-runs the whole sizing, so it never names a
      // length that would fail in turn.
      if (!(e instanceof LookupError)) return { err: (e as Error).message };
      const ls = sizeableLengths(query);
      return {
        // Out of reach carries its achievable range as data — restate it in engineering
        // notation rather than the raw floats the core message spells out. Every bind
        // reports in the quantity that was bound, so this reads back what the user typed.
        err:
          e instanceof LookupRangeError
            ? `${e.key} ${valueText(e.target, unitOf(e.key))} is out of reach at this L — it reaches ${valueText(e.min, unitOf(e.key))} … ${valueText(e.max, unitOf(e.key))} here`
            : e.message,
        fix: ls.length
          ? `works at L = ${ls.map((l) => formatQuantity(l, 'm')).join(', ')}`
          : 'no characterized length on this device supports it',
      };
    }
  });

  // Matching/offset budget on the sized geometry. A_Vth / A_β are PDK constants the
  // UI takes in conventional units (mV·µm, %·µm) but the core wants in SI (V·m, ·m).
  // One factor each way: UI = SI × K (display), SI = UI ÷ K (binding) — reciprocal.
  const AVT_UI_PER_SI = 1e9; // V·m → mV·µm
  const ABETA_UI_PER_SI = 1e8; // ·m → %·µm (1% = 0.01)
  // Generic placeholders, used where the device declares no coefficient; the library sheets
  // default to the same values.
  const AVTH_UNIT = 'mV·µm';
  const ABETA_UNIT = '%·µm';
  const AVTH_GENERIC = '5'; // mV·µm
  const ABETA_GENERIC = '1'; // %·µm
  let inAvth = $state(AVTH_GENERIC);
  let inAbeta = $state(ABETA_GENERIC);
  // Noise band (Hz, engineering notation). The 1/f corner is the table's own where it has one
  // (see fco below); a value typed into its field replaces that until the device changes.
  let fcoTyped = $state<string | null>(null);
  let inFlo = $state(sv('flo', '1', 'Hz')); // integration band low
  let inFhi = $state(sv('fhi', '1 G', 'Hz')); // integration band high

  // Persist the entered problem whenever a field changes. Only the USER-owned fields:
  // A_Vth/A_beta/f_co re-seed from the device metadata on every swap (the effect
  // below), so persisting them would just be overwritten.
  $effect(() => {
    saveJSON(SIZER_KEY, { ...bind, flo: inFlo, fhi: inFhi, L: sizeL, si: true });
  });

  // Seed the coefficients from the imported device's metadata when it carries them
  // (meta.AVT [V·m], meta.ABETA [·m]) instead of silently using generic defaults; fall back to
  // typical values (shown as such) otherwise. Re-seeds on swap, which also drops a typed 1/f
  // corner: it was typed for the device it replaced.
  const toUi = (si: number, k: number) => String(+(si * k).toPrecision(6));
  const avthSeed = $derived(
    device.meta.AVT !== undefined ? toUi(device.meta.AVT, AVT_UI_PER_SI) : AVTH_GENERIC,
  );
  const abetaSeed = $derived(
    device.meta.ABETA !== undefined ? toUi(device.meta.ABETA, ABETA_UI_PER_SI) : ABETA_GENERIC,
  );
  $effect(() => {
    inAvth = avthSeed;
    inAbeta = abetaSeed;
    fcoTyped = null;
  });

  // Where each coefficient in its field comes from, said per coefficient: a device may declare one
  // and not the other, and a figure resting on a generic placeholder is not this device's.
  type CoefFrom = 'device' | 'entered' | 'generic';
  const PLACEHOLDER_NOTE = 'placeholder: type your foundry’s value';
  const coefFrom = (field: string, seed: string, declared: boolean): CoefFrom =>
    field.trim() !== seed ? 'entered' : declared ? 'device' : 'generic';
  const avthFrom = $derived(coefFrom(inAvth, avthSeed, device.meta.AVT !== undefined));
  const abetaFrom = $derived(coefFrom(inAbeta, abetaSeed, device.meta.ABETA !== undefined));
  const COEF_WORDS: Record<CoefFrom, string> = {
    device: 'from the device',
    entered: 'entered',
    generic: PLACEHOLDER_NOTE,
  };
  /** The coefficients among `reads` that are the generic placeholder: σ(Vth) reads A_Vth alone,
   *  σ(Vos) and σ(I)/I read both. */
  const genericIn = (reads: ('avth' | 'abeta')[]): ('avth' | 'abeta')[] =>
    reads.filter((c) => (c === 'avth' ? avthFrom : abetaFrom) === 'generic');
  /** What the matching budget rests on when a coefficient is neither the device's nor typed, as
   *  markup: the coefficients are named as their fields are labelled. */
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
      avthFrom === 'generic' ? 'every σ above rests' : 'σ(V<sub>os</sub>) and σ(I)/I above rest';
    return (
      `${names} ${one ? 'is a generic placeholder' : 'are generic placeholders'} (${values}), ` +
      `not this device's: the device declares ${one ? 'no value' : 'neither'}, so ${reads} on ` +
      `${one ? 'a typical value' : 'typical values'}. Type your foundry's ` +
      `${one ? 'value' : 'values'} to replace ${one ? 'it' : 'them'}.`
    );
  });

  // The 1/f corner the band integral reads, and where it came from. The table's own comes first:
  // where it stores both flicker and thermal drain noise (sfl, sth), the corner is where the two are equal at the
  // sized point, the `fco` every sizing reports — it moves with the operating point, so it is read
  // there rather than seeded once. Next the device's `# FCO:` header, one number for the table;
  // last a generic 1 MHz, said to be one. A typed value replaces all three. Whichever source is
  // passed over for the next one says why (`note`): the table's corner not defined at the sized
  // point, or a header the table's own corner overrides.
  const FCO_GENERIC = 1e6;
  const tableFlicker = $derived(
    sizingTable.grid.quantities.has('sfl') && sizingTable.grid.quantities.has('sth'),
  );
  const fcoAutoAt = (
    r: SizeResult | undefined,
  ): { value?: number; from: 'point' | 'header' | 'generic'; note?: string } => {
    const header = device.meta.FCO;
    const next = (note?: string) =>
      header !== undefined
        ? { value: header, from: 'header' as const, ...(note ? { note } : {}) }
        : { value: FCO_GENERIC, from: 'generic' as const, ...(note ? { note } : {}) };
    if (!tableFlicker) return next();
    if (!r) return { from: 'point' }; // read once a point is sized
    const v = r.quantities.fco;
    if (v !== undefined && Number.isFinite(v) && v >= 0)
      return header !== undefined
        ? {
            value: v,
            from: 'point',
            note: `the device’s # FCO: header (${formatQuantity(header, 'Hz')}) is not used: the table’s own corner at the sized point is`,
          }
        : { value: v, from: 'point' };
    return next('the table gives no noise corner at the sized point');
  };
  const fcoAuto = $derived(fcoAutoAt(sizing.result));
  const inFco = $derived(
    fcoTyped ?? (fcoAuto.value !== undefined ? fieldText(fcoAuto.value, 'Hz') : ''),
  );
  const avthReason = $derived(reasonOf(inAvth, AVTH_UNIT));
  const abetaReason = $derived(reasonOf(inAbeta, ABETA_UNIT));
  const fcoReason = $derived(fcoTyped === null ? undefined : reasonOf(fcoTyped, 'Hz'));
  const bandReason = $derived(reasonOf(inFlo, 'Hz') ?? reasonOf(inFhi, 'Hz'));
  /** A field's text in the form it was understood, or the text as typed when it cannot be read. */
  const understood = (text: string, unit: string): string => {
    const v = parseNum(text, unit);
    return v === undefined ? text : fieldText(v, unit);
  };
  /** The corner the band integral reads: the typed one, else the table's, header's or generic. */
  const fcAt = (r: SizeResult | undefined): number | undefined =>
    fcoTyped !== null ? parseNum(fcoTyped, 'Hz') : fcoAutoAt(r).value;
  const fcInUse = $derived(fcAt(sizing.result));
  /** Where the corner in the field comes from, in the words the noise lines and the copied report
   *  state it in. */
  const fcoSource = $derived(
    fcoTyped !== null
      ? 'entered'
      : fcoAuto.from === 'point'
        ? 'from the table at the sized point'
        : fcoAuto.from === 'header'
          ? 'from the device (# FCO:)'
          : 'generic 1\u00a0MHz, not from the device',
  );
  const fcoFrom = $derived(`corner ${fcoSource}`);
  /** The note under the f_co field: where its value comes from, or that it is a placeholder. */
  const fcoField = $derived(
    fcoTyped === null && fcoAuto.from === 'generic'
      ? PLACEHOLDER_NOTE
      : fcoTyped === null && fcoAuto.from === 'point' && !sizing.result
        ? 'read from the table once a point is sized'
        : fcoTyped === null && fcoAuto.from === 'point'
          ? 'from the table; type a value to override'
          : fcoTyped === null && fcoAuto.from === 'header'
            ? 'from the device; type a value to override'
            : fcoSource,
  );
  /** What a band RMS read on a corner other than the table's own carries, when it is not typed:
   *  the generic corner is not this device's, and a source passed over says why. */
  const fcoNote = $derived.by((): string | undefined => {
    if (fcoTyped !== null) return undefined;
    if (fcoAuto.from === 'generic')
      return (
        `f_co is the generic 1\u00a0MHz — ${fcoAuto.note ?? 'the table stores no flicker noise (sfl and sth)'} ` +
        `and the device declares no # FCO: header, so the 1/f part of v_n,rms is not this device’s; ` +
        `type its corner to replace it`
      );
    return fcoAuto.note && `${fcoAuto.note}.`;
  });

  /** What a band RMS carries on a table that gives no slope of the flicker noise. It stands beside
   *  the noise as a mark, because the figure is an estimate, and not among the warnings. */
  const slopeNote = $derived(sizing.result?.readerNotes.find((n) => n.about === 'flicker-slope'));
  const warned = $derived((sizing.result?.warnings ?? []).filter((w) => w !== slopeNote?.note));

  const mismatchOf = (r: SizeResult) => {
    // Parse like every sibling field (engineering notation); undefined = not provided → hide.
    const avthUi = parseNum(inAvth, AVTH_UNIT);
    const abetaUi = parseNum(inAbeta, ABETA_UNIT);
    if (avthUi === undefined || abetaUi === undefined) return null;
    // The core owns the preconditions (positive geometry/bias, non-negative coefficients)
    // and throws on violation — e.g. a degenerate bind sizing W to 0, or a negative A
    // typed in. Catch → hide the budget, same style as the sizing derived above.
    try {
      return mismatch(r.W, sizeL, r.gm_id, {
        avth: avthUi / AVT_UI_PER_SI, // mV·µm → V·m
        abeta: abetaUi / ABETA_UI_PER_SI, // %·µm → ·m
      });
    } catch {
      return null;
    }
  };
  const mism = $derived(sizing.result ? mismatchOf(sizing.result) : null);

  // Where the thermal density's γ comes from on this table: its own noise, or the estimate — and
  // whether a missing column (gmb) made the noise figures fall back to a lesser form, or a missing
  // # temp: header left kT at the 27 °C default.
  const noiseFrom = $derived(
    markedNoiseLabel(noiseSource(sizingTable.grid), tableFallbacks(sizingTable)),
  );
  // Input-referred thermal-noise density (at the sized gm) and the total integrated
  // RMS over the band share the thermal floor, so compute it once. rms is null on an
  // invalid band; the whole object is null until a geometry is sized.
  const noiseOf = (r: SizeResult) => {
    // The sized gmb where the table has one; without it the density is vnth_m's fallback form,
    // which the label above and the sizing's own notes say.
    const density = thermalNoise(
      r.gm,
      r.quantities.gamma,
      tableTempC(sizingTable),
      r.quantities.gmb,
    );
    // The core owns the band/PSD preconditions (0 < fLo < fHi, fc ≥ 0, sth ≥ 0 — the
    // last is violable via a bad table gamma column, which QA warns about but never
    // blocks) and throws on violation. Catch → density-only readout, same style as
    // the sizing derived above; empty inputs skip the call without an exception.
    // The table's corner at full precision; the field shows it in engineering notation.
    const fc = fcAt(r);
    const fLo = parseNum(inFlo, 'Hz');
    const fHi = parseNum(inFhi, 'Hz');
    if (fc === undefined || fLo === undefined || fHi === undefined) {
      return { density, rms: null };
    }
    try {
      return { density, rms: integratedNoise(density ** 2, fc, fLo, fHi, r.quantities.ef) };
    } catch {
      return { density, rms: null };
    }
  };
  const noise = $derived(sizing.result ? noiseOf(sizing.result) : null);

  // How far each number above can be off because of the spacing of the table points. This is one
  // sizing, and up to nine on shifted tables. It takes milliseconds, so it comes with the result.
  const tableErrors = $derived(
    sizing.result &&
      sizingTableErrors({ table: device, L: sizeL, ...sizing.supplied }, sizingFixed, (r) => {
        const n = noiseOf(r);
        const m = mismatchOf(r);
        return { density: n.density, ...(n.rms === null ? {} : { rms: n.rms }), ...m };
      }),
  );
  /** The marks whose reason is open, for the errors they explain. New errors close them. */
  let opened = $state.raw<{ of: unknown; places: readonly string[] }>({ of: null, places: [] });
  const openPlaces = $derived(opened.of === tableErrors ? opened.places : []);
  /** The mark of a number by its name in the errors, where its table error is large enough for one.
   *  `what` is its name as safe HTML. A number that shows twice opens its reason at one `place`. */
  function markOf(
    name: string,
    value: number | undefined,
    what: string,
    unit?: string,
    place = name,
  ): Mark | undefined {
    const error = tableErrors?.values[name];
    if (!tableErrors || !error || value === undefined || !tableErrorMarked(value, error))
      return undefined;
    const { reads, gaps } = tableErrors;
    const open = openPlaces.includes(place);
    return {
      text: `±\u00a0${errorText(value, error, { unit })}`,
      near: false,
      open,
      toggle: () =>
        (opened = {
          of: tableErrors,
          places: open ? openPlaces.filter((p) => p !== place) : [...openPlaces, place],
        }),
      lines: () =>
        reasonHtml({
          what,
          value,
          error,
          unit,
          reads,
          gaps,
          device: reads.find((r) => r.axis === error.most?.axis),
          alone: true,
        }),
      estimate: estimateLine(true),
    };
  }
  /** What the errors leave out, under the result. */
  const errorNotes = $derived((tableErrors?.gaps ?? []).flatMap((g) => gapText(g, true) ?? []));
  // Publish the sized gm/ID so every gm/ID-axis chart can mark the bound point;
  // cleared when the solution goes away or the sizer closes (unmount teardown).
  $effect(() => {
    sizeMark.gmId = sizing.result?.gm_id ?? null;
    return () => {
      sizeMark.gmId = null;
    };
  });

  // Numeric bias entry: a parseable value commits into the SHARED bias, so the
  // dashboard sliders and every chart follow; anything else restores the field.
  // The commit is CLAMPED to the table's swept range — the grid slice would clamp
  // silently anyway, and the readout must never claim an operating point the table
  // cannot represent (type 2 V on a 1.8 V table and every number would be the
  // 1.8 V answer labeled "2 V").
  let biasClamp = $state<{ axis: string; typed: number; at: number } | null>(null);
  /** Said only while the bias sits where the clamp put it, on a table that ends there: a slider moves
   *  the bias too, and the next table can hold the value. */
  const biasNote = $derived.by((): string | null => {
    if (!biasClamp || sharedBias[biasClamp.axis] !== biasClamp.at) return null;
    const { axis, typed, at } = biasClamp;
    const held = device.grid.axes.find((a) => a.name === axis)?.values;
    if (!held || (typed >= held[0] && typed <= held[held.length - 1])) return null;
    const unit = axisUnit(axis);
    return (
      `${axis} = ${formatQuantity(typed, unit)} is outside the table. The transistor is read at ` +
      `${axis} = ${formatQuantity(at, unit)}, where the table ends.`
    );
  });
  function setBiasField(axis: string, el: HTMLInputElement): void {
    const unit = axisUnit(axis);
    const reason =
      reasonOf(el.value, unit) ?? (el.value.trim() === '' ? 'empty: type a number' : null);
    if (reason !== null) {
      markInvalid(el, `${reason}; still ${valueText(sharedBias[axis] ?? 0, unit)}`);
      return;
    }
    markInvalid(el, null);
    const v = parseNum(el.value, unit);
    const ax = device.grid.axes.find((a) => a.name === axis);
    if (v !== undefined && Number.isFinite(v) && ax) {
      const c = Math.min(Math.max(v, ax.values[0]), ax.values[ax.values.length - 1]);
      // A clamp must be SAID, not just snapped — the field changing under the cursor
      // is easy to miss, and every readout below now answers at the clamped point. Committing the
      // value that the field was snapped to, as it reads there, keeps the note.
      const same = biasClamp?.axis === axis && Math.abs(v - biasClamp.at) < 1e-9;
      if (!same) biasClamp = c !== v ? { axis, typed: v, at: c } : null;
      sharedBias[axis] = same && biasClamp ? biasClamp.at : c;
      el.value = fieldText(c, unit);
    } else el.value = fieldText(sharedBias[axis] ?? 0, unit);
  }

  // The sized W as copies in parallel near the characterization width, the layout the SPICE
  // export writes for a transistor that no other one has to match (widthCopies): m copies of W/m, so
  // the total is the sized W. Each copy differs from the table width where W is not a whole multiple
  // of it, and that deviation is shown.
  const copies = $derived.by(() => {
    const r = sizing.result;
    const wc = device.meta.W;
    if (!r || wc === undefined || r.W / wc < 1.5) return null;
    const [m] = widthCopies([r.W], wc, device.meta.minWidth);
    const each = r.W / m;
    const pct = (each / wc - 1) * 100;
    return { m, each, pctText: `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%` };
  });

  // One-click handoff of the sized numbers (engineering notation, one name per line —
  // pastes cleanly into a notebook, a spreadsheet, or a design review chat).
  let copied = $state(false);
  /** A copied σ line, with the placeholders it rests on named. */
  const sigmaText = (v: string, reads: ('avth' | 'abeta')[]): string => {
    const generic = genericIn(reads).map((c) => (c === 'avth' ? 'A_Vth' : 'A_beta'));
    return generic.length
      ? `${v} (${generic.join(' and ')} generic placeholder${generic.length > 1 ? 's' : ''}, not from the device)`
      : v;
  };
  function copyReport(): void {
    const r = sizing.result;
    if (!r) return;
    const line = (k: string, v: string) => `${k}\t${v}`;
    /** A copied number with its table error, where it has a mark. */
    const off = (name: string, v: number | undefined): string => {
      const mark = markOf(name, v, '');
      return mark ? ` ${mark.text.replace(/\u00a0/g, ' ')} table error` : '';
    };
    const rows = [
      line(
        'device',
        [
          device.id.device,
          ...Object.entries(conditionOf(device.id)).map(([n, v]) =>
            n === 'corner' ? String(v) : n === 'temp' ? `${v}C` : `${n} ${v}`,
          ),
        ].join(' ') +
          (device.meta.filled?.length ? ` (assumed: ${device.meta.filled.join(', ')})` : ''),
      ),
      line('L', `${formatEng(sizeL)}m`),
      ...Object.entries(sizingFixed).map(([k, v]) => line(k, `${formatEng(v)}${axisUnit(k)}`)),
      line('W', `${formatEng(r.W)}m${off('W', r.W)}`),
      ...(copies
        ? [
            line(
              'copies',
              `${copies.m} x ${formatEng(copies.each)}m = ${formatEng(r.W)}m (each ${copies.pctText} vs table W)`,
            ),
          ]
        : []),
      line('vgs', `${formatEng(r.vgs)}V${off('vgs', r.vgs)}`),
      line('gm/ID', `${formatEng(r.gm_id)}${off('gm_id', r.gm_id)}`),
      line('ID', `${formatEng(r.id)}A${off('id', r.id)}`),
      line('gm', `${formatEng(r.gm)}S${off('gm', r.gm)}`),
      line(
        'fT',
        readout('ft', (v) => `${formatEng(v)}Hz${off('ft', v)}`),
      ),
      line(
        'gm/gds',
        readout('gm_gds', (v) => `${formatEng(v)}${off('gm_gds', v)}`),
      ),
      ...(noise?.density != null
        ? [
            line(
              'vn_th',
              `${formatEng(noise.density)}V/rtHz${off('density', noise.density)} (noise: ${noiseFrom})`,
            ),
          ]
        : []),
      ...(noise?.rms != null
        ? [
            line(
              'vn_rms',
              `${formatEng(noise.rms)}V${off('rms', noise.rms)} (f_co ${formatEng(fcInUse ?? NaN)}Hz, ${fcoSource})`,
            ),
          ]
        : []),
      ...(mism
        ? [
            line(
              'sigma_Vth',
              sigmaText(`${formatEng(mism.sigmaVth)}V${off('sigmaVth', mism.sigmaVth)}`, ['avth']),
            ),
          ]
        : []),
      ...(mism
        ? [
            line(
              'sigma_Vos',
              sigmaText(`${formatEng(mism.sigmaVos)}V${off('sigmaVos', mism.sigmaVos)}`, [
                'avth',
                'abeta',
              ]),
            ),
          ]
        : []),
      // What the panel says about these numbers goes with them.
      ...[...r.warnings, ...(biasNote ? [biasNote] : [])].map(
        (w) => `# warning: ${w.replaceAll(UNIT_SPACE, ' ')}`,
      ),
    ];
    copyText(rows.join('\n'), (on) => (copied = on));
  }
</script>

<!-- One bindable quantity: typed (accent-tinted), worked out by the sizer (sunk with no edge, read-only while
     a pair is in force), open for typing, or not a number (red, with why). -->
{#snippet bindField(k: BindKey)}
  {@const st = stateOf(k)}
  {@const r = sizing.result}
  {@const v = r ? solvedOf(r, k) : undefined}
  {@const mark = st === 'solved' ? markOf(k, v, qLabel(k), BIND_UNIT[k]) : undefined}
  <div class="row" data-bind={k} data-state={st}>
    <label
      class="fld"
      class:changed={st === 'typed'}
      class:solved={st === 'solved'}
      class:bad={st === 'bad'}
    >
      <span class="k">{@html qLabel(k)} <span class="u">{BIND_UNIT[k]}</span></span>
      {#if st === 'solved'}
        <input
          value={v === undefined ? '' : fieldText(v, BIND_UNIT[k])}
          placeholder="—"
          readonly
          title={v === undefined && missingOf(k)
            ? `${missingOf(k)}: this table gives no value for it`
            : 'worked out by the sizer: release one of the two you set to type here'}
        />
      {:else}
        <input
          bind:value={bind[k]}
          placeholder={BIND_HINT[k]}
          spellcheck="false"
          onchange={() => {
            const v = parseNum(bind[k], BIND_UNIT[k]);
            if (v !== undefined) bind[k] = fieldText(v, BIND_UNIT[k]); // what was understood
          }}
        />
      {/if}
    </label>
    {#if st === 'typed' || st === 'bad'}
      <button
        class="btn quiet rel"
        onclick={() => (bind[k] = '')}
        aria-label="release {BIND_NAME[k]}"
        title="release this value">×</button
      >
    {/if}
    <ErrorMark {mark} about={BIND_NAME[k]} />
  </div>
  <ErrorReason {mark} />
  {#if st === 'bad'}
    <div class="rng bad" role="alert">{reasonOf(bind[k], BIND_UNIT[k])}</div>
  {/if}
{/snippet}

<!-- A quantity only the sizer works out: always read-only. -->
{#snippet outField(label: string, unit: string, v: number | undefined, key: string)}
  {@const mark = markOf(key, v, label, unit)}
  <div class="row" data-out={key}>
    <label class="fld solved">
      <span class="k">{@html label} <span class="u">{unit}</span></span>
      <input value={v === undefined ? '' : fieldText(v, unit)} placeholder="—" readonly />
    </label>
    <ErrorMark {mark} about={key} />
  </div>
  <ErrorReason {mark} />
{/snippet}

<!-- A number of the result with its table error. One with no unit is a share, written in percent. -->
{#snippet figure(name: string, v: number, what: string, unit?: string)}
  {@const mark = markOf(name, v, what, unit)}
  <dd>
    {unit ? formatQuantity(v, unit) : `${Number((v * 100).toPrecision(4))}\u00a0%`}<ErrorMark
      {mark}
      about={name}
    />
  </dd>
  {#if mark?.open}<dd class="why"><ErrorReason {mark} /></dd>{/if}
{/snippet}

<aside class="sizer">
  <h2>Sizer <small>bind any two</small> <Help text={CONTROL_HELP.bind} /></h2>
  <div class="head">
    {#if deviceName}
      <!-- The device being sized, named beside L. -->
      <span class="fld"
        ><span class="k">Device</span><span class="v" data-sizer-device>{deviceName}</span></span
      >
    {/if}
    <label class="fld"
      ><span class="k">L</span>
      <select class="sel" bind:value={sizeL}>
        {#each lAxis?.values ?? [] as L}<option value={L}>{formatQuantity(L, 'm')}</option>{/each}
      </select>
    </label>
  </div>
  <p class="pair" data-pair>
    {#if typed.length === 0}
      Type any two: an operating point and a size, or two of either.
    {:else if typed.length === 1}
      You set <b>{@html qLabel(typed[0])}</b>. Type one more.
    {:else if typed.length === 2}
      You set <b>{@html qLabel(typed[0])}</b> and <b>{@html qLabel(typed[1])}</b>. Release either to
      set another pair.
    {:else}
      You set {typed.length}: <b>{@html typed.map((k) => qLabel(k)).join(', ')}</b>. Release all but
      two.
    {/if}
  </p>
  <!-- Off-table-range L clamps and other engineering caveats from the core surface here,
       next to the L control that selects the geometry. -->
  {#if warned.length}
    <ul class="warns">
      {#each warned as w}
        {@const said = sizing.result?.readerNotes.find((n) => n.note === w)}
        <li>
          {#if said}<ReaderMark {said} />{:else}{@html markNames(
              w,
              names.quantities,
              names.columns,
            )}{/if}
        </li>{/each}
    </ul>
  {/if}

  <!-- Two columns where the container is wide enough (a full-width tab), one where it is narrow:
       the operating point and its bias on the left, the scale and what reads it on the right. -->
  <div class="cols">
    <div class="col">
      <!-- The designer chooses the operating point, for example gm/I_D. The targets set the size: GBW
           and the load give gm, and the slew rate gives the current. One from each group is the usual
           design; either group's own pair works too (gm and I_D fix gm/I_D between them). -->
      <div class="gh">
        Operating point <span class="x">· your choice</span>
        <Help text={CONTROL_HELP.bindPoint} />
      </div>
      <div class="fields">
        {#each POINT_FIELDS as k (k)}{@render bindField(k)}{/each}
        {@render outField(qLabel('vgs'), 'V', sizing.result?.vgs, 'vgs')}
      </div>

      {#if Object.keys(sizingFixed).length}
        <div class="gh">Bias</div>
        <div class="fields bias">
          {#each Object.entries(sizingFixed) as [k, v] (k)}
            <div class="row">
              <label class="fld bax"
                ><span class="k">{@html qLabel(k)} <span class="u">{axisUnit(k)}</span></span>
                <input
                  use:fieldMark={v}
                  value={fieldText(v, axisUnit(k))}
                  spellcheck="false"
                  onchange={(e) => setBiasField(k, e.currentTarget as HTMLInputElement)}
                /></label
              >
            </div>
          {/each}
        </div>
        {#if biasNote}
          <ul class="warns bnote">
            <li>{@html markNames(biasNote, [biasClamp?.axis ?? ''], [])}</li>
          </ul>
        {/if}
      {/if}
    </div>
    <div class="col">
      <div class="gh">
        Size <span class="x">· set by your target</span>
        <Help text={CONTROL_HELP.bindSize} />
      </div>
      <div class="fields">
        {#each SIZE_FIELDS as k (k)}{@render bindField(k)}{/each}
        {@render outField(qLabel('id_w'), 'A/m', sizing.result?.quantities.id_w, 'id_w')}
      </div>

      <!-- Noise and matching parameters are device and process properties (seeded from metadata), so
           they show whenever the sizer is open; the budgets fill in once a geometry is sized. -->
      <div class="gh">
        Noise and matching <Help text={`${CONTROL_HELP.noise} ${CONTROL_HELP.matching}`} />
      </div>
      <div class="fields">
        <!-- Help renders a <button> (a labelable element), so each label needs an explicit `for` —
             otherwise the button, being first, would steal the label's control. -->
        <div>
          <div class="row">
            <label
              class="fld"
              class:out={fcoField === PLACEHOLDER_NOTE && !fcoReason}
              class:bad={fcoReason}
              for="sz-fco"
              ><span class="k"
                >f<sub>co</sub> <span class="u">Hz</span> <Help text={CONTROL_HELP.fco} /></span
              >
              <input
                id="sz-fco"
                value={inFco}
                oninput={(e) => (fcoTyped = e.currentTarget.value)}
                onchange={() => {
                  const v = fcoTyped === null ? undefined : parseNum(fcoTyped, 'Hz');
                  if (v !== undefined) fcoTyped = fieldText(v, 'Hz');
                }}
                placeholder="Hz · e.g. 1 MHz"
                spellcheck="false"
              /></label
            >
          </div>
          {#if fcoReason}
            <div class="rng bad" role="alert">{fcoReason}</div>
          {:else}
            <div class="rng" class:out={fcoField === PLACEHOLDER_NOTE} data-fco-from>
              {fcoField}
            </div>
          {/if}
        </div>
        <div>
          <div class="row">
            <label class="fld" class:bad={bandReason} for="sz-flo"
              ><span class="k"
                >band <span class="u">Hz</span> <Help text={CONTROL_HELP.band} /></span
              >
              <span class="band"
                ><input
                  id="sz-flo"
                  aria-label="band low, Hz"
                  bind:value={inFlo}
                  spellcheck="false"
                  onchange={() => (inFlo = understood(inFlo, 'Hz'))}
                />–<input
                  aria-label="band high, Hz"
                  bind:value={inFhi}
                  spellcheck="false"
                  onchange={() => (inFhi = understood(inFhi, 'Hz'))}
                /></span
              ></label
            >
          </div>
          {#if bandReason}
            <div class="rng bad" role="alert">{bandReason}</div>
          {/if}
        </div>
        <div>
          <div class="row">
            <label
              class="fld"
              class:out={avthFrom === 'generic' && !avthReason}
              class:bad={avthReason}
              for="sz-avth"
              ><span class="k"
                >A<sub>VT</sub> <span class="u">mV·µm</span> <Help text={CONTROL_HELP.avth} /></span
              >
              <input
                id="sz-avth"
                bind:value={inAvth}
                placeholder="mV·µm"
                spellcheck="false"
              /></label
            >
          </div>
          {#if avthReason}
            <div class="rng bad" role="alert">{avthReason}</div>
          {:else}
            <div class="rng" class:out={avthFrom === 'generic'} data-from="avth">
              {COEF_WORDS[avthFrom]}
            </div>
          {/if}
        </div>
        <div>
          <div class="row">
            <label
              class="fld"
              class:out={abetaFrom === 'generic' && !abetaReason}
              class:bad={abetaReason}
              for="sz-abeta"
              ><span class="k"
                >A<sub>β</sub> <span class="u">%·µm</span> <Help text={CONTROL_HELP.abeta} /></span
              >
              <input
                id="sz-abeta"
                bind:value={inAbeta}
                placeholder="%·µm"
                spellcheck="false"
              /></label
            >
          </div>
          {#if abetaReason}
            <div class="rng bad" role="alert">{abetaReason}</div>
          {:else}
            <div class="rng" class:out={abetaFrom === 'generic'} data-from="abeta">
              {COEF_WORDS[abetaFrom]}
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>

  <div class="gh">Result</div>
  {#if sizing.result}
    {@const r = sizing.result}
    {@const wMark = markOf('W', r.W, 'W', 'm', 'result W')}
    {@const gmIdMark = markOf('gm_id', r.gm_id, qLabel('gm_id'), '1/V', 'result gm_id')}
    <p class="feas {r.feasible ? 'ok' : 'bad'}">
      {#if r.feasible && r.tooNarrow}
        <span class="g near">!</span>
      {:else}
        <span class="g {r.feasible ? 'ok' : 'fail'}">{r.feasible ? '✓' : '✗'}</span>
      {/if}
      <b class="v"
        >W = {formatQuantity(r.W, 'm')}<ErrorMark mark={wMark} about="W" /> · L = {formatQuantity(
          sizeL,
          'm',
        )}</b
      >
    </p>
    <p class="ceil">
      g<sub>m</sub>/I<sub>D</sub> = {formatQuantity(r.gm_id)}<ErrorMark
        mark={gmIdMark}
        about="gm/ID"
      /> is {r.gm_id <= r.ceiling ? 'below' : 'above'} the table’s ceiling of {formatQuantity(
        r.ceiling,
      )} at this length.
    </p>
    <ErrorReason mark={wMark} />
    <ErrorReason mark={gmIdMark} />
    {#if copies}
      <dl class="sz">
        <dt>as copies <Help text={CONTROL_HELP.copies} /></dt>
        <dd>
          {copies.m} × {formatQuantity(copies.each, 'm')} = {formatQuantity(r.W, 'm')} (each {copies.pctText}
          vs table W)
        </dd>
      </dl>
    {/if}
    {#if noise}
      <!-- Thermal noise uses the SIZED gm and gmb (noise ∝ 1/√gm), with the table's own γ where
           it carries thermal noise and the default otherwise; the label says which, and whether
           the body-effect term was left out for want of a gmb column. -->
      <dl class="noise">
        <dt>v<sub>n,th</sub> <small title={CONTROL_HELP.noiseSource}>{noiseFrom}</small></dt>
        {@render figure('density', noise.density, 'v<sub>n,th</sub>', 'V/√Hz')}
        {#if noise.rms !== null}
          <dt>v<sub>n,rms</sub> <small data-rms-from>band · {fcoFrom}</small></dt>
          {@render figure('rms', noise.rms, 'v<sub>n,rms</sub>', 'V')}
        {/if}
      </dl>
      {#if noise.rms !== null && slopeNote}
        <p class="hint"><ReaderMark said={slopeNote} /></p>
      {/if}
      {#if noise.rms !== null && fcoNote}
        <ul class="warns" data-fco-note><li>{fcoNote}</li></ul>
      {/if}
    {/if}
    {#if mism}
      <dl class="budget">
        <dt>σ(V<sub>th</sub>)</dt>
        {@render figure('sigmaVth', mism.sigmaVth, 'σ(V<sub>th</sub>)', 'V')}
        <dt>σ(V<sub>os</sub>) pair</dt>
        {@render figure('sigmaVos', mism.sigmaVos, 'σ(V<sub>os</sub>)', 'V')}
        <dt>σ(I)/I</dt>
        {@render figure('sigmaIrel', mism.sigmaIrel, 'σ(I)/I')}
      </dl>
      {#if matchNote}
        <ul class="warns" data-match-note><li>{@html matchNote}</li></ul>
      {/if}
    {/if}
    {#each errorNotes as n (n)}<p class="hint" data-table-error-note>{@html typeset(n)}</p>{/each}
    <div class="acts">
      <button
        class="btn copy"
        onclick={copyReport}
        title="copy the sized numbers as name/value lines"
        >{copied ? 'Copied ✓' : 'Copy sizing'}</button
      >
    </div>
  {:else if sizing.err}
    <p class="err">{@html markNames(sizing.err, names.quantities, names.columns)}</p>
    {#if sizing.fix}
      <p class="hint">{sizing.fix}</p>
    {/if}
  {:else}
    <p class="hint">{sizing.hint}</p>
  {/if}
</aside>

<style>
  /* Beside the charts the sizer is an 18rem column; hosted on its own (a full-width tab) it takes
     the width it is given. Its fields lay out by that width, not the window's. */
  .sizer {
    --beside: 5rem; /* the column beside a field */
    flex: 0 0 18rem;
    min-width: 0;
    container-type: inline-size;
    overflow: auto;
    border-left: 1px solid var(--rule);
    padding: var(--s-3) var(--s-4) var(--s-4);
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .sizer h2 {
    font: var(--t-head);
    font-size: calc(0.875rem * var(--text-scale));
    color: var(--ink);
    margin: 0 0 var(--s-2);
  }
  .sizer h2 small {
    color: var(--faint);
    font-weight: 400;
  }
  .head {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    flex-wrap: wrap;
  }
  .pair {
    margin: var(--s-1) 0 0;
    color: var(--muted);
  }
  .pair b {
    color: var(--ink);
  }
  .gh {
    font: var(--t-head);
    color: var(--muted);
    margin: var(--s-3) 0 var(--s-1);
    padding-bottom: 2px;
    border-bottom: 1px solid var(--rule);
    display: flex;
    gap: var(--s-1);
    align-items: baseline;
  }
  .gh .x {
    font-weight: 400;
    color: var(--faint);
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0 var(--s-5);
  }
  @container (min-width: 40rem) {
    .cols {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-auto-flow: dense;
    gap: var(--s-1);
  }
  /* The reason of a table error takes the full width under its row, and the next field moves up beside
     the one it belongs to. */
  .fields > :global(.terrwhy) {
    grid-column: 1 / -1;
  }
  @container (min-width: 64rem) {
    .fields {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: var(--s-4);
    }
  }
  /* A field, and beside it the control that releases it or the table error of its value. Every row
     keeps that second column, so all fields have the same right edge. */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--beside);
    align-items: center;
    justify-items: start;
    gap: var(--s-1);
  }
  .row .fld {
    justify-self: stretch;
    justify-content: space-between;
    min-width: 0;
  }
  .fld .k {
    white-space: nowrap;
  }
  .fld input {
    width: 6.75rem;
  }
  .rel {
    width: var(--h-field);
    height: var(--h-field);
    padding: 0;
    justify-content: center;
  }
  .rng {
    text-align: right;
    margin-right: calc(var(--beside) + var(--s-1));
  }
  .band {
    display: flex;
    align-items: center;
    gap: var(--s-0);
  }
  .band input {
    width: 4rem;
  }
  .feas {
    display: flex;
    align-items: center;
    gap: var(--s-1);
    margin: var(--s-1) 0 0;
  }
  .ceil {
    margin: var(--s-0) 0 0;
    color: var(--muted);
  }
  .feas.bad + .ceil {
    color: var(--fail);
  }
  .sz,
  .budget,
  .noise {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0 var(--s-3);
    margin: var(--s-2) 0 0;
    font: var(--t-value);
    /* a label and its value stay within reach of each other at any width */
    max-width: 32rem;
  }
  .sz dt,
  .budget dt,
  .noise dt {
    color: var(--muted);
  }
  .noise dt small {
    display: block;
    font: var(--t-note);
    color: var(--faint);
  }
  .sz dd,
  .budget dd,
  .noise dd {
    margin: 0;
    text-align: right;
    white-space: nowrap;
  }
  .noise dd.why,
  .budget dd.why {
    grid-column: 1 / -1;
    text-align: left;
  }
  .acts {
    margin-top: var(--s-3);
  }
  .warns {
    max-width: 32rem;
    margin: var(--s-1) 0 0;
    padding: var(--s-1) var(--s-2) var(--s-1) 1.4rem;
    list-style: disc;
    font: var(--t-note);
    color: var(--near);
    background: var(--near-tint);
    border-left: 3px solid var(--near);
    border-radius: var(--r-button);
  }
  .warns li {
    margin: 0.05rem 0;
  }
  .err {
    color: var(--fail);
    margin: var(--s-1) 0 0;
  }
  .warns :global(code),
  .err :global(code) {
    font-family: var(--mono);
  }
  .hint {
    color: var(--faint);
    margin: var(--s-1) 0 0;
  }
</style>
