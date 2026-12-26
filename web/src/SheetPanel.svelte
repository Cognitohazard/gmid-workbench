<script lang="ts">
  // A leaf design-sheet panel: pick a vetted example, tune the design variables, and
  // watch the author equations and pass/fail checks recompute with signed margins.
  // It holds no numerics — the core does all evaluation and never throws, in this panel's
  // evaluation worker (sheetEvaluator.svelte.ts), off the page's thread.
  import {
    addressOf,
    sameCondition,
    conditionKeyId,
    sweepable as isSweepable,
    limitName,
    limitPlace,
    lengthText,
    hintLine,
    nodeVoltageName,
    setByText,
    isProofOfKnown,
    stopOf,
    conditionWords,
    treeCheckResults,
    namingRangeEnds,
    namedResults,
    RANGE_END_SEP,
    DEFAULT_SETTINGS,
    formatEng,
    formatQuantity,
    UNIT_SPACE,
    fallbackSentences,
    noiseSourcesIn,
    runCaveats,
    devicesIn,
    noPointLine,
    VERDICT_WORDS,
    PATH_SEP,
    describe as describeItem,
    findingLines,
    tellsFinding,
    unitsNotCheckedText,
    widthsNotCheckedText,
    DEVICE_NAMES,
    simplifiedHint,
    checkLabelOf,
    paramLabelOf,
    paramLabel,
    lineText,
    otherValueLines,
    sizedNetlist,
    spiceNameClashes,
    sheetFile,
    type Limit,
    type LinedSheet,
    type SheetVar,
    type SweepEnds,
    type SolveRange,
    type QAWarning,
    type CheckResult,
    type ConditionKey,
    type ItemRef,
    type Line,
    type CharacterizedDevice,
    type NetlistDevice,
    type SizedNetlist,
  } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { noiseLine } from './approx';
  import { calculationHost } from './calculationHost.svelte';
  import { choiceHost } from './choiceHost.svelte';
  import ChoiceMap from './ChoiceMap.svelte';
  import type { OpenSheet } from './Compare.svelte';
  import { conversionLine } from './conversion';
  import ConversionNote from './ConversionNote.svelte';
  import CornerControl from './CornerControl.svelte';
  import Corners from './Corners.svelte';
  import { outsideText } from './correct';
  import type { CornersBefore } from './dashboard';
  import { closedIn } from './designresults';
  import {
    examplePair,
    openChanged,
    openDesign,
    openPair,
    withPair,
    withReport,
    type DesignList,
  } from './designs';
  import Details from './Details.svelte';
  import type { ErrorPoint } from './errorHost.svelte';
  import { gapText, typeset } from './errortext';
  import {
    bindingModelName,
    deviceOfModel,
    devicePdk,
    modelFactsOf,
    shownAt,
    type Bench,
  } from './families';
  import FileDesign from './FileDesign.svelte';
  import { fileHost } from './fileHost.svelte';
  import { fileValues, NO_VALUES } from './filevalues';
  import { CONTROL_HELP, SOLVER_HELP, NOT_YET } from './help';
  import InViewer from './InViewer.svelte';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import KeepAndCompare from './KeepAndCompare.svelte';
  import { escapeHtml, markNames, mathText } from './labels';
  import LimitName, { type LimitWords } from './LimitName.svelte';
  import MapControls from './MapControls.svelte';
  import { mapHost } from './mapHost.svelte';
  import { comparedText } from './mapwords';
  import { NetlistCompare } from './netlistcompare.svelte';
  import type { Imported } from './netlistimport.svelte';
  import { exportTable, type ExportTable } from './netlistrows';
  import type { SheetReport } from './opensheet';
  import Remarks from './Remarks.svelte';
  import {
    runSet,
    itemAt,
    distinct,
    toldInFull,
    itemKey,
    keyOf,
    inLine,
    resultWords,
  } from './resultWords.svelte';
  import Sensitivity, { type FirstCheck } from './Sensitivity.svelte';
  import SheetHead, { type OpenSheets } from './SheetHead.svelte';
  import { sheetTables } from './sheetTables.svelte';
  import type { SheetViewer } from './sheetviewer.svelte';
  import { ignoredIn, placesToCover } from './simplifications';
  import { changedSolverSettings, settingText, solverSettings } from './solver.svelte';
  import SpiceExport from './SpiceExport.svelte';
  import Sweep from './Sweep.svelte';
  import { sweepHost } from './sweepHost.svelte';
  import { arrowStep } from './tabkeys';
  import { wordOf } from './verdict';
  import VerdictLine from './VerdictLine.svelte';
  import { verdictWords } from './verdictWords.svelte';
  import Why from './Why.svelte';
  import { andWords, capital } from './words';

  let {
    designs,
    imported,
    sweep = '',
    sweep2 = '',
    cornersBefore = undefined,
    bench,
    styleVersion = 0,
    onDesigns,
    onSweep,
    open,
    onSweep2,
    onDismissCornersBefore = () => {},
    onRemove,
    id = '',
    viewer,
  }: {
    /** The sheet that the panel shows, with its designs. */
    designs: DesignList;
    /** What came with a sheet from a netlist. */
    imported?: Imported;
    sweep?: string;
    /** The second (×) sweep param: with `sweep` set too, the panel draws the map of the two. */
    sweep2?: string;
    /** What this panel ran on a bench stored before the bench held one corner selection, until
     *  the user dismisses the note that compares it with what the panel runs now. */
    cornersBefore?: CornersBefore;
    bench: Bench;
    styleVersion?: number;
    /** The sheet and its designs after a change, or another sheet in their place. */
    onDesigns: (designs: DesignList) => void;
    onSweep: (s: string) => void;
    /** The bench's open sheets, by title, the one this is, and how to show another: the header's
     *  one picker lists them after the library. */
    open?: OpenSheets & {
      /** The other open sheets, which a design can be compared with. */
      sheets: readonly OpenSheet[];
    };
    onSweep2: (s: string) => void;
    onDismissCornersBefore?: () => void;
    /** Close the panel: its button ends the header row. */
    onRemove?: () => void;
    /** The panel's own id, by which the Viewer has the transistors of a sheet file. */
    id?: string;
    viewer?: SheetViewer;
  } = $props();

  // The bench keeps its state in proxies, and each rule about the list gives a new one.
  const list = $derived($state.snapshot(designs) as DesignList);
  /** The sheet with the open design. */
  const pair = $derived(openPair(list));
  /** What the conversion of the open design from an earlier format changed. */
  const report = $derived(openDesign(list).report);
  const onReport = (next: SheetReport | undefined): void => onDesigns(withReport(list, next));

  const host = fileHost({
    pair: () => pair,
    id: () => list.open,
    changed: () => openChanged(list),
    store: (next, changed) => onDesigns(withPair(list, next, { changed })),
    onOther: () => {
      calculation.changeSheet();
      opened.clear();
      asksToClose = false;
    },
    known: () => tables.known,
    // The import of a netlist made the first design, and its undo takes the whole sheet away.
    made: () => (list.list.length === 1 ? imported : undefined),
  });
  const rows = $derived(host.rows);
  /** The sheet with each number of the design in its field. */
  const file = $derived(host.counted.file);
  /** The lines of the sheet, as it is written. */
  const cfg = $derived(host.counted.lines);

  const calculation = calculationHost({
    bench: () => bench,
    files: host,
    pointName: (key, rangeEnd) => words.worstAt(key, rangeEnd),
  });
  const { evaluator, search, errors, outsideRanges } = calculation;
  const { condLabel, condText } = calculation;
  const { waiting, stoppedLines, shownSheet, rrCut } = $derived(calculation);
  const { conditions, nominalKey, keys, baseKey, multi, single, holding } = $derived(calculation);
  const { runs, firstRun, several, homeRun, refRun, refKey, result, shownPoint } =
    $derived(calculation);
  const { answeredRun, undecided } = $derived(calculation);
  const { agg, openItems, isUnanswered } = $derived(calculation);
  const { isComparing, badgeVerdict, shownVerdict } = $derived(calculation);

  const tables = sheetTables({ bench: () => bench, files: host, calculation });
  const { boundBy, boundNote, tableOfTransistor } = tables;
  const { boundGroups, missingDevices, missingTypes, unchosenTypes, toCorrect, outsideFields } =
    $derived(tables);

  const words = resultWords({
    bench: () => bench,
    files: host,
    calculation,
    tables,
    values: () => values,
  });
  const { saidAtField, untoldAtField, labelOf, reasonOf, sizedWords, unitOf } = words;
  const { endName, pointLines, worstAt, headroomAt, checkIdText } = words;
  const { findWords, endNames, sizedDesign, missed } = $derived(words);

  const verdict = verdictWords({ bench: () => bench, files: host, calculation, tables, words });
  const { openPoints, verdictPlace, outdatedText, isUpdating } = $derived(verdict);

  const solver = $derived(solverSettings());
  /** The settings that differ from their defaults — the header marks the panel while any does. */
  const solverChanged = $derived(changedSolverSettings());
  const solverTitle = $derived(
    [
      CONTROL_HELP.solverNonDefault,
      ...solverChanged.map(
        (k) =>
          `${SOLVER_HELP[k].label}: ${settingText(k, solver[k])} (default ${settingText(k, DEFAULT_SETTINGS[k])})`,
      ),
    ].join('\n'),
  );

  /** Validation and evaluation diagnostics as one list — walked twice below (warnings, then the
   *  informational range-end notes), so the concatenation is built once. */
  const allWarn = $derived.by(() => result?.warnings ?? []);
  /** The findings that the verdict and its "why" tell in full (toldInFull, tellsFinding), which are
   *  those of the run where the design is sized. */
  const toldFindings = $derived.by((): ReadonlySet<QAWarning> => {
    const items = result?.items ?? [];
    const failed = refRun === homeRun ? (shownVerdict?.failed ?? []) : [];
    const told = [
      ...failed.filter(toldInFull),
      ...(result?.designPoint?.failed ?? []).filter(saidAtField),
    ].flatMap((f) => itemAt(items, f) ?? []);
    return new Set(allWarn.filter((w) => told.some((i) => tellsFinding(i, items, w))));
  });
  /** Whether the load prompt names the block that a warning is about, with what to load or to bind
   *  it to. */
  const isPrompted = (w: QAWarning): boolean => {
    if (w.rule !== 'sheet-block' || firstRun || !w.location) return false;
    const { location } = w;
    return (
      missingDevices.some((m) => m.blocks.includes(location)) ||
      missingTypes.some((m) => m.blocks.includes(location)) ||
      unchosenTypes.some((m) => m.blocks.includes(location))
    );
  };
  /** Whether known values alone prove what the verdict says (isProofOfKnown). No search can then succeed, so
   *  what one says to change would not help. */
  const provedByKnown = $derived.by(
    () =>
      shownVerdict !== undefined &&
      shownVerdict.verdict !== 'undetermined' &&
      shownVerdict.failed.some(({ cause }) => isProofOfKnown(cause)),
  );
  /** Whether a warning sits with the notes and not in the banner: the verdict, the load prompt, the message
   *  at a field or the mark ≈ of a value tells it, or it says how much waits on a finding. */
  const isRestated = (w: QAWarning): boolean =>
    w.rule === 'sheet-follow-on' ||
    (w.rule === 'sheet-solve' && provedByKnown) ||
    w.rule === 'sheet-find' ||
    (w.rule === 'sheet-node-capacitance' && values.marksAll(w.symbol ?? '')) ||
    (w.about?.kind === 'entry' && w.about.field === 'vds') ||
    (w.rule === 'sheet-param' && toCorrect.some((o) => !o.path.length && o.param === w.location)) ||
    toldFindings.has(w) ||
    isPrompted(w);
  const restatedWarnings = $derived(
    allWarn.filter(isRestated).map((w) => namingRangeEnds(w.message, endNames)),
  );
  // A warning that quotes a range end says where that end is (rangeEndNames).
  const shownWarnings = $derived(
    foldByBlock(
      allWarn
        .filter((w) => w.severity !== 'info' && !isRestated(w) && w.rule !== 'sheet-units')
        .map((w) => ({ ...w, message: namingRangeEnds(w.message, endNames) })),
    ),
  );
  /** Warnings that say the same thing of several blocks, folded into one line that names every
   *  block: the same rule and the same words once the block's name is taken out. A line that opens
   *  on the block ("block "ld" names no device…") opens on all of them ("blocks "ldr" and "ld":
   *  each names no device…", "Blocks ldr and ld are not calculated…"); any other names the others
   *  after it. */
  function foldByBlock(ws: readonly { message: string; rule: string; location?: string }[]) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- grouping scratch, discarded on return
    const groups = new Map<string, { first: string; names: string[] }>();
    for (const w of ws) {
      const opening = `Block ${w.location} is `;
      const named = w.message.startsWith(opening) ? opening : `"${w.location}"`;
      const about = w.location !== undefined && w.message.includes(named);
      const key = about
        ? `${w.rule}|${w.message.split(named).join('\u0000')}`
        : `${w.rule}|${w.message}|${groups.size}`;
      const g = groups.get(key) ?? { first: w.message, names: [] };
      if (about) g.names.push(w.location as string);
      groups.set(key, g);
    }
    return [...groups.values()].map(({ first, names }) => {
      if (names.length < 2) return first;
      const opening = `Block ${names[0]} is `;
      if (first.startsWith(opening))
        return `Blocks ${andWords(names)} are ${first.slice(opening.length)}`;
      const lead = `block "${names[0]}" `;
      const all = andWords(names.map((n) => `"${n}"`));
      return first.startsWith(lead)
        ? `blocks ${all}: each ${first.slice(lead.length)}`
        : `${first} (the same for ${andWords(names.slice(1).map((n) => `"${n}"`))})`;
    });
  }

  // The range-end notes are INFO, not warnings: a mirrored current that is different at a
  // range end is the circuit behaving as drawn, not a fault — and an author claiming that range
  // should still see it. So is a device read as n-channel because its sheet declares no polarity:
  // a default the result rests on, said where it is taken. Their own quiet line, in the core's
  // words. So is a comparison that the wiring check left out. The blocks bound by their channel type
  // follow them (boundGroups), one line per device.
  // So is another value that meets the same target as the one that was found, which stands under the row of
  // the choice or of the node where the sheet has such a row.
  const OTHER_VALUE = 'sheet-other-value';
  const INFO_RULES = new Set([
    'sheet-range',
    'sheet-polarity',
    'sheet-nodes',
    'sheet-operating-points',
    OTHER_VALUE,
  ]);
  const infoNotes = $derived(
    allWarn.filter((w) => w.severity === 'info' && INFO_RULES.has(w.rule)),
  );
  const noteText = (w: QAWarning): string => namingRangeEnds(w.message, endNames);
  const isInRow = (w: QAWarning): boolean =>
    w.rule === OTHER_VALUE &&
    (cfg.params.some((p) => p.name === w.location) ||
      rows.nodes.some((n) => nodeVoltageName(n.name) === w.location));
  const rangeNotes = $derived(infoNotes.filter((w) => !isInRow(w)).map(noteText));

  // Units that do not agree, in the same list, and one note for what could not be checked. Each
  // name in them is typeset as its own row is.
  const unitWarnings = $derived(allWarn.filter((w) => w.rule === 'sheet-units'));
  const unitLines = $derived(unitWarnings.map((w) => w.message));
  // A line or a field of a sheet file shows its own, so the list has those of its blocks.
  const listedUnitLines = $derived(
    unitWarnings.filter((w) => w.location?.includes(PATH_SEP)).map((w) => w.message),
  );
  const unitsNote = $derived.by(() => unitsNotCheckedText(result?.unitsNotChecked ?? []));
  // The tables that give no smallest width, so the widths on them are not checked.
  const widthsNote = $derived.by(() =>
    result?.widthsNotChecked ? widthsNotCheckedText(result.widthsNotChecked) : undefined,
  );
  const namesIn = (d: LinedSheet): string[] => [
    ...[...d.params, ...d.equations].map((x) => x.name),
    ...(d.blocks ?? []).flatMap((b) => (b.doc ? namesIn(b.doc) : [])),
  ];
  const unitNames = $derived.by(() =>
    unitLines.length || unitsNote
      ? [
          ...DEVICE_NAMES,
          ...namesIn(shownSheet),
          ...(result?.unitsNotChecked ?? []).flatMap((u) => u.without),
        ]
      : [],
  );

  const primary = $derived(bench.primary);
  /** The id of the corner reason line: one per panel, so two panels never share it. */
  const panelUid = $props.id();
  /** What this panel ran before the bench held one selection, as the conditions it asked about
   *  and the one it sized at — undefined where that run was nothing, or cannot be told — and what
   *  it runs now. A stored bench whose runs change says so beside the selection (cornersChange). */
  const ranBefore = $derived.by(() => {
    const b = cornersBefore;
    if (!b || b.ran === 'none-chosen' || b.ran === 'active-unrecorded') return undefined;
    const ks: readonly ConditionKey[] =
      b.ran === 'nominal'
        ? nominalKey
          ? [nominalKey]
          : []
        : b.ran === 'all'
          ? conditions
          : b.ran === 'chosen'
            ? b.keys
            : [b.key];
    const hold = (b.ran === 'chosen' || b.ran === 'active') && b.hold;
    const one = ks.length === 1 ? ks[0] : undefined;
    const sizedThere = one && !(hold && nominalKey && !sameCondition(one, nominalKey));
    return { keys: ks, base: sizedThere ? one : nominalKey };
  });
  const runWords = (ks: readonly ConditionKey[], base: ConditionKey | undefined): string =>
    `${ks.length ? ks.map(condText).join(', ') : 'no condition'}${base ? `, sized at ${condText(base)}` : ''}`;
  const cornersChange = $derived.by((): { before: string; now: string } | undefined => {
    const b = cornersBefore;
    if (!b) return undefined;
    const nowBase = baseKey ?? nominalKey;
    // Several conditions and nowhere to size the design: nothing is evaluated until one is set.
    const unsized = keys.length > 1 && nowBase === undefined;
    const now = unsized
      ? `nothing: ${keys.map(condText).join(', ')} are asked about, but no condition is set as the base the design is sized at — choose one under "sized at" in the corner selection`
      : runWords(keys, nowBase);
    // Nothing before and nothing now is no change.
    if (b.ran === 'none-chosen')
      return keys.length && !unsized
        ? { before: 'nothing: no condition was chosen, so the panel did not evaluate', now }
        : undefined;
    if (b.ran === 'active-unrecorded')
      return {
        before: "the active table's condition, which the stored bench does not record",
        now,
      };
    const was = ranBefore;
    if (!was) return undefined;
    const same = (a: readonly ConditionKey[], c: readonly ConditionKey[]) =>
      a.length === c.length && a.every((k) => c.some((m) => sameCondition(k, m)));
    const sameBase =
      was.base === undefined || nowBase === undefined
        ? was.base === nowBase
        : sameCondition(was.base, nowBase);
    if (same(runSet(was.keys, was.base), runSet(keys, nowBase)) && sameBase) return undefined;
    return { before: runWords(was.keys, was.base), now };
  });
  /** Why nothing can be evaluated, when nothing can be. `undesignated` must never fall back to
   *  the active table: "the device's nominal" is a designation, and quietly substituting whatever
   *  is selected would report a verdict about a condition nobody chose. */
  const blocked = $derived.by((): 'no-device' | 'undesignated' | null => {
    if (keys.length) return null;
    return primary ? 'undesignated' : 'no-device';
  });

  // The values that a conversion moved are known once the converted sheet has a design.
  $effect(() => {
    if (report && !report.moved && answeredRun && result && !result.structure)
      onReport({ ...report, moved: sheetFile.movedValues(file, report, result) });
  });
  const conversion = $derived(report && !report.isClosed ? conversionLine(report) : undefined);
  const isShown = (p: ErrorPoint): boolean =>
    refKey !== undefined && sameCondition(p.key, refKey) && p.rangeEnd === undefined;
  /** What the headings of the numbers say about their errors: of every number (`all`), and of the
   *  numbers of the point on the screen (`here`). A missing mark says that an error is small, so a
   *  heading says when it is only not known yet. */
  const errorState = $derived.by(() => {
    const none = { all: '', here: '' } as const;
    const stale = runs.length > 0 && !answeredRun && (sizedDesign || isComparing);
    if (stale) return { all: 'calculating', here: 'calculating' } as const;
    if (errors.state === 'none' || !shownPoint) return none;
    const why =
      errors.failed !== undefined
        ? `The calculation stopped: ${errors.failed}.`
        : errors.points.some((p) => isShown(p) && p.errors.gaps.some((g) => g.why === 'no-answer'))
          ? 'The engine evaluated the sized design a second time, and that evaluation gave no result.'
          : undefined;
    if (why)
      return {
        all: 'failed',
        here: errors.failed && errors.has(shownPoint) ? '' : 'failed',
        why,
      } as const;
    return {
      all: errors.state === 'calculating' ? 'calculating' : '',
      here: errors.has(shownPoint) ? '' : 'calculating',
    } as const;
  });
  const ERROR_UNKNOWN = `table error ${VERDICT_WORDS['not-calculated']}`;
  /** What the errors leave out, each said once. A note that is only about other points than the one
   *  on the screen names them. */
  const errorNotes = $derived.by((): string[] => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one derivation
    const by = new Map<string, ErrorPoint[]>();
    for (const p of errors.points)
      for (const text of p.errors.gaps.flatMap((g) => gapText(g) ?? []))
        by.set(text, [...(by.get(text) ?? []), p]);
    return [...by].map(([text, at]) =>
      at.some(isShown)
        ? text
        : `At ${at.map((p) => worstAt(p.key, p.rangeEnd)).join('; ')}: ${text}`,
    );
  });
  const evaluated = $derived(refRun?.state === 'evaluated');
  /** Bind each block at a path (block names joined by PATH_SEP) to one device, in one edit. */
  function bindBlocks(paths: readonly string[], binding: string): void {
    host.make(sheetFile.setTable(pair, paths, binding));
  }
  /** The sized devices of the reference run, with where each one's noise figures come from. */
  const noiseDevices = $derived(result ? noiseSourcesIn(result) : []);
  const noiseText = $derived(noiseLine(noiseDevices));
  /** The pass-through columns the sized devices read, each once: numbers at the characterization
   *  width rather than the sized one, which the line beside the noise line names. */
  const unscaled = $derived(
    result
      ? devicesIn(result, (s) => s.passthrough ?? []).filter((k, i, all) => all.indexOf(k) === i)
      : [],
  );
  /** The noise line's tooltip: what the sources mean, then every fallback that fired on any sized
   *  device, each in full — the quantity, the missing column, the form used and what it costs —
   *  said once and grouped by quantity. */
  const noiseTitle = $derived.by((): string =>
    [CONTROL_HELP.noiseSource, ...fallbackSentences(noiseDevices.flatMap((d) => d.fallbacks))].join(
      '\n\n',
    ),
  );
  /** The numbers of a sheet file at their places in the Design tab. */
  const values = $derived(
    result && refKey
      ? fileValues({
          counted: host.counted,
          rows,
          result,
          key: refKey,
          runs,
          errors,
          pointName: (at) => headroomAt(at),
        })
      : NO_VALUES,
  );
  /** What the run on the screen says of the circuit without drain effects, where a sheet file asks for it.
   *  A report stays while the next run is calculated, as the numbers do. */
  const simplifiedCircuit = $derived.by(() => {
    if (openItems || waiting || !result) return {};
    if (result.simplified) return { report: result.simplified, decides: !!result.verdict?.circuit };
    if (!answeredRun || !result.items) return {};
    return {
      noReport: result.items.some(({ kind }) => kind === 'search')
        ? 'The tool calculates the simplified circuit only at the condition where the design is sized.'
        : 'The tool searches for no value in this sheet, so it calculates no simplified circuit.',
    };
  });
  const OP_SYM: Record<string, string> = { '>=': '≥', '<=': '≤', '==': '=' };
  /** The limit of the check of the smallest width, as its relation names it. */
  const SMALLEST_WIDTH_WORDS = 'smallest width of the table';
  /** What stands under the row of a value that was found: which length is worth a simulation beside it, or
   *  that other values meet the same target. Where no length was found, the line of the verdict says it. */
  const hintHtmlOf = (name: string): string | undefined => {
    const found = name === search.open ? search.found : undefined;
    const line = found?.value === undefined ? undefined : hintLine(found);
    const range = searchOf(name);
    const lines = line ? [line] : range ? otherValueLines(range, unitOf(name)) : [];
    const html = (l: Line): string => l.map((s) => labelOf(s) ?? escapeHtml(s.text)).join('');
    return lines.length ? lines.map(html).join(' ') : undefined;
  };
  /** The values the run imposed instead of solving, each in the core's words. */
  const imposedLines = $derived(
    distinct(
      (shownVerdict?.imposed ?? []).flatMap((ref) => {
        const item = itemAt(result?.items, ref);
        return item ? findingLines(describeItem(item)) : [];
      }),
      (l) => l,
    ),
  );
  let root = $state<HTMLElement>();
  const inSheet = (attribute: string, value: string): HTMLElement | null | undefined =>
    root?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(value)}"]`);
  /** Brings a row into view, and marks it for a moment. The tab that holds the row opens first.
   *  With `hasFocus`, the row's field takes the keyboard focus. */
  async function showRow(row: HTMLElement | null | undefined, hasFocus = false): Promise<void> {
    if (!row) return;
    // The line under the title and the names of the limits stand in the Viewer too.
    viewer?.showSheet(id);
    const pane = row.closest<HTMLElement>('[data-pane]')?.dataset.pane as Tab | undefined;
    if (pane) tab = pane;
    await tick();
    const fold = row.closest('details');
    if (fold && !fold.open) fold.open = true;
    // An instant jump: the busy line is the only thing on screen that moves.
    row.scrollIntoView({ block: 'center' });
    row.classList.remove('sflash');
    void row.offsetWidth;
    row.classList.add('sflash');
    if (hasFocus) row.querySelector('input')?.focus({ preventScroll: true });
  }
  /** The row of a sheet file for what an item text names. What is inside a block has the row of the
   *  block. */
  const rowOfItem = ({ kind, path, name }: ItemRef): string | undefined =>
    kind === 'requirement'
      ? values.rowOf([...path, name].join(PATH_SEP))
      : rows.rowOf(path[0] ?? name);
  /** Opens the row or the card that a name in a text is about, where the panel has one. */
  const openItem = (ref: ItemRef): (() => void) | undefined => {
    const row = rowOfItem(ref);
    return row === undefined ? undefined : () => void goToField(row);
  };
  /** What the names in a line of an item text are here, and where they lead. */
  const links: ItemLinks = { labelOf, openItem, openCheck: (id) => openCheck(id) };
  /** Brings a field of a sheet file into view and puts the cursor in it. A mistake without a field
   *  leads to its row. */
  async function goToField(id: string): Promise<void> {
    // A field that was opened just now is not on the page yet.
    await tick();
    const field = inSheet('data-field', id);
    const row = field?.closest<HTMLElement>('[data-row]') ?? inSheet('data-row', id);
    // On the canvas, only the row that was opened last is on the screen.
    if (row?.closest('[data-parts]')) {
      host.canvas.row = row.dataset.row;
      // The rows are not on the screen beside the voltages.
      if (host.canvas.view === 'voltages') host.canvas.view = 'rows';
    }
    await showRow(row);
    // Without a field, the cursor goes to the name in the row. It never stays in the Viewer, which is
    // hidden now.
    const at = field ?? row?.querySelector<HTMLElement>('[data-curves], [data-opens]');
    at?.focus({ preventScroll: true });
  }
  /** The same as a click in the field, which also opens the list of an empty one. A transistor without a
   *  table or a node has no field for it, so its form opens. */
  async function clickField(id: string): Promise<void> {
    await goToField(id);
    const form = id.startsWith('transistors.') ? inSheet('data-opens', id) : undefined;
    if (form?.ariaExpanded === 'false') form.click();
    else inSheet('data-field', id)?.click();
  }

  const simplifiedSection = () => root?.querySelector<HTMLElement>('[data-simplified-circuit]');
  /** Ignores them in the whole sheet, as the link of that section does. */
  function ignoreDrainEffects(): void {
    host.make(ignoredIn(pair, placesToCover(file)[0]));
    showRow(simplifiedSection());
  }

  /** Goes to the field of an end of the range of a choice. For a typed choice, the row that has it opens
   *  first. */
  function rangeEndOf(name: string, end: 'min' | 'max'): (() => void) | undefined {
    const typed = rows.typedRanges.find(({ param }) => param === name);
    const view = typed?.[end] ?? rows.fieldFor(name)?.range?.[end];
    if (!view) return undefined;
    return () =>
      void (async () => {
        if (typed) {
          await goToField(typed.row);
          const form = inSheet('data-opens', typed.row);
          if (form?.ariaExpanded === 'false') form.click();
        }
        await goToField(view.id);
      })();
  }
  const hardware = $derived(
    baseKey ? `the hardware sized at ${condText(baseKey)}` : 'the same hardware',
  );
  /** The DC wiring check's verdict on the run shown, in a few words and the badge's class — none
   *  for a sheet that says it is not a circuit or names no wiring (see NodesReport.state). */
  const wiring = $derived.by((): { text: string; cls: string } | null => {
    const n = result?.nodes;
    if (!n || n.state === 'not-applicable') return null;
    if (n.state === 'not-evaluated') return { text: 'wiring not checked', cls: 'skip' };
    if (n.state === 'checked-clean') return { text: 'wiring clean', cls: 'ok' };
    return {
      text: `${n.findings} wiring ${n.findings === 1 ? 'finding' : 'findings'}`,
      cls: 'warn',
    };
  });

  // ── The Sensitivity tab: how the design moves with each choice, and how far each choice can go.
  /** The check that the line under the title names first, and where it is read: what the design misses,
   *  or its tightest requirement. */
  const firstCheck = $derived.by((): FirstCheck | undefined => {
    const [miss] = missed;
    const first = (id: string, { rangeEnd }: ErrorPoint): FirstCheck => ({
      id,
      rangeEnd,
      key: rangeEnd === undefined ? id : `${rangeEnd}${RANGE_END_SEP}${id}`,
    });
    if (miss?.fails) return first(keyOf(miss.ref), miss.at);
    return verdict.tightest && first(verdict.tightest.id, verdict.tightest);
  });
  const choices = choiceHost({
    calculation,
    check: () => firstCheck?.key,
    open: () => tab === 'sensitivity',
    needsRows: () =>
      tab === 'design' && host.canvas.view === 'voltages' && host.canvas.transistor !== undefined,
    needsSearched: () => tab === 'sweep' || viewer?.isShown(id) === true,
  });
  /** Opens the row or the card of a check in the Design tab, where it has one. */
  const openCheck = (id: string): (() => void) | undefined => {
    const row = values.rowOf(id);
    return row === undefined ? undefined : () => void goToField(row);
  };
  const openLimit = ({ id }: Limit) => (id === undefined ? undefined : openCheck(id));
  /** A limit of a choice: the name of what sets it, and on pointing what that compares and where it
   *  fails first. A sheet with a circuit shows the number of a target and not its name. `next` is the
   *  length beyond the limit, where the choice is a length. */
  const limitWords = (l: Limit, next?: number): LimitWords => {
    const check = l.id === undefined ? undefined : mapWords.checks.get(l.id);
    const relation = check?.region
      ? `V_DS ${OP_SYM[check.op]} V_DSAT`
      : check?.minWidth
        ? `W ≥ ${SMALLEST_WIDTH_WORDS}`
        : (comparedText(l, mapWords) ?? check?.text.replace(/[<>=]=/, (op) => OP_SYM[op]))?.replace(
            /\s*\*\s*/g,
            '·',
          );
    return {
      name: lineText(limitName(l, findWords)),
      title: [
        ...(relation ? [relation] : []),
        ...(next === undefined
          ? []
          : [`${l.id === undefined ? '' : 'fails '}at ${lengthText(next)}`]),
        lineText(limitPlace(l, findWords)),
      ].join(' · '),
      open: openLimit(l),
      reason: l.reason?.map(lineText),
    };
  };

  // ── Sweep: vary one slider parameter across its range and chart every check's
  // relative margin. Only finitely-bounded params can be swept (the sweep walks [min,max]).
  const sweepEnds = $derived(sheetFile.sweepEnds(pair.design));
  /** The ends of a sweep of a value: its range, or those that its file keeps for a sweep. A choice without
   *  them has the range in which the Sensitivity tab looks for its feasible values. */
  const endsOf = (p: SheetVar): SweepEnds | undefined => {
    if (isSweepable(p)) return { min: p.min, max: p.max };
    const searched = choices.searched?.get(p.name);
    const ends =
      sweepEnds.get(addressOf(p.name)) ?? (searched && { min: searched.lo, max: searched.hi });
    return ends && isSweepable({ ...p, ...ends }) ? ends : undefined;
  };
  const sweepable = $derived(rrCut.params.filter((p) => endsOf(p)));
  // The active sweep param, ignoring a stale selection that no longer names a sweepable var.
  const active = $derived(sweepable.find((p) => addressOf(p.name) === sweep)?.name ?? '');
  const sweptEnds = $derived.by(() => {
    const p = sweepable.find((x) => x.name === active);
    return p && endsOf(p);
  });

  // ── The map of two choices: a second (×) param maps where every requirement passes when the two move
  // together. It checks exactly what the verdict checks, and it is calculated when the designer asks.
  const sweepable2 = $derived(sweepable.filter((p) => p.name !== active));
  const active2 = $derived(
    (active && sweepable2.find((p) => addressOf(p.name) === sweep2)?.name) || '',
  );
  const twoD = $derived(active2 !== ''); // active2 is only ever set while `active` is
  const sweeps = sweepHost({
    calculation,
    choices: () => ({ sweepable, active, ends: sweptEnds, sweepable2, active2 }),
    base: () => agg.base,
  });
  const map = mapHost({
    calculation,
    axes: () => (twoD ? [active, active2] : undefined),
    sheet: () => cfg,
    write: typeValues,
  });
  /** What the words of a limit name their items from, with the checks of the design. */
  const mapWords = $derived({
    ...findWords,
    checks: result ? treeCheckResults(result) : new Map<string, CheckResult>(),
  });
  /** The first critical requirement that is missed, as the map names it. */
  const missedLabel = $derived.by(() => {
    const miss = missed.find((m) => m.critical);
    return miss && checkLabelOf(shownSheet, keyOf(miss.ref));
  });

  // Which long texts are open: each item keeps its own state, keyed by what it belongs to. A
  // newly picked sheet starts with every one closed.
  const opened = new SvelteSet<string>();
  function toggleOpen(key: string): void {
    if (opened.has(key)) opened.delete(key);
    else opened.add(key);
  }
  /** Types numbers in place of values of the sheet, and gives what puts back the ones before. */
  function typeValues(values: Readonly<Record<string, number>>): () => void {
    return host.setValues(values);
  }
  function setParam(name: string, value: number): void {
    if (!Number.isFinite(value)) return;
    host.setValues({ [name]: value });
  }

  /** The open design with its last calculation, for a panel that shows another one beside it. */
  const presentDesign = $derived({
    counted: host.counted,
    rows: host.rows,
    runs: answeredRun ? runs : [],
    isCalculating: !answeredRun && evaluator.busy('run'),
    bench,
  });
  let asksToClose = $state(false);

  // ── Netlist export: the run on screen written as a netlist, or refused with the engine's reason.
  let spiceOpen = $state(false);
  /** Opens the netlist export. `from` gets the cursor back. */
  function openSpice(from: HTMLElement | undefined): void {
    spiceFrom = from;
    spiceOpen = true;
  }
  /** The export menu the dialog was opened from, which takes focus back when it closes. */
  let spiceFrom: HTMLElement | undefined;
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
  /** What the export dialog shows: the netlist and how it is written, or why none is. Read only
   *  while the dialog is open. The verdict and its reason are the ones the panel shows for the run
   *  on screen (the sized design's, while it is held at another condition); the header carries the
   *  verdict and the condition, and the process the tables declare loads its models. */
  const spice = $derived.by(() => {
    if (!spiceOpen) return undefined;
    const verdict = badgeVerdict === 'not-calculated' ? undefined : badgeVerdict;
    // The run on screen has a design to write where its own point has one, whatever a corner says.
    const own = result?.designPoint;
    // As segments for the dialog's quote, which marks the names in them. A reason that the panel
    // gives at a field is quoted from there.
    const reasonLines = [
      ...reasonOf(untoldAtField(own), result?.items).map(({ line }) => line),
      ...(own ? simplifiedHint(own) : []),
    ];
    const atFields = cfg.params.flatMap((p) => {
      const out = outsideFields.get(p.name);
      return out ? [{ field: paramLabel(p), html: outsideText(out, p) }] : [];
    });
    const refused = (why: string) => ({
      verdict,
      net: undefined,
      options: {},
      refusal: { why, atFields, reasons: reasonLines },
    });
    if (waiting)
      return refused(
        'A length is being found; the netlist is written once the design is calculated.',
      );
    if (outdatedText)
      return refused(`${outdatedText} Find the length again, or type a number in its field.`);
    if (evaluator.busy('run'))
      return refused('The sheet is being evaluated; the netlist is written once it is done.');
    if (!result || isUnanswered) return refused('The sheet was not evaluated at this condition.');
    if (own?.verdict === 'no-operating-point')
      return refused(`The design has ${VERDICT_WORDS[own.verdict]}${holding ? ' here' : ''}.`);
    if (own?.verdict === 'non-compliant' && stopOf(own)) {
      const none = noPointLine(own);
      const why = `The design is ${VERDICT_WORDS[own.verdict]}, and not every value was found.`;
      return refused(none ? `${capital(lineText(none))}.` : why);
    }
    if (!own || own.verdict === 'undetermined')
      return refused(`The design is ${VERDICT_WORDS.undetermined}.`);
    if (own.verdict === 'borderline' && stopOf(own))
      return refused('No design was found, although the table error allows one.');
    if (result.withheld && Object.keys(result.withheld).length)
      return refused('Part of the design is withheld, so no design was found.');
    // The netlist names each block's device as the run bound it (bindDeclaredPolarity).
    const net: SizedNetlist = sizedNetlist(boundBy(rrCut).doc, result);
    if (!net.circuit) return refused(net.noCircuit ?? 'This sheet is not a circuit.');
    const unsized = net.devices.filter((d) => !d.sized).map((d) => d.path || 'the sheet’s device');
    if (unsized.length) return refused(`Not every device is sized: ${unsized.join(', ')}.`);
    const clashes = spiceNameClashes(net);
    if (clashes.length)
      return refused(
        `SPICE reads node names without case, so ${clashes.map((g) => `nodes ${g.join(' and ')}`).join(', and ')} would be one node. Rename one of each in the sheet.`,
      );
    const corner = refKey?.corner;
    const temp = refKey?.temp;
    const options = {
      model: spiceModel,
      table: spiceTable,
      pdk: (d: NetlistDevice) => spiceTableOf(d)?.pdk,
      ...(refKey ? { condition: condLabel(refKey) } : {}),
      ...(typeof corner === 'string' ? { corner } : {}),
      ...(typeof temp === 'number' ? { temp } : {}),
      ...(verdict ? { verdict: `${wordOf(verdict)}${verdictPlace}` } : {}),
    };
    return {
      verdict,
      net,
      options,
      refusal: undefined,
    };
  });

  // ── The comparison with a netlist: the circuit of the run on screen, whatever its verdict, because
  // a sheet names its circuit before it has its sizes.
  const netlist = new NetlistCompare(
    () => {
      if (!result || !wiring) return undefined;
      const { doc } = boundBy(rrCut);
      const table = (d: NetlistDevice): string | undefined =>
        spiceTableOf(d)?.stated.transistor?.model ?? spiceTable(d);
      return { title: cfg.title, doc, net: sizedNetlist(doc, result), table };
    },
    // A loaded device of that name says what type it is, and its lengths tell the unit.
    (model) => {
      const named = deviceOfModel(bench.devices, model, bench.primary && devicePdk(bench.primary));
      return named && modelFactsOf(named, model);
    },
  );
  /** The results as text: the values under comment lines carrying what the panel says beside
   *  them — the verdict and the condition it was asked at, what the run rests on that the document
   *  did not state (runCaveats: a noise source other than the table's own and every fallback, a
   *  corner or temperature a table filled in, a bias left at its default, an assumed DC input, a
   *  read beyond a device's table, which is not sized), the numbers read at the characterization width, and
   *  every warning and note. A pasted number then carries its caveats with it. */
  function resultsText(): string {
    const rows = Object.entries(result?.values ?? {})
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
      .map(([k, v]) => {
        const mark = errors.value('', shownPoint, k, v, { what: '', unit: unitOf(k) });
        return `${sheetFile.withDots(k)}\t${formatEng(v)}${mark ? ` ${mark.text.replace(/\u00a0/g, ' ')} table error` : ''}`;
      });
    const head = [
      `# ${cfg.title}`,
      `# ${wordOf(badgeVerdict)}${verdictPlace}${refKey && (several || openPoints.length) ? ` · values at ${condText(refKey)}` : ''}`,
      ...(result ? runCaveats(result).sentences : []).map((c) => `# rests on: ${c}`),
      ...(unscaled.length ? [`# at w0, not scaled: ${unscaled.join(', ')}`] : []),
      // The text has no "why" and no load prompt, so it lists what the banner leaves to them.
      ...[...shownWarnings, ...unitLines, ...restatedWarnings].map((w) => `# warning: ${w}`),
      ...(outdatedText ? [`# warning: ${outdatedText}`] : []),
      // The text has no row beside a note, so the note names its value.
      ...infoNotes.map((w) => `# note: ${isInRow(w) ? `${w.location}: ` : ''}${noteText(w)}`),
      ...(unitsNote ? [`# note: ${unitsNote}`] : []),
      ...(widthsNote ? [`# note: ${widthsNote}`] : []),
      ...boundGroups.map((g) => `# note: ${boundNote(g)}`),
      ...errorNotes.map((n) => `# note: ${n}`),
      ...(errorState.here ? [`# ${ERROR_UNKNOWN}`] : []),
    ];
    return [...head, ...rows].join('\n');
  }

  /** The example of the sheet, while the design has no numbers. */
  const example = $derived(sheetFile.isEmpty(pair.design) ? examplePair(list) : undefined);
  async function useExample(): Promise<void> {
    if (host.make(sheetFile.takeExample(pair, example!)) !== undefined) return;
    // The values that a conversion moved are those of the design with these numbers.
    if (report) onReport({ ...report, moved: undefined });
    await focusUndo();
  }
  /** Gives the keyboard focus to `Undo` after a button whose change removes the button itself. */
  async function focusUndo(): Promise<void> {
    await tick();
    inSheet('data-file-undo', '')?.focus({ preventScroll: true });
  }

  // ── What the engine computed beside the verdict: each device's operating point, the current
  // delivered at each imposed wire, the voltage of each wire, and where each solved value was searched.
  /** The current the source holding each imposed wire delivers, in the run shown (NodesReport
   *  balance `delivered`). Listed per wire, never summed: the netlist does not say which is a
   *  supply. */
  const delivered = $derived(
    (result?.nodes?.balance ?? []).flatMap((b) =>
      b.delivered === undefined ? [] : [{ wire: b.wire, current: b.delivered }],
    ),
  );
  const searchOf = (name: string): SolveRange | undefined =>
    result?.ranges?.find((r) => r.param === name);
  /** One label for a range end's aggregate sweep curve, shared by the legend and the chart
   *  series — consumers read the field, never parse the id's trailing separator. The words are
   *  the reading: the sized design's tightest margin at that range end. */
  const seriesLabel = (r: { id: string; rangeEnd?: string }): string =>
    r.rangeEnd ? `worst margin at ${endName(r.rangeEnd)}` : checkLabelOf(shownSheet, r.id);

  // ── The tabs. The verdict sentence stays above them, so the answer is on the screen in every
  // tab.
  type Tab = 'design' | 'sweep' | 'sensitivity' | 'details';
  const TABS: readonly { id: Tab; label: string }[] = [
    { id: 'design', label: 'Design' },
    { id: 'sweep', label: 'Sweep' },
    { id: 'sensitivity', label: 'Sensitivity' },
    { id: 'details', label: 'Details' },
  ];
  let tab = $state<Tab>('design');
  /** The heights of the sheet's scroll box and of the block that stays at its top, for the
   *  sticky result column. */
  let sheetHeight = $state(0);
  let topHeight = $state(0);
  /** The lines that were not read in the netlist that the sheet is from, and the notes on the others. */
  const unreadLines = $derived(imported?.unread ?? []);
  const netlistNotes = $derived(imported?.notes ?? []);
  const noteCount = $derived(
    rangeNotes.length +
      restatedWarnings.length +
      boundGroups.length +
      errorNotes.length +
      (unitsNote ? 1 : 0) +
      (widthsNote ? 1 : 0) +
      (report ? 1 : 0),
  );
  /** What each tab holds now, after its label: the swept values, whether a map or feasible ranges are
   *  being calculated, and the count of notes. */
  const tabState = $derived.by((): Record<Tab, string> => {
    const notes = noteCount + netlistNotes.length;
    return {
      design: '',
      sweep: map.running
        ? 'running'
        : twoD
          ? `${paramLabelOf(cfg, active)} × ${paramLabelOf(cfg, active2)}`
          : active
            ? paramLabelOf(cfg, active)
            : '',
      sensitivity: choices.finding ? 'running' : '',
      details: [
        ...(unreadLines.length ? [`${unreadLines.length} not read`] : []),
        ...(notes ? [`${notes} ${notes === 1 ? 'note' : 'notes'}`] : []),
      ].join(', '),
    };
  });
  /** Opens the choice of the conditions, which the map follows. */
  async function openCheckAt(e: MouseEvent): Promise<void> {
    const at = (e.currentTarget as HTMLElement)
      .closest('.sheet')
      ?.querySelector<HTMLElement>('[data-corner-conditions] button');
    tab = 'design';
    await tick();
    at?.scrollIntoView({ block: 'center' });
    at?.focus();
  }
  /** The arrow keys, Home and End move between the tabs, as in any tab list. */
  function tabKey(e: KeyboardEvent): void {
    const k = arrowStep(
      e,
      TABS.findIndex((t) => t.id === tab),
      TABS.length,
    );
    if (k === undefined) return;
    tab = TABS[k].id;
    const list = (e.currentTarget as HTMLElement).parentElement;
    void tick().then(() =>
      list?.querySelector<HTMLElement>(`[data-sheet-tab="${TABS[k].id}"]`)?.focus(),
    );
  }
</script>

{#if viewer}
  <InViewer
    {id}
    {viewer}
    title={cfg.title}
    {host}
    {values}
    {result}
    isCurrent={answeredRun !== undefined}
    {choices}
    limitOf={limitWords}
    line={verdictLine}
    tableError={errorsHere}
    tableOf={tableOfTransistor}
    goTo={(to, opensForm) => void (opensForm ? clickField : goToField)(to)}
  />
{/if}

<!-- What can be done about a length that the search finds: one button whose word changes, so that it keeps
     the keyboard focus. -->
{#snippet searchButton()}
  {@const isStopped = search.state === 'stopped'}
  {#if isStopped || search.state === 'finding'}&nbsp;· <button
      type="button"
      class="lact"
      data-find-stop={isStopped ? undefined : ''}
      data-find-again={isStopped ? '' : undefined}
      onclick={() => (isStopped ? search.again() : search.stop())}
      >{isStopped ? 'find again' : 'stop'}</button
    >{/if}
{/snippet}

<!-- What stands under a length that a sheet file leaves to the tool: how far the search is, or what sets
     the length. For one that was found before the file was opened, that is not known. -->
{#snippet searchedNote(name: string)}
  {@const found = name === search.open ? search.found : undefined}
  {@const finding =
    search.state === 'finding'
      ? `${search.tried} tried`
      : search.state === 'stopped'
        ? 'out of date'
        : name === search.open && !found
          ? 'found'
          : undefined}
  {#if finding ?? found}<span
      class="rng sfound"
      class:busy={search.state === 'finding'}
      data-found={name}
      >{#if finding}{finding}{:else if found?.by}<LimitName
          words={limitWords(found.by)}
          side="low"
        /> sets it{:else if found}{lineText(
          setByText(found, findWords),
        )}{/if}{@render searchButton()}</span
    >{/if}
{/snippet}

<!-- A long text shown on one line until it is opened: the sheet's description, a parameter's
     note, a check's note. A button, so each opens and closes from the keyboard as well; each
     remembers its own state. -->
{#snippet clamp(key: string, html: string, cls: string)}
  <button
    type="button"
    class="clamp {cls}"
    class:open={opened.has(key)}
    aria-expanded={opened.has(key)}
    data-clamp={key}
    onclick={() => toggleOpen(key)}><span class="ctext">{@html html}</span></button
  >
{/snippet}

<!-- What a heading says while the errors of the numbers under it are not known: that they are being
     calculated, or that they were not, with why. -->
{#snippet errorLine(of: 'all' | 'here', inSummary = false)}
  {@const { ready, of: total } = errors.progress}
  {#if waiting}
    <!-- The errors are those of the design, which is not calculated yet. -->
  {:else if errorState[of] === 'calculating'}
    <span class="x" data-table-error-state="calculating"
      >· calculating table error{of === 'all' && total > 1
        ? ` · ${ready} of ${total} conditions`
        : ''}</span
    >
  {:else if errorState[of] === 'failed'}
    <span class="x" data-table-error-state="failed"
      >· {ERROR_UNKNOWN}
      {#if !inSummary}<Why
          text={errorState.why ?? ''}
          about="is the table error missing"
        />{/if}</span
    >
  {/if}
{/snippet}

{#snippet verdictLine()}
  <VerdictLine
    {calculation}
    files={host}
    {tables}
    {words}
    {verdict}
    {links}
    onField={clickField}
    onRow={goToField}
    onExample={example && useExample}
    onReach={() =>
      showRow(root?.querySelector<HTMLElement>('[data-find-reach], [data-works-over]'))}
    onSimplified={() => showRow(simplifiedSection())}
    onIgnore={ignoreDrainEffects}
    onSimulate={openSpice}
    onLoad={bench.openLoad}
    onBind={bindBlocks}
  />
{/snippet}

{#snippet errorsHere()}{@render errorLine('here')}{/snippet}

<!-- Beside numbers that the estimate does not cover: without it, a missing mark would read as a
     small error. -->
{#snippet notCovered(what: string)}
  <Why text="The estimate does not cover {what}." about="is there no table error of {what}" />
{/snippet}

<!-- What stands after `Undo` in the bar over the rows of a sheet file. -->
{#snippet keepAndCompare()}
  <KeepAndCompare
    {...presentDesign}
    {errors}
    before={host.before}
    designs={list}
    {onDesigns}
    sheets={open?.sheets ?? []}
    {netlist}
    isCircuit={!!wiring}
  />
{/snippet}

{#snippet cornerControl()}<CornerControl {calculation} {bench} />{/snippet}

<!-- What stands below the equations of a sheet file: each point that is checked, and what the result
     rests on. -->
{#snippet belowEquations()}
  <div class="belowequations" class:old={isUpdating || isUnanswered}>
    <Corners {calculation} files={host} {tables} {words} {verdict} {links} />
    {@render restsOn()}
  </div>
{/snippet}
<!-- What the headings of a sheet file say about the table errors of their numbers. -->
{#snippet tableError(of: 'requirements' | 'equations' | 'transistors' | 'nodes')}
  {#if of === 'nodes'}
    {#if sizedDesign && !openItems}<span class="x"
        >· {ERROR_UNKNOWN}{@render notCovered('node voltages')}</span
      >{/if}
  {:else}
    {@render errorLine(of === 'requirements' ? 'all' : 'here')}
  {/if}
{/snippet}

{#snippet restsOn()}
  <!-- The values the run imposed instead of solving. An imposed value is not a fault. -->
  {#if imposedLines.length}
    <div class="simposed" data-imposed-values>
      <span class="glabel">Imposed</span>
      {#each imposedLines as l, k (k)}<p><ItemLine line={l} {links} /></p>{/each}
    </div>
  {/if}
  <!-- What the result rests on: the condition, the wiring, the noise model, the assumptions
  and the solver settings. -->
  <p class="sstatus" data-status>
    <!-- The solver ran under settings other than its defaults: these numbers are not the ones
      the same sheet gives at the defaults, and the tooltip lists what differs. -->
    {#if solverChanged.length}
      <span class="ssolver" title={solverTitle} data-solver-nondefault
        >solver settings: non-default</span
      >
    {/if}
    {#if wiring}
      <span class="wireb {wiring.cls}" title={CONTROL_HELP.wiringState} data-wiring
        >{wiring.text}</span
      >
      <!-- The list of `Compare` opens the comparison, and its result stands here. -->
      {#if netlist.outcome}
        <button
          class="wireb nlres {netlist.outcome.same ? 'ok' : 'skip'}"
          title={CONTROL_HELP.netlistCompare}
          onclick={(e) => netlist.show(e.currentTarget)}
          data-netlist-compare={netlist.outcome.same ? 'same' : 'open'}
          >{netlist.outcome.same ? '✓ ' : ''}{netlist.outcome.text}</button
        >
      {/if}
    {/if}
    {#if refKey && !multi}
      <span class="scond" data-condition={condLabel(refKey)} title={CONTROL_HELP.cornerSelection}
        >at {condText(refKey)}</span
      >
    {/if}
    <!-- Which noise the noise rows are: the table's own, or the γ = 1.0 estimate, and any figure a
      missing column made fall back to a lesser form (the tooltip spells each one out). -->
    {#if evaluated && noiseText}
      <span class="snoise" title={noiseTitle}>noise: {noiseText}</span>
    {/if}
    <!-- Which numbers are read at the characterization width: the pass-through columns. -->
    {#if evaluated && unscaled.length}
      <span class="snoise" data-passthrough title={CONTROL_HELP.passthrough}
        >at w0, not scaled: {unscaled.join(', ')}</span
      >
    {/if}
  </p>
  {#if delivered.length}
    <div class="sdelivered" title={CONTROL_HELP.deliveredCurrent} data-delivered>
      current delivered at each imposed voltage: {delivered
        .map((x) => `${x.wire}${UNIT_SPACE}${formatQuantity(x.current, 'A')}`)
        .join(' · ')}{#if sizedDesign}{` · ${ERROR_UNKNOWN}`}{@render notCovered(
          'these currents',
        )}{/if}
    </div>
  {/if}
{/snippet}

<div
  class="sheet"
  class:waiting
  bind:this={root}
  bind:clientHeight={sheetHeight}
  style:--stop-h="{topHeight}px"
  style:--sheet-h="{sheetHeight}px"
>
  <!-- The head row, the verdict sentence and the tabs stay at the top of the sheet's scroll box,
       so the answer is in view in every tab and at any scroll. -->
  <div class="stop" bind:offsetHeight={topHeight}>
    <SheetHead
      {calculation}
      files={host}
      {words}
      {verdict}
      designs={list}
      {open}
      presented={presentDesign}
      {onDesigns}
      onGo={goToField}
      onUndo={focusUndo}
      {resultsText}
      onNetlist={openSpice}
      {onRemove}
      bind:asksToClose
    />
    {@render verdictLine()}
    {#if report && conversion}
      <ConversionNote
        text={conversion}
        {file}
        {rows}
        {report}
        onGo={clickField}
        done="Close"
        onDone={() => onReport({ ...report, isClosed: true })}
      />
    {/if}
    <!-- The four tabs. Each label states what its tab holds now, so a closed tab never hides
     that it has something to show. -->
    <div class="stabs" role="tablist" aria-label="Sheet">
      {#each TABS as t (t.id)}
        <button
          type="button"
          role="tab"
          id="{panelUid}-tab-{t.id}"
          aria-controls="{panelUid}-pane-{t.id}"
          aria-selected={tab === t.id}
          tabindex={tab === t.id ? 0 : -1}
          data-sheet-tab={t.id}
          onclick={() => (tab = t.id)}
          onkeydown={tabKey}
          >{t.label}{#if tabState[t.id]}<span class="k">{` · ${tabState[t.id]}`}</span>{/if}</button
        >
      {/each}
    </div>
  </div>
  <!-- A condition refused before the engine ran has no items to read: its refusal is said in the
       words the run gives for it. A run that started and did not complete shows what it
       calculated before it stopped, said as such. -->
  {#if refRun && refRun.state === 'not-evaluated' && !refRun.result && closedIn(refRun, bench.isClosed).length < refRun.issues.length}
    <div class="snotev" data-not-evaluated={condLabel(refRun.key)}>
      {#each pointLines(refRun, refRun.points[0]) as l, k (k)}
        <p class="sissue"><ItemLine line={l} {links} /></p>
      {/each}
    </div>
  {/if}
  <!-- A calculation that stopped is an action that failed, not a problem of the sheet: it has a
       banner of its own, before the sheet's warnings. -->
  {#if stoppedLines.length}
    <div class="banner err sstopped" role="alert" data-stopped>
      <span class="g fail" aria-hidden="true">✗</span>
      <div class="swarnlist">
        {#each stoppedLines as l (l)}<p>{l}</p>{/each}
      </div>
    </div>
  {/if}
  <!-- What went wrong around the sheet: unresolved references, a block bound to a device of the
       other polarity, a wiring finding. Each line says what the verdict is read against. -->
  {#if shownWarnings.length || listedUnitLines.length}
    <div class="banner warn swarns" data-warnings>
      <span class="g near" aria-hidden="true">!</span>
      <div class="swarnlist">
        {#each shownWarnings as w}<p class="pwarn" title={w}>{w}</p>{/each}
        {#each listedUnitLines as w}<p class="pwarn" title={w} data-units>
            {@html markNames(w, unitNames, [])}
          </p>{/each}
      </div>
    </div>
  {/if}
  <!-- Nothing to evaluate. Each of these states says which choice is missing and offers the
       control that makes it — never a quiet substitution of some other condition. -->
  {#if blocked === 'undesignated' && primary}
    <div class="snotev" data-blocked="nominal">
      <p>
        <b>{primary.device}</b> is loaded at {conditions.length}
        {conditions.length === 1 ? 'condition' : 'conditions'} and none of them is designated nominal{#if primary.nominalSource === 'unresolved'}
          — the designated table is no longer loaded{/if}. This panel evaluates at the nominal
        condition, so it needs one named.
      </p>
      <div class="snomctl">
        {#each conditions as key (conditionKeyId(key))}
          <button onclick={() => bench.designate(primary.deviceUid, key)}
            >designate {condText(key)}</button
          >
        {/each}
      </div>
    </div>
  {:else if blocked === 'no-device'}
    <div class="snotev" data-blocked="device">
      <p>no device is loaded for this panel.</p>
    </div>
  {/if}
  {#if cornersChange}
    <!-- A stored bench from before the bench held one corner selection, whose run for this panel
           changed when its panels' choices became the one selection: said, never silent. -->
    <p class="smigrated" data-corner-migrated>
      This bench was stored when each sheet panel chose its own conditions; its panels now share one
      selection. Before, this panel ran <span data-corner-before>{cornersChange.before}</span>; now
      it runs <span data-corner-now>{cornersChange.now}</span>.
      <button data-corner-migrated-dismiss onclick={onDismissCornersBefore}>dismiss</button>
    </p>
  {/if}

  <!-- Design: the inputs in one column and the result in the other, side by side from a sheet
     width of 64 rem. Narrower, one control shows one column at a time. -->
  <div
    class="spane"
    role="tabpanel"
    id="{panelUid}-pane-design"
    aria-labelledby="{panelUid}-tab-design"
    hidden={tab !== 'design'}
    data-pane="design"
  >
    <FileDesign
      {host}
      {rows}
      stated={imported?.stated}
      devices={bench.options}
      deviceOf={bench.deviceOf}
      onGo={goToField}
      onCurves={viewer && ((name) => viewer.open(id, name))}
      {values}
      simplified={simplifiedCircuit}
      effects={{
        rows: choices.rows,
        outdated: choices.outdated,
        notReady:
          choices.ready || waiting || evaluator.busy('run')
            ? undefined
            : undecided
              ? CONTROL_HELP.analysisUndetermined
              : NOT_YET,
      }}
      {tableError}
      reach={{
        ranges: outsideRanges,
        limitOf: limitWords,
        notReady: undecided ? CONTROL_HELP.analysisUndetermined : NOT_YET,
      }}
      before={cornerControl}
      after={openItems ? undefined : belowEquations}
      tools={keepAndCompare}
      searched={searchedNote}
      {hintHtmlOf}
      isWaiting={waiting}
    />
  </div>

  <!-- Sweep: the margin chart across one value, or the map across two. -->
  <div
    class="spane"
    role="tabpanel"
    id="{panelUid}-pane-sweep"
    aria-labelledby="{panelUid}-tab-sweep"
    hidden={tab !== 'sweep'}
    data-pane="sweep"
  >
    <Sweep
      {calculation}
      doc={cfg}
      host={sweeps}
      {onSweep}
      {onSweep2}
      shown={tab === 'sweep'}
      noChoices={openItems || undecided ? CONTROL_HELP.analysisUndetermined : NOT_YET}
      words={{ hardware, checkText: checkIdText, seriesLabel, sizedWords, inLine }}
      {pointLines}
      {links}
      {styleVersion}
    >
      {#snippet mapControls()}
        <MapControls
          host={map}
          results={namedResults(cfg).map((r) => r.name)}
          at={multi
            ? `${keys.length} conditions`
            : single
              ? lineText(conditionWords(primary, single))
              : ''}
          onAt={openCheckAt}
        />
      {/snippet}
      {#snippet choiceMap()}
        <ChoiceMap
          {calculation}
          host={map}
          words={mapWords}
          params={[
            cfg.params.find((p) => p.name === active),
            cfg.params.find((p) => p.name === active2),
          ]}
          misses={missedLabel}
          onOpen={openLimit}
          {styleVersion}
        />
      {/snippet}
    </Sweep>
  </div>

  <!-- Sensitivity: the choices with their feasible ranges, then the results by choice and by device
     property. -->
  <div
    class="spane"
    role="tabpanel"
    id="{panelUid}-pane-sensitivity"
    aria-labelledby="{panelUid}-tab-sensitivity"
    hidden={tab !== 'sensitivity'}
    data-pane="sensitivity"
  >
    <Sensitivity
      {calculation}
      doc={cfg}
      host={choices}
      {firstCheck}
      words={findWords}
      limitOf={limitWords}
      endOf={rangeEndOf}
      whyText={(why) => namingRangeEnds(why, endNames)}
      checkText={checkIdText}
      onSet={setParam}
      noteOf={(name) => rows.lengthNotes.get(rows.fieldFor(name)?.id ?? '')}
      onMake={(change) => host.make(change)}
    />
  </div>

  <!-- Details: the values, the node voltages, the operating points, the notes and the
     description. -->
  <div
    class="spane"
    role="tabpanel"
    id="{panelUid}-pane-details"
    aria-labelledby="{panelUid}-tab-details"
    hidden={tab !== 'details'}
    data-pane="details"
  >
    <Details {calculation} doc={cfg} {unitOf} {itemKey} {errorLine} {clamp} />
    {#if imported && unreadLines.length}
      <div data-netlist-unread>
        <div class="gh">
          <span class="glabel">Not read</span><span class="x"
            >· {unreadLines.length}
            {unreadLines.length === 1 ? 'line' : 'lines'} of {imported.netlist}</span
          >
        </div>
        <Remarks remarks={unreadLines} />
      </div>
    {/if}
    {#if imported && netlistNotes.length}
      <div data-netlist-notes>
        <div class="gh">
          <span class="glabel">{imported.netlist}</span><span class="x"
            >· {netlistNotes.length} {netlistNotes.length === 1 ? 'note' : 'notes'}</span
          >
        </div>
        <Remarks remarks={netlistNotes} />
      </div>
    {/if}
    <!-- Informational, and kept out of the warning list above: nothing went wrong — a range end
         reads a current the circuit as drawn moves there, or a device with no declared polarity is
         read as n-channel — and the verdict stands. -->
    <!-- The engine's own notes, one click away: the range-end notes, and the warnings that
           restate a finding the verdict and the rows already tell. -->
    {#if noteCount}
      <details class="swhy snotes-more" data-range-notes>
        <summary>notes · {noteCount}</summary>
        {#if report}
          <ConversionNote
            text="This sheet is converted from an earlier format."
            {file}
            {rows}
            {report}
            onGo={clickField}
            done="Remove"
            onDone={() => onReport(undefined)}
          />
        {/if}
        {#each restatedWarnings as w, k (k)}<p class="pwarn">{w}</p>{/each}
        {#each rangeNotes as n, k (k)}<p class="pinfo">{n}</p>{/each}
        {#if unitsNote}<p class="pinfo" data-units-note>
            {@html markNames(unitsNote, unitNames, [])}
          </p>{/if}
        {#if widthsNote}<p class="pinfo" data-widths-note>{widthsNote}</p>{/if}
        {#each errorNotes as n, k (k)}<p class="pinfo" data-table-error-note>
            {@html typeset(n)}
          </p>{/each}
        {#each boundGroups as g (g.name)}<p class="pinfo" data-bound-note>
            {capital(boundNote(g))}.
          </p>{/each}
      </details>
    {/if}
    {#if file.description}
      {@render clamp('desc', mathText(file.description), 'sdesc')}
    {/if}
  </div>
</div>
{#if spice}
  <SpiceExport
    title={cfg.title}
    verdict={spice.verdict}
    net={spice.net}
    options={spice.options}
    tableOf={spiceTableOf}
    refusal={spice.refusal}
    onclose={() => {
      spiceOpen = false;
      spiceFrom?.focus();
    }}
  />
{/if}

<style>
  /* The sheet panel in the shared system: 13 px rows on a 21 px rhythm, values in monospace,
     group heads in sentence case, status colours only beside a glyph and a word. Sizes are
     multiplied by the panel text scale. */
  .sheet {
    --row: calc(0.8125rem * var(--text-scale));
    --head: calc(0.75rem * var(--text-scale));
    --note: calc(0.71875rem * var(--text-scale));
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    margin-top: var(--s-1);
    font-size: var(--row);
    line-height: 1.615;
    container-type: inline-size;
  }
  .sheet > * {
    flex-shrink: 0;
  }
  /* What the result rests on, under the checks: one wrapped line of muted facts. */
  .belowequations {
    display: grid;
    gap: var(--s-2);
    min-width: 0;
  }
  .sstatus {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-0) var(--s-2);
    margin: 0;
  }
  .sstatus:empty {
    display: none;
  }

  /* ---------- The tabs, under the verdict sentence */
  .stabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--s-1);
    border-bottom: 1px solid var(--rule);
  }
  .stabs button {
    font: inherit;
    font-size: var(--row);
    background: none;
    border: 0;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    padding: var(--s-1) var(--s-2);
    color: var(--muted);
    cursor: pointer;
  }
  .stabs button[aria-selected='true'] {
    color: var(--ink);
    font-weight: 600;
    border-bottom-color: var(--ink);
  }
  .stabs .k {
    font-weight: 400;
    color: var(--faint);
  }
  .spane {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    min-width: 0;
  }
  .spane[hidden] {
    display: none;
  }

  /* The block at the top of the sheet: the head row, the verdict sentence and the tabs. */
  .stop {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    background: var(--bg);
  }
  .wireb {
    display: inline-flex;
    align-items: center;
    height: var(--h-chip);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid var(--rule);
    font: var(--t-head);
    font-size: var(--head);
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
  }
  .wireb.ok {
    color: var(--ok);
  }
  /* A wiring finding never decides a verdict, so it is never the failure red. */
  .wireb.warn {
    color: var(--near);
  }
  /* A point that was not run, or that could not be answered: neither status colour. */
  .wireb.skip {
    color: var(--faint);
    border-style: dashed;
  }
  /* The result of a comparison with a netlist opens it again, and a long file name wraps. */
  .nlres {
    height: auto;
    min-height: var(--h-chip);
    background: none;
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  /* Work in progress behind the numbers on screen: quiet, and pulsing so it reads as live. */
  .ssolver {
    font-size: var(--head);
    padding: 0 var(--s-1);
    border-radius: var(--r-button);
    border: 1px solid currentColor;
    color: var(--muted);
  }
  .scond {
    font-family: var(--mono);
    font-size: var(--head);
    color: var(--muted);
  }
  .snoise {
    font-size: var(--head);
    color: var(--muted);
  }
  .simposed {
    margin-top: var(--s-1);
    color: var(--muted);
  }
  .simposed p {
    margin: 0;
  }
  .simposed :global(code) {
    font-family: var(--mono);
    font-size: 0.95em;
  }
  /* The row found holds the tint for a moment and then drops it in one step, with no fade, because
     only the busy line moves. The accent tint, not --tint: a flashed row can hold status green,
     which does not hold 4.5:1 on --tint. */
  :global(.sflash) {
    animation: sflash 1.2s step-end;
  }
  @keyframes sflash {
    from {
      background: var(--accent-tint);
    }
    to {
      background: transparent;
    }
  }
  .swarns {
    font-size: var(--row);
  }
  .swarnlist {
    min-width: 0;
  }
  /* What a stored bench ran before its panels shared one selection, and what it runs now. */
  .smigrated {
    margin: 0;
    border: 1px solid var(--field-edge);
    border-radius: var(--r-panel);
    padding: var(--s-1) var(--s-2);
  }
  .smigrated span {
    font-family: var(--mono);
  }
  .snomctl {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1);
  }

  /* ---------- A long text on one line until opened */
  .clamp {
    display: block;
    width: 100%;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--muted);
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .clamp.open {
    white-space: normal;
  }
  .clamp:hover .ctext {
    text-decoration: underline dotted var(--faint);
  }
  .sdesc {
    max-width: 100ch;
  }
  .snote {
    font-size: var(--note);
    line-height: 1.3;
    color: var(--faint);
  }

  /* ---------- What stands under a length that the search finds */
  .sfound {
    display: block;
    white-space: normal;
  }
  .sfound.busy {
    font-style: italic;
  }
  .waiting .sstatus {
    color: var(--muted);
  }
  .sdelivered {
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
  }
  /* ---------- Errors, warnings and notes */
  .pwarn,
  .pinfo {
    margin: 0;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .pinfo {
    color: var(--muted);
  }
</style>
