<script lang="ts">
  // A leaf design-sheet panel: pick a vetted example, tune the design variables, and
  // watch the author equations and pass/fail checks recompute with signed margins.
  // It holds no numerics — the core does all evaluation and never throws, in this panel's
  // evaluation worker (sheetEvaluator.svelte.ts), off the page's thread.
  import {
    cloneDoc,
    aggregateConditionRuns,
    sameCondition,
    conditionKeyId,
    conditionLabelIn,
    conditionPartText,
    CONDITION_SEP,
    conditionTextIn,
    sweepable as isSweepable,
    torn,
    constrained as isConstrained,
    engineSolved,
    hasDesign,
    choiceKnobs,
    limitName,
    limitPlace,
    type Limit,
    findableLengths,
    finds,
    lengthText,
    claimLines,
    hintLine,
    noLengthClause,
    nodeVoltageName,
    ordinal,
    setByText,
    simulateClause,
    simulateHint,
    sourceOfMiss,
    stopOf,
    withFindPlace,
    withFindResult,
    withFound,
    withParams,
    withPreferred,
    PREFERRED,
    type FindWords,
    gateArea,
    conditionWords,
    treeCheckResults,
    rangeEndNames,
    rangePoints,
    axisOrder,
    axisEligible,
    selectionRun,
    selectedRange,
    namingRangeEnds,
    pointCheck,
    pointReason,
    conditionVerdict,
    withTableErrors,
    blockOver,
    worstPointByCheck,
    headroomOfRuns,
    missedChecks,
    namedResults,
    namesOnTable,
    RANGE_END_SEP,
    DEFAULT_SETTINGS,
    resolveSheetRefs,
    flattenSheetDoc,
    sheetFormat,
    unreadFormat,
    formatEng,
    formatSI,
    isPureNumberUnit,
    plainNumber,
    formatQuantity,
    inputVoltage,
    UNIT_SPACE,
    displayConversion,
    operatingPointOf,
    BASE_QUANTITIES,
    DERIVED_QUANTITIES,
    fallbackSentences,
    noiseSourcesIn,
    runCaveats,
    devicesIn,
    deviceName,
    joinProvide,
    BIAS_AXES,
    SWEEP_POINTS,
    type LinedSheet,
    type SheetDoc,
    type SheetGivens,
    type SheetVar,
    type SelectorSource,
    selectorText,
    type SheetCheck,
    type SweepWindow,
    type BlockOver,
    type SheetBlockReport,
    type SolveRange,
    type RangeEndReport,
    type QAWarning,
    type SizingReport,
    type CheckMargin,
    type CheckResult,
    type SheetResult,
    type ConditionKey,
    type CornerSelection,
    type SheetAxis,
    type ConditionIssue,
    type ConditionRun,
    type ConditionSweep,
    type MissedCheck,
    type CompliancePoint,
    type Cause,
    type Item,
    type ItemRef,
    type Line,
    type NamedMargin,
    noPointLine,
    type Segment,
    type Verdict,
    VERDICT_WORDS,
    verdictText,
    unloadedDevice,
    PATH_SEP,
    unresolvedDevice,
    type AnyTable,
    type CharacterizedDevice,
    bindDeclaredPolarity,
    pdkOf,
    defaultRegionText,
    isDefaultRegion,
    describe as describeItem,
    failsBrief,
    MIN_WIDTH_CHECK_ID,
    REGION_CHECK_ID,
    millivoltText,
    failedItem,
    findingLines,
    tellsFinding,
    unitsNotCheckedText,
    widthsNotCheckedText,
    widthsOf,
    DEVICE_NAMES,
    holdWaitsOn,
    simplifiedHint,
    parentSaysWhy,
    checkLabelOf,
    checkMarginText,
    checkUnitOf,
    checkDisplayUnit,
    paramLabelOf,
    checkSideText,
    formatDisplay,
    paramLabel,
    shownUnit,
    spellUnit,
    hasNumber,
    lineText,
    otherValueLines,
    sizedNetlist,
    spiceNameClashes,
    type NetlistDevice,
    type SizedNetlist,
    incompleteText,
    SIMPLIFICATION_NAMES,
    firstSimplification,
    type SimplificationName,
    type SheetSimplification,
    lengthsBetween,
    typedOutside,
    sheetFile,
  } from '@gmid/mostab-core';
  import { APPROX, markedNoiseLabel } from './approx';
  import { arrowStep } from './tabkeys';
  import { tick, untrack, type ComponentProps } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import {
    bindingModelName,
    describeBinding,
    deviceLabel,
    deviceOfModel,
    listedBinding,
    devicePdk,
    modelFactsOf,
    shownAt,
    type Bench,
  } from './families';
  import type { Imported } from './netlistimport.svelte';
  import Remarks from './Remarks.svelte';
  import {
    EMPTY_FILE,
    verdictLoss,
    type CornersBefore,
    type KeptDesign,
    type Panel as DashPanel,
  } from './dashboard';
  import {
    SERIES,
    LINE,
    checkLineStyles,
    type ChartData,
    type ChartSpan,
    type LineStyle,
  } from './chart';
  import { chartHost } from './chartHost.svelte';
  import {
    axisUnit,
    escapeHtml,
    declaredWords,
    markNames,
    qLabel,
    mathText,
    mathPlain,
    simplificationLabel,
    simplificationPhrase,
    valueWithUnit,
    resultText,
    takesNoPrefix,
  } from './labels';
  import SimplifiedReport from './SimplifiedReport.svelte';
  import { CONTROL_HELP, SOLVER_HELP, VERDICT_TITLE, NOT_YET, PARTIAL_VALUES } from './help';
  import {
    checkMark,
    lookOf,
    NEAR_MISS,
    shownAs,
    wordOf,
    type AnyVerdict,
    type CheckMark,
    type ShownVerdict,
  } from './verdict';
  import ChoiceTable from './ChoiceTable.svelte';
  import { choiceHost } from './choiceHost.svelte';
  import DecisionsView from './DecisionsView.svelte';
  import ChoiceMap from './ChoiceMap.svelte';
  import MapControls from './MapControls.svelte';
  import ResultOptions from './ResultOptions.svelte';
  import { mapHost } from './mapHost.svelte';
  import { comparedText } from './mapwords';
  import LimitName, { type LimitWords } from './LimitName.svelte';
  import ValueField from './ValueField.svelte';
  import SpiceExport from './SpiceExport.svelte';
  import { exportTable, type ExportTable } from './netlistrows';
  import NetlistDialog from './NetlistDialog.svelte';
  import { NetlistCompare } from './netlistcompare.svelte';
  import PropertiesView from './PropertiesView.svelte';
  import { changedSolverSettings, settingText, solverSettings } from './solver.svelte';
  import {
    gapSentences,
    hatchedSentences,
    keptSentence,
    whyLines,
    windowSentences,
    type KeptLength,
    type Sentence,
  } from './sweepwords';
  import { commitEng, fieldMark, fieldText, valueText } from './eng';
  import { sheetMenu, sheetRefIndex, withheldSheet } from './sheetlib.svelte';
  import { copyText, download } from './export';
  import { SheetEvaluator, type Answered, type JobOf } from './sheetEvaluator.svelte';
  import { rangeQueue } from './rangeQueue.svelte';
  import type { JobKind, JobResults } from './sheetjobs';
  import {
    errorHost,
    type CheckMarks,
    type ErrorMark as Mark,
    type ErrorPoint,
    type Marked,
  } from './errorHost.svelte';
  import { gapText, typeset } from './errortext';
  import Equation from './Equation.svelte';
  import FileDesign from './FileDesign.svelte';
  import { fileHost } from './fileHost.svelte';
  import { isTypedStill, openEntries, type Known } from './filerows';
  import { checkAt as checkAtPoint, fileValues, NO_VALUES } from './filevalues';
  import OpenItems from './OpenItems.svelte';
  import OperatingPoints from './OperatingPoints.svelte';
  import { pointsShown } from './operatingpoints';
  import ErrorMark from './ErrorMark.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import Why from './Why.svelte';
  import { disabledWhy } from './disabled';
  import InputRangeBar from './InputRangeBar.svelte';
  import { inputRangeHost } from './inputRangeHost.svelte';
  import InViewer from './InViewer.svelte';
  import type { SheetViewer } from './sheetviewer.svelte';
  import type { OpenSheet } from './Compare.svelte';
  import KeepAndCompare from './KeepAndCompare.svelte';
  import LengthBar from './LengthBar.svelte';
  import LengthWhy from './LengthWhy.svelte';
  import { lengthSearch } from './lengthSearch.svelte';
  import { partAt, partsIn, reportAt, withDevice, withPart, type PartPath } from './parts';
  import { outsideText } from './correct';

  let {
    cfg: stored,
    file,
    imported,
    sweep = '',
    sweep2 = '',
    restoreLost = undefined,
    unrestored = false,
    restoreStored = undefined,
    cornersBefore = undefined,
    bench,
    styleVersion = 0,
    onChange,
    onFile,
    kept = [],
    onKept,
    onSweep,
    open,
    onSweep2,
    onDismissCornersBefore = () => {},
    onRemove,
    id = '',
    viewer,
  }: {
    cfg: SheetDoc;
    /** A sheet file. The panel then shows it, and `cfg` has nothing. */
    file?: sheetFile.FileSheet;
    /** What came with a sheet from a netlist. */
    imported?: Imported;
    sweep?: string;
    /** The second (×) sweep param: with `sweep` set too, the panel draws a 2-D feasibility map. */
    sweep2?: string;
    /** What restoring this panel's stored document lost (the loader's `lost` paths), when the
     *  restore lost anything. The stored copy is kept until the sheet is edited. */
    restoreLost?: readonly string[];
    /** The stored document could not be restored at all: `cfg` is a placeholder, and the panel
     *  opens refused with the reason in `restoreLost`. */
    unrestored?: boolean;
    /** The document exactly as it was stored, while a restore loss is recorded: what the panel
     *  exports in place of the restored copy, so an export never writes the loss either. */
    restoreStored?: unknown;
    /** What this panel ran on a bench stored before the bench held one corner selection, until
     *  the user dismisses the note that compares it with what the panel runs now. */
    cornersBefore?: CornersBefore;
    bench: Bench;
    styleVersion?: number;
    onChange: (s: SheetDoc) => void;
    onFile: (file: sheetFile.FileSheet) => void;
    /** The designs of the open sheet file that the designer kept. */
    kept?: readonly KeptDesign[];
    onKept?: (kept: readonly KeptDesign[]) => void;
    onSweep: (s: string) => void;
    /** The bench's open sheets, by title, the one this is, and how to show another: the header's
     *  one picker lists them after the library. */
    open?: {
      titles: readonly string[];
      active: number;
      onOpen: (i: number) => void;
      /** Opens another sheet beside this one. */
      onNew: (content: Pick<DashPanel, 'sheet' | 'file'>) => void;
      /** The other open sheets that are sheet files, which a design can be compared with. */
      files: readonly OpenSheet[];
    };
    onSweep2: (s: string) => void;
    onDismissCornersBefore?: () => void;
    /** Close the panel: its button ends the header row. */
    onRemove?: () => void;
    /** The panel's own id, by which the Viewer has the transistors of a sheet file. */
    id?: string;
    viewer?: SheetViewer;
  } = $props();

  // A document in a format this app does not read is kept as it was stored and shown only as the
  // reason it is refused. Nothing else is read from it — its keys may mean what this build does
  // not know — so the panel works on an empty sheet in its place, evaluates nothing, and offers
  // the picker; picking a sheet replaces it.
  // A stored document that could not be restored at all is refused the same way, with the reason
  // the loader gave, and kept as stored until a picked sheet replaces it. So is one restored
  // without a piece that can change the verdict (verdictLoss): a dropped check or given would let
  // the rest read feasible without it, so nothing is evaluated — no verdict, no rows, no run —
  // until the user chooses to evaluate without those pieces, which makes the restored copy their
  // document (the stored one is then replaced, as by any edit).
  const REFUSED: SheetDoc = { title: '', polarity: 'n', params: [], equations: [], checks: [] };
  /** The lost pieces that can change the verdict; empty when nothing was lost or only prose. */
  const verdictLost = $derived(unrestored ? [] : verdictLoss(restoreLost ?? []));
  const refusal = $derived(
    unrestored
      ? `the stored sheet could not be restored (${(restoreLost ?? []).join('; ')}) — it is kept as stored and not evaluated; pick a sheet to replace it`
      : verdictLost.length
        ? `the stored sheet could not be read whole: this build does not read ${verdictLost.join(', ')}, and without ${verdictLost.length === 1 ? 'it' : 'them'} the verdict can change — nothing is evaluated until you choose, and the stored sheet is kept as it is`
        : sheetFormat(stored).reason,
  );
  /** What a restore dropped that only describes the sheet, said where the verdict is read: the
   *  verdict does not depend on it, and the stored copy is kept until the sheet is edited. */
  const restoreNote = $derived(
    !refusal && restoreLost?.length
      ? `restored without ${restoreLost.length} ${restoreLost.length === 1 ? 'piece' : 'pieces'} of the stored sheet that this build could not read: ${restoreLost.join(', ')} — prose only, so the verdict below does not depend on ${restoreLost.length === 1 ? 'it' : 'them'}; the stored sheet is kept unchanged, and is what ⤓ json exports, until you edit this one`
      : undefined,
  );
  /** Evaluate the sheet as restored: the user's choice to drop the pieces it could not read, which
   *  replaces the stored copy like any edit. */
  const acceptRestore = (): void => onChange(stored);
  const host = fileHost({
    file: () => file,
    store: (changed) => onFile(changed),
    known: () => known,
    made: () => imported,
  });
  const rows = $derived(host.rows);
  /** The stored sheet, which every edit of it changes. It is empty where a sheet file is open. */
  const storedDoc = $derived<SheetDoc>(
    refusal ? REFUSED : file ? { ...REFUSED, title: file.title } : stored,
  );
  /** The sheet as it is written: a stored sheet, or the lines of a sheet file. */
  const cfg = $derived<SheetDoc | LinedSheet>(host.counted?.lines ?? storedDoc);

  // The live sheet library (curated ∪ user-imported) and its by-reference index.
  const menu = $derived(sheetMenu());
  const refs = $derived(sheetRefIndex());

  // Every evaluation — the verdict, the sweeps, the sensitivities — runs in this panel's
  // evaluation worker, never on the page's thread: a large sheet takes seconds per run. Each
  // answer is stored in a $state.raw below (results are plain data, so they are not wrapped in
  // reactive proxies), and the last answer stays on screen beside the busy indicator until the
  // next one arrives.
  const evaluator = new SheetEvaluator();
  $effect(() => () => evaluator.dispose());
  // The solver settings every job here runs under (the header's solver page). They are part of
  // each job, so a changed setting is a new job and everything on the panel is evaluated again.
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
  /** The jobs that this panel asks for itself. The other jobs are asked for, and their failures said,
   *  by the table errors (errorHost) and by the input range (inputRangeHost). */
  type PanelJob = Exclude<JobKind, 'errors' | 'errordevice' | 'inputrange'>;
  /** What each kind of job gives, as the subject of a sentence. */
  const JOB_WORDS: Record<PanelJob, string> = {
    run: 'The evaluation of this sheet',
    sweep: 'The sweep',
    map: 'The map',
    place: 'The design at a place on the map',
    sens: 'The calculation of the changes for 1\u00a0%',
    searched: 'The preparation of the range of each choice',
    feasible: 'The search for the values that a choice can have',
    worksover: 'The search for how far a value from outside the circuit can go',
    props: 'The readout of the device properties',
    find: 'The search for a length',
    findwhy: 'The calculation of the reasons for a length',
  };
  /** The jobs that stopped before they gave an answer, each as the sentences of its line in the
   *  error banner. An entry stays until a job of its kind answers, or is no longer asked for. */
  let jobErrors = $state.raw<Partial<Record<PanelJob, string>>>({});
  const failed = (kind: PanelJob, e: string): void => {
    jobErrors = {
      ...untrack(() => jobErrors),
      [kind]: `${JOB_WORDS[kind]} stopped on an error in the app: “${e}”. Change a value or reload the page to run it again.`,
    };
  };
  const stoppedLines = $derived(Object.values(jobErrors));
  const answered = (kind: PanelJob): void =>
    untrack(() => {
      if (!(kind in jobErrors)) return;
      const { [kind]: _over, ...rest } = jobErrors;
      jobErrors = rest;
    });
  /** While a slider is dragged, each step is a new sheet, so what takes longer than one evaluation
   *  waits for the last one. The drag ends where the pointer is let go (svelte:window): a slider that
   *  is back at its first value gives no change event. */
  let dragging = $state(false);

  // ── The lengths the sheet gives to the search. A search reads the sheet as it is written, and every
  // other evaluation on this panel reads it with the lengths that belong to it now (lengths.doc).
  /** The sheet as the search reads it. A length that the designer has just left to the tool has no number
   *  in a sheet file, so it keeps the one from before that change until the search has ended. */
  const askedSheet = $derived.by((): SheetDoc | LinedSheet => {
    const before = host.before?.params;
    if (!host.counted || !before || !cfg.params.some((p) => finds(p) && !p.found)) return cfg;
    const params = cfg.params.map((p) => {
      const was = before.find((q) => q.name === p.name)?.value;
      return finds(p) && typeof was === 'number' ? { ...p, value: was } : p;
    });
    return { ...cfg, params } as typeof cfg;
  });
  const lengths = lengthSearch({
    evaluator,
    sheet: () => askedSheet,
    question: () => {
      if (!primary || refusal || (file && !host.counted)) return undefined;
      const run = selectionRun<SheetDoc | LinedSheet>(primary, askedSheet, selection);
      return run.keys.length
        ? { doc: run.doc, keys: run.keys, base: run.base, settings: solver, bench, primary, refs }
        : undefined;
    },
    paused: () => dragging,
    explains: () => !file,
    store: (result) => {
      if (file) {
        const values = result.lengths.flatMap((l) =>
          l.value === undefined ? [] : [[l.name, l.value]],
        );
        host.keepFound({ for: result.for, values: Object.fromEntries(values) });
      }
      // A sheet that was not restored whole is not written over by a search.
      else if (!restoreNote) onChange(withFindResult(storedDoc, result));
    },
    failed: (kind, e) => failed(kind, e),
    answered: (kind) => answered(kind),
  });
  /** The numbers on screen are not the design's: a length is being found, or the design at the length
   *  just found is being calculated. They are then grey, with no mark of pass or fail and no verdict. */
  const waiting = $derived(
    lengths.state === 'finding' || (lengths.state === 'found' && evaluator.busy('run')),
  );

  /** Used by every evaluation below: request `job` and pass its answer to `answer`, with the
   *  request it answers — what each site reads to tell whether the answer still belongs on screen.
   *  `about` is what the request is about beyond its job (see SheetEvaluator.request). When there is
   *  no job (nothing to evaluate), withdraw the request and clear the answer. */
  function ask<K extends PanelJob, A = undefined>(
    kind: K,
    job: JobOf<K> | undefined,
    answer: (r: { result: JobResults[K]; answered: Answered<K, A> } | null) => void,
    about?: A,
  ): void {
    if (!job || !primary || refusal || (file && !host.counted)) {
      evaluator.cancel(kind);
      answered(kind);
      answer(null);
      return;
    }
    evaluator.request(
      job,
      { bench, primary, refs, about },
      (result, from) => {
        answered(kind);
        answer({ result, answered: from });
      },
      (e) => failed(kind, e),
    );
  }

  /** Which sheet this panel holds: a new number each time a sheet is picked into it, while an edit
   *  keeps it. A verdict belongs on screen only while it answers this sheet, so picking another
   *  sheet does not show the previous one's verdict while the new one is evaluated — however the
   *  two are titled. */
  let sheetSlot = $state(0);

  /** Validation and evaluation diagnostics as one list — walked twice below (warnings, then the
   *  informational range-end notes), so the concatenation is built once. */
  const allWarn = $derived.by(() => [...rr.warnings, ...(result?.warnings ?? [])]);
  /** A reference that found no sheet, where the sheet it names is in the user library but
   *  withheld — stored with pieces this build could not read — says so, instead of reading as a
   *  name that matches nothing. */
  const explainRef = (message: string): string => {
    const m = /ref "([^"]+)" does not match any sheet in the library/.exec(message);
    const held = m ? withheldSheet(m[1]) : undefined;
    return held
      ? `${message} — user/${held.name} is in your library but not offered: its stored copy could not be read whole (${(held.lost ?? []).join(', ')})`
      : message;
  };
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
  /** Whether known values alone prove that no design exists. No search can then succeed, so what one says to
   *  change would not help. */
  const provedByKnown = $derived.by(
    () =>
      shownVerdict?.verdict === 'infeasible' &&
      shownVerdict.failed.some(
        ({ cause: c }) =>
          c.kind === 'outside-range' || (c.kind === 'fails' && !!c.data.currentSource?.proved),
      ),
  );
  /** Whether a warning sits with the notes and not in the banner: the verdict, the load prompt, the message
   *  at a field or the mark ≈ of a value tells it, or it says how much waits on a finding. */
  const isRestated = (w: QAWarning): boolean =>
    w.rule === 'sheet-follow-on' ||
    (w.rule === 'sheet-solve' && provedByKnown) ||
    w.rule === 'sheet-find' ||
    (w.rule === 'sheet-node-capacitance' && values.marksAll(w.symbol ?? '')) ||
    (!!file && w.about?.kind === 'entry' && w.about.field === 'vds') ||
    toldFindings.has(w) ||
    isPrompted(w);
  const restatedWarnings = $derived(
    allWarn.filter(isRestated).map((w) => explainRef(namingRangeEnds(w.message, endNames))),
  );
  // A warning that quotes a range end says where that end is (rangeEndNames).
  const shownWarnings = $derived(
    foldByBlock(
      allWarn
        .filter((w) => w.severity !== 'info' && !isRestated(w) && w.rule !== 'sheet-units')
        .map((w) => ({ ...w, message: explainRef(namingRangeEnds(w.message, endNames)) })),
    ),
  );
  /** "a", "a and b", "a, b and c". */
  const andWords = (xs: readonly string[]): string =>
    xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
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
    !!host.counted &&
    (cfg.params.some((p) => p.name === w.location) ||
      !!rows?.nodes.some((n) => nodeVoltageName(n.name) === w.location));
  const rangeNotes = $derived(infoNotes.filter((w) => !isInRow(w)).map(noteText));

  // Onboarding hints lead the same list the diagnostics land in — they are the likeliest cause of
  // the diagnostics below them, and they already name the remedy.
  const warnLines = $derived.by((): string[] => [...signHints, ...shownWarnings]);
  // Units that do not agree, in the same list, and one note for what could not be checked. Each
  // name in them is typeset as its own row is.
  const unitWarnings = $derived(allWarn.filter((w) => w.rule === 'sheet-units'));
  const unitLines = $derived(unitWarnings.map((w) => w.message));
  // A line or a field of a sheet file shows its own, so the list has those of its blocks.
  const listedUnitLines = $derived(
    rows
      ? unitWarnings.filter((w) => w.location?.includes(PATH_SEP)).map((w) => w.message)
      : unitLines,
  );
  const unitsNote = $derived.by(() => unitsNotCheckedText(result?.unitsNotChecked ?? []));
  // The tables that give no smallest width, so the widths on them are not checked.
  const widthsNote = $derived.by(() =>
    result?.widthsNotChecked ? widthsNotCheckedText(result.widthsNotChecked) : undefined,
  );
  const namesIn = (d: SheetDoc | LinedSheet): string[] => [
    ...[...d.params, ...d.equations].map((x) => x.name),
    ...(d.blocks ?? []).flatMap((b) => (b.doc ? namesIn(b.doc) : [])),
  ];
  const unitNames = $derived.by(() =>
    unitLines.length || unitsNote
      ? [
          ...DEVICE_NAMES,
          ...namesIn(rr.doc),
          ...(result?.unitsNotChecked ?? []).flatMap((u) => u.without),
        ]
      : [],
  );

  // Onboarding guard: a child bound to a signed-PMOS table while its companion
  // `<child>_sign` param still reads +1 is the most common dead-on-arrival state for
  // the mirror-load sheets — every dependent equation goes n/a at once. Name the root
  // cause as a hint; never auto-flip (sign params are author math, not app state).
  const signHints = $derived.by(() => {
    const out: string[] = [];
    for (const u of rr.doc.blocks ?? []) {
      const d = u.device && bench.deviceOf(u.device);
      const t = d && shownAt(d, refKey, undefined);
      if (!t) continue;
      // The parser's RECORDED polarity is authoritative and never overridden; the
      // axis shape is only a fallback for tables that declared none — and then only
      // when the WHOLE sweep is non-positive, since a valid NMOS may legitimately
      // sweep from a negative subthreshold vgs up through positive values.
      const vgs = t.grid.axes.find((a) => a.name === 'vgs');
      const signedAxis = !!vgs && vgs.values[vgs.values.length - 1] <= 0;
      if (!signedAxis || t.meta.polarity?.device === 'n') continue;
      const sp = rr.doc.params.find((p) => p.name === `${u.name}_sign`);
      // A declared axis-sign selector is set from its table by the engine (result.selectors): only
      // an undeclared sign param is still the author's to flip.
      if (sp && sp.value === 1 && !selectorOf(sp.name))
        out.push(
          `"${u.name}" is bound to a signed-PMOS table but ${sp.name} = 1 — set ${sp.name} = -1`,
        );
    }
    return out;
  });

  // Materialize by-reference children ONCE per edit: eval, both sweeps, and the child
  // cards all read the resolved tree, while every edit keeps targeting the raw cfg (so
  // a ref stays a ref in the persisted doc — that is what makes it live). Each length given to the
  // search is at the value the panel shows for it.
  const resolved = $derived(
    resolveSheetRefs(withFound('transistors' in lengths.doc ? storedDoc : lengths.doc), refs),
  );
  /** The sheet as every text on the panel reads it. A sheet file has no reference to resolve here. */
  const rr = $derived<{ doc: SheetDoc | LinedSheet; warnings: QAWarning[] }>(
    'transistors' in lengths.doc ? { doc: withFound(lengths.doc), warnings: [] } : resolved,
  );
  /** The sheet that every question is asked of: with the lengths that belong to it now, and with its
   *  whole operating range. */
  const sheet = $derived(lengths.doc);
  /** A param as every evaluation reads it: a length given to the search is at the value the panel
   *  shows for it, and at no number where none was found. */
  const shownParam = (name: string): SheetVar | undefined =>
    rr.doc.params.find((p) => p.name === name);
  /** The resolved tree with its operating range cut to the bench's corner selection, the sheet
   *  the sweep and the map read. */
  const rrCut = $derived(selectedRange(rr.doc, bench.corners));

  // ── Conditions. Corners do not add a third question to this panel: it still answers whether
  // the design is FEASIBLE where it is sized and whether that one design COMPLIES everywhere it
  // is promised to work — each answer stamped with the condition it belongs to. Every run fixes ONE
  // (corner, temperature) key and projects the primary and every named child to it, because a
  // verdict assembled from a tt input pair and an ss tail describes a chip that does not exist.
  const primary = $derived(bench.primary);
  /** A condition as the panel names it: the primary device's table there says which of its
   *  corner and temperature its file declared, and a filled-in one is marked. condLabel is the key
   *  attributes and stored selections compare (`ss@-40`); condText is what a reader reads. */
  const condLabel = (key: ConditionKey): string => conditionLabelIn(primary, key);
  const condText = (key: ConditionKey): string => conditionTextIn(primary, key);
  /** Every condition the primary device holds, in load order. */
  const conditions = $derived<readonly ConditionKey[]>(primary?.keys ?? []);
  /** The id of the corner reason line: one per panel, so two panels never share it. */
  const panelUid = $props.id();
  const cornerWhyId = `corner-why-${panelUid}`;
  /** Why the corner choices beyond the sizing condition cannot be used: the device is loaded at
   *  one condition only. Undefined when there are more. */
  const oneCondition = $derived(
    conditions.length === 1 && primary
      ? `${primary.device} has one condition, ${condText(conditions[0])}`
      : undefined,
  );
  const nominalKey = $derived(primary?.nominal);
  /** The bench's corner selection: which conditions, operating axes and named range ends every
   *  panel asks about, and where the design is sized. Bench state, never written into the sheet. */
  const selection = $derived(bench.corners);
  /** The corner run the selection asks for (core selectionRun): the sheet with its range cut to
   *  the selection, the conditions named, and the base the design is sized at. A named condition
   *  that is no longer loaded stays in the list: it is answered as its own not-evaluated row,
   *  where pruning it would silently narrow the question. */
  const asked = $derived(
    primary ? selectionRun<SheetDoc | LinedSheet>(primary, sheet, selection) : undefined,
  );
  const keys = $derived<readonly ConditionKey[]>(asked?.keys ?? []);
  /** Where the design is sized. */
  const baseKey = $derived(asked?.base);
  /** The sheet as every evaluation reads it: its operating range cut to the selection. */
  const cut = $derived(asked?.doc ?? sheet);
  /** Several conditions asked about: one design, sized at the base, held at the rest. */
  const multi = $derived(keys.length > 1);
  /** The one condition asked about, when there is one. */
  const single = $derived(keys.length === 1 ? keys[0] : undefined);
  /** One condition asked about, with the design sized at another and held there — the same
   *  two-condition question several conditions are, with one of them asked. */
  const holding = $derived(
    single !== undefined && baseKey !== undefined && !sameCondition(single, baseKey),
  );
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
  /** Every condition a run evaluates: those asked about, and the one the design is sized at,
   *  which several conditions, or one held, always run as well. */
  const runSet = (ks: readonly ConditionKey[], base: ConditionKey | undefined) =>
    base && !ks.some((k) => sameCondition(k, base)) ? [...ks, base] : ks;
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
  // ONE run per condition, through the core's single transition: it preflights the devices,
  // refuses before the engine ever sees a missing or ambiguous table, and only calls a run
  // evaluated when it stands. The sheet is resolved and validated once for the set.
  //
  // One DESIGN across a set. A single condition is its own question: the design is sized there,
  // whichever condition it is, and every one-condition tool below works on it. Several
  // conditions are asked about one design — sized at the nominal condition and held at every
  // other, same widths, lengths, currents and gate biases, operating point re-settled — and the
  // nominal condition's run comes back first even when it was not asked for: the design is
  // sized there, so its home is always on the page, and feasibility is its verdict.
  //
  // The answer is kept with the request it answers, and shown while that request was about the
  // sheet in this panel now: the same sheet slot, and the same title — a slot is minted where a
  // sheet is picked here, and the title still catches a sheet replaced from outside the panel. So
  // picking another sheet does not show the previous one's verdict while the new one is
  // evaluated, while an edit keeps the last verdict on screen until the next arrives.
  /** Everything the run reads. It is a new object when any of it changes, so an answer that was asked
   *  about this object is about the inputs as they are now. */
  const asking = $derived({
    slot: sheetSlot,
    doc: cut,
    keys,
    base: baseKey,
    settings: solver,
    primary,
    refs,
    tables: bench.revision,
  });
  let runsAnswer = $state.raw<{
    runs: ConditionRun[];
    answered: Answered<'run', typeof asking>;
  } | null>(null);
  $effect(() => {
    const base = baseKey;
    ask(
      'run',
      keys.length
        ? { kind: 'run', doc: cut, keys: [...keys], ...(base ? { base } : {}), settings: solver }
        : undefined,
      (r) => {
        runsAnswer = r && { runs: r.result, answered: r.answered };
      },
      asking,
    );
  });
  const calculatedRuns = $derived(
    primary &&
      runsAnswer &&
      runsAnswer.answered.about.slot === sheetSlot &&
      runsAnswer.answered.job.doc.title === cfg.title
      ? runsAnswer.runs
      : [],
  );
  /** The same with each requirement that fails compared with its table error, as far as the errors are known.
   *  Until then the verdict of a point says that it can change (Compared.notCompared). */
  const runs = $derived(
    withTableErrors(
      rrCut,
      calculatedRuns,
      ({ key }) =>
        (_, end) =>
          errors.forVerdict({ key, ...(end ? { rangeEnd: end } : {}) }),
    ),
  );
  /** Nothing to show yet: the first verdict for this sheet is still being evaluated. */
  const firstRun = $derived(runs.length === 0 && evaluator.busy('run'));
  /** What the worker is doing while the page shows its last answer. The first verdict needs no
   *  line of its own: the badge says it is being evaluated. */
  const busyText = $derived.by(() => {
    if (waiting) return '';
    if (evaluator.busy('run')) return runs.length ? 'updating…' : '';
    if (evaluator.busy('sweep')) return 'sweeping…';
    if (evaluator.busy('props')) return 'reading device properties…';
    return evaluator.busy('sens') ? 'computing sensitivities…' : '';
  });
  // The verdict of the sheet over every point that is checked, and how many of them comply. Both are
  // of the last complete run, so the badge, the line under the title and the count change together.
  const agg = $derived(aggregateConditionRuns(runs));
  /** The operating points that the line under the title speaks of, and whether their list is open. */
  const points = $derived(pointsShown(waiting ? [] : runs));
  let isPointsOpen = $state(false);
  /** Whether that run is about several conditions: several are asked about, or one is and the design
   *  is sized at another. */
  const several = $derived(runs.length > 1);
  /** The run where the design is sized, else the first. */
  const homeRun = $derived(runs.find((r) => r.design === 'sized') ?? runs[0]);

  // The run whose numbers the detail below belongs to: the one that SIZED the design — the
  // run feasibility is read from, evaluated or not, so its diagnostics are the ones on screen
  // when it did not complete. Only a set with nowhere to size (several conditions, none
  // nominal) has no such run, and then the first row stands in. In multi-condition mode the
  // detail is explicitly stamped with it, so no number on screen is unattributed. Holding the
  // nominal design at one condition asks about THAT condition, so its corner check is the detail.
  const refRun = $derived.by((): ConditionRun | undefined =>
    holding && single ? runs.find((r) => sameCondition(r.key, single)) : homeRun,
  );
  const refKey = $derived(refRun?.key);

  // ── What is calculated after the result is on the screen, in a second worker, and only for a result
  // of the inputs as they are now.
  const background = new SheetEvaluator('job');
  $effect(() => () => background.dispose());
  const answeredRun = $derived(
    primary && calculatedRuns.length && runsAnswer?.answered.about === asking
      ? { bench, primary, refs, job: runsAnswer.answered.job, runs: calculatedRuns }
      : undefined,
  );
  const after = {
    evaluator: background,
    question: () => answeredRun,
    first: () => refKey,
    paused: () => dragging || waiting,
  };

  // The input range: the input voltages at which every transistor stays in saturation.
  const inputV = $derived(inputVoltage(cfg, refs));
  const inputRange = inputRangeHost({
    ...after,
    // A verdict that waits for its table errors comes first.
    paused: () =>
      after.paused() || runs.some((r) => r.points.some((p) => p.verdict?.notCompared === true)),
    has: () => inputV !== undefined,
    sheet: () => sheetSlot,
    keys: () => runs.filter((r) => r.result).map((r) => r.key),
    where: (key, set) =>
      [condText(key), ...Object.entries(set).map(([name, v]) => paramAt(name, v))].join(', '),
  });
  /** A check that compares the input voltage with an end of its asked range takes no row while it
   *  holds, because the bar of the input range shows the same. */
  const shownByInputRange = (r: CheckResult): boolean =>
    inputV?.checks.includes(r.id) === true &&
    r.status !== 'fail' &&
    !((worstByCheck?.get(r.id)?.marginPct ?? 0) < 0);

  // The table errors: how far each number can be off because of the spacing of the table points. An old
  // mark never stands beside a new number.
  const errors = errorHost({
    ...after,
    pointName: (key, rangeEnd) => worstAt(key, rangeEnd),
  });
  /** The point whose numbers the detail shows. */
  const shownPoint = $derived<ErrorPoint | undefined>(refKey && { key: refKey });
  /** A check as its marks name and write it. */
  const checkAs = (id: string): Marked => {
    const c = cfg.checks.find((q) => q.id === id);
    return {
      what: `the ${escapeHtml(checkLabelOf(rr.doc, id))}`,
      unit: checkUnitOf(rr.doc, id),
      display: c && checkDisplayUnit(rr.doc, c),
    };
  };
  /** A check of this sheet at one point of a run. */
  const checkAt = (at: ErrorPoint, id: string): CheckResult | undefined =>
    checkAtPoint(runs, at, id);
  /** The value that a requirement of this sheet limits, at a point. It is marked ≈ where it rests on a
   *  lesser form. */
  const limitedText = (id: string, v: number, at: ErrorPoint): string => {
    const lhs = cfg.checks.find((c) => c.id === id)?.lhs;
    const isLesser = lhs !== undefined && values.isLesser(lhs, at.key);
    return (isLesser ? APPROX : '') + checkSideText(rr.doc, id, v);
  };
  type MarkedLine = readonly (Segment & { readonly mark?: Mark; readonly about?: string })[];
  /** A line that quotes a check of this sheet at a point, with the marks of its value and of its
   *  limit after each. A line that quotes them in other words stays as it is. */
  const markLine = (l: Line, point: ErrorPoint | undefined, place: string): MarkedLine => {
    const k = l.findIndex((s) => s.ref?.kind === 'requirement' && !s.ref.path.length);
    const check = point && k >= 0 ? checkAt(point, l[k].ref!.name) : undefined;
    if (!check) return l;
    const marks = errors.check(place, point, check, checkAs(check.id));
    const label = checkLabelOf(rr.doc, check.id);
    const out: (Segment & { mark?: Mark; about?: string })[] = l.slice(0, k + 1);
    let rest = l.slice(k + 1);
    const [value, limit] = [check.lhsValue, check.rhsValue].map((v) =>
      checkSideText(rr.doc, check.id, v),
    );
    for (const [text, shown, mark, about] of [
      [value, limitedText(check.id, check.lhsValue, point!), marks.lhs, label],
      [limit, limit, marks.rhs, `the limit of ${label}`],
    ] as const) {
      const i = rest.findIndex((s) => s.kind === 'text' && s.text.includes(text));
      if (i < 0) return l;
      const start = rest[i].text.indexOf(text);
      out.push(...rest.slice(0, i), {
        kind: 'text',
        text: rest[i].text.slice(0, start) + shown,
        mark,
        about,
      });
      rest = [
        { kind: 'text', text: rest[i].text.slice(start + text.length) },
        ...rest.slice(i + 1),
      ];
    }
    return [...out, ...rest];
  };
  const marksIn = (l: MarkedLine): Mark[] => l.flatMap((s) => s.mark ?? []);
  /** A margin that is smaller than its table error, and that error, for a check of any depth. Text
   *  that gives both takes the margin from here, because its digits keep it the smaller one. */
  const withinAt = (point: ErrorPoint, id: string): CheckMarks['within'] => {
    const check = checkAt(point, id);
    // The errors are by tree key, and the outcome of a block's check carries its id in the block.
    return check && errors.check('', point, { ...check, id }, checkAs(id)).within;
  };
  const isShown = (p: ErrorPoint): boolean =>
    refKey !== undefined && sameCondition(p.key, refKey) && p.rangeEnd === undefined;
  /** What the headings of the numbers say about their errors: of every number (`all`), and of the
   *  numbers of the point on the screen (`here`). A missing mark says that an error is small, so a
   *  heading says when it is only not known yet. */
  const errorState = $derived.by(() => {
    const none = { all: '', here: '' } as const;
    const stale =
      runs.length > 0 && runsAnswer?.answered.about !== asking && (sizedDesign || isComparing);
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
  /** The mark of a quantity of the sheet's own device, in the row that says how it is sized. */
  const ownMark = (k: string, v: number): Mark | undefined =>
    errors.value(`own:${k}`, shownPoint, k, v, { what: qLabel(k), unit: QUANTITY_UNIT.get(k) });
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
  /** Which blocks a missing device sizes, as the load prompt says it. */
  const blocksWords = (blocks: readonly string[]): string =>
    `${partWords(blocks)} ${blocks.length === 1 ? 'is' : 'are'} sized on it`;
  /** The parts that take a table, by name: the transistors of a sheet file, and the blocks of an
   *  earlier one. */
  const partWords = (names: readonly string[]): string =>
    `${file ? 'transistor' : 'block'}${names.length === 1 ? '' : 's'} ${andWords(names)}`;
  /** Each device a block of the sized design names that has no table where the design is sized,
   *  with the blocks sized on it. The engine sized the design around them, so its verdict is
   *  undetermined for that reason (its own words follow); the panel leads with what to load. */
  /** The blocks the core binds by their declared channel type (bindDeclaredPolarity), and the
   *  ones the loaded devices of the primary's process do not settle: the same call the run makes,
   *  so the panel names exactly the bindings the result was evaluated with. */
  const boundBy = (doc: SheetDoc | LinedSheet) => {
    const first = primary?.conditions[0];
    const byType = bench.deviceOf.byPolarity;
    if (!primary || !first || !byType) return { doc, bound: [], open: [] };
    const process = pdkOf(first);
    const channel = (f: CharacterizedDevice | undefined) =>
      f?.conditions.find((t) => t.meta.polarity)?.meta.polarity?.device;
    return bindDeclaredPolarity(doc, channel(primary), {
      byPolarity: (p) => byType(p, process),
      polarityOf: (b) => channel(bench.deviceOf(b)),
      nameOf: describeBinding,
    });
  };
  const polar = $derived(boundBy(rr.doc));
  /** A block the run on screen bound by its type: named only where that run's result says so. */
  const boundAt = (path: string) =>
    result?.warnings.some((w) => w.rule === 'sheet-polarity-bound' && w.location === path)
      ? polar.bound.find((b) => b.path === path)
      : undefined;
  const openAt = (path: string) => polar.open.find((o) => o.path === path);
  /** The process the bench looked the channel types up in; '' where the tables declare none. */
  const channelScope = $derived(primary?.conditions[0] ? pdkOf(primary.conditions[0]) : '');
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
  const boundWords = (g: { blocks: readonly string[] }) =>
    g.blocks.length > 1
      ? { who: `blocks ${andWords(g.blocks)}`, verb: 'name', decl: 'declare', it: 'they are' }
      : { who: `block ${g.blocks[0]}`, verb: 'names', decl: 'declares', it: 'it is' };
  /** The bound note as text, for the copied results and the SPICE header. */
  const boundNote = (g: (typeof boundGroups)[number]) => {
    if (file)
      return `${partWords(g.blocks)} ${g.blocks.length === 1 ? 'is' : 'are'} sized on ${g.name}, the one ${g.polarity}-channel device loaded`;
    const w = boundWords(g);
    return `${w.who} ${w.verb} no device and ${w.decl} polarity ${g.polarity}; ${w.it} sized on ${g.name}, the one ${g.polarity}-channel device loaded`;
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
  /** Bind each block at a path (block names joined by PATH_SEP) to one device, in one edit. */
  function bindBlocks(paths: readonly string[], binding: string): void {
    if (file) return bindTransistors(paths, binding);
    let doc = storedDoc;
    for (const p of paths) doc = withDevice(doc, p.split(PATH_SEP), binding);
    onChange(doc);
  }
  /** The same for the transistors of a sheet file. */
  function bindTransistors(names: readonly string[], binding: string): void {
    let next = file!;
    let path: sheetFile.EntryPath = [];
    for (const name of names) {
      const entry = sheetFile.entryOf(next, 'part', name);
      if (!entry) continue;
      path = [...entry, 'device'];
      next = sheetFile.withEntry(next, path, binding);
    }
    host.make({ file: next, path });
  }
  /** What stands between two parts of the line under the title. */
  const SEP = ' · ';
  /** The issues of a condition that has no result for want of a table that the bench holds, but whose file is
   *  not open. */
  const closedIn = (r: ConditionRun): readonly ConditionIssue[] =>
    (r.state === 'not-evaluated' ? r.issues : []).filter(
      (i) =>
        i.kind === 'absent-condition' &&
        i.missing === 'condition' &&
        bench.isClosed(i.device, r.key),
    );
  /** Whether the design waits for such a table where it is sized. */
  const isClosed = $derived(!!homeRun && closedIn(homeRun).length > 0);
  const missingDevices = $derived.by((): { name: string; blocks: readonly string[] }[] => {
    const sized = runs.find((r) => r.design === 'sized');
    // Only a run the engine sized around the missing devices: one refused for another reason too
    // has no design to say this of, and reads as refused.
    if (holding || sized?.state !== 'not-evaluated' || !sized.result) return [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one derivation
    const by = new Map<string, string[]>();
    for (const i of sized.issues) {
      if (i.kind !== 'absent-condition' || i.block === undefined) continue;
      if (closedIn(sized).includes(i)) continue;
      const name =
        i.missing === 'device'
          ? describeBinding(i.device)
          : `${i.device} at ${condText(sized.key)}`;
      by.set(name, [...(by.get(name) ?? []), ...(i.blocks ?? [i.block])]);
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
  /** The missing devices in a few words, for the badge and the design point: "load pmos_demo · demo_c". */
  const loadWords = $derived.by(() => {
    const names = [...missingDevices, ...missingTypes].map((m) => m.name);
    return names.length ? `load ${andWords(names)}` : '';
  });
  /** What the verdict word carries after it while the design is undetermined for want of a table:
   *  ": load pmos_demo · demo_c". A decided verdict reads as it always does; the load prompt is
   *  then the line under it. */
  const loadContext = (v: string | undefined): string =>
    !file && loadWords && v === 'undetermined' ? `: ${loadWords}` : '';
  /** The verdict as the panel reads it under the load prompt: the blocks the prompt names are
   *  said there once, so their own sentences are not repeated here. */
  const promptedVerdict = <V extends Verdict<AnyVerdict> | undefined>(v: V): V =>
    v && (missingDevices.length || missingTypes.length || unchosenTypes.length)
      ? ({
          ...v,
          failed: v.failed.filter(
            (f) => !unloadedDevice(f) && unresolvedDevice(f)?.problem !== 'unchosen',
          ),
        } as V)
      : v;
  /** The reference run's numbers. Absent when a condition was refused before the engine ran —
   *  and then NOTHING fabricates one: the panel shows what it could not evaluate instead. */
  const result = $derived<SheetResult | undefined>(refRun?.result);
  /** The sized devices of the reference run, with where each one's noise figures come from. */
  const noiseDevices = $derived(result ? noiseSourcesIn(result) : []);
  /** Where the sized devices' thermal-noise figures come from, in one line — each device's source
   *  and the figures its table made fall back (markedNoiseLabel): the label alone when every device
   *  agrees, else each label with the devices that carry it. Empty with nothing sized. */
  const noiseLine = (sized: ReturnType<typeof noiseSourcesIn>): string => {
    const devices = sized.map((d) => ({
      device: d.device,
      label: markedNoiseLabel(d.source, d.fallbacks),
    }));
    const labels = devices.map((d) => d.label).filter((l, i, all) => all.indexOf(l) === i);
    if (labels.length <= 1) return labels.join('');
    const carrying = (label: string): string =>
      devices
        .filter((d) => d.label === label)
        .map((d) => d.device)
        .join(', ');
    return labels.map((label) => `${label} (${carrying(label)})`).join(' · ');
  };
  const noiseText = $derived(noiseLine(noiseDevices));
  /** A condition row's own noise line where it differs from the detail's: a corner table without
   *  `sth` or `gmb` reads its noise figures — and the noise checks — by the estimate or the
   *  no-gmb form there, which the line above the detail does not say. The fallbacks in full are
   *  in the row's tooltip. */
  const rowNoiseNotes = (r: ConditionRun): string[] => {
    const sized = r.result ? noiseSourcesIn(r.result) : [];
    const line = noiseLine(sized);
    if (!line || line === noiseText) return [];
    return [
      `≈ noise at ${condText(r.key)}: ${line}`,
      ...fallbackSentences(sized.flatMap((d) => d.fallbacks)),
    ];
  };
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
  /** The typed values that the run found outside a table where the design is sized, for the designer
   *  to correct. One that was typed again since that run waits for the next one. */
  const toCorrect = $derived(
    (homeRun?.result ? typedOutside(rr.doc, homeRun.result) : []).filter(
      (o) =>
        o.path.length ||
        (file
          ? isTypedStill(file, o)
          : cfg.params.some((p) => p.name === o.param && p.value === o.value)),
    ),
  );
  /** The table of a transistor of a sheet file at the condition on the screen. One that names no device
   *  reads the active one, if that has its type. */
  const tableOfTransistor = (transistor: string): AnyTable | undefined => {
    const { transistors, Wf } =
      'transistors' in polar.doc ? polar.doc : { transistors: [], Wf: undefined };
    const line = transistors.find(({ name }) => name === transistor);
    const own = openAt(transistor) ? undefined : primary;
    const device = line?.device === undefined ? own : bench.deviceOf(line.device);
    // A finger width that has a name has its number in the result. Before that, the smallest one stands
    // for it.
    const sized = result?.blocks?.find(({ name }) => name === transistor)?.sizing;
    return device && shownAt(device, refKey, Number(line?.Wf ?? Wf) || sized?.Wf);
  };
  /** The lengths of a sheet file that a table doesn't store at the conditions that are checked. */
  const betweenLengths = $derived(
    file && primary
      ? lengthsBetween(rr.doc, primary, keys, bench.deviceOf, { result: homeRun?.result })
      : [],
  );
  /** What the tables and the calculation tell of a sheet file. */
  const known = $derived.by((): Known => {
    return {
      columnsOf: (transistor) => {
        const table = tableOfTransistor(transistor);
        return table && namesOnTable(table);
      },
      outside: file ? toCorrect : [],
      lengths: file && primary && { lengths: betweenLengths, keys, conditionName: condText },
    };
  });
  /** The numbers of a sheet file at their places in the Design tab. */
  const values = $derived(
    host.counted && rows && result && refKey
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
  /** Those of this sheet's own params, whose fields carry the message. */
  const outsideFields = $derived(
    new Map(toCorrect.flatMap((o) => (o.path.length ? [] : [[o.param, o] as const]))),
  );
  /** Whether a field says why this item failed: a transistor that reads the value typed there. */
  const saidAtField = (f: ItemRef & { cause: Cause }): boolean => {
    const { cause } = f;
    if (f.kind !== 'device' || cause.kind !== 'outside-table') return false;
    const device = f.path.join(PATH_SEP);
    return [...outsideFields.values()].some(
      (o) => o.quantity === cause.data.quantity && o.reads.some((x) => x.device === device),
    );
  };
  /** A verdict without the failed items whose reason a field gives. */
  const untoldAtField = <V extends AnyVerdict>(v: Verdict<V> | undefined): Verdict<V> | undefined =>
    v && { ...v, failed: v.failed.filter((f) => f.end !== undefined || !saidAtField(f)) };
  /** Whether the fields say all of why a check gives no number: every transistor that it waits on
   *  reads a value typed there. `id` is the key of the check in the tree, `in.region` for a block. */
  const checkSaidAtField = (id: string): boolean => {
    const path = id.split(PATH_SEP);
    const items = result?.items;
    const item = itemAt(items, {
      kind: 'requirement',
      path: path.slice(0, -1),
      name: path.at(-1)!,
    });
    return (
      item?.status === 'withheld' &&
      item.on.every((o) => {
        const by = o.frame === undefined ? itemAt(items, o) : undefined;
        return by?.status === 'failed' && saidAtField(by);
      })
    );
  };

  // ── The verdict on screen, as the core gives it: one word over every point that is checked
  // (ConditionAggregate.verdict), in the badge, in the line under the title and in what is exported.
  // The word, the reason under it and every item text are the core's (VERDICT_WORDS, verdictText,
  // describe); the panel only lays them out.
  // While the numbers wait for a length they are not the design's, so there is no verdict.
  /** What is wrong in the sheet file, else what it leaves open. While there is one, it has no result. */
  const openItems = $derived(rows && openEntries(rows));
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
  const sheetVerdict = $derived(
    waiting
      ? undefined
      : openItems || (isClosed && !agg.verdict)
        ? 'undetermined'
        : agg.verdict?.verdict,
  );
  /** Whether that verdict still waits for the table error of the requirements that decide it. */
  const isComparing = $derived(!waiting && !openItems && agg.verdict?.notCompared === true);
  /** The verdict in the badge and in the line under the title. */
  const badgeVerdict = $derived<ShownVerdict>(
    isComparing ? 'calculating' : (sheetVerdict ?? 'not-calculated'),
  );
  /** The verdict of the condition where the design is sized, with the items it rests on. */
  const shownVerdict = $derived(waiting ? undefined : homeRun?.result?.verdict);
  /** Whether the fields say all of why the design point on the screen is undetermined. */
  const pointSaidAtField = $derived(
    !!result?.designPoint?.failed.length && result.designPoint.failed.every(saidAtField),
  );
  /** An item of a list by its reference. */
  const itemAt = (items: readonly Item[] | undefined, ref: ItemRef): Item | undefined =>
    items?.find(
      (i) =>
        i.kind === ref.kind &&
        i.name === ref.name &&
        i.path.length === ref.path.length &&
        i.path.every((x, k) => x === ref.path[k]),
    );
  /** Only the first of lines that read the same. */
  const distinct = (lines: readonly Line[]): Line[] =>
    lines.filter((l, k, all) => all.findIndex((m) => lineText(m) === lineText(l)) === k);
  /** A check whose left side is a formula reads in its short form, its label against its limit
   *  ("input headroom ≥ 100 mV"); the whole relation opens with its note. A check whose left side
   *  is a name reads as written. */
  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const OP_SYM: Record<string, string> = { '>=': '≥', '<=': '≤', '==': '=' };
  const shortRelation = (r: CheckResult): { words: string; limit: string } | undefined => {
    const c = cfg.checks.find((q) => q.id === r.id);
    if (!c || IDENT.test(c.lhs.trim())) return undefined;
    return { words: `${checkLabelOf(rr.doc, r.id)} ${OP_SYM[c.op] ?? c.op}`, limit: c.rhs.trim() };
  };
  const isNumber = (text: string): boolean => text !== '' && Number.isFinite(Number(text));
  /** The limit of the check of the smallest width, as its relation names it. */
  const SMALLEST_WIDTH_WORDS = 'smallest width of the table';
  /** The words for a named segment where the panel has other ones, as HTML: a check of this sheet has its
   *  label, and a value has the name of its row. */
  const labelOf = ({ kind, ref, text }: Line[number]): string | undefined => {
    if (kind === 'text') return undefined;
    if (ref?.kind === 'requirement' && !ref.path.length && text === ref.name) {
      const label = checkLabelOf(rr.doc, ref.name);
      return label === text ? undefined : escapeHtml(label);
    }
    return rows?.wordsFor(text);
  };
  /** Why a verdict is what it is: the core's lines for it, then, for a verdict a failed
   *  requirement decides, that requirement's own text — read at the range end it failed at, where
   *  it failed at one. */
  /** The lines of a reason that are a finding's detail rather than its opening sentence: the
   *  verdict's lead never reaches into them, so they sit behind its "why" (splitLead). */
  const DETAIL = new WeakSet<Line>();
  /** Whether a reason gives every line of a failed item. An item inside a block is told in full in
   *  the card of that block, except a block that waits on an input from this sheet. */
  const toldInFull = (f: ItemRef & { cause: Cause; end?: string }): boolean =>
    f.end === undefined && (!f.path.length || parentSaysWhy(f));
  const reasonOf = (
    v: Verdict<AnyVerdict> | undefined,
    items: readonly Item[] | undefined,
    ends: readonly RangeEndReport[] = [],
    said: (f: ItemRef) => boolean = () => false,
  ): readonly Line[] => {
    if (!v) return [];
    // The panel names the verdict itself, in its lead word, so the core's lines come without it.
    const lines: Line[] = [...verdictText(v, [], { lead: false })];
    /** For a requirement that the sheet does not state, where it comes from and what changes it. */
    const origins: Line[] = [];
    /** Whether a line already names this item. */
    const names = (f: ItemRef) =>
      lines.some((l) =>
        l.some((seg) => seg.ref && itemKey(seg.ref) === itemKey(f) && seg.ref.name === f.name),
      );
    for (const f of v.failed) {
      // A device with no table to size on is said, with the blocks on it and its fix, in the
      // verdict's own line (verdictText); its items are not said again.
      if (unresolvedDevice(f)) continue;
      // A hold with no number because of another failed item: that item's text is the reason.
      if (holdWaitsOn(f, v.failed)) continue;
      const list = f.end === undefined ? items : ends.find((e) => e.name === f.end)?.items;
      // The items are those of the full circuit, and a verdict on the simplified circuit has its own cause.
      const item = v.circuit ? failedItem(f) : itemAt(list, f);
      if (said(f)) {
        if (item?.status === 'failed' && isDefaultRegion(item.cause))
          origins.push(...defaultRegionText(item, item.cause));
        continue;
      }
      // An item the list does not hold still has its clause: the core's own sentence for it.
      if (!item) {
        lines.push(...verdictText({ ...v, imposed: [], failed: [f] }));
        continue;
      }
      // A requirement of this sheet that fails leads in one line, in its words and its display
      // unit; the names a script reads open with its row's note. The check of a current source has no
      // row, so its own text stands here.
      if (
        !f.path.length &&
        f.end === undefined &&
        item.status === 'failed' &&
        item.cause.kind === 'fails' &&
        !item.cause.data.currentSource &&
        item.kind === 'requirement'
      ) {
        lines.push(failsBrief(item.cause.data, item, (x) => checkSideText(rr.doc, item.name, x)));
        if (isDefaultRegion(item.cause)) origins.push(...defaultRegionText(item, item.cause));
        continue;
      }
      const text = findingLines(describeItem(item, [], { end: f.end }));
      // An item inside a block is told in full in that block's card. Here it is named once: by
      // the verdict line where that line names it, else by the first line of its own text, whose
      // name links to the card.
      if (f.path.length && !parentSaysWhy(f)) {
        if (!names(f) && text.length) lines.push(text[0]);
        if (item.status === 'failed' && isDefaultRegion(item.cause))
          origins.push(...defaultRegionText(item, item.cause));
        continue;
      }
      lines.push(...text);
      // A finding's first line says what happened; the lines after it are its detail.
      for (const l of text.slice(1)) DETAIL.add(l);
    }
    for (const l of origins) DETAIL.add(l);
    return distinct([...lines, ...origins]);
  };
  /** `s` as the first words of a sentence. */
  const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

  // ── What the panel says of the lengths given to the search. The engine only knows that a length has
  // no value; why it has none is the search's own answer.
  /** What the words of a found length name their items from. */
  const findWords = $derived<FindWords>({
    doc: rr.doc,
    keys: multi && baseKey ? runSet(keys, baseKey) : keys,
    device: primary,
  });
  /** The first length that was not found, with why. The ones after it wait for it. */
  const unfound = $derived(
    waiting
      ? undefined
      : lengths.order.flatMap((n) => lengths.of(n) ?? []).find((l) => l.none !== undefined),
  );
  const unfoundText = $derived(unfound && lineText(noLengthClause(unfound, findWords)));
  /** What stands under the row of a value that was found: which length is worth a simulation beside it, or
   *  that other values meet the same target. Where no length was found, the line of the verdict says it. */
  const hintHtmlOf = (name: string): string | undefined => {
    const found = lengths.state === 'found' ? lengths.of(name) : undefined;
    const line = found?.value === undefined ? undefined : hintLine(found);
    const range = searchOf(name);
    const lines = line ? [line] : range ? otherValueLines(range, unitOf(name)) : [];
    const html = (l: Line): string => l.map((s) => labelOf(s) ?? escapeHtml(s.text)).join('');
    return lines.length ? lines.map(html).join(' ') : undefined;
  };
  /** The lengths given to the search, in the order they are found. */
  const givenLengths = $derived(
    lengths.order.flatMap((n) => cfg.params.find((p) => p.name === n && finds(p)) ?? []),
  );
  /** The lengths on screen that are not the ones now looked for, as prose names them. */
  const earlier = $derived.by((): string => {
    const values = andWords(givenLengths.map((p) => lengthText(lengths.before(p.name) ?? NaN)));
    if (givenLengths.length > 1) return `${values}, the lengths before your edit`;
    return `${values}, ${givenLengths[0]?.found ? 'the length before your edit' : 'the length you typed'}`;
  });
  /** The lengths given to the search, as prose names them: "the shortest L of ld". */
  const wantedLengths = $derived(
    andWords(givenLengths.map((p) => `the ${PREFERRED[p.prefer ?? 'min']} ${paramLabel(p)}`)),
  );
  /** The sentence in the verdict's place while the numbers wait for a length. */
  const waitingText = $derived(
    lengths.state === 'found'
      ? `Calculating the design at ${wantedLengths}.`
      : `${dragging ? 'Release the slider to find' : 'Finding'} ${wantedLengths}. The numbers below are at ${earlier}.`,
  );
  /** The sentence after the verdict where the designer stopped the search. */
  const outdatedText = $derived(
    lengths.state === 'stopped'
      ? `${capital(wantedLengths)} was not found, because the search stopped. The design is at ${earlier}.`
      : undefined,
  );
  /** The lengths that a requirement of this sheet sets, by the requirement. */
  const setsLength = $derived.by((): ReadonlyMap<string, string> => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one derivation
    const by = new Map<string, string>();
    if (waiting) return by;
    for (const n of lengths.order) {
      const id = lengths.of(n)?.by?.id;
      if (id === undefined) continue;
      const name = paramLabelOf(cfg, n);
      by.set(id, by.has(id) ? `${by.get(id)} and ${name}` : name);
    }
    return by;
  });
  /** Why a check of this sheet is not calculated, where it waits only for lengths not found. */
  const noLengthFor = (id: string): string | undefined => {
    const item = itemAt(result?.items, { kind: 'requirement', path: [], name: id });
    if (item?.status !== 'withheld' || !item.on.every((o) => o.frame === undefined && o.unfound))
      return undefined;
    // A length that waits for an earlier one is told by that one, which the search did not find.
    const missing = (name: string): string => {
      const none = lengths.of(name)?.none;
      return none?.why === 'waits' ? missing(none.on) : name;
    };
    const names = [
      ...new Set(item.on.flatMap((o) => ('name' in o ? [paramLabelOf(cfg, missing(o.name))] : []))),
    ];
    return `Not calculated, because no ${andWords(names)} was found.`;
  };
  /** Why a check gives no number, as its row says it; undefined where the fields say it all. */
  const noNumberText = (r: CheckResult): string | undefined =>
    r.status !== 'na' || !r.detail || checkSaidAtField(r.id)
      ? undefined
      : (noLengthFor(r.id) ?? r.detail);
  /** Each length of the sheet that can be given to the search, with the devices that have it. */
  const findable = $derived(findableLengths(rr.doc));
  /** What is said of a length in the words under it while it has no answer that belongs to the
   *  sheet; undefined where it has one. The ones found before it in a running search are done. */
  const findingText = (name: string): string | undefined => {
    if (lengths.state === 'none') return VERDICT_WORDS['not-calculated'];
    if (lengths.state === 'stopped') return 'out of date';
    if (lengths.state !== 'finding') return undefined;
    const now = lengths.progress?.name ?? lengths.order[0];
    const [mine, at] = [lengths.order.indexOf(name), lengths.order.indexOf(now)];
    if (mine > at) return `waits for ${paramLabelOf(cfg, lengths.order[mine - 1])}`;
    if (mine < at) return `found, and ${paramLabelOf(cfg, now)} is next`;
    return dragging ? 'waits for the slider' : `finding · ${lengths.progress?.count ?? 0} tried`;
  };
  const reasonLines = $derived.by((): readonly Line[] => {
    if (unfound?.none && unfoundText && shownVerdict?.verdict === 'undetermined') {
      const { none } = unfound;
      if (file) {
        const why = claimLines(unfound, findWords);
        for (const l of why) DETAIL.add(l);
        const simulate = simulateClause(unfound);
        const lead = simulate ? `${unfoundText} · ${lineText(simulate)}` : `${unfoundText}.`;
        return [[{ kind: 'text', text: lead }], ...why];
      }
      // A sheet without a circuit has all of its reasons at the length itself.
      const why = none.why === 'no-answer' ? (none.by.reason ?? []) : [];
      return [[{ kind: 'text', text: `${unfoundText}.` }], ...why];
    }
    const { items, rangeEnds } = homeRun?.result ?? {};
    return reasonOf(
      untoldAtField(promptedVerdict(shownVerdict)),
      items,
      rangeEnds,
      byValues ? saidByLine : undefined,
    );
  });
  /** The run on screen when it started and did not complete: its values are partial. */
  const partialRun = $derived(
    refRun && refRun.state === 'not-evaluated' && refRun.result ? refRun : undefined,
  );
  /** The verdict sentence's opening: as many of the reason's first lines as read as one
   *  sentence (about two lines of text), stopping before a finding's detail; the rest follow
   *  under it in the row size. */
  const LEAD_CHARS = 200;
  const splitLead = (lines: readonly Line[]): [readonly Line[], readonly Line[]] => {
    let n = 0;
    let i = 0;
    for (; i < lines.length; i++) {
      const len = lineText(lines[i]).length;
      if (i > 0 && (n + len > LEAD_CHARS || DETAIL.has(lines[i]))) break;
      n += len;
    }
    return [lines.slice(0, i), lines.slice(i)];
  };
  /** A range end's sentence inside its own chip, which already names the end in its readable form
   *  ("CM_dc = 1 V"): the end's bare name ("CM_dc=lo") is left out, and the space it held with it. */
  const unnamedEnd = (l: Line, name: string): Line => {
    const k = l.findIndex((s) => s.kind !== 'text' && s.text === name);
    if (k < 0) return l;
    const before = l[k - 1];
    return [
      ...l.slice(0, Math.max(0, k - 1)),
      ...(before ? [{ ...before, text: before.text.replace(/ $/, '') }] : []),
      ...l.slice(k + 1),
    ];
  };
  /** A line set inside a chip after a name: its opening word in lower case where it opens with
   *  plain text ("range end … is not calculated"); a name keeps its case. */
  const lowerLead = (l: Line): Line => {
    const [first, ...rest] = l;
    if (first?.kind !== 'text' || !first.text) return l;
    return [{ ...first, text: first.text.charAt(0).toLowerCase() + first.text.slice(1) }, ...rest];
  };
  /** The status colour of a verdict word: the shared glyph classes. */
  const WORD_CLASS: Record<string, string> = {
    'v-ok': 'ok',
    'v-fail': 'fail',
    'v-proved': 'fail',
    'v-near': 'near',
    'v-open': 'und',
    'v-none': 'no',
  };
  const wordClass = (v: ShownVerdict | undefined): string => WORD_CLASS[lookOf(v).cls];
  /** The values the run imposed instead of solving, each in the core's words. */
  const imposedLines = $derived(
    distinct(
      (shownVerdict?.imposed ?? []).flatMap((ref) => {
        const item = itemAt(result?.items, ref);
        return item ? findingLines(describeItem(item)) : [];
      }),
    ),
  );
  /** An item's own text, as one string: a title for the place that shows the item. */
  const itemTitle = (item: Item | undefined): string | undefined =>
    item && item.status !== 'ok'
      ? findingLines(describeItem(item)).map(lineText).join(' ')
      : undefined;
  /** A top-level value of the result by its name: an equation's value, or a solved param's. */
  const valueItem = (name: string): Item | undefined =>
    result?.items?.find(
      (i) => !i.path.length && i.name === name && (i.kind === 'value' || i.kind === 'search'),
    );
  /** Whether a value has no number to show: its item is withheld, or failed with no number. */
  const noNumber = (name: string): boolean => {
    const item = valueItem(name);
    return item !== undefined && !hasNumber(item);
  };
  /** The key a row on screen is found by, for a name in an item text that names it. */
  const itemKey = (ref: ItemRef): string =>
    ref.path.length ? `block:${ref.path.join('/')}` : `${ref.kind}::${ref.name}`;
  /** The path of every block card the panel draws, nested blocks included. */
  const blockPaths = (
    blocks: readonly SheetBlockReport[] | undefined,
    at: string[] = [],
  ): string[][] =>
    (blocks ?? []).flatMap((b) => [[...at, b.name], ...blockPaths(b.blocks, [...at, b.name])]);
  /** The headroom of each transistor that must be in saturation, the least first, over every point
   *  measured. */
  const headrooms = $derived(refKey ? headroomOfRuns(runs, refKey) : []);
  /** What the row for saturation is found by: the check of the sheet's own transistor, whichever
   *  transistor the row shows. */
  const SATURATION: ItemRef = { kind: 'requirement', path: [], name: REGION_CHECK_ID };
  /** The width of each transistor against the smallest width of its table, the smallest margin first.
   *  The sizes are the same at every point measured. */
  const widths = $derived(result ? widthsOf(result) : []);
  /** What the row for the smallest width is found by. */
  const SMALLEST_WIDTH: ItemRef = { kind: 'requirement', path: [], name: MIN_WIDTH_CHECK_ID };
  /** The row that stands for this check of every transistor, where the check has one. */
  const sharedRow = (r: CheckResult): ItemRef | undefined =>
    r.region === 'saturation' ? SATURATION : r.minWidth ? SMALLEST_WIDTH : undefined;
  /** The same, for a check by its tree key. */
  const sharedRowOf = (id: string): ItemRef | undefined =>
    headrooms.some((d) => d.id === id)
      ? SATURATION
      : widths.some((d) => d.id === id)
        ? SMALLEST_WIDTH
        : undefined;
  /** Whether a check by its tree key is that of a transistor's width. */
  const ofWidth = (id: string): boolean => sharedRowOf(id) === SMALLEST_WIDTH;
  /** What follows the name of a width that is too small, at a corner that has no other miss. */
  const SAME_WIDTH = ', the same at every corner';
  /** The items a name in a text can link to: the rows this panel draws for them. */
  const linkable = $derived(
    new Set([
      ...cfg.equations.map((e) => itemKey({ kind: 'value', path: [], name: e.name })),
      ...cfg.params.map((p) =>
        itemKey({ kind: engineSolved(p) ? 'search' : 'value', path: [], name: p.name }),
      ),
      ...(result?.checks ?? []).map((c) => itemKey({ kind: 'requirement', path: [], name: c.id })),
      ...(headrooms.length ? [itemKey(SATURATION)] : []),
      ...(widths.length ? [itemKey(SMALLEST_WIDTH)] : []),
      ...blockPaths(result?.blocks).map((path) => itemKey({ kind: 'sheet', path, name: '' })),
    ]),
  );
  /** The card of a transistor, by its block path. */
  const cardOf = (device: string): ItemRef => ({
    kind: 'sheet',
    path: device.split('.'),
    name: '',
  });
  let root = $state<HTMLElement>();
  const inSheet = (attribute: string, value: string): HTMLElement | null | undefined =>
    root?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(value)}"]`);
  /** Brings a row into view, and marks it for a moment. The tab and the column that hold the row open
   *  first. With `hasFocus`, the row's field takes the keyboard focus. */
  async function showRow(row: HTMLElement | null | undefined, hasFocus = false): Promise<void> {
    if (!row) return;
    // The line under the title and the names of the limits stand in the Viewer too.
    viewer?.showSheet(id);
    const pane = row.closest<HTMLElement>('[data-pane]')?.dataset.pane as Tab | undefined;
    if (pane) tab = pane;
    const column = row.closest<HTMLElement>('[data-column]')?.dataset.column;
    if (column === 'design' || column === 'result') side = column;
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
  /** Brings the row that an item text names into view. */
  const goToItem = (ref: ItemRef): void => void showRow(inSheet('data-item', itemKey(ref)));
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

  // ── What the header says: the verdict of the sheet over every point, and the count of the points
  // that comply. A corner that is undetermined or was not calculated is counted as exactly that,
  // never as a pass and never as a failure.
  /** Whether a verdict passes, fails, misses by less than the table error or gives no answer, and the colour
   *  of a corner row. */
  const VERDICT_CLASS: Record<AnyVerdict | 'not-calculated', 'ok' | 'no' | 'near' | 'skip'> = {
    feasible: 'ok',
    compliant: 'ok',
    'non-compliant': 'no',
    infeasible: 'no',
    'no-operating-point': 'no',
    borderline: 'near',
    undetermined: 'skip',
    'not-calculated': 'skip',
  };
  type Point = Pick<CompliancePoint, 'verdict'>;
  /** What the numbers of a point say. A miss counts as one before it is compared with its table error. */
  const verdictOf = (pt: Point | undefined): AnyVerdict | 'not-calculated' =>
    pt?.verdict?.verdict ?? 'not-calculated';
  const classOf = (pt: Point): string => VERDICT_CLASS[verdictOf(pt)];
  const passes = (pt: Point): boolean => classOf(pt) === 'ok';
  const fails = (pt: Point): boolean => classOf(pt) === 'no';
  const isNear = (pt: Point): boolean => classOf(pt) === 'near';
  /** Whether the engine has no answer at a point: undetermined, or not calculated. */
  const noAnswer = (pt: Point): boolean => classOf(pt) === 'skip';
  /** The verdict of a point in words. */
  const misses = (pt: Point): boolean => fails(pt) || isNear(pt);
  const pointWord = (pt: Point): string => wordOf(shownAs(pt.verdict));
  const hardware = $derived(
    baseKey ? `the hardware sized at ${condText(baseKey)}` : 'the same hardware',
  );
  /** What stands beside the badge where the design is not sized at the nominal condition, or is
   *  checked at one condition only and sized at another. */
  const badgeStamp = $derived.by((): string => {
    if (!agg.base || waiting) return '';
    const at = `sized at ${condText(agg.base)}`;
    if (holding && single) return `${at}, checked at ${condText(single)}`;
    return !multi && nominalKey && !sameCondition(agg.base, nominalKey) ? at : '';
  });
  /** The verdict in a few words, and the badge's: where it is undetermined for want of a device's
   *  table, with what to load ("Undetermined: load …"). */
  const verdictWords = $derived.by((): string => {
    const load = loadContext(sheetVerdict);
    return (load ? capital : String)(wordOf(badgeVerdict)) + load;
  });
  /** Whether a clean wiring check left out a comparison of placements, of this sheet or of a block
   *  that runs its own check: placements at different voltages are a finding, so one of a clean
   *  report that is not shown to share its point was not compared. */
  const partlyChecked = (r: Pick<SheetBlockReport, 'nodes' | 'blocks'>): boolean =>
    !!r.nodes?.placements.some((p) => !p.shared) || !!r.blocks?.some(partlyChecked);
  /** The DC wiring check's verdict on the run shown, in a few words and the badge's class — none
   *  for a sheet that says it is not a circuit or names no wiring (see NodesReport.state). */
  const wiring = $derived.by((): { text: string; cls: string } | null => {
    const n = result?.nodes;
    if (!n || n.state === 'not-applicable') return null;
    if (n.state === 'not-evaluated') return { text: 'wiring not checked', cls: 'skip' };
    if (n.state === 'checked-clean')
      return partlyChecked({ nodes: n, blocks: result?.blocks })
        ? { text: 'wiring partly checked', cls: 'skip' }
        : { text: 'wiring clean', cls: 'ok' };
    return {
      text: `${n.findings} wiring ${n.findings === 1 ? 'finding' : 'findings'}`,
      cls: 'warn',
    };
  });
  /** Whether the sheet claims an operating range at all — read from the doc, so the range
   *  column is there even when no condition could be evaluated. */
  const hasRange = $derived(rangePoints(rrCut).length > 0);
  /** Corners are counted only where there is more than one: several conditions, or a declared
   *  operating range. */
  const hasCorners = $derived(agg.checkedPoints.total > 1);
  /** How many corners comply, and how many have no answer. The rest fail. */
  const complianceText = $derived.by(() => {
    const c = agg.checkedPoints;
    const rest = [
      c.borderline ? `${c.borderline} ${VERDICT_WORDS.borderline}` : '',
      c.undetermined ? `${c.undetermined} ${VERDICT_WORDS.undetermined}` : '',
      c.notCalculated ? `${c.notCalculated} ${VERDICT_WORDS['not-calculated']}` : '',
    ].filter(Boolean);
    // Where no corner was decided, the count says so rather than read as none complying.
    const head =
      c.undetermined + c.notCalculated < c.total
        ? `Complies at ${c.compliant} of ${c.total} corners`
        : `0 of ${c.total} corners decided`;
    return [head, ...rest].join(' · ');
  });

  // ── Range ends, in words. Every place a range end is shown names it the one way the core puts
  // it (rangeEndNames): the quantity and value its `set` fixes and which end of the claimed range
  // it is, read from the run on screen — never the end's bare name.
  const endNames = $derived(rangeEndNames(rrCut, result?.rangeEnds ?? []));
  const endName = (name: string): string => endNames.get(name) ?? name;
  /** A point as a reader is told it: its condition, then the range end or the design's own
   *  operating point. */
  const pointName = (key: ConditionKey, rangeEnd: string | undefined): string =>
    `${condText(key)}, ${rangeEnd === undefined ? 'with its design values' : endName(rangeEnd)}`;
  /** The run that sized the design: what a checked condition with no design to check waits on. */
  const sizedRun = $derived(runs.find((r) => r.design === 'sized')?.result);
  /** Whether there is a sized design. Without one no number has a table error. */
  const sizedDesign = $derived(!!sizedRun?.items && hasDesign(sizedRun.items));
  /** Why a point does not comply or gives no answer, the first line first: at the condition shown a
   *  range end reads as its chip does, and every other point reads the core's text for it. */
  const pointLines = (r: ConditionRun, pt: CompliancePoint): readonly Line[] => {
    const here = refKey !== undefined && sameCondition(r.key, refKey);
    const e = here ? result?.rangeEnds?.find((x) => x.name === pt.rangeEnd) : undefined;
    if (e) return rangeEndLines(e);
    const closed = closedIn(r);
    if (r.state === 'not-evaluated' && closed.length) {
      const text = `${capital(notOpen(closed))}, so this condition has no result.`;
      const others = r.issues.filter((i) => !closed.includes(i));
      const line: Line = [{ kind: 'text', text }];
      return others.length ? [line, ...linesFor({ ...r, issues: others }, 0)] : [line];
    }
    return linesFor(r, r.points.indexOf(pt));
  };
  const notOpen = (closed: readonly ConditionIssue[]): string =>
    closed.length === 1
      ? `the table of ${devicesOf(closed)} is not open`
      : `the tables of ${devicesOf(closed)} are not open`;
  const devicesOf = (issues: readonly ConditionIssue[]): string =>
    andWords([...new Set(issues.flatMap((i) => ('device' in i ? [i.device] : [])))]);
  /** The core's text for a point of a run. */
  const linesFor = (run: ConditionRun, index: number): readonly Line[] =>
    pointReason({
      run,
      index,
      device: primary,
      doc: rr.doc,
      nameBinding: describeBinding,
      base: sizedRun,
    }).lines;
  /** The corners with no answer, where they leave the verdict undetermined although the design has
   *  its answer where it is sized. The ones of a condition that share a reason are said once, and by
   *  the condition alone where every point of it does. */
  const openPoints = $derived.by(
    (): {
      where: string;
      at: ErrorPoint;
      lines: readonly Line[];
      verdict: CompliancePoint['verdict'];
    }[] => {
      if (sheetVerdict !== 'undetermined' || !homeRun || noAnswer(homeRun.points[0])) return [];
      return runs.flatMap((r) => {
        const place = ({ rangeEnd }: CompliancePoint): string =>
          several ? inLine(worstAt(r.key, rangeEnd)) : endName(rangeEnd ?? '');
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- grouping scratch, discarded on return
        const groups = new Map<string, { pts: CompliancePoint[]; lines: readonly Line[] }>();
        for (const pt of r.points.filter(noAnswer)) {
          const [first = [], ...rest] = pointLines(r, pt);
          // The place is said beside the reason.
          const lead = pt.rangeEnd === undefined ? first : unnamedEnd(first, pt.rangeEnd);
          const g = groups.get(lineText(lead)) ?? { pts: [], lines: [lead, ...rest] };
          g.pts.push(pt);
          groups.set(lineText(lead), g);
        }
        const absent = absentTables(r);
        return [...groups.values()].map(({ pts, lines }) => ({
          where:
            pts.length === r.points.length ? inLine(condText(r.key)) : andWords(pts.map(place)),
          at: {
            key: r.key,
            ...(pts[0].rangeEnd === undefined ? {} : { rangeEnd: pts[0].rangeEnd }),
          },
          lines: absent ? [absent, ...lines] : lines,
          verdict: absent ? undefined : pts[0].verdict,
        }));
      });
    },
  );
  /** The devices that have no table at a condition, in a few words that follow its name. */
  const absentTables = (r: ConditionRun): Line | undefined => {
    const absent = (r.state === 'not-evaluated' ? r.issues : []).filter(
      (i) => i.kind === 'absent-condition' && i.missing === 'condition',
    );
    if (!absent.length) return undefined;
    const closed = closedIn(r);
    const text =
      closed.length === absent.length
        ? `${notOpen(closed)} there`
        : `no table of ${devicesOf(absent.filter((i) => !closed.includes(i)))} there`;
    return [{ kind: 'text', text }];
  };
  /** The first corner where the sized design has no operating point. The line names it where no
   *  requirement fails with a value. Where the circuit has to hold a voltage, `text` gives it. */
  const noPointAt = $derived.by(
    (): { where: string; text?: Line; lines: readonly Line[] } | undefined => {
      for (const r of runs)
        for (const pt of r.points)
          if (fails(pt) && stopOf(pt.verdict))
            return {
              where: several ? inLine(worstAt(r.key, pt.rangeEnd)) : endName(pt.rangeEnd ?? ''),
              text: noPointLine(pt.verdict!),
              lines: pointLines(r, pt),
            };
      return undefined;
    },
  );
  /** What else can give such a corner an operating point, in a sheet file. The input that has to hold a voltage
   *  can't, so another one is named. */
  const mayGiveOne = $derived.by((): Line | undefined => {
    if (!noPointAt || !rows || sheetVerdict !== 'non-compliant' || byValues) return undefined;
    const text = (text: string) => ({ kind: 'text', text }) as const;
    // The other input of a differential pair has a name that says enough. Other voltages have none.
    const [input, ...others] = rows.outside.filter((row) => row.use === 'input' && row.nodes);
    if (!noPointAt.text || !input || others.length)
      return [text('Another supply or input voltage may give one.')];
    const name = { kind: 'name', text: nodeVoltageName(input.nodes![0]) } as const;
    return [text('Another supply or '), name, text(' may give one.')];
  });
  /** Whether `Find how far each can go` has a value to change. It changes only a value with a name. */
  const canFindReach = $derived(!!rows?.outside.some((row) => row.param !== undefined));
  /** The first point that is borderline because no search finds a result, although the table error allows one.
   *  A borderline requirement has a design, so the line gives its values instead. */
  const nearProof = $derived.by((): { text: Line; lines: readonly Line[] } | undefined => {
    if (sheetVerdict !== 'borderline' || byValues) return undefined;
    const allows = ', but the table error allows one';
    for (const r of runs)
      for (const pt of r.points) {
        if (!isNear(pt)) continue;
        const lines = pointLines(r, pt);
        const where = several ? inLine(worstAt(r.key, pt.rangeEnd)) : endName(pt.rangeEnd ?? '');
        const none = pt.verdict?.failed.find((f) => f.cause.kind !== 'fails');
        const isSized = r.design === 'sized' && pt.rangeEnd === undefined;
        const text: Line =
          (isSized && noPointLine(pt.verdict!)) ||
          (isSized && none
            ? [
                { kind: 'text', text: 'no ' },
                { kind: 'name', text: none.name, ref: none },
                { kind: 'text', text: ` found${allows}` },
              ]
            : [
                {
                  kind: 'text',
                  text: `${VERDICT_WORDS['no-operating-point']} found at ${where}${allows}`,
                },
              ]);
        return { text, lines };
      }
    return undefined;
  });
  /** What settles a borderline verdict: a transistor to simulate at its length, the whole design, or a point
   *  that the table needs. */
  const nearHint = $derived.by((): { text: string; isDesign: boolean } | undefined => {
    if (sheetVerdict !== 'borderline') return undefined;
    const at = byValues ? missed[0].at : undefined;
    const points = runs.flatMap((r) =>
      r.points.filter(
        (pt) =>
          isNear(pt) && (!at || (sameCondition(r.key, at.key) && pt.rangeEnd === at.rangeEnd)),
      ),
    );
    const source = points.map((pt) => sourceOfMiss(pt.verdict!)).find((x) => x);
    return (
      source && { text: lineText(simulateHint(source)), isDesign: source.simulate === 'design' }
    );
  });
  /** Where the verdict was asked, after its word: at how many of several conditions, else the one
   *  condition, or the corners that leave it open. */
  const verdictPlace = $derived.by((): string => {
    const count = (of: (r: ConditionRun) => boolean): string =>
      ` at ${runs.filter(of).length} of ${runs.length} conditions`;
    if (openPoints.length) return ` at ${openPoints[0].where}`;
    if (several && sheetVerdict === 'feasible') return count((r) => r.points.every(passes));
    if (several && sheetVerdict === 'non-compliant') return count((r) => r.points.some(fails));
    if (several && sheetVerdict === 'borderline') return count((r) => r.points.some(isNear));
    const at = agg.base ?? homeRun?.key ?? (file && (baseKey ?? keys[0]));
    return at ? ` at ${inLine(condText(at))}` : '';
  });
  /** Where a check is tightest, as its column writes it: the condition, and the range end when it
   *  is one. */
  const worstAt = (key: ConditionKey, rangeEnd: string | undefined): string =>
    rangeEnd === undefined ? condText(key) : `${condText(key)}, ${endName(rangeEnd)}`;
  /** Where the headroom of a transistor is least. The one condition on the page is not repeated. */
  const headroomAt = ({ key, rangeEnd }: { key: ConditionKey; rangeEnd?: string }): string =>
    several ? worstAt(key, rangeEnd) : rangeEnd === undefined ? 'design point' : endName(rangeEnd);
  /** A check id as shown: one qualified by a range end (`CM_dc=lo@sr-spec`) names the end. */
  const checkIdText = (id: string): string => {
    const at = id.indexOf(RANGE_END_SEP);
    return at < 0
      ? checkLabelOf(rr.doc, id)
      : `${checkLabelOf(rr.doc, id.slice(at + RANGE_END_SEP.length))} at ${endName(id.slice(0, at))}`;
  };
  /** The one reason that every point of a condition gives where the engine ran none of them. */
  const sharedReason = (r: ConditionRun): Line | undefined => {
    if (r.result) return undefined;
    const whys = r.points.map((pt) => pointLines(r, pt)[0]);
    const [first] = whys;
    return first && whys.every((l) => l && lineText(l) === lineText(first)) ? first : undefined;
  };
  /** One point's verdict, with why in a sentence. */
  const pointText = (r: ConditionRun, pt: CompliancePoint): string => {
    const [why] = pointLines(r, pt);
    return `${capital(pointWord(pt))}.${why ? ` ${lineText(why)}` : ''}`;
  };
  /** The compliance badge's tooltip: what compliance is, then every point that does not comply,
   *  has no answer or was not run, each named where it is. */
  const complianceTitle = $derived(
    [
      CONTROL_HELP.compliance,
      ...runs.flatMap((r) =>
        r.points
          .filter((pt) => !passes(pt))
          .map((pt) => `${pointName(r.key, pt.rangeEnd)}: ${pointText(r, pt)}`),
      ),
    ].join('\n\n'),
  );
  /** Where each check comes closest to failing, over every point measured — a column of the
   *  check rows whenever there is more than one point to read. */

  /** How many points a check's worst value is taken over: those whose margins were read, not those
   *  that were not run or gave no answer. */
  const measuredCorners = $derived(agg.marginPoints.read);
  const worstByCheck = $derived(hasCorners ? worstPointByCheck(runs) : null);
  /** The transistors whose headroom is not known at any point. */
  const noHeadroom = $derived(headrooms.filter((d) => !d.worst));
  /** A transistor of the list by its path, and the sheet's own in words. */
  const transistor = (device: string): string => device || 'this sheet’s device';
  /** The rows of one group of the checks. Every transistor that must be in saturation has one such
   *  check, so one row stands for all of them, with the check of the one that has the least headroom.
   *  The smallest width has such a row too, with the narrowest transistor. A check in a block has its
   *  tree key as its id. */
  const checkRows = (res: SheetResult, physical: boolean): CheckResult[] => {
    const own = res.checks.filter(
      (r) => (r.kind === 'physical') === physical && !shownByInputRange(r),
    );
    if (!physical) return own;
    const all = treeCheckResults(res);
    const shared = [headrooms[0], widths[0]].flatMap((d): CheckResult[] => {
      const check = d && all.get(d.id);
      return check ? [{ ...check, id: d.id }] : [];
    });
    return [...shared, ...own.filter((r) => !shared.some((s) => sharedRow(s) === sharedRow(r)))];
  };
  /** The name that a row is found by. */
  const rowItem = (r: CheckResult): string =>
    itemKey(sharedRow(r) ?? { kind: 'requirement', path: [], name: r.id });

  /** Whose hardware the row measured: the run that sized the design, or that design checked at
   *  another condition, named by where it was sized. */
  const sizedWords = (r: ConditionRun): string =>
    r.design === 'sized' || !baseKey ? 'sized here' : `sized at ${condText(baseKey)}`;
  /** A checked point can have a verdict where some of its numbers are missing. It has its sizes too. */
  const designCell = (r: ConditionRun): string =>
    r.state === 'evaluated' || (r.design === 'checked' && !noAnswer(r.points[0]))
      ? sizedWords(r)
      : '';
  /** A condition's verdict: the worst of its own points (conditionVerdict). */
  const rowVerdict = (r: ConditionRun): ShownVerdict => shownAs(conditionVerdict(r));
  /** How many of the row's corners comply — the design point and each range end, the same
   *  corners the count beside the selection holds: the count before "corners comply", or '' where the row has
   *  no range ends. */
  const rowCornerCount = (r: ConditionRun): string =>
    r.points.length < 2 ? '' : `${r.points.filter(passes).length} of ${r.points.length}`;
  /** The range cell's tooltip: each range end of the row, named, with its answer. */
  const rangeTitle = (r: ConditionRun): string =>
    r.points
      .slice(1)
      .map((pt) => `${endName(pt.rangeEnd ?? '')}: ${pointText(r, pt)}`)
      .join('\n');
  const runClass = (r: ConditionRun): string => {
    const v = conditionVerdict(r);
    return v?.notCompared ? '' : VERDICT_CLASS[v?.verdict ?? 'not-calculated'];
  };
  /** A condition as the corner table writes it: its corner, then its temperature. */
  const condCell = (key: ConditionKey): string => {
    const parts = Object.entries(key).map(([k, v]) => conditionPartText(k, v));
    return parts.length ? parts.join(CONDITION_SEP) : condText(key);
  };
  /** What a row reports: the check that binds at the design point, where its margin was read
   *  there (pointCheck), and the range end that fails worst, else the one that misses worst within its table
   *  error, else the first with no verdict that passes. An end that fails on a width alone repeats the design point, so the row leaves it out. */
  const rowPoints = (r: ConditionRun) => {
    const ends = r.points
      .map((pt, i) => ({ pt, at: pt.rangeEnd === undefined ? undefined : pointCheck(r, i) }))
      .filter(({ pt, at }) => pt.rangeEnd !== undefined && !passes(pt) && !(at && ofWidth(at.id)));
    const failing = ends
      .filter((e) => misses(e.pt) && e.at)
      .sort(
        (x, y) => Number(isNear(x.pt)) - Number(isNear(y.pt)) || x.at!.marginPct - y.at!.marginPct,
      );
    return { centre: pointCheck(r, 0), end: failing[0] ?? ends[0] };
  };
  /** Whether a row's own point has no margin to report, so that the row gives the reason. */
  const unread = (r: ConditionRun): boolean => !passes(r.points[0]) && !pointCheck(r, 0);
  /** That no operating point of a circuit with fixed sizes was found at a condition. */
  const noPointIn = ({ points: [{ verdict }] }: ConditionRun): Line | undefined =>
    verdict && noPointLine(verdict);
  /** The row's detail in one line. The verdict has its own cell, so a condition with no margin to
   *  read gives its reason here, and any other gives its margins. The rest of the reason is one
   *  click away (runDetail). */
  const runSummary = (r: ConditionRun): { text: string; within?: CheckMarks['within'] }[] => {
    const load = r.design === 'sized' ? loadContext(r.result?.verdict?.verdict) : '';
    if (load) return [{ text: `${capital(VERDICT_WORDS.undetermined)}${load}` }];
    if (unread(r)) {
      const why = noPointIn(r) ?? pointLines(r, r.points[0])[0];
      return why ? [{ text: lineText(why) }] : [];
    }
    const { centre, end } = rowPoints(r);
    /** A check with its margin, and the table error of that margin where it is the larger. */
    const margin = (c: NamedMargin, rangeEnd?: string, lead = '') => {
      if (r.design !== 'sized' && ofWidth(c.id))
        return { text: `${lead}${checkIdText(c.id)}${SAME_WIDTH}` };
      const within = withinAt({ key: r.key, rangeEnd }, c.id);
      return {
        text: `${lead}${checkIdText(c.id)} ${within?.margin ?? checkMarginText(c)}`,
        within,
      };
    };
    const lead = end ? `${endName(end.pt.rangeEnd ?? '')}: ` : '';
    return [
      ...(!end
        ? []
        : end.at && misses(end.pt)
          ? [margin(end.at, end.pt.rangeEnd, lead)]
          : [{ text: `${lead}${pointWord(end.pt)}` }]),
      ...(centre ? [margin(centre, undefined, end ? 'with its design values: ' : '')] : []),
      ...pointCounts(r),
    ];
  };
  /** How many operating points the circuit has at a condition, where it has several. */
  const pointCounts = ({ result }: ConditionRun): { text: string }[] => {
    const n = result?.operatingPoints?.points.length;
    return n ? [{ text: `${n} operating points` }] : [];
  };
  /** The note a run that held the design carries for each device whose current it held as an
   *  ideal source (RangeEndReport / ConditionRun `assumedSource`): that device's givens name
   *  neither a width nor a current, so the current is held by assumption, not by anything the
   *  sheet authors. */
  const assumedSourceNotes = (paths: readonly string[] | undefined): string[] =>
    paths?.length
      ? [
          `≈ the current of ${paths.map(deviceName).join(', ')} is taken as an ideal source: ` +
            `${paths.length === 1 ? 'its sizing inputs name' : 'their sizing inputs name'} neither a width nor ` +
            `a current, so nothing on the sheet says where the current comes from — state one ` +
            `to model the real source`,
        ]
      : [];
  /** A row's notes. On a held row: that its figures rest on a gate at its design-point value — the
   *  warning a range-end chip carries in its tooltip, here on the row of the condition it was held
   *  at — and on a current held as an ideal source. On any row: where its noise figures come from,
   *  when that is not what the noise line above the detail says (rowNoiseNotes). */
  const rowNotes = (r: ConditionRun): string[] =>
    r.design === 'checked'
      ? [
          ...(r.result?.warnings ?? [])
            .filter((w) => w.rule === 'sheet-ideal-bias')
            .map((w) => `≈ ${w.message}`),
          ...assumedSourceNotes(r.state === 'evaluated' ? r.assumedSource : undefined),
          ...rowNoiseNotes(r),
        ]
      : rowNoiseNotes(r);
  /** The rest of a row's reason, behind its "why": the detail and the fix of the condition's own
   *  reason, or the whole reason of the range end that the row names with no margin. */
  const runDetail = (r: ConditionRun): readonly Line[] => {
    if (unread(r)) return pointLines(r, r.points[0]).slice(noPointIn(r) ? 0 : 1);
    const { end } = rowPoints(r);
    return end && !end.at ? pointLines(r, end.pt) : [];
  };

  // ── The corner selection control. It edits the bench's one selection (bench.setCorners), so
  // every panel, the sweep, the map and the sensitivity view read the same corners. A condition
  // the selection names that is no longer loaded stays listed and selectable: it is answered as
  // not evaluated, never dropped from the question.
  const namedList = $derived<readonly ConditionKey[]>(
    selection.conditions === 'all' ? [] : selection.conditions,
  );
  const conditionOptions = $derived.by(() => {
    const out = conditions.map((key) => ({ key, absent: false }));
    for (const key of namedList)
      if (!conditions.some((k) => sameCondition(k, key))) out.push({ key, absent: true });
    return out.map((o) => ({ ...o, on: namedList.some((k) => sameCondition(k, o.key)) }));
  });
  const setSelection = (patch: Partial<CornerSelection>): void => {
    const next = { ...selection, ...patch };
    if ('base' in patch && patch.base === undefined) delete (next as { base?: ConditionKey }).base;
    bench.setCorners(next);
  };
  const conditionMode = $derived(
    selection.conditions === 'all' ? 'all' : selection.conditions.length ? 'chosen' : 'base',
  );
  /** The three answers to "check at", in the order the control shows them. */
  const CONDITION_MODES = ['base', 'chosen', 'all'] as const;
  function setConditionMode(mode: string): void {
    if (mode === 'all') setSelection({ conditions: 'all' });
    else if (mode === 'base') setSelection({ conditions: [] });
    else {
      // Choosing starts from the condition the design is sized at, or the first held one when no
      // condition is the nominal, so the list is never empty and the choice holds.
      const first = baseKey ?? conditions[0];
      setSelection({ conditions: first ? [first] : [] });
    }
  }
  const toggleCondition = (key: ConditionKey): void =>
    setSelection({
      conditions: namedList.some((k) => sameCondition(k, key))
        ? namedList.filter((k) => !sameCondition(k, key))
        : [...namedList, key],
    });
  /** The operating axes and named range ends this sheet declares. The selection stores the ones
   *  the designer left out, so an axis added later counts until it is left out in its turn. */
  const sheetAxes = $derived((rr.doc.operatingAxes ?? []).map((a) => a.param));
  /** The head of the corner table's range column: the operating axes it reads. */
  const cornerAxesWords = $derived(sheetAxes.join(', '));
  const cornerAxesHead = $derived(cornerAxesWords ? `${cornerAxesWords} corners` : 'Range ends');
  const sheetEnds = $derived((rr.doc.operatingRange ?? []).map((e) => e.name));
  const toggleOut = (list: readonly string[], name: string): string[] =>
    list.includes(name) ? list.filter((n) => n !== name) : [...list, name];
  /** This sheet's axes and named ends the selection leaves out, said beside the count. */
  const leftOut = $derived([
    ...sheetAxes
      .filter((a) => selection.excludeAxes.includes(a))
      .map((a) => `${a} stays at its design value`),
    ...sheetEnds.filter((n) => selection.excludeEnds.includes(n)).map((n) => `${n} is not checked`),
  ]);
  /** A param with its value at a point: `VDD = 1.62 V`. */
  const paramAt = (name: string, v: number): string =>
    `${name}${UNIT_SPACE}=${UNIT_SPACE}${formatQuantity(v, cfg.params.find((q) => q.name === name)?.unit)}`;
  /** The design point as the corners list names it: with the value each operating axis took in
   *  the run on screen. */
  const designPointName = (values: Record<string, number>): string =>
    [
      'design point',
      ...sheetAxes.flatMap((a) => (Number.isFinite(values[a]) ? [paramAt(a, values[a])] : [])),
    ].join(', ');
  /** The verdict a corner chip reads. */
  const cornerVerdict = (pt: CompliancePoint | undefined): ShownVerdict =>
    waiting ? 'not-calculated' : shownAs(pt?.verdict);
  /** An operating axis's ends and its design value (`VDD at 1.62 V, 1.8 V (design) and 1.98 V`):
   *  an end typed as a number or as a param the engine does not solve reads that value; any other
   *  end is quoted as typed. */
  const axisEndsText = (param: string): string => {
    const a = (rr.doc.operatingAxes ?? []).find((x) => x.param === param);
    if (!a) return param;
    const unit = cfg.params.find((p) => p.name === param)?.unit;
    const at = (expr: string): string => {
      const text = String(expr).trim();
      const n = text === '' ? NaN : Number(text);
      const p = shownParam(text);
      const v = Number.isFinite(n) ? n : p && !engineSolved(p) ? p.value : NaN;
      return Number.isFinite(v) ? formatQuantity(v, unit) : text;
    };
    // The design value is a corner too, the one between the ends: named so the values beside the
    // count are the corners it counts.
    const own = shownParam(param);
    const design = result?.values[param] ?? (own && !engineSolved(own) ? own.value : NaN);
    const mid = Number.isFinite(design) ? `, ${formatQuantity(design, unit)} (design)` : '';
    return `${param} at ${at(a.lo)}${mid} and ${at(a.hi)}`;
  };
  // ── The operating range editor. It writes operatingAxes, each end kept as the text typed, and
  // leaves the named ends as they are; the params it offers, the order and the count are the
  // core's (axisEligible, axisOrder, rangePoints), so the editor cannot disagree with the engine.
  const axisChoices = $derived(cfg.params.filter(axisEligible).map((p) => p.name));
  const ownAxes = $derived<readonly SheetAxis[]>(cfg.operatingAxes ?? []);
  const axisPlan = $derived(axisOrder(cfg));
  const ownPoints = $derived(rangePoints(cfg).length);
  function setAxes(axes: readonly SheetAxis[]): void {
    const next: SheetDoc = { ...storedDoc, operatingAxes: [...axes] };
    if (!axes.length) delete next.operatingAxes;
    onChange(next);
  }
  /** Whether the range editor is open: open at first when the sheet declares axes, then the
   *  designer's to open and close. */
  let rangeOpen = $state(untrack(() => ownAxes.length > 0));
  function addAxis(): void {
    const free = axisChoices.find((n) => !ownAxes.some((a) => a.param === n));
    if (!free) return;
    const at = String(shownParam(free)?.value ?? 0);
    setAxes([...ownAxes, { param: free, lo: at, hi: at }]);
  }
  const editAxis = (i: number, patch: Partial<SheetAxis>): void =>
    setAxes(ownAxes.map((a, k) => (k === i ? { ...a, ...patch } : a)));
  const dropAxis = (i: number): void => setAxes(ownAxes.filter((_, k) => k !== i));

  /** How many corners the selection asks about on this sheet (cornersOf, through the run). */
  const cornerCount = $derived(asked?.corners.length ?? 0);
  // The control appears once there is a choice to make, and stays visible whenever the selection
  // is not the default one: a saved selection the user cannot see is a setting they cannot undo.
  const showCornerCtl = $derived(
    conditions.length > 1 ||
      sheetAxes.length > 0 ||
      sheetEnds.length > 0 ||
      conditionMode !== 'base' ||
      selection.base !== undefined,
  );

  // The picker deliberately does NOT preview feasibility. A verdict at a sheet's shipped
  // defaults says nothing about whether that topology can meet YOUR spec — the defaults are
  // someone else's operating point — so a ✓/✗ there reads as a recommendation while
  // carrying no information about the design in front of you. Answering it honestly means
  // searching each sheet's choice space against the entered spec, which is a different
  // feature (see the topology picker in the roadmap), not a decoration on a dropdown.

  // ── The line under the title, for a design with a decided verdict: values, and no sentence.
  /** Every requirement and advisory target that is missed, the one to name first at the front. */
  const missed = $derived(missedChecks(runs));
  /** The requirement that is closest to its limit, and the least headroom, over every corner
   *  measured. The line gives them where nothing is missed. */
  const tightest = $derived(agg.tightest);
  const leastHeadroom = $derived(headrooms.find((d) => d.worst));
  /** The tree key of a check that an item names. */
  const keyOf = (ref: ItemRef): string => [...ref.path, ref.name].join(PATH_SEP);
  /** A check by its tree key, as a name in a text links to its row or to the card of its block. */
  const checkRef = (id: string): ItemRef => {
    const path = id.split(PATH_SEP);
    const name = path.pop() ?? id;
    return sharedRowOf(id) ?? { kind: 'requirement', path, name };
  };
  /** A condition inside the line, whose values have the dots between them. */
  const inLine = (text: string): string => text.replace(/\s·\s/g, ', ');
  /** Where a value of the line was read. The one condition on the page is not repeated. */
  const lineAt = ({ key, rangeEnd }: ErrorPoint): string | undefined =>
    several
      ? inLine(worstAt(key, rangeEnd))
      : rangeEnd === undefined
        ? undefined
        : endName(rangeEnd);
  /** Whether the line gives the values: what decides the verdict is a check that has a number. Every
   *  other verdict keeps its reason in words. */
  const byValues = $derived(
    sheetVerdict === 'feasible' ||
      ((sheetVerdict === 'non-compliant' || sheetVerdict === 'borderline') &&
        missed[0]?.critical === true),
  );
  /** Whether a check that is missed has a row on this sheet. The line names the first one, and its
   *  count leads to the others, so no reason repeats them. */
  const saidByLine = (f: ItemRef): boolean => {
    const id = keyOf(f);
    return (
      f.kind === 'requirement' &&
      missed.some((m) => keyOf(m.ref) === id) &&
      (!f.path.length || sharedRowOf(id) !== undefined)
    );
  };
  /** The table error of a miss at its point. */
  const missMarks = (m: MissedCheck, place: string): CheckMarks => {
    const id = keyOf(m.ref);
    const check = checkAt(m.at, id);
    return check ? errors.check(place, m.at, { ...check, id }, checkAs(id)) : {};
  };
  /** The marks of the miss in the line, whose reasons open under it: only where the table error is
   *  larger than the margin. */
  const lineMarks = (m: MissedCheck | undefined): CheckMarks => {
    const marks = m ? missMarks(m, 'verdict') : {};
    return marks.within ? marks : {};
  };
  /** The critical check that a corner misses. Where it misses several, the core tells which one binds. */
  const missAt = (r: ConditionRun | undefined, pt: CompliancePoint | undefined) => {
    const binding = r && pt && pointCheck(r, r.points.indexOf(pt));
    return (
      binding &&
      missedChecks([{ ...r, points: [pt] }]).find((m) => m.critical && keyOf(m.ref) === binding.id)
    );
  };
  const endMiss = (e: RangeEndReport): MissedCheck | undefined =>
    missAt(
      refRun,
      refRun?.points.find((pt) => pt.rangeEnd === e.name),
    );
  const lineReasons = $derived.by(() => {
    const { lhs, rhs } = lineMarks(missed[0]);
    return [lhs, rhs];
  });
  /** What the line says in words after the verdict and its place, and what opens from its "why". */
  /** Whether a table that is not there or a part without a law keeps numbers of a sheet file away. */
  const isStopped = $derived(
    isClosed ||
      (!!rows &&
        missingDevices.length +
          missingTypes.length +
          unchosenTypes.length +
          rows.unsupported.length >
          0),
  );
  /** The end of a statement about a point of the line: ` at ss, −40 °C` where the sheet is checked at several. */
  const atPoint = (at: ErrorPoint): string => {
    const where = lineAt(at);
    return where === undefined ? '' : ` at ${where}`;
  };
  /** The verdict that the line under the title gives the reason of, in a sheet file that nothing else stops. */
  const openVerdict = $derived(
    !rows || sheetVerdict !== 'undetermined' || openItems || isStopped
      ? undefined
      : openPoints.length
        ? openPoints[0].verdict
        : shownVerdict,
  );
  /** That a circuit with fixed sizes has no operating point, where only this keeps the verdict undetermined. */
  const noPoint = $derived(openVerdict && noPointLine(openVerdict));
  /** The values of a sheet file for which no search has a result, where only they keep the verdict
   *  undetermined. One that was found outside its range has a number, and the reason names both. */
  const noValueFor = $derived.by((): ComponentProps<typeof OpenItems>['items'] => {
    if (!rows || noPoint) return [];
    const failed = openVerdict?.failed ?? [];
    const isMissing = ({ kind, path, cause }: (typeof failed)[number]): boolean =>
      kind === 'search' && !path.length && cause.kind !== 'outside-range';
    if (!failed.every(isMissing)) return [];
    return failed.map(({ name }) => rows.itemFor(name));
  });
  const verdictParts = $derived.by((): Record<'lead' | 'rest', readonly MarkedLine[]> => {
    const marked = (lines: readonly Line[], at: ErrorPoint | undefined, place: string) =>
      lines.map((l, k) => markLine(l, at, `verdict:${place}.${k}`));
    const home = homeRun && { key: homeRun.key };
    if (byValues || isStopped) return { lead: [], rest: marked(reasonLines, home, '1') };
    if (noPointAt && sheetVerdict === 'non-compliant') return { lead: [], rest: noPointAt.lines };
    if (nearProof) return { lead: [], rest: nearProof.lines };
    const [first, ...others] = openPoints;
    // The list of the operating points says what the reason would.
    if (
      openVerdict?.failed.every((f) => f.cause.kind === 'several-points' && !f.cause.data.untried)
    )
      return { lead: [], rest: [] };
    const nLead = noPoint || noValueFor.length ? 0 : 1;
    if (first)
      return {
        lead: marked(first.lines.slice(0, nLead), first.at, '0'),
        rest: [
          ...marked(first.lines.slice(nLead), first.at, '1'),
          ...others.map(({ where, lines }): Line => [
            { kind: 'text', text: `At ${where}, the result is ${VERDICT_WORDS.undetermined}. ` },
            ...(lines[0] ?? []),
          ]),
        ],
      };
    // The values to correct take the place of the reason in the line.
    const isNamed = toCorrect.length > 0 || !!noPoint || noValueFor.length > 0;
    const [lead, rest] = isNamed ? [[], reasonLines] : splitLead(reasonLines);
    return { lead: marked(lead, home, '0'), rest: marked(rest, home, '1') };
  });
  /** What a corner chip with no reasons under it takes from the table error: the digits of its margin. */
  const cornerMarks = (m: MissedCheck): CheckMarks => ({ within: withinAt(m.at, keyOf(m.ref)) });

  // ── The Sensitivity tab: how the design moves with each choice, and how far each choice can go.
  /** A point with an undetermined verdict gives no design to step around: a change taken there would
   *  describe values the engine did not determine. The same holds where a search has no result and the table
   *  error alone allows one. */
  const undecided = $derived.by(() => {
    const v = waiting ? undefined : refRun?.points[0].verdict;
    return v?.verdict === 'undetermined' || (v?.verdict === 'borderline' && stopOf(v) !== null);
  });
  /** The check that the line under the title names first, and where it is read: what the design misses,
   *  or its tightest requirement. */
  const firstCheck = $derived.by((): { id: string; at: ErrorPoint } | undefined => {
    const [miss] = missed;
    if (miss?.fails) return { id: keyOf(miss.ref), at: miss.at };
    return tightest && { id: tightest.id, at: tightest };
  });
  /** The columns of the changes for 1 %: that check, read at the end of the operating range where it is
   *  worst, then every other requirement of the sheet at the design point. In a sheet that validation
   *  refuses, two checks can have one id, and they share a column. */
  const changeColumns = $derived.by(() => {
    const own = cfg.checks
      .filter((c) => c.kind === 'spec' || c.kind === 'advisory')
      .map((c) => c.id)
      .filter((id) => id !== firstCheck?.id);
    const { id, at } = firstCheck ?? {};
    const key = at?.rangeEnd === undefined ? id : `${at.rangeEnd}${RANGE_END_SEP}${id}`;
    // Where the design is sized (choiceHost).
    const sizedAt = baseKey ?? keys[0];
    const place = (rangeEnd?: string): string[] =>
      sizedAt ? [lineText(limitPlace({ at: { key: sizedAt, rangeEnd } }, findWords))] : [];
    return [...new Set([...(key === undefined ? [] : [key]), ...own])].map((k, i) => {
      const first = i === 0 && id !== undefined;
      const name = checkLabelOf(rr.doc, first ? id : k);
      return { id: k, name, title: [name, ...place(first ? at?.rangeEnd : undefined)].join(' · ') };
    });
  });
  /** The answered run of a design whose verdict is decided, so that a requirement can end a range. */
  const decidedRun = () => (result && !waiting && !undecided ? answeredRun : undefined);
  /** How far each value from outside the circuit can go. */
  const outsideRanges = rangeQueue({
    kind: 'worksover',
    background,
    question: decidedRun,
    failed: (kind, e) => failed(kind, e),
    answered: (kind) => answered(kind),
  });
  const choices = choiceHost({
    evaluator,
    background,
    question: decidedRun,
    check: () => (firstCheck ? changeColumns[0].id : undefined),
    sheet: () => sheetSlot,
    open: () => tab === 'sensitivity',
    needsRows: () =>
      file !== undefined &&
      tab === 'design' &&
      host.canvas.view === 'voltages' &&
      host.canvas.transistor !== undefined,
    needsSearched: () => file !== undefined && (tab === 'sweep' || viewer?.isShown(id) === true),
    failed: (kind, e) => failed(kind, e),
    answered: (kind) => answered(kind),
  });
  /** The rows of the choices. In a sheet that validation refuses, two can have one name, and they share
   *  a row. */
  const shownChoices = $derived([
    ...new Map(choiceKnobs(cfg).map((p) => [p.name, p] as const)).values(),
  ]);
  /** Opens the row or the card of a check in the Design tab, where it has one. */
  const openCheck = (id: string): (() => void) | undefined => {
    if (file) {
      const row = values.rowOf(id);
      return row === undefined ? undefined : () => void goToField(row);
    }
    const ref = checkRef(id);
    return ref && linkable.has(itemKey(ref)) ? () => goToItem(ref) : undefined;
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
        : (
            (file && comparedText(l, mapWords)) ??
            check?.text.replace(/[<>=]=/, (op) => OP_SYM[op])
          )?.replace(/\s*\*\s*/g, '·');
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

  // ── Feasibility sweep: vary one slider parameter across its range and chart every check's
  // relative margin. Only finitely-bounded params can be swept (the sweep walks [min,max]).
  /** The sheet that is swept. A choice of a sheet file without a range has the one in which the
   *  Sensitivity tab looks for its feasible values. */
  const sweptSheet = $derived.by(() => {
    const searched = file && choices.searched;
    if (!searched) return rrCut;
    const params = rrCut.params.map((p) => {
      const range = isSweepable(p) ? undefined : searched.get(p.name);
      return range ? { ...p, min: range.lo, max: range.hi } : p;
    });
    return { ...rrCut, params } as typeof rrCut;
  });
  const sweepable = $derived(
    (file ? sweptSheet : cfg).params.filter((p): p is SheetVar => isSweepable(p)),
  );
  /** Whether a parameter's slider moves in equal ratios: a range all above zero that spans a
   *  decade or more (a current, a length). */
  const logSweep = (p: SheetVar): boolean =>
    p.min !== undefined && p.max !== undefined && p.min > 0 && p.max / p.min >= 10;
  /** The span a parameter's slider covers, as its fields write values. */
  const sweepSpan = (p: SheetVar): string =>
    `${valueText(p.min ?? NaN, p.unit, p.displayUnit)} to ${valueText(p.max ?? NaN, p.unit, p.displayUnit)}`;
  // The active sweep param, ignoring a stale selection that no longer names a sweepable var.
  const active = $derived(sweep && sweepable.some((p) => p.name === sweep) ? sweep : '');
  // The chart is drawn at ONE condition: the one asked about, or — with several on the page —
  // the one picked beside the sweep control, the condition the design is sized at until another
  // is picked. Where the design is sized at that condition, each sample re-sizes it there with the
  // knob at its value. Where the panel holds a design at it (sized at the base, another
  // condition), each sample sizes the design at the base with the knob at its value and holds it
  // there, so the curves are that one design's margins at the
  // condition — the same question the condition rows answer, asked along the knob. A condition
  // that was not evaluated has no design to sweep and draws nothing; its row says why.
  let sweepPick = $state<string | null>(null);
  const sweepKey = $derived.by((): ConditionKey | undefined => {
    if (!multi) return single;
    const picked = runs.find((r) => conditionKeyId(r.key) === sweepPick)?.key;
    return picked ?? agg.base ?? runs[0]?.key;
  });
  /** Where each sample's design is sized, when that is not the chart's own condition. */
  const sweepBase = $derived(
    sweepKey && baseKey && !sameCondition(sweepKey, baseKey) ? baseKey : undefined,
  );
  // Whether each sample of the sweep is also asked at every corner of the operating range the
  // selection counts. Off by default: the range multiplies the work by the
  // number of its points, and a chart drawn with it off says the range was not checked.
  let sweepRange = $state(false);
  /** The range points the selection counts on this sheet (rangePoints of the cut sheet). */
  const rangeCount = $derived(rangePoints(rrCut).length);
  /** The quantities the corner check moves, as the controls and notes name them: the selection's
   *  operating axes, and its named range ends. */
  const cornerParams = $derived([
    ...new Set([
      ...(rrCut.operatingAxes ?? []).map((a) => a.param),
      ...(rrCut.operatingRange ?? []).flatMap((e) => Object.keys(e.set ?? {})),
    ]),
  ]);
  const cornerParamsText = $derived(
    cornerParams.length === 0
      ? 'The corner quantities'
      : cornerParams.length < 3
        ? cornerParams.join(' and ')
        : `${cornerParams.slice(0, -1).join(', ')} and ${cornerParams[cornerParams.length - 1]}`,
  );
  const stayWords = $derived(
    cornerParams.length === 1 ? 'stays at its design value' : 'stay at their design values',
  );
  /** `4 VDD and CL corners`: how many corners the check adds, and over what. */
  const cornersWords = $derived(
    `${rangeCount}${cornerParams.length ? ` ${cornerParamsText}` : ''} ${rangeCount === 1 ? 'corner' : 'corners'}`,
  );
  const sweepRun = $derived(sweepKey && runs.find((r) => sameCondition(r.key, sweepKey)));
  /** Whether there is a design to sweep: a run at the chart's condition (refused runs have none),
   *  or — when it is held — one sized at the nominal condition that was evaluated, and held
   *  here far enough to have run. A sized design that fails here still sweeps: along the knob it
   *  may come back. */
  const sweepReady = $derived.by((): boolean => {
    if (!sweepRun) return false;
    // Each sample of a sweep sizes its own design, so a run that exists — one whose own search
    // failed included — can be swept; only a refused run, which has no result, cannot.
    if (!sweepBase) return sweepRun.result !== undefined;
    const base = sweepBase;
    const sized = runs.find((r) => sameCondition(r.key, base));
    return sized?.state === 'evaluated' && sweepRun.result !== undefined;
  });
  let sweptAnswer = $state.raw<{
    answered: Answered<'sweep'>;
    sweep: ConditionSweep | null;
  } | null>(null);
  $effect(() => {
    ask(
      'sweep',
      active && !twoD && sweepKey && sweepReady
        ? {
            kind: 'sweep',
            doc: sweptSheet,
            param: active,
            at: sweepKey,
            ...(sweepBase ? { base: sweepBase } : {}),
            points: SWEEP_POINTS,
            range: sweepRange ? 'checked' : 'not-checked',
            settings: solver,
          }
        : undefined,
      (r) => (sweptAnswer = r && { answered: r.answered, sweep: r.result }),
    );
  });
  // Shown only while it answers the chart now asked for: the same param, at the same condition,
  // sized in the same place — a sweep of the previous one stays off the chart rather than being
  // drawn under the new caption.
  const swept = $derived.by((): ConditionSweep | null => {
    const job = sweptAnswer?.answered.job;
    if (!job || !sweepKey || job.param !== active || !sameCondition(job.at, sweepKey)) return null;
    if ((job.base === undefined) !== (sweepBase === undefined)) return null;
    if (job.range !== (sweepRange ? 'checked' : 'not-checked')) return null;
    return sweptAnswer?.sweep ?? null;
  });

  /** The swept param as its field shows it: in its display unit where it has one (a gain ratio
   *  in dB, a slew rate in V/µs). The sweep's values stay in SI; only what is shown converts. */
  const sweptParam = $derived(cfg.params.find((p) => p.name === active));
  // A sweep that reaches a value the display unit cannot write (a gain of zero or below has no
  // dB) is drawn and written in its own unit, as such a field reads.
  const sweptConv = $derived.by(() => {
    const c = displayConversion(sweptParam?.unit, sweptParam?.displayUnit);
    return c && (swept?.x ?? []).every((v) => Number.isFinite(c.to(v))) ? c : undefined;
  });
  /** The swept parameter's unit as its field shows it: the caption's and the axis title's. */
  const sweptUnit = $derived(sweptConv?.unit ?? swept?.unit ?? '');
  /** A swept value at the place it is drawn along the chart's x axis. */
  const shownX = (v: number): number => (sweptConv ? sweptConv.to(v) : v);
  /** A value of the swept param, as every reader writes one: with its prefix and unit, in the
   *  unit its field shows. */
  /** The swept param as the sheet names it. */
  const activeLabel = $derived(paramLabelOf(cfg, active));
  const sweptText = (v: number): string =>
    !Number.isFinite(v)
      ? '—'
      : sweptConv
        ? formatDisplay(v, sweptParam?.unit, sweptParam?.displayUnit, true, true)
        : valueWithUnit(v, spellUnit(sweptUnit));
  /** An axis title: the quantity and, where it has one, its unit in brackets. */
  const axisTitle = (name: string, unit: string): string => (unit ? `${name} (${unit})` : name);

  /** The results that can colour the map, and that the sweep offers before it has an answer. */
  const resultNames = $derived(namedResults(cfg, result ?? { values: {} }).map((r) => r.name));
  // What the sweep draws: every check's margin (''), or one named result of the sheet, by name.
  let plotPick = $state('');
  const plotNames = $derived(swept?.values.map((c) => c.name) ?? resultNames);
  // A pick holds while a new sweep is on its way, and after it where the sweep has that result.
  const plotted = $derived(!swept || plotNames.includes(plotPick) ? plotPick : '');
  /** The plotted result's curve on the sweep shown. */
  const curve = $derived(plotted ? swept?.values.find((c) => c.name === plotted) : undefined);
  const curveUnit = $derived(spellUnit(curve?.unit ?? ''));
  /** The unit a value of this sheet is calculated in, by its name. */
  const unitOf = (name: string): string | undefined =>
    (cfg.equations.find((q) => q.name === name) ?? cfg.params.find((q) => q.name === name))?.unit ??
    rows?.reader.unitOf(name);

  // ── The map of two choices: a second (×) param maps where every requirement passes when the two move
  // together. It checks exactly what the verdict checks, and it is calculated when the designer asks.
  const sweepable2 = $derived(sweepable.filter((p) => p.name !== active));
  const active2 = $derived(
    active && sweep2 && sweepable2.some((p) => p.name === sweep2) ? sweep2 : '',
  );
  const twoD = $derived(active2 !== ''); // active2 is only ever set while `active` is
  /** Why no map can be drawn: the design has no verdict, and not only because no length was found that
   *  the map moves itself. */
  const unmapped = $derived.by(() => {
    if (!undecided) return false;
    const missing = lengths.order.filter((n) => lengths.of(n)?.none);
    return !missing.length || missing.some((n) => n !== active && n !== active2);
  });
  const map = mapHost({
    question: () => (result && !waiting && !unmapped ? answeredRun : undefined),
    inputs: () => asking,
    axes: () => (twoD ? [active, active2] : undefined),
    sheet: () => cfg,
    write: typeValues,
    failed: (kind, e) => failed(kind, e),
    answered: (kind) => answered(kind),
  });
  /** What colours the map: the gate area, or a named result of the sheet. */
  let mapColour = $state('');
  const mapWords = $derived({
    ...findWords,
    checks: result ? treeCheckResults(result) : new Map<string, CheckResult>(),
  });
  /** The design on the sheet, for its mark on the map and its row beside it. */
  const mapDesign = $derived.by(() => {
    const sized = runs.find((r) => r.design === 'sized')?.result;
    const miss = missed.find((m) => m.critical);
    return {
      x: shownParam(active)?.value ?? NaN,
      y: shownParam(active2)?.value ?? NaN,
      ...(sized && answeredRun ? { area: gateArea(rr.doc, sized) } : {}),
      ...(miss ? { misses: checkLabelOf(rr.doc, keyOf(miss.ref)) } : {}),
    };
  });

  // One line per requirement and advisory check, margin as a percentage, styled by the check's kind
  // and then its order: requirements in the four series hues, 2 px; advisory checks dashed in
  // muted ink (never gate). The physical limits are one line, at each value the tightest of them.
  // Drawn bottom to top: that line, the advisory checks, then the requirements, so nothing covers
  // them. The y = 0 line is the pass line, where a check sits exactly on its limit.
  //
  // The y range is linear and FIXED at ±MARGIN_CLIP %. Checks like slew rate scale linearly with
  // the swept current and run to several thousand percent, which auto-scales every check near its
  // boundary into one flat band at y = 0 — hiding the only thing the chart is for. Past the range a
  // line runs on in a strip MARGIN_STRIP px tall beyond the cut, on a compressed scale, so a line
  // that passes by far is still drawn; the numbers are not clamped and the checks table carries
  // exact values.
  const MARGIN_CLIP = 100;
  const MARGIN_STRIP = 20;
  /** The plot's height: a third of its width, between 320 and 480 px. */
  const PLOT_ASPECT = { ratio: 1 / 3, min: 320, max: 480 } as const;
  /** The physical limits' one line: ink, solid, its own width. */
  const LIMITS_STYLE: LineStyle = { ...checkLineStyles(['physical'])[0], label: true };
  /** Where a margin line leaves the window, as its key says it: "above 100 %" or "below −100 %",
   *  both in the order the line makes them; '' where it stays inside. The chart's end labels say
   *  the same where they are drawn; the key says it always, so it carries every clip where the
   *  names fall back to it. */
  const clipsOf = (pct: readonly (number | null)[]): string => {
    const above = pct.findIndex((m) => m != null && m * 100 > MARGIN_CLIP);
    const below = pct.findIndex((m) => m != null && m * 100 < -MARGIN_CLIP);
    const said = [
      { at: above, text: `above ${MARGIN_CLIP}\u00a0%` },
      { at: below, text: `below −${MARGIN_CLIP}\u00a0%` },
    ].filter((c) => c.at >= 0);
    return said
      .sort((a, b) => a.at - b.at)
      .map((c) => c.text)
      .join(', ');
  };
  /** One style per drawn line, in the order the chart strokes them; the key reads the same. */
  const lineStyles = $derived.by((): LineStyle[] => {
    if (!swept) return [];
    if (plotted) return [{ color: SERIES[0], width: LINE.requirement, dash: null, label: true }];
    // Every drawn line is named at its end, so each can be matched to its name.
    return checkLineStyles(swept.checks.map((r) => r.kind)).map((l) => ({ ...l, label: true }));
  });
  /** The physical limits, by check index. */
  const physical = $derived(
    (swept?.checks ?? []).flatMap((r, i) => (r.kind === 'physical' ? [i] : [])),
  );
  /** The physical limits as one line: at each sample the smallest margin among them (in %) and
   *  which of them it is (an index into `physical`). Where any of them has no margin, the tightest
   *  is not known, and the line has a gap. */
  const limits = $derived.by(
    (): { values: (number | null)[]; binding: (number | null)[] } | null => {
      if (!swept || !physical.length) return null;
      const values: (number | null)[] = [];
      const binding: (number | null)[] = [];
      for (let k = 0; k < swept.x.length; k++) {
        let v: number | null = null;
        let b: number | null = null;
        for (let m = 0; m < physical.length; m++) {
          const x = swept.checks[physical[m]].marginPct[k];
          if (x == null || !Number.isFinite(x)) {
            v = b = null;
            break;
          }
          if (v == null || x < v) {
            v = x;
            b = m;
          }
        }
        values.push(v == null ? null : v * 100);
        binding.push(b);
      }
      return { values, binding };
    },
  );
  /** What the margin chart draws, bottom to top: the physical limits' one line ('limits'), the
   *  advisory checks, then the requirements; each check by its index. */
  const drawnLines = $derived.by((): (number | 'limits')[] => {
    const of = (kind: SheetCheck['kind']): number[] =>
      (swept?.checks ?? []).flatMap((r, i) => (r.kind === kind ? [i] : []));
    return [...(physical.length ? (['limits'] as const) : []), ...of('advisory'), ...of('spec')];
  });
  /** Where along the knob the engine did not calculate the design: each run of samples whose
   *  verdict is undetermined (or absent) and where none of the sheet's requirements has a margin,
   *  from the last calculated sample before it to the first after it — or to a window edge pinned
   *  between them. A sample where only some requirement could not be evaluated is not hatched. A
   *  check the problem does not touch (a block sized apart from it) keeps its line across the
   *  hatch, as the engine keeps its value. A run where a device is read beyond its table is named
   *  so, the words the window sentence uses for it. */
  const uncalculated = $derived.by((): (ChartSpan & { from: number; to: number })[] => {
    if (!swept || swept.x.length === 0) return [];
    const x = swept.x;
    const reqs = swept.checks.filter((c) => c.kind === 'spec' && !c.rangeEnd);
    const off = swept.verdicts.map(
      (v, k) => (v == null || v === 'undetermined') && reqs.every((c) => c.marginPct[k] == null),
    );
    const out: (ChartSpan & { from: number; to: number })[] = [];
    for (let i = 0; i < x.length; i++) {
      if (!off[i]) continue;
      let j = i;
      while (j + 1 < x.length && off[j + 1]) j++;
      let lo = i > 0 ? x[i - 1] : x[i];
      let hi = j + 1 < x.length ? x[j + 1] : x[j];
      let beyond = swept.outside.slice(i, j + 1).some((o) => o.length > 0);
      for (const w of swept.windows ?? []) {
        // A window that ends between the samples because the design is not calculated past it.
        if (i > 0 && w.above?.length === 0 && w.hi > lo && w.hi < x[i]) {
          lo = w.hi;
          beyond ||= (w.aboveOutside?.length ?? 0) > 0;
        }
        if (j + 1 < x.length && w.below?.length === 0 && w.lo < hi && w.lo > x[j]) {
          hi = w.lo;
          beyond ||= (w.belowOutside?.length ?? 0) > 0;
        }
      }
      if (hi > lo)
        out.push({
          lo,
          hi,
          from: i,
          to: j,
          label: beyond ? 'beyond the table' : 'not calculated',
        });
      i = j;
    }
    return out;
  });
  const chartData = $derived.by((): ChartData | null => {
    if (!swept || swept.x.length === 0) return null;
    const common = {
      spans: uncalculated.map((u) => ({
        lo: shownX(u.lo),
        hi: shownX(u.hi),
        ...(u.label ? { label: u.label } : {}),
      })),
      // A param that is a pure number reads its ticks as its field reads it: a plain number.
      xPlain: !sweptConv && isPureNumberUnit(swept.unit),
      plotAspect: PLOT_ASPECT,
    };
    const styled = (shown: LineStyle[]) => ({
      lineColors: shown.map((l) => l.color),
      lineWidth: shown.map((l) => l.width),
      lineDash: shown.map((l) => l.dash),
      endLabels: shown.map((l) => l.label),
    });
    // Drawn along the axis in the unit the param's field shows.
    const x = swept.x.map(shownX);
    // One named result: its own scale, a gap wherever a sample does not determine it.
    if (plotted)
      return curve
        ? {
            x,
            lines: [curve.y],
            lineLabels: [resultText(curve.name)],
            ...common,
            ...styled(lineStyles),
            yPlain: takesNoPrefix(curve.unit),
          }
        : null;
    const checks = swept.checks;
    const env = limits;
    const pct = (m: readonly (number | null)[]) => m.map((v) => (v == null ? null : v * 100));
    const name = (m: number | null): string => (m == null ? '' : seriesLabel(checks[physical[m]]));
    // The limits' line is named at its end by the limit that binds there.
    const lastBinding = env?.binding.findLast((b) => b != null) ?? null;
    return {
      x,
      lines: drawnLines.map((d) => (d === 'limits' ? env!.values : pct(checks[d].marginPct))),
      lineLabels: drawnLines.map((d) =>
        d === 'limits' ? 'physical limits' : seriesLabel(checks[d]),
      ),
      endLabelText: drawnLines.map((d) =>
        d === 'limits' ? name(lastBinding) || 'physical limits' : seriesLabel(checks[d]),
      ),
      ...common,
      ...styled(drawnLines.map((d) => (d === 'limits' ? LIMITS_STYLE : lineStyles[d]))),
      // Where a leader must give way, a requirement keeps its leader longest, the limits least.
      linePriority: drawnLines.map((d) => (d === 'limits' ? 0 : checks[d].kind === 'spec' ? 2 : 1)),
      yRange: [-MARGIN_CLIP, MARGIN_CLIP],
      yStrips: { px: MARGIN_STRIP, unit: '%' },
      // A margin past the cut says so beside its name.
      clipNotes: { above: `above ${MARGIN_CLIP}\u00a0%`, below: `below −${MARGIN_CLIP}\u00a0%` },
      ...(env
        ? {
            envelope: {
              line: 0,
              members: physical.map((i) => ({
                label: seriesLabel(checks[i]),
                values: pct(checks[i].marginPct),
              })),
              binding: env.binding,
            },
          }
        : {}),
    };
  });
  /** The key's groups, by kind (the chart draws its lines in the sheet's order of checks), each
   *  saying how its lines are drawn and what they do. */
  const KEY_GROUPS: readonly { kind: SheetCheck['kind']; label: string }[] = [
    { kind: 'spec', label: 'Critical requirements:' },
    { kind: 'advisory', label: 'Advisory, dashed, never decide the verdict:' },
  ];
  /** Whether a line stays level across the sweep: it has a margin at every sample, and every one
   *  is the same, so the check does not depend on the swept param. */
  const levelLine = (m: readonly (number | null)[]): boolean =>
    m.length > 1 &&
    m.every((x) => x != null && Math.abs(x - m[0]!) <= 1e-9 * Math.max(1, Math.abs(m[0]!)));
  /** The key's swatch for a line: its colour, width and dash, drawn as a short stroke. */
  const swatchStyle = (l: LineStyle | undefined): string =>
    l
      ? `border-top: ${l.width}px ${l.dash ? 'dashed' : 'solid'} ${l.color}`
      : 'border-top: 2px solid var(--ink)';

  // The contiguous span of the swept param where the design is feasible (the feasibility window)
  // — or, on a held sweep, where the sized design complies at its own operating point.
  // The core pins each window's edges between samples and names the checks that close them
  // (SheetSweep.windows), which the panel's sweeps always ask for.
  const sweepWindows = $derived.by((): readonly SweepWindow[] | null => {
    if (!swept || swept.x.length === 0) return null;
    // A sweep that carries no pinned windows still says where its samples pass, to the spacing:
    // where the sample's verdict is feasible, or compliant for a sized design.
    return (
      swept.windows ??
      sampledWindows(
        swept.x,
        swept.verdicts.map((v) => v === 'feasible' || v === 'compliant'),
      )
    );
  });
  /** Each run of passing samples as a window, its edges at the samples themselves. */
  const sampledWindows = (x: readonly number[], ok: readonly boolean[]): SweepWindow[] => {
    const out: SweepWindow[] = [];
    for (let i = 0; i < ok.length; i++) {
      if (!ok[i]) continue;
      let j = i;
      while (j + 1 < ok.length && ok[j + 1]) j++;
      out.push({ lo: x[i], hi: x[j] });
      i = j;
    }
    return out;
  };
  /** The found lengths that every sample of a sweep and every design of a map keeps, because the search does not run
   *  again at each value, and what is said of them. They are read from the sheet that it was made
   *  from. */
  const keptBy = (
    job: { doc: Pick<SheetDoc, 'params'>; param: string; param2?: string } | undefined,
  ): { lengths: KeptLength[]; note: string } => {
    const held = lengths.order.flatMap((n) => {
      const p = job?.doc.params.find((q) => q.name === n);
      const value = (p && finds(p) ? p.found?.value : p?.value) ?? NaN;
      if (n === job?.param || n === job?.param2 || !Number.isFinite(value)) return [];
      return [{ name: paramLabelOf(cfg, n), value, current: value === shownParam(n)?.value }];
    });
    const current = lengths.state === 'found' && held.every((l) => l.current);
    return { lengths: held, note: held.length ? keptSentence(held, current) : '' };
  };
  const sweepKept = $derived(keptBy(sweptAnswer?.answered.job));
  const mapKept = $derived(
    keptBy(map.doc && { doc: map.doc, param: active, param2: active2 }).note,
  );
  /** How the sentences under the chart name what the sweep holds. */
  const sweepNames = $derived({
    param: activeLabel,
    value: sweptText,
    check: checkIdText,
    hardware,
    sizedAt: swept ? condText(swept.base) : '',
    kept: sweepKept.lengths,
    at: several && swept ? inLine(condText(swept.key)) : undefined,
  });
  const windowNote = $derived(
    swept && sweepWindows ? windowSentences(swept, sweepWindows, uncalculated, sweepNames) : [],
  );
  const hatchedNote = $derived(
    swept ? hatchedSentences(swept, sweepWindows ?? [], uncalculated, sweepNames) : [],
  );
  const gapNote = $derived(
    swept && curve ? gapSentences(swept, curve, sweepWindows ?? [], uncalculated, sweepNames) : [],
  );
  /** Why there is no design to sweep at the chart's condition, as its corner says it. */
  const noSweepLines = $derived(
    sweepRun && !sweepReady && sweepRun.points[0] ? pointLines(sweepRun, sweepRun.points[0]) : [],
  );

  // The embedded uPlot chart, owned outside Svelte via the shared host: destroyed on
  // leaving sweep mode, refit in place on data edits, restyled on a theme/font change.
  let el: HTMLDivElement | undefined = $state();
  const sweepChart = chartHost({
    el: () => el,
    data: () => chartData,
    active: () => active !== '' && !twoD && tab === 'sweep',
    styleVersion: () => styleVersion,
  });

  // Immutable edits: every change emits a fresh doc so the parent's Object.assign + persist
  // path (identical to every other panel) carries it. Sheet-switch deep-copies so a panel
  // never aliases the shared menu literals.
  // Which long texts are open: each item keeps its own state, keyed by what it belongs to. A
  // newly picked sheet starts with every one closed.
  const opened = new SvelteSet<string>();
  function toggleOpen(key: string): void {
    if (opened.has(key)) opened.delete(key);
    else opened.add(key);
  }
  // The values the sheet was opened with, so a value changed in this session shows as changed
  // until the sheet is saved (exported) or another is picked. Taken from the first document the
  // panel shows, and again whenever a sheet is picked.
  let openedWith = $state<ReadonlyMap<string, number> | null>(null);
  const valuesOf = (d: SheetDoc | LinedSheet): ReadonlyMap<string, number> =>
    new Map(d.params.map((p) => [p.name, p.value]));
  $effect(() => {
    if (openedWith === null && !refusal) openedWith = valuesOf(untrack(() => cfg));
  });
  const changedParam = (p: SheetVar): boolean => {
    if (finds(p)) return false;
    const was = openedWith?.get(p.name);
    return was !== undefined && was !== p.value;
  };
  /** A length in a field whose label carries the unit, with every digit it has. */
  const lengthField = (l: number): string =>
    lengthText(l)
      .replace(/m$/, '')
      .replace(/\u00a0/g, ' ');
  /** Set the range of a length that the designer accepts, or take it away. */
  function setRange(name: string, range: { min?: number; max?: number }): void {
    const set = range.min !== undefined || range.max !== undefined;
    onChange({
      ...storedDoc,
      params: storedDoc.params.map((p) => {
        if (p.name !== name) return p;
        const { range: _range, ...rest } = p;
        return set ? { ...rest, range } : rest;
      }),
    });
  }
  /** Types numbers in place of values of the sheet, and gives what puts back the ones before. */
  function typeValues(values: Readonly<Record<string, number>>): () => void {
    const before = cfg.params.filter((p) => p.name in values);
    if (file) {
      host.setValues(values);
      return () => host.setValues(Object.fromEntries(before.map((p) => [p.name, p.value])));
    }
    const { findOrder } = storedDoc;
    onChange(withParams(storedDoc, values));
    return () =>
      onChange({
        ...storedDoc,
        params: storedDoc.params.map((p) => before.find((q) => q.name === p.name) ?? p),
        ...(findOrder ? { findOrder } : {}),
      });
  }
  function setParam(name: string, value: number): void {
    if (!Number.isFinite(value)) return;
    if (file) host.setValues({ [name]: value });
    else
      onChange({
        ...storedDoc,
        params: storedDoc.params.map((p) => (p.name === name ? { ...p, value } : p)),
      });
  }
  /** A menu entry's label: a sheet in a format this app does not read is named by that alone. */
  const menuLabel = (s: SheetDoc): string =>
    sheetFormat(s).format === 'unknown' ? unreadFormat(s.formatVersion) : s.title;
  function pickSheet(e: Event): void {
    const sel = e.currentTarget as HTMLSelectElement;
    const value = sel.value;
    sel.value = open ? `open:${open.active}` : '';
    if (value.startsWith('open:')) {
      open?.onOpen(Number(value.slice(5)));
      return;
    }
    // A sheet file stays open with its kept designs, because `Undo` can't bring back a sheet that gave
    // its place to another one. An empty sheet has nothing to lose.
    const isWorkedOn =
      file && (!!kept?.length || JSON.stringify(file) !== JSON.stringify(EMPTY_FILE));
    const beside = isWorkedOn ? open?.onNew : undefined;
    if (value === 'empty') {
      if (beside) beside({ file: EMPTY_FILE });
      else onFile(EMPTY_FILE);
      return;
    }
    const [gi, si] = value.split(':').map(Number);
    const src = menu[gi]?.sheets[si];
    if (!src) return;
    if (beside) {
      beside({ sheet: cloneDoc(src) });
      return;
    }
    sheetSlot += 1;
    opened.clear();
    openedWith = valuesOf(src);
    onChange(cloneDoc(src));
  }
  /** A binding the menu does not offer. A document written before children named devices
   *  stores a raw table uid; it still resolves, and is shown as the device it names rather than
   *  as something missing. A binding nothing answers to is the one that reads "not loaded". */
  /** The label of the device a block's box shows, as its option reads. */
  const blockDeviceLabel = (binding: string | undefined, depth: number): string =>
    !binding
      ? depth === 1
        ? `↳ ${primary?.device ?? 'active device'}`
        : '↳ parent block’s device'
      : (bench.options.find((o) => o.binding === binding)?.label ?? bindingOption(binding));
  const bindingOption = (binding: string): string => {
    const f = bench.deviceOf(binding);
    return f ? `${deviceLabel(f)} · stored by table` : `${describeBinding(binding)} (not loaded)`;
  };

  // Point the composed block at `path` at a specific loaded device (a device binding), or '' to
  // inherit its parent's. The binding lives in the block entry of the doc that holds the block, so
  // any block whose entry is local can be rebound; one inside a by-reference sheet belongs to that
  // library sheet and has no control (detach the reference to make it local).
  const setBlockDevice = (path: PartPath, uid: string): void =>
    onChange(withDevice(storedDoc, path, uid));

  // ── Per-block operating point. A sheet sizes each device at its OWN vds/vsb; a
  // shared dashboard slider can't speak for a stack whose devices sit at different drains.
  // So each block owns its bias here: vds must be stated (no default), vsb defaults to 0.
  // A block's live bias axes come from its OWN sized report — the axes it sliced (bias) plus any
  // it must still state (needs). Reading them off the report, not the panel device, keeps the
  // control correct when a composed child sizes against a different loaded table than its parent.
  // BIAS_AXES (the core's namespace-derived canonical list) fixes the display order.
  // An axis the table does not sweep stays listed too (unswept): a value typed there that the
  // table cannot answer for must remain editable, not vanish with the refusal.
  const biasAxesFor = (r: SizingReport | undefined): string[] =>
    BIAS_AXES.filter(
      (a) =>
        (r?.bias != null && a in r.bias) ||
        (r?.needs?.includes(a) ?? false) ||
        (r?.unswept?.includes(a) ?? false),
    );
  // The authored declaration string for a bias axis (SheetGivens's vds/vsb are optional strings).
  const biasField = (givens: SheetGivens | undefined, axis: string): string | undefined =>
    (givens as unknown as Record<string, string | undefined> | undefined)?.[axis];
  // Editable here only when absent or a plain number: an expression (a param reference) stays
  // param-controlled, so writing a literal would silently sever the knob. Those show read-only.
  const isLiteral = (s: string | undefined): boolean => s === undefined || Number.isFinite(+s);
  // Write (or clear, on empty) a bias literal into the givens at `path`, and emit a fresh doc down
  // the same immutable onChange path as setParam.
  function setBias(path: PartPath, axis: string, value: number | null): void {
    const edit = (doc: SheetDoc): SheetDoc => {
      if (!doc.givens) return doc;
      const givens = { ...doc.givens } as SheetGivens & Record<string, string | undefined>;
      if (value == null || !Number.isFinite(value)) delete givens[axis];
      else givens[axis] = String(value);
      return { ...doc, givens };
    };
    // A docless (by-reference) block has nothing local to write into — the control is not
    // rendered for those, so this is just the fail-safe.
    onChange(
      path.length
        ? withPart(storedDoc, path, (u) => (u.doc ? { ...u, doc: edit(u.doc) } : u))
        : edit(storedDoc),
    );
  }

  // Copy-on-write escape hatch: swap the by-reference block at `path` for an embedded
  // copy of the library sheet's AUTHORED doc — not the resolved subtree, so the
  // detached block's own nested refs stay live and a nested pinned snapshot stays
  // pinned, by construction. Local and editable from then on. cloneDoc: the index
  // holds library objects that must never alias into the panel's cfg.
  function detachRef(path: PartPath): void {
    const ref = partAt(storedDoc, path)?.ref;
    const hit = ref !== undefined ? refs.get(ref) : undefined;
    if (!hit || !('doc' in hit)) return; // unresolved — the button is not rendered here
    const inline = cloneDoc(hit.doc);
    onChange(
      withPart(storedDoc, path, (c) => {
        const { ref: _drop, ...rest } = c;
        return { ...rest, doc: inline };
      }),
    );
  }

  // Any by-reference block anywhere in the authored tree? Gates the flatten button.
  const docHasRefs = (d: SheetDoc): boolean =>
    (d.blocks ?? []).some((u) => u.ref !== undefined || (u.doc ? docHasRefs(u.doc) : false));
  const hasRefs = $derived(docHasRefs(storedDoc));

  // A resolution error means flatten cannot inline every ref — the "self-contained"
  // promise would be silently broken, so the flat export is blocked (the same errors
  // are already on screen in the warning list).
  const flatBlocked = $derived(rr.warnings.some((w) => w.severity === 'error'));

  // Download the sheet as a JSON file: as-authored (refs stay refs — the shareable
  // source), or flattened through the library index (every ref inlined — the frozen,
  // self-contained deliverable).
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
  /** Why the netlist export cannot be opened at all, or undefined. */
  const spiceBlocked = $derived(restoreLost?.length ? CONTROL_HELP.restoreHeld : undefined);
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
      ...reasonOf(untoldAtField(own), result?.items),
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
    if (spiceBlocked) return refused(spiceBlocked);
    if (waiting)
      return refused(
        'A length is being found; the netlist is written once the design is calculated.',
      );
    if (outdatedText)
      return refused(
        `${outdatedText} ${
          file
            ? 'Find the length again, or type a number in its field.'
            : givenLengths.length > 1
              ? 'Find the lengths again, or choose “typed” to keep these.'
              : 'Find the length again, or choose “typed” to keep this one.'
        }`,
      );
    if (evaluator.busy('run'))
      return refused('The sheet is being evaluated; the netlist is written once it is done.');
    if (!result) return refused('The sheet was not evaluated at this condition.');
    const none = stopOf(own) && noPointLine(own!);
    if (none && own!.verdict === 'non-compliant') return refused(`${capital(lineText(none))}.`);
    if (own?.verdict === 'no-operating-point')
      return refused(
        `The design ${holding ? `has ${VERDICT_WORDS[own.verdict]} here` : `is ${VERDICT_WORDS.infeasible}`}.`,
      );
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
  let netlistOpen = $state(false);
  /** The button that opened it, which gets the cursor back. */
  let netlistFrom: HTMLElement | undefined;
  function openNetlist(from: HTMLElement | undefined): void {
    netlistFrom = from;
    netlistOpen = true;
  }
  $effect(() => {
    if (netlist.stale) netlist.close();
  });

  // One-click handoff of the EVALUATED numbers (name/value lines, engineering
  // notation): every computed value plus each child's, already child__-prefixed —
  // the recipe exports as JSON, the answers copy as text.
  let copied = $state(false);
  /** "copy results" as text: the values under comment lines carrying what the panel says beside
   *  them — the verdict and the condition it was asked at, what the run rests on that the document
   *  did not state (runCaveats: a noise source other than the table's own and every fallback, a
   *  corner or temperature a table filled in, a bias left at its default, an assumed DC input, a
   *  read beyond a device's table, which is not sized), the numbers read at the characterization width, and
   *  every warning and note. A pasted number then carries its caveats with it. */
  function copyResults(): void {
    if (!result || waiting || restoreLost?.length) return; // the button is disabled in these states
    const rows = Object.entries(result.values)
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
      .map(([k, v]) => {
        const mark = errors.value('', shownPoint, k, v, { what: '', unit: unitOf(k) });
        return `${k}\t${formatEng(v)}${mark ? ` ${mark.text.replace(/\u00a0/g, ' ')} table error` : ''}`;
      });
    const head = [
      `# ${cfg.title}`,
      `# ${verdictWords}${verdictPlace}${refKey && (several || openPoints.length) ? ` · values at ${condText(refKey)}` : ''}`,
      ...runCaveats(result).sentences.map((c) => `# rests on: ${c}`),
      ...(unscaled.length ? [`# at w0, not scaled: ${unscaled.join(', ')}`] : []),
      // The text has no "why" and no load prompt, so it lists what the banner leaves to them.
      ...[...warnLines, ...unitLines, ...restatedWarnings].map((w) => `# warning: ${w}`),
      ...(outdatedText ? [`# warning: ${outdatedText}`] : []),
      // The text has no row beside a note, so the note names its value.
      ...infoNotes.map((w) => `# note: ${isInRow(w) ? `${w.location}: ` : ''}${noteText(w)}`),
      ...(unitsNote ? [`# note: ${unitsNote}`] : []),
      ...(widthsNote ? [`# note: ${widthsNote}`] : []),
      ...boundGroups.map((g) => `# note: ${boundNote(g)}`),
      ...errorNotes.map((n) => `# note: ${n}`),
      ...(errorState.here ? [`# ${ERROR_UNKNOWN}`] : []),
    ];
    copyText([...head, ...rows].join('\n'), (on) => (copied = on));
  }

  function saveText(title: string, text: string): void {
    const name =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'sheet';
    download(
      `${name}.json`,
      URL.createObjectURL(new Blob([text], { type: 'application/json' })),
      true,
    );
  }
  function exportSheet(flat: boolean): void {
    if (flat && (flatBlocked || restoreLost?.length)) return; // the button is disabled in these
    if (file) {
      saveText(file.title, sheetFile.writeSheet(file));
      return;
    }
    // While a restore loss is recorded the stored copy is the user's document, so that is what is
    // written — never the restored copy without the pieces it lost.
    const doc = restoreLost?.length
      ? restoreStored
      : flat
        ? flattenSheetDoc(storedDoc, refs).doc
        : storedDoc;
    const title = (doc as { title?: unknown } | undefined)?.title;
    saveText(typeof title === 'string' ? title : cfg.title, JSON.stringify(doc, null, 2) + '\n');
    // Saved: the values written are the ones a later change is measured from.
    if (!flat && !restoreLost?.length) openedWith = valuesOf(storedDoc);
  }

  const fmt = (v: number | undefined): string =>
    v == null || !Number.isFinite(v) ? '—' : formatSI(v);
  /** A provided device quantity, compact as fmt writes it, but a pure number plainly (a prefix
   *  with no unit after it would read as a unit). */
  const provideText = (k: string, v: number): string =>
    QUANTITY_UNIT.get(k) === '' && Number.isFinite(v) ? plainNumber(v, 4) : fmt(v);
  /** A param's value as prose reads it: in its display unit where it has one, with its unit. */
  const paramValueText = (name: string, v: number, trailing = false): string => {
    const p = cfg.params.find((q) => q.name === name);
    return valueText(v, unitOf(name), p?.displayUnit, trailing);
  };
  /** The bias axes a device's givens asked beyond its table, which its bias fields mark. */
  const beyondAxes = (report: SizingReport | undefined): Set<string> =>
    new Set((report?.outside ?? []).map((r) => r.quantity));

  // ── What the engine computed beside the verdict: each device's operating point, the current
  // delivered at each imposed wire, the voltage of each wire, and where each solved value was searched.
  /** A namespace unit as a reader writes it: Ω, √Hz, squares, and a ratio of like units as none. */
  const unitText = (u: string): string =>
    isPureNumberUnit(u)
      ? ''
      : u.replace('ohm', 'Ω').replace('sqrt(Hz)', '√Hz').replace('^2', '²').replace('1/V', 'V⁻¹');
  /** Each quantity's unit, base and derived; a pass-through column has none. */
  const QUANTITY_UNIT: ReadonlyMap<string, string> = new Map([
    ...BASE_QUANTITIES.map((q): [string, string] => [q.key, unitText(q.unit)]),
    ...DERIVED_QUANTITIES.map((q): [string, string] => [q.key, unitText(q.unit)]),
  ]);
  /** Rows that repeat another under the same name: the gain twice, and the noise densities the
   *  table's own data gives where the rows read in the sheet (`_m`) carry the same figures. */
  const POINT_HIDDEN = new Set(['av0', 'svth', 'vnth']);
  const pointRows = (pt: Record<string, number>): [string, string][] =>
    Object.entries(pt)
      .filter(([k]) => !POINT_HIDDEN.has(k))
      .map(([k, v]) => {
        // A ratio reads as a plain number: an SI prefix on one (`200m`) reads as a length.
        const unit = QUANTITY_UNIT.get(k);
        return [k, formatQuantity(v, unit)];
      });
  /** The current the source holding each imposed wire delivers, in the run shown (NodesReport
   *  balance `delivered`). Listed per wire, never summed: the netlist does not say which is a
   *  supply. */
  const delivered = $derived(
    (result?.nodes?.balance ?? []).flatMap((b) =>
      b.delivered === undefined ? [] : [{ wire: b.wire, current: b.delivered }],
    ),
  );
  const PAIR_LABEL: Readonly<Record<string, string>> = {
    gs: 'V<sub>GS</sub>',
    ds: 'V<sub>DS</sub>',
    bs: 'V<sub>BS</sub>',
  };
  /** One relation a wire's level was derived along, in a designer's words: a device's gate,
   *  drain or body voltage above its source (`tail V_GS`), else the relation's own name. Safe
   *  for {@html}: every part is escaped or fixed markup. */
  const relationHtml = (label: string): string => {
    const m = /^(.+?)(\[\d+\])?\.(gs|ds|bs)$/.exec(label);
    return m ? `${qLabel(m[1])}${m[2] ?? ''} ${PAIR_LABEL[m[3]]}` : qLabel(label);
  };
  /** Every wire the run's wiring check gave a level, lowest first. */
  const wireRows = $derived(
    Object.entries(result?.nodes?.levels ?? {}).sort(([, a], [, b]) => a.level - b.level),
  );
  /** What a value without a typed range was searched over, by the quantity that the tables hold. */
  const HELD_WORDS = {
    l: 'the lengths the table holds',
    gm_id: 'the gm/ID the table holds',
    vds: 'the V_DS the tables hold',
  } as const;
  /** Where a solved param was searched, in a few words; the engine's own sentence is its title. */
  const searchText = (r: SolveRange, unit: string | undefined): string => {
    const q = (v: number): string => formatQuantity(v, unit);
    const span = `searched ${q(r.range[0])} to ${q(r.range[1])}`;
    const mine = r.author ? `your range ${q(r.author[0])} to ${q(r.author[1])} first` : '';
    const where =
      r.from === 'wiring' && r.wiring
        ? `between ${r.wiring.below} and ${r.wiring.above}${mine ? `, ${mine}` : ''}`
        : r.from === 'table'
          ? HELD_WORDS[r.quantity ?? 'l']
          : 'your range';
    const out = r.outside !== undefined ? ' · found outside your range' : '';
    return `${span}: ${where}${out}`;
  };
  const searchOf = (name: string): SolveRange | undefined =>
    result?.ranges?.find((r) => r.param === name);

  // Every figure is kept, so the same value at sibling corners reads to the same figures.
  const rangeEndSolved = (e: RangeEndReport): { name: string; text: string; mark?: Mark }[] =>
    Object.entries(e.solved).map(([name, v]) => {
      const p = cfg.params.find((q) => q.name === name);
      return {
        name,
        text: `${paramLabelOf(cfg, name)} ${paramValueText(name, v, true)}`,
        mark: errors.value(`end:${e.name}.${name}`, endPoint(e), name, v, {
          what: `the ${escapeHtml(paramLabelOf(cfg, name))} at ${escapeHtml(endName(e.name))}`,
          unit: unitOf(name),
          display: p?.displayUnit,
        }),
      };
    });
  /** A range end of the condition on the screen, as a point. */
  const endPoint = (e: RangeEndReport): ErrorPoint | undefined =>
    refKey && { key: refKey, rangeEnd: e.name };
  /** The reason line of a range end, with the marks of the values it quotes. */
  const endLine = (e: RangeEndReport, l: Line): MarkedLine =>
    markLine(l, endPoint(e), `end:${e.name}`);
  /** What a range-end chip says beside its verdict: where the sized design's bias landed, where it
   *  is compliant there; otherwise why, in the core's words — the reason for its verdict, or, at an
   *  end the engine did not calculate, the end's own text. */
  const rangeEndLines = (e: RangeEndReport): readonly Line[] => {
    // No length was found for the design, which the verdict says.
    if (!e.verdict && unfound) return [];
    if (!e.verdict)
      return incompleteText(e.items ?? [], { end: e.name, design: result }).flatMap(findingLines);
    if (e.verdict.verdict === 'compliant') return [];
    return reasonOf(e.verdict, e.items);
  };
  /** Each point's authored note: a named end's own, or at a corner the notes of the axes it sits on. */
  const rangeEndNote = $derived.by(() => {
    const ends = new Map((cfg.operatingRange ?? []).map((e) => [e.name, e.note]));
    const axisNote = new Map((cfg.operatingAxes ?? []).map((a) => [a.param, a.note]));
    return new Map(
      rangePoints(cfg).map((pt) => [
        pt.name,
        pt.corner
          ? pt.corner
              .map((c) => axisNote.get(c.param))
              .filter(Boolean)
              .join(' · ') || undefined
          : ends.get(pt.name),
      ]),
    );
  });
  /** The run's own non-info diagnostics — a device read beyond its table is not sized there, and
   *  the chip must show why the point has no answer. */
  const rangeEndWarns = (e: RangeEndReport): QAWarning[] =>
    e.warnings.filter((w) => w.severity !== 'info');
  /** A diagnostic's mark: ≈ for a gate at its design-point value, which makes the figures
   *  approximate, and ! for any other warning. */
  const warnMark = (w: QAWarning): string => (w.rule === 'sheet-ideal-bias' ? '≈' : '!');
  /** A range-end chip's mark: ! when the run carries a warning, else ≈ when its figures are
   *  approximate (an ideal bias, or a current held as an ideal source), else none. */
  const rangeEndMark = (e: RangeEndReport): string => {
    const warns = rangeEndWarns(e);
    if (warns.some((w) => warnMark(w) === '!')) return '!';
    return warns.length || e.assumedSource?.length ? '≈' : '';
  };
  // The tooltip carries WHICH point was checked (the resolved overrides), the authored note,
  // any run diagnostics, and — whenever the sized design does not comply there — the full detail, because
  // the chip clamps long solver messages with an ellipsis. The concept-level help lives on the
  // group label.
  const rangeEndTitle = (e: RangeEndReport, lines: readonly Line[]): string => {
    const warns = rangeEndWarns(e)
      .map((w) => `${warnMark(w)} ${namingRangeEnds(w.message, endNames)}`)
      .join('\n');
    // The name the sheet gives the end comes first: it is how a warning or an export refers to it.
    const at = e.corner
      ? `corner at ${endName(e.name)}`
      : `range end "${e.name}": ${endName(e.name)}`;
    return [
      at,
      rangeEndNote.get(e.name),
      warns,
      ...assumedSourceNotes(e.assumedSource),
      lines.map(lineText).join(' '),
    ]
      .filter(Boolean)
      .join('\n\n');
  };
  /** One label for a range end's aggregate sweep curve, shared by the legend and the chart
   *  series — consumers read the field, never parse the id's trailing separator. The words are
   *  the reading: the sized design's tightest margin at that range end. */
  const seriesLabel = (r: { id: string; rangeEnd?: string }): string =>
    r.rangeEnd ? `worst margin at ${endName(r.rangeEnd)}` : checkLabelOf(rr.doc, r.id);
  const CHIP: Record<CheckMark, string> = {
    pass: '✓',
    amber: '!',
    borderline: NEAR_MISS,
    fail: '✗',
    na: '—',
  };
  /** The table roles, stated on the checks and corner tables' elements. A narrow panel lays those
   *  tables out as blocks and flex rows, and a browser that then drops the elements' own table
   *  semantics keeps these. They are written as expressions, not literals, because the
   *  accessibility lint reads a literal role equal to the element's own as redundant. */
  const ROLE = {
    table: 'table',
    rowgroup: 'rowgroup',
    row: 'row',
    columnheader: 'columnheader',
    cell: 'cell',
  } as const;
  /** The glyph class of a check's status (the shared .g looks). */
  const STATUS_GLYPH: Record<CheckMark, string> = {
    pass: 'ok',
    amber: 'near',
    borderline: 'near',
    fail: 'fail',
    na: 'no',
  };
  /** The two groups of the checks table, in the order they are read: what the designer asks for,
   *  critical and advisory together in the order of the sheet, and what the physics bounds. The left
   *  edge of a row says which group it belongs to. */
  const CHECK_GROUPS: readonly { physical: boolean; label: string; cls: string }[] = [
    { physical: false, label: 'Requirements', cls: 'req' },
    { physical: true, label: 'Physical limits', cls: 'phy' },
  ];
  /** The requirements of this sheet that the designer marks as critical or advisory. A physical
   *  limit always decides, and so does a check that the engine adds, which the sheet does not
   *  hold. */
  const markable = $derived(
    new Set(cfg.checks.filter((c) => c.kind !== 'physical').map((c) => c.id)),
  );
  const markCritical = (id: string, critical: boolean): void =>
    onChange({
      ...storedDoc,
      checks: storedDoc.checks.map((c) =>
        c.id === id ? { ...c, kind: critical ? ('spec' as const) : ('advisory' as const) } : c,
      ),
    });

  // Author check notes by id (a CheckResult carries no note — the physical-meaning note lives on
  // the authored SheetCheck). Top-level result.checks are cfg.checks in order, then the checks the
  // engine adds (engineChecks), whose ids an authored check may not take — so the id lookup is
  // exact, and an engine check has no authored note.
  const checkNote = $derived(new Map(cfg.checks.map((r) => [r.id, r.note])));
  // A check that the sheet does not state is explained in its author's place.
  const noteOf = (r: CheckResult): string | undefined =>
    r.byDefault
      ? defaultRegionText({
          kind: 'requirement',
          path: r.id.split(PATH_SEP).slice(0, -1),
          name: REGION_CHECK_ID,
        })
          .map(lineText)
          .join(' ')
      : checkNote.get(r.id);
  const checkWhy = $derived(new Map(cfg.checks.map((r) => [r.id, r.justification])));
  // A check row's tooltip carries the check-SPECIFIC bits (its authored physical-meaning note and
  // any eval detail); the generic kind/amber/na explanations live on their own elements via
  // CONTROL_HELP. A check's authored prose for the row tooltip. `justification` is the author's
  // stated reason for a relaxed or unusual constraint — the thing a reviewer most needs — so it is
  // shown, not just stored. A title attribute is a plain-TEXT sink: math goes through mathPlain.
  // A CHILD's check is looked up in `childChecks` — the checks of the doc it was authored in.
  // Check ids are unique only WITHIN a sheet (ten shipped sheets carry a `feasible-inversion`),
  // so reading a child chip out of the top-level maps shows the parent's note for an unrelated
  // constraint. Absent ⇒ this sheet's own checks, which result.checks carry under the same ids.
  function checkTitle(r: CheckResult, childChecks?: readonly SheetCheck[]): string {
    const own = childChecks?.find((a) => a.id === r.id);
    const parts: string[] = [];
    const note = childChecks ? own?.note : noteOf(r);
    if (note) parts.push(note);
    const why = childChecks ? own?.justification : checkWhy.get(r.id);
    if (why) parts.push(`why: ${why}`);
    if (r.detail) parts.push(r.detail);
    return mathPlain(parts.join(' — '));
  }

  // The operating point a sizing sliced at — declared, or filled from the namespace default —
  // formatted "vds 0.9V, vsb 0V", so the bias behind a sized width is never invisible. A "?"
  // marks a coordinate the engine assumed rather than the author stating it (see givensAssumed).
  const biasStr = (b: Record<string, number> | undefined, assumed?: string[]): string =>
    b
      ? Object.entries(b)
          .map(
            ([k, v]) => `${k} ${formatQuantity(v, axisUnit(k))}${assumed?.includes(k) ? '?' : ''}`,
          )
          .join(', ')
      : '';
  const biasText = $derived(biasStr(result?.sizing?.bias, result?.sizing?.assumed));
  const biasHelp = (assumed: string[] | undefined): string =>
    CONTROL_HELP.givensBias + (assumed?.length ? `\n\n${CONTROL_HELP.givensAssumed}` : '');

  /** A block's verdict over every point, from its own requirements, as its card shows it. */
  const cardOver = (within: readonly string[]): BlockOver | undefined =>
    waiting ? undefined : blockOver(runs, within);

  /** Why a block's verdict is what it is, in the core's words, read in the block's own list at the
   *  first point that decides it; for a block that was not calculated there, its own sheet item's
   *  text. That point is named where it is not the one that the panel shows. */
  const blockLines = (
    over: BlockOver | undefined,
    c: SheetBlockReport | undefined,
    within: readonly string[],
  ): readonly Line[] => {
    if (waiting || over?.verdict === 'feasible') return [];
    const at = over?.decidedBy[0];
    const lines = reportLines(at ? over?.report : c, within);
    if (!at || !lines.length || isShown(at)) return lines;
    const where = several ? inLine(worstAt(at.key, at.rangeEnd)) : endName(at.rangeEnd ?? '');
    return [[{ kind: 'text', text: `At ${where}, ` }, ...lowerLead(lines[0])], ...lines.slice(1)];
  };
  const reportLines = (
    c: SheetBlockReport | undefined,
    within: readonly string[],
  ): readonly Line[] => {
    // A block that was not calculated has no verdict.
    const v = c?.verdict;
    if (!v) {
      const own = c?.items?.find((i) => i.kind === 'sheet' && !i.path.length);
      return own && own.status !== 'ok' ? findingLines(describeItem(own, within)) : [];
    }
    const lines: Line[] = [...verdictText(v, within)];
    for (const f of v.failed) {
      const own = v.circuit ? failedItem(f) : itemAt(c?.items, f);
      const item = holdWaitsOn(f, v.failed) ? undefined : own;
      if (item) lines.push(...findingLines(describeItem(item, within)));
    }
    return distinct([...lines, ...simplifiedHint(v)]);
  };

  // A solved param whose search did not land has no value: its item says so, and the field shows
  // none, with the item's own text as its title.
  const notFound = (p: SheetVar): boolean => engineSolved(p) && noNumber(p.name);
  // The read-only field's tooltip: which mechanism owns the number, or that there is none.
  const solvedHelp = (p: SheetVar): string | undefined => {
    if (notFound(p)) return itemTitle(valueItem(p.name)) ?? CONTROL_HELP.constraintNotMet;
    // A param found in a pair by a search inside a search says so, in the core's words.
    const item = valueItem(p.name);
    const how =
      item?.status === 'ok' && item.attributes?.kind === 'search' && item.attributes.nested
        ? findingLines(describeItem(item)).map(lineText).join(' ')
        : '';
    const own = torn(p)
      ? CONTROL_HELP.solvedParam
      : isConstrained(p)
        ? CONTROL_HELP.constrainedParam
        : undefined;
    return how ? (own ? `${own}\n\n${how}` : how) : own;
  };

  // A value that a search finds is typed by nobody, so it has a group of its own, whatever its role.
  // The other params group by role when any of them carries one; otherwise they are one list.
  const foundParams = $derived(cfg.params.filter(engineSolved));
  const typedParams = $derived(cfg.params.filter((p) => !engineSolved(p)));
  const hasRoles = $derived(cfg.params.some((p) => p.role));
  /** A spec param named `*_target` is a target of the example specification the sheet opens
   *  with: a plausible number for its class, not a requirement — grouped and labelled as such. */
  const isTarget = (p: SheetVar): boolean => p.role === 'spec' && p.name.endsWith('_target');
  /** The groups of the design column, in the order a designer works: what the circuit must reach,
   *  where it works, what the designer chooses, and what follows from a search. */
  const paramGroups = $derived(
    [
      ...(hasRoles
        ? [
            {
              label: 'Targets',
              note: 'example values: replace with your design’s',
              help: CONTROL_HELP.exampleSpec,
              params: typedParams.filter(isTarget),
            },
            {
              label: 'Spec',
              note: 'the circuit’s environment',
              help: CONTROL_HELP.paramRole,
              params: typedParams.filter((p) => p.role === 'spec' && !isTarget(p)),
            },
            {
              label: 'Choices',
              help: CONTROL_HELP.paramRole,
              params: typedParams.filter((p) => p.role === 'choice'),
            },
          ]
        : [{ label: 'Inputs', params: typedParams }]),
      {
        label: 'Found',
        help: CONTROL_HELP.foundGroup,
        params: foundParams,
      },
      ...(hasRoles ? [{ label: 'Other inputs', params: typedParams.filter((p) => !p.role) }] : []),
    ].filter((g) => g.params.length),
  );

  // ── Simplification. A declaration changes only where the full circuit's searches start, and adds
  // the simplified circuit's report; the design is still solved on the full circuit. The sheet's
  // control offers the bare form; a block entry's offers the typed form too, since one typed drain
  // voltage is right for one channel type only. How each device is then read is the engine's
  // (SheetBlockReport.simplification), never worked out here.
  type Form = 'none' | 'bare' | 'typed';
  /** The form a declaration list as written takes, as the engine reads it (firstSimplification):
   *  none, bare, or typed with its drain voltage as written. */
  function formOf(list: unknown): { form: Form; vds: string } {
    const s = firstSimplification(list);
    if (!s) return { form: 'none', vds: '' };
    return s.form === 'bare'
      ? { form: 'bare', vds: '' }
      : { form: 'typed', vds: typeof s.vds === 'string' ? s.vds : '' };
  }
  /** A declaration list of one simplification in a form; none for `none`. */
  function listOf(form: Form, vds: string): SheetSimplification[] | undefined {
    const name = SIMPLIFICATION_NAMES[0];
    return form === 'bare' ? [name] : form === 'typed' ? [{ name, vds }] : undefined;
  }
  /** The document with the declaration list at a place set; an absent list where none. */
  function withList(path: PartPath, list: SheetSimplification[] | undefined): SheetDoc {
    const put = <T extends { simplifications?: SheetSimplification[] }>(o: T): T => {
      const { simplifications: _drop, ...rest } = o;
      return (list ? { ...rest, simplifications: list } : rest) as T;
    };
    return path.length ? withPart(storedDoc, path, put) : put(storedDoc);
  }
  function setSimplification(path: PartPath, form: Form, vds = ''): void {
    onChange(withList(path, listOf(form, vds)));
  }
  /** The drain voltage a block's typed form starts at: the one its device was last sized at. */
  const typedStart = (c: SheetBlockReport | undefined): string => {
    const v = c?.sizing?.ok ? c.sizing.bias?.vds : undefined;
    return v !== undefined && Number.isFinite(v) ? String(+v.toPrecision(3)) : '0';
  };
  /** How a block's device is read on the simplified circuit, from the engine's field. */
  function readAs(
    s: NonNullable<SheetBlockReport['simplification']>,
    within: PartPath,
  ): { cls: string; text: string } {
    if (s.diode) return { cls: 'dio', text: 'diode-connected: the same on both circuits' };
    const r = s.read;
    if (!r) return { cls: 'full', text: 'not simplified: no declaration covers it' };
    const typed = r.vds !== 'own-gate';
    // A typed drain voltage that did not evaluate is said so, not shown as a number.
    const label =
      typed && !Number.isFinite(r.vds)
        ? `${simplificationLabel('typed', true)}, whose drain voltage did not evaluate`
        : simplificationLabel(r.vds, true);
    if (r.at.join('.') === within.join('.'))
      return { cls: 'own', text: `simplified · declared on this block, ${label}` };
    const from = r.at.length ? `from block ${r.at.join('.')}` : 'from the sheet';
    return { cls: 'sim', text: `simplified · ${from}${typed ? `, ${label}` : ''}` };
  }

  /** Each group of the sheet's own solved params that did not settle and that a simplification
   *  the engine names would separate, while the sheet declares none: the members. The engine never
   *  applies it; the button is the designer's declaration. Only the sheet's own: a declaration
   *  moves where the top sheet's searches start, and a block's searches start where they always
   *  do. */
  const separable = $derived.by(() => {
    if (formOf(cfg.simplifications).form !== 'none') return [];
    const out: { key: string; members: string[] }[] = [];
    for (const i of result?.items ?? []) {
      if (i.kind !== 'search' || i.status !== 'failed' || i.cause.kind !== 'did-not-settle')
        continue;
      if (i.path.length) continue;
      if (
        !i.cause.data.simplifications.some((n) =>
          SIMPLIFICATION_NAMES.includes(n as SimplificationName),
        )
      )
        continue;
      const members = i.cause.data.members.map((m) => m.unknown);
      const key = [...members].sort().join(' ');
      if (!out.some((g) => g.key === key)) out.push({ key, members });
    }
    return out;
  });
  /** A declaration made from the result's offer: the sheet before it and the sheet it made. Undo
   *  is offered only while the sheet is still the one it made: any edit since, or another sheet
   *  opened, retires it. */
  let declaredHere = $state<{ before: SheetDoc; after: string } | null>(null);
  const declaredUndo = $derived(
    declaredHere && JSON.stringify(storedDoc) === declaredHere.after ? declaredHere : null,
  );
  /** Whether the sheet's own solved params still did not settle on the full circuit: after a
   *  declaration, the outcome the offer did not promise. */
  const stillUnsettled = $derived(
    (result?.items ?? []).some(
      (i) =>
        i.kind === 'search' &&
        !i.path.length &&
        i.status === 'failed' &&
        i.cause.kind === 'did-not-settle',
    ),
  );
  /** Where the sheet's own axis-sign selector `name` takes its value from, in the result shown. */
  const selectorOf = (name: string): SelectorSource | undefined =>
    result?.selectors?.find((x) => x.name === name);
  function declareFromOffer(): void {
    const after = withList([], listOf('bare', ''));
    declaredHere = { before: storedDoc, after: JSON.stringify(after) };
    onChange(after);
  }
  function undoDeclared(): void {
    if (declaredUndo) onChange(declaredUndo.before);
    declaredHere = null;
  }
  const sheetForm = $derived(formOf(cfg.simplifications));
  /** The typed form chosen on the sheet's control, its drain voltage not typed yet. */
  let sheetTypedPending = $state(false);
  const sheetTyped = $derived(sheetForm.form === 'typed' || sheetTypedPending);

  // ── The tabs. The verdict sentence stays above them, so the answer is on the screen in every
  // tab. A narrow sheet shows one column of the Design tab at a time.
  type Tab = 'design' | 'sweep' | 'sensitivity' | 'details';
  const TABS: readonly { id: Tab; label: string }[] = [
    { id: 'design', label: 'Design' },
    { id: 'sweep', label: 'Sweep' },
    { id: 'sensitivity', label: 'Sensitivity' },
    { id: 'details', label: 'Details' },
  ];
  let tab = $state<Tab>('design');
  let side = $state<'design' | 'result'>('design');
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
      (widthsNote ? 1 : 0),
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
          ? `${activeLabel} × ${paramLabelOf(cfg, active2)}`
          : active
            ? activeLabel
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
    side = 'result';
    await tick();
    at?.scrollIntoView({ block: 'center' });
    at?.focus();
  }
  /** Closes the Export menu after an item runs, with the focus back on the menu's button. */
  function closeMenu(e: MouseEvent): void {
    const menu = (e.currentTarget as HTMLElement).closest('details') as HTMLDetailsElement;
    menu.open = false;
    menu.querySelector<HTMLElement>('summary')?.focus();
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
  /** The operating point of each block, nested blocks included, for the Details tab. */
  const blockPoints = $derived.by(() => {
    const out: { key: string; name: string; point: Record<string, number> }[] = [];
    const walk = (blocks: readonly SheetBlockReport[] | undefined, at: string[]): void => {
      for (const b of blocks ?? []) {
        const path = [...at, b.name];
        if (b.point) out.push({ key: path.join('/'), name: path.join('.'), point: b.point });
        walk(b.blocks, path);
      }
    };
    walk(result?.blocks, []);
    return out;
  });
  const pointCount = $derived(
    blockPoints.length + (result?.sizing?.ok && refRun?.design === 'sized' ? 1 : 0),
  );
</script>

<svelte:window onpointerup={() => (dragging = false)} onpointercancel={() => (dragging = false)} />

{#if viewer && file && !refusal}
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

{#snippet paramRow(p: SheetVar)}
  {@const key = `param:${p.name}`}
  {@const out = outsideFields.get(p.name)}
  <!-- An axis-sign selector a table sets shows the table's sign and takes no typing: the typed
       value is never what the engine reads, so the field never shows it. -->
  {@const sel = selectorOf(p.name)}
  {@const fromTable = sel?.from === 'table'}
  <!-- A length given to the search is at the value found for it, or at the one before the last edit
       while the search runs. Like a solved value it is read, not typed. -->
  {@const given = finds(p)}
  {@const found = given ? lengths.of(p.name) : undefined}
  {@const foundAt = given ? shownParam(p.name)?.value : undefined}
  {@const finding = given ? findingText(p.name) : undefined}
  {@const locked = engineSolved(p) || fromTable || given}
  <!-- The field grows to its text, so a long unit (30 nV/sqrt(Hz)) is never cut. -->
  {@const shown = given
    ? foundAt !== undefined && Number.isFinite(foundAt)
      ? lengthField(foundAt)
      : found?.none?.why === 'waits'
        ? '—'
        : 'none'
    : notFound(p) || sel?.from === 'conflict'
      ? '—'
      : out?.meant
        ? // The digits as typed, "0.5" and not "500 mm", because only their prefix is wrong.
          `${p.value}`
        : fieldText(
            fromTable ? sel.value : engineSolved(p) ? (result?.values[p.name] ?? p.value) : p.value,
            p.unit,
            p.displayUnit,
          )}
  <!-- The unit the field is read in: its display unit where it has one, spelled as a reader
       writes it beside the label (the field keeps the spelling it is typed in). -->
  {@const unitShown = shownUnit(p.unit, p.displayUnit) || undefined}
  {@const mark = engineSolved(p)
    ? errors.value(key, shownPoint, p.name, result?.values[p.name], {
        what: p.label ? `the ${escapeHtml(p.label)}` : qLabel(p.name),
        unit: p.unit,
        display: p.displayUnit,
      })
    : undefined}
  <div class="sfield">
    <div
      class="svar fld"
      class:solved={engineSolved(p) || given}
      class:stale={finding !== undefined}
      class:none={shown === 'none'}
      class:changed={changedParam(p)}
      class:bad={!!out}
      data-param={p.name}
      data-item={itemKey({ kind: engineSolved(p) ? 'search' : 'value', path: [], name: p.name })}
    >
      <!-- The parameter in the designer's words, with its unit; the name opens its note and the
           scripting name expressions read. One without either names its field only. -->
      {#if p.note || p.label}
        <button
          type="button"
          class="vn"
          aria-expanded={opened.has(key)}
          data-note-toggle={p.name}
          onclick={() => toggleOpen(key)}
          >{#if p.label}{p.label}{:else}{@html qLabel(p.name)}{/if}{#if unitShown}<i class="u"
              >{unitShown}</i
            >{/if}</button
        >
      {:else}
        <span class="vn"
          >{@html qLabel(p.name)}{#if unitShown}<i class="u">{unitShown}</i>{/if}</span
        >
      {/if}
      <!-- A solved param is found, not set: show where the search landed (the authored value is
           never read) and refuse edits, rather than offering a knob the next evaluation ignores.
           A solve that did not land has nothing to show, so it reads "—". -->
      <ValueField
        value={p.value}
        unit={p.unit}
        display={p.displayUnit}
        text={shown}
        onSet={(v) => setParam(p.name, v)}
        class={{ solved: locked, fromtable: fromTable }}
        aria-label="{paramLabel(p)}{unitShown ? ` (${unitShown})` : ''}"
        readonly={locked}
        aria-readonly={locked ? 'true' : undefined}
        aria-describedby={sel
          ? `${panelUid}-sel-${p.name}`
          : out
            ? `${panelUid}-out-${p.name}`
            : undefined}
        aria-invalid={out ? 'true' : undefined}
        tabindex={locked ? -1 : undefined}
        title={sel ? selectorText(sel) : given ? CONTROL_HELP.foundLength : solvedHelp(p)}
        style={given || findable.has(p.name) ? undefined : `min-width: ${shown.length + 2}ch`}
      /><ErrorMark {mark} about={paramLabel(p)} />
      {#if given || findable.has(p.name)}
        <select
          class="sel sprefer"
          aria-label="who sets {paramLabel(p)}"
          title={CONTROL_HELP.lengthChoice}
          data-prefer={p.name}
          value={p.prefer ?? ''}
          onchange={(e) => {
            const v = e.currentTarget.value;
            onChange(withPreferred(storedDoc, p.name, v === 'min' || v === 'max' ? v : undefined));
          }}
        >
          <option value="">typed</option>
          <option value="min">{PREFERRED.min}</option>
          <option value="max">{PREFERRED.max}</option>
        </select>
      {/if}
      {#if finds(p)}
        <LengthBar
          name={paramLabel(p)}
          prefer={p.prefer}
          {found}
          value={finding === undefined && Number.isFinite(foundAt) ? foundAt : undefined}
          range={undefined}
          words={findWords}
        />
      {:else if isSweepable(p)}
        <!-- A range of a decade or more, all above zero, moves in equal ratios; any other range in
             equal steps. -->
        {@const log = logSweep(p)}
        <input
          class="sld"
          type="range"
          data-scale={log ? 'log' : 'lin'}
          aria-label="{p.name}, swept {sweepSpan(p)}"
          min={log ? Math.log10(p.min) : p.min}
          max={log ? Math.log10(p.max) : p.max}
          step={log ? (Math.log10(p.max) - Math.log10(p.min)) / 100 : (p.max - p.min) / 100}
          value={log ? Math.log10(Math.max(p.value, p.min)) : p.value}
          oninput={(e) => {
            const x = +(e.currentTarget as HTMLInputElement).value;
            dragging = true;
            setParam(p.name, log ? 10 ** x : x);
          }}
          onchange={() => (dragging = false)}
        />
      {/if}
    </div>
    <ErrorReason {mark} />
    {#if out}
      <!-- The one place that says what is wrong with the value. The button is there only where one
           correction is clear, and the value changes only on a click. -->
      <div class="rng bad scorrect" data-outside={p.name}>
        <span id="{panelUid}-out-{p.name}" role="alert">{@html outsideText(out, p)}</span>
        {#if out.meant}
          {@const { value, text } = out.meant}
          <button
            type="button"
            class="btn"
            data-use-meant={p.name}
            onclick={(e) => {
              // The button goes with the message, so the field takes the keyboard focus.
              e.currentTarget.closest('.sfield')?.querySelector('input')?.focus();
              setParam(p.name, value);
            }}>use {text}</button
          >
        {/if}
      </div>
    {/if}
    {#if engineSolved(p)}
      {@const r = searchOf(p.name)}
      {@const search = itemAt(result?.items, { kind: 'search', path: [], name: p.name })}
      {#if search?.status === 'withheld'}
        <!-- It waits for a value that was not found, so no search ran for it. -->
        <span class="ssearch rng" data-search={p.name}>{VERDICT_WORDS['not-calculated']}</span>
      {:else if r}
        <span
          class="ssearch rng"
          class:outside={r.outside !== undefined}
          title={r.note}
          data-search={p.name}>{searchText(r, p.unit)}</span
        >
      {/if}
    {/if}
    {#if sel}
      <!-- Where the selector's value comes from: the table its devices read, the typed value where
           no table records a direction, or tables that disagree. -->
      <span
        class="rng ssel"
        id="{panelUid}-sel-{p.name}"
        data-selector={p.name}
        data-selector-from={sel.from}>{selectorText(sel)}</span
      >
    {/if}
    {#if given}
      {@const place =
        lengths.order.length > 1 ? `${ordinal(lengths.order.indexOf(p.name) + 1)} · ` : ''}
      {@const was = lengths.before(p.name)}
      {@const earlierHere =
        found?.value !== undefined && was !== undefined && was !== found.value
          ? ` · was${UNIT_SPACE}${lengthText(was)}`
          : ''}
      {@const text =
        finding ?? `${found ? lineText(setByText(found, findWords)) : 'found'}${earlierHere}`}
      <span class="rng sfound" class:busy={lengths.state === 'finding'} data-found={p.name}
        >{place}{text}{@render searchButton(p.name, true)}</span
      >
    {:else if isSweepable(p) && !out}
      {#if p.value < p.min || p.value > p.max}
        <span class="rng out" data-sweep-outside={p.name}
          >{paramLabel(p)} = {valueText(p.value, p.unit, p.displayUnit)} lies outside its sweep range
          {sweepSpan(p)}</span
        >
      {:else}
        <span class="rng ssweep" data-sweep-note={p.name}>sweep {sweepSpan(p)}</span>
      {/if}
    {/if}
    {#if opened.has(key)}<div class="snote pnote" data-note={p.name}>
        {#if p.note}<p>{@html mathText(p.note)}</p>{/if}
        <p class="sname">scripting name <code>{p.name}</code></p>
      </div>{/if}
  </div>
  {#if given && opened.has(`length:${p.name}`)}
    <LengthWhy
      param={p}
      sharedBy={findable.get(p.name) ?? []}
      {found}
      value={found?.value}
      busy={lengths.state === 'finding'
        ? 'The reasons follow when the length is found.'
        : lengths.state === 'stopped'
          ? 'The search stopped before it found a length, so there are no reasons.'
          : found
            ? undefined
            : 'The reasons are being calculated.'}
      explained={lengths.explained}
      order={lengths.order}
      authored={cfg.params}
      words={findWords}
      onRange={(range) => setRange(p.name, range)}
      onPlace={(at) => onChange(withFindPlace(storedDoc, p.name, at))}
      onStart={setParam}
    />
  {/if}
{/snippet}

<!-- What can be done about a length that the search finds: one button whose word changes, so that it keeps
     the keyboard focus. -->
{#snippet searchButton(name: string, hasReasons: boolean)}
  {@const isSearched =
    lengths.state === 'finding' &&
    !dragging &&
    name === (lengths.progress?.name ?? lengths.order[0])}
  {@const act =
    lengths.state === 'stopped'
      ? ('again' as const)
      : isSearched
        ? ('stop' as const)
        : hasReasons && findingText(name) === undefined
          ? ('why' as const)
          : undefined}
  {#if act}&nbsp;· <button
      type="button"
      class="lact"
      data-find-stop={act === 'stop' ? '' : undefined}
      data-find-again={act === 'again' ? '' : undefined}
      data-length-toggle={act === 'why' ? name : undefined}
      aria-expanded={act === 'why' ? opened.has(`length:${name}`) : undefined}
      onclick={() => {
        if (act === 'stop') return lengths.stop();
        if (act === 'again') return lengths.again();
        toggleOpen(`length:${name}`);
        if (!lengths.of(name)) lengths.explain();
      }}
      >{act === 'stop'
        ? 'stop'
        : act === 'again'
          ? 'find again'
          : `${opened.has(`length:${name}`) ? '▾' : '▸'} why`}</button
    >{/if}
{/snippet}

<!-- What stands under a length that a sheet file leaves to the tool: how far the search is, or what sets
     the length. For one that was found before the file was opened, that is not known. -->
{#snippet searchedNote(name: string)}
  {@const found = lengths.of(name)}
  {@const finding =
    lengths.state === 'finding'
      ? `${lengths.progress?.count ?? 0} tried`
      : lengths.state === 'stopped'
        ? findingText(name)
        : lengths.order.includes(name) && !found
          ? 'found'
          : undefined}
  {#if finding ?? found}<span
      class="rng sfound"
      class:busy={lengths.state === 'finding'}
      data-found={name}
      >{#if finding}{finding}{:else if found?.by}<LimitName
          words={limitWords(found.by)}
          side="low"
        /> sets it{:else if found}{lineText(setByText(found, findWords))}{/if}{@render searchButton(
        name,
        false,
      )}</span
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

<!-- A check's margin (a fraction) as a bar cut at ±100 %: the zero tick in ink, the margin as a filled span
     to its left (fails) or right (passes). -->
{#snippet marginBar(m: number, isNear: boolean)}
  {#if Number.isFinite(m)}
    {@const c = Math.max(-100, Math.min(100, m * 100))}
    <span class="bar" aria-hidden="true"
      ><i
        class={m >= 0 ? 'b-ok' : isNear ? 'b-near' : 'b-fail'}
        style="left:{c < 0 ? 50 + c / 2 : 50}%;width:{Math.abs(c) / 2}%"
      ></i><i class="b-zero"></i></span
    >
  {/if}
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
  <!-- The verdict sentence comes first: the word of the badge and where it was asked, then the
   values that decide it, or why, in the core's words (verdictText, describe). -->
  <div class="sverdict" data-verdict-sentence>
    {#if !firstRun && !file && (missingDevices.length || missingTypes.length || unchosenTypes.length)}
      <!-- A device the design is sized on has no table here: the action leads, then the verdict. -->
      <p class="slead sload" data-load-prompt>
        {#each missingDevices as m (m.name)}<span class="sl"
            ><b class="vw und">Load {m.name}</b>: {blocksWords(m.blocks)}.</span
          >{/each}{#each missingTypes as m (m.name)}<span class="sl" data-load-type
            ><b class="vw und">Load {m.name}</b>: no {m.type} device{channelScope
              ? ' of this process'
              : ''} is loaded, and
            {m.blocks.length === 1
              ? `block ${m.blocks[0]} declares`
              : `blocks ${andWords(m.blocks)} declare`} that type.</span
          >{/each}{#each unchosenTypes as m (m.type)}<span class="sl" data-bind-type
            ><b class="vw und">Bind {m.blocks.length === 1 ? 'it' : 'them'} to one of:</b
            >{#each m.candidates as b, k (b)}{k ? ',' : ''}
              <button
                type="button"
                class="spickb"
                data-bind-candidate={b}
                title="bind {andWords(m.blocks)} to {describeBinding(b)}"
                onclick={() => bindBlocks(m.blocks, b)}>{describeBinding(b)}</button
              >{/each}. More than one {m.type} device{channelScope ? ' of this process' : ''} is loaded,
            and
            {m.blocks.length === 1
              ? `block ${m.blocks[0]} declares`
              : `blocks ${andWords(m.blocks)} declare`} that type.</span
          >{/each}
        {#if missingDevices.length || missingTypes.length}<button
            type="button"
            class="btn"
            onclick={bench.openLoad}
            data-load-missing>Load tables</button
          >{/if}
      </p>
    {/if}
    {#if firstRun}
      <p class="slead"><span class="sbusy">{NOT_YET}</span></p>
    {:else if waiting}
      <p class="slead swaiting" role="status" data-finding>{waitingText}</p>
    {:else}
      {@const v = sheetVerdict}
      {@const { lead, rest } = verdictParts}
      <!-- The verdict word and where it was asked lead once; the values, or the engine's reason,
           follow. -->
      {#snippet leadLine()}
        <p class="slead">
          {#snippet word()}<b class="vw {isComparing ? 'calc' : wordClass(v)}"
              >{capital(wordOf(badgeVerdict))}</b
            >{verdictPlace}{/snippet}
          {#if openItems}{@render word()}<OpenItems
              {...openItems}
              onGo={clickField}
            />{:else if noPoint}{@render word()}
            {#if points.several && !points.several.isShown}{@render pointsClause(
                points.several,
              )}{:else}<span data-no-point>· {@render line(noPoint)}</span
              >{/if}{:else if noValueFor.length}{@render word()}<OpenItems
              items={noValueFor}
              kind="not found"
              onGo={goToField}
            />{:else if isStopped && !byValues}{@render word()}{@render stops()}{:else if byValues}<span
              class="lv">{@render word()}</span
            >
            {@render lineValues()}{@render hint()}{#if isStopped}{@render stops()}{/if}{#if toCorrect.length}{@render corrections()}{/if}{:else if noPointAt && v === 'non-compliant'}<span
              class="lv">{@render word()}</span
            >
            <span class="lv" data-no-operating-point
              ><span class="g fail" aria-hidden="true">{CHIP.fail}</span>
              {#if noPointAt.text}{@render line(noPointAt.text)}{:else}{VERDICT_WORDS[
                  'no-operating-point'
                ]}{/if} at {noPointAt.where}</span
            >{@render pointsTail()}{:else if nearProof}<span class="lv">{@render word()}</span>
            <span class="lv" data-near-proof
              ><span class="g near" aria-hidden="true">{CHIP.borderline}</span>
              {@render line(nearProof.text)}</span
            >
            {@render hint()}{:else if openPoints.length}<span class="lv">{@render word()}</span>
            {#each lead as l, k (k)}<span class="lv" data-open-reason>{@render line(l)}</span
              >{/each}{:else}{@render word()}{#if toCorrect.length}{@render corrections()}{:else if lead.length}:
              {#each lead as l, k (k)}<span class="sl">{@render line(l)}</span
                >{/each}{:else}.{/if}{/if}
          {@render outdated()}
        </p>
        {#if points.several && isPointsOpen}
          {@const { at, isShown, text } = points.several}
          <OperatingPoints {text} {isShown} where={lineAt(at)} {line} />
        {/if}
        {#each [...(byValues ? lineReasons : []), ...lead.flatMap(marksIn)] as mark, k (k)}<ErrorReason
            {mark}
          />{/each}
        {#if mayGiveOne}
          <p class="shint" data-may-give-one>
            {@render line(mayGiveOne)}
            {#if canFindReach}<button
                type="button"
                class="lact"
                onclick={() =>
                  showRow(root?.querySelector<HTMLElement>('[data-find-reach], [data-works-over]'))}
                >Find how far each can go</button
              > looks for it.{/if}
          </p>
        {/if}
        {#if shownVerdict?.circuit}
          <!-- What the core says of such a verdict (simplifiedHint), with a link to the setting. -->
          <p class="shint" data-simplified-hint>
            Drain effects are {#if rows}<button
                type="button"
                class="lact"
                onclick={() =>
                  showRow(root?.querySelector<HTMLElement>('[data-simplified-circuit]'))}
                >ignored here</button
              >{:else}ignored here{/if}. With them, the tool found no design and no proof.
          </p>
        {/if}
        <!-- Everything past the lead — the search steps, a run that did not complete — is one
           click away, so the verdict stays a few lines and the controls follow it. -->
        <!-- A proof is complete, although the run is not. -->
        {@const partial = v === 'infeasible' ? undefined : partialRun}
        {#if rest.length}
          <details class="swhy srest" data-why>
            <summary>why</summary>
            {#each rest as l, k (k)}<p>{@render line(l)}</p>
              {#each marksIn(l) as mark, i (i)}<ErrorReason {mark} />{/each}{/each}
            {#if partial}
              <p class="snotev sissue" data-not-evaluated={condLabel(partial.key)}>
                {PARTIAL_VALUES}
              </p>
            {/if}
          </details>
        {/if}
      {/snippet}
      {#if v && v !== 'feasible'}
        <div class="sreason" data-verdict-reason>{@render leadLine()}</div>
      {:else}
        {@render leadLine()}
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet errorsHere()}{@render errorLine('here')}{/snippet}

<!-- Beside numbers that the estimate does not cover: without it, a missing mark would read as a
     small error. -->
{#snippet notCovered(what: string)}
  <Why text="The estimate does not cover {what}." about="is there no table error of {what}" />
{/snippet}

<!-- One line of an item text: its words as text; names, expressions and values in code font; a
     name that names a row this panel draws, a link to that row. -->
<!-- A line of the engine's text. A check of this sheet is quoted by its label, as its row names
     it; the button leads to the row, where its scripting name opens on click. -->
<!-- After the verdict of a design at a length that is out of date: that it is, and which it is. -->
{#snippet outdated()}
  {#if outdatedText}<span class="sl" data-out-of-date>{outdatedText}</span>{/if}
{/snippet}

<!-- Where a check is tightest over every point measured; a check not calculated gives its
     reason instead. `within` is set where that margin is smaller than its table error. -->
{#snippet worstText(
  r: CheckResult,
  w: (CheckMargin & { key: ConditionKey; rangeEnd?: string }) | undefined,
  within: CheckMarks['within'],
)}
  {#if w}worst {within?.margin ?? checkMarginText(w)} at {worstAt(
      w.key,
      w.rangeEnd,
    )}{@render withinNote(within, r.id)}{:else}{noNumberText(r)}{/if}
{/snippet}

<!-- The input range: a row of the checks table that is a result, so it has no part in the verdict. Its
     second line is a bar, and over several conditions also the point where the margin is smallest. -->
{#snippet inputRangeRows(cls: string)}
  {@const { row, worst, failed, progress } = inputRange}
  {@const grey = inputRange.outdated || waiting}
  {@const calculating = !inputRange.outdated && progress.ready < progress.of}
  {@const none = failed !== undefined || (row && !row.value)}
  {@const why = failed === undefined ? (row?.why ?? []) : [`The calculation stopped: ${failed}.`]}
  {@const mark = grey ? undefined : none ? 'na' : inputRange.mark}
  <tr role={ROLE.row} class={cls} class:outdated={grey} data-input-range={mark ?? ''}>
    <td role={ROLE.cell} class="name"
      ><span class="g {mark ? STATUS_GLYPH[mark] : ''}">{mark ? CHIP[mark] : ''}</span><button
        type="button"
        class="rid rnote"
        aria-expanded={opened.has('input-range')}
        onclick={() => toggleOpen('input-range')}>input range</button
      ></td
    >
    {#if none}
      <td role={ROLE.cell} class="m rnum na" colspan="4"
        >— {VERDICT_WORDS['not-calculated']}{@render inputRangeWhy(why)}</td
      >
    {:else if !row}
      <td role={ROLE.cell} class="m rnum na swaiting" colspan="4">calculating</td>
    {:else}
      <td role={ROLE.cell} class="m rnum">{row.value}{row.asked ? ` / ${row.asked}` : ''}</td>
      {#if row.margin === undefined && why.length}
        <td role={ROLE.cell} class="m rmar na" colspan="3"
          >{row.asked ? VERDICT_WORDS['not-calculated'] : ''}{@render inputRangeWhy(why)}</td
        >
      {:else}
        <td role={ROLE.cell} class="m rmar" class:neg={row.fails}
          >{row.margin}{@render inputRangeWhy(why)}</td
        >
        <td role={ROLE.cell} class="rbar" colspan="2"></td>
      {/if}
    {/if}
  </tr>
  {#if !none && (row?.bar || calculating || worst.length)}
    <tr role={ROLE.row} class="rsubrow {cls}" class:outdated={grey} data-input-range-sub>
      <td role={ROLE.cell} class="name rsub" colspan="5"
        >{#if row?.bar}<InputRangeBar
            bar={row.bar}
            outdated={grey}
            canOpen={(device) => linkable.has(itemKey(cardOf(device)))}
            onopen={(device) => goToItem(cardOf(device))}
          />{/if}{#if calculating && progress.of > 1}calculating {progress.ready} of {progress.of} conditions{/if}{#each worst as w, i (w.text)}{i
            ? ' · '
            : ''}<span class:neg={w.fails}>{w.text}</span>{/each}</td
      >
    </tr>
  {/if}
  {#if opened.has('input-range')}
    <tr class="rnoterow" role={ROLE.row}>
      <td role={ROLE.cell} colspan="5">
        <p class="snote">
          The input common-mode voltages at which every transistor {row?.within ??
            'stays in saturation'}, with the sizes of this design.
        </p>
        {#each row?.limits ?? [] as l (l)}<p class="snote">{l}</p>{/each}
      </td>
    </tr>
  {/if}
{/snippet}
{#snippet inputRangeWhy(why: readonly string[])}
  {#if why.length}<Why text={why.join(' ')} about="is a number of the input range missing" />{/if}
{/snippet}
<!-- The headroom of every transistor that must be in saturation: at the point on the screen, and the
     least over every corner measured, with that corner. -->
{#snippet headroomList()}
  <table class="hlist" data-headrooms>
    <thead>
      <tr
        ><th>headroom</th><th class="hnum">here</th>{#if worstByCheck}<th class="hnum">worst</th><th
            >at</th
          >{/if}</tr
      >
    </thead>
    <tbody>
      {#each headrooms as d (d.id)}
        <tr data-headroom={d.id}>
          <th scope="row">{transistor(d.device)}</th>
          <td class="m hnum" class:neg={(d.here?.headroom ?? 0) < 0}
            >{d.here ? millivoltText(d.here.headroom) : '—'}</td
          >
          {#if worstByCheck}
            <td class="m hnum" class:neg={(d.worst?.headroom ?? 0) < 0}
              >{d.worst ? millivoltText(d.worst.headroom) : '—'}</td
            >
            <td class="hat">{d.worst ? headroomAt(d.worst.at) : VERDICT_WORDS['not-calculated']}</td
            >
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

<!-- The width of every transistor, against the smallest width of its table. -->
{#snippet widthList()}
  <table class="hlist" data-widths>
    <thead>
      <tr><th>width</th><th class="hnum">W</th><th class="hnum">smallest</th></tr>
    </thead>
    <tbody>
      {#each widths as d (d.id)}
        <tr data-width={d.id}>
          <th scope="row">{transistor(d.device)}</th>
          <td class="m hnum" class:neg={d.check.margin < 0}
            >{checkSideText(rr.doc, d.id, d.check.lhsValue)}</td
          >
          <td class="m hnum">{checkSideText(rr.doc, d.id, d.check.rhsValue)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

<!-- The line under the title where the verdict is decided: the verdict word and where it holds, then
     what the design misses, or, where it misses nothing, its tightest requirement and its least
     headroom. A value stays on one line with its name. -->
{#snippet lineName(id: string, text: string)}
  {@const open = openCheck(id)}
  {#if open}<button type="button" class="iref lab" data-ref={itemKey(checkRef(id))} onclick={open}
      ><code>{text}</code></button
    >{:else}{text}{/if}
{/snippet}
<!-- A missed check as values: its name, its value and its limit, then its margin. An advisory one
     has the word in place of the margin. -->
{#snippet missValues(m: MissedCheck, marks: CheckMarks, at?: string)}
  {@const id = keyOf(m.ref)}
  {@const label = checkLabelOf(rr.doc, id)}
  {@render lineName(id, label)}
  {#if m.fails}{limitedText(id, m.fails.lhs, m.at)}<ErrorMark
      mark={marks.lhs}
      about={label}
    />{` / ${checkSideText(rr.doc, id, m.fails.rhs)}`}<ErrorMark
      mark={marks.rhs}
      about="the limit of {label}"
    />{#if m.critical}{` ${marks.within?.margin ?? checkMarginText(m.fails)}`}{/if}{:else}{VERDICT_WORDS[
      'not-calculated'
    ]}{/if}{#if at}{` at ${at}`}{/if}{#if !m.critical}, advisory{/if}
{/snippet}
<!-- The typed values that lie outside their tables, each a link to its field, or to the card of the
     block that holds it. -->
{#snippet corrections()}
  <OpenItems
    items={toCorrect.map(({ path, param }) =>
      path.length
        ? {
            nameHtml: escapeHtml(`${param} in ${path.join(PATH_SEP)}`),
            to: itemKey({ kind: 'sheet', path, name: '' }),
          }
        : {
            nameHtml: escapeHtml(paramLabelOf(cfg, param)),
            to: itemKey({ kind: 'value', path: [], name: param }),
          },
    )}
    kind="to correct"
    onGo={(to) => showRow(inSheet('data-item', to), !to.startsWith('block:'))}
  />
{/snippet}
<!-- What a corner chip gives of its miss. The design's own point gives the values of a width that is
     too small, and every other corner only its name. -->
{#snippet cornerMiss(m: MissedCheck, marks: CheckMarks, own: boolean)}
  {@const id = keyOf(m.ref)}
  {#if !own && ofWidth(id)}{@render lineName(
      id,
      checkLabelOf(rr.doc, id),
    )}{SAME_WIDTH}{:else}{@render missValues(m, marks)}{/if}
{/snippet}
<!-- The mark of a miss: ◐ where it is smaller than its table error. -->
{#snippet missGlyph({ within }: CheckMarks)}<span
    class="g {within ? 'near' : 'fail'}"
    aria-hidden="true">{within ? CHIP.borderline : CHIP.fail}</span
  >{/snippet}
<!-- What settles a borderline verdict. The design is simulated from its netlist. -->
{#snippet hint()}
  {#if nearHint}<span class="lv" data-near-hint
      >{#if nearHint.isDesign}simulate <button
          type="button"
          class="iref lab"
          onclick={(e) => openSpice(e.currentTarget)}>the design</button
        > to find out{:else}{nearHint.text}{/if}</span
    >{/if}
{/snippet}
{#snippet lineValues()}
  {#if missed.length}
    {@const [first, second] = missed}
    <span class="lv" data-missed={keyOf(first.ref)}
      >{#if first.fails}{@render missGlyph(lineMarks(first))}{/if}
      {@render missValues(
        first,
        lineMarks(first),
        ofWidth(keyOf(first.ref)) ? undefined : lineAt(first.at),
      )}</span
    >
    {#if second}<span class="lv"
        ><button
          type="button"
          class="iref lab"
          data-more-missed
          onclick={openCheck(keyOf(second.ref))}><code>{missed.length - 1} more</code></button
        ></span
      >{/if}
  {:else}
    {#if tightest}
      {@const at = lineAt(tightest)}
      {@const within = withinAt(tightest, tightest.id)}
      <span class="lv" data-tightest title={worstAt(tightest.key, tightest.rangeEnd)}
        >tightest {@render lineName(tightest.id, checkLabelOf(rr.doc, tightest.id))}
        {within?.margin ?? checkMarginText(tightest)}{@render lineError(
          within,
          tightest.id,
        )}{#if several && at}{` at ${at}`}{/if}</span
      >
    {/if}
    {#if leastHeadroom?.worst && !points.leftAt}
      {@const { at: point, headroom } = leastHeadroom.worst}
      {@const at = lineAt(point)}
      {@const within = withinAt(point, leastHeadroom.id)}
      <span class="lv" data-least-headroom title={worstAt(point.key, point.rangeEnd)}
        >least headroom {@render lineName(leastHeadroom.id, transistor(leastHeadroom.device))}
        {within?.margin.replace('+', '') ?? millivoltText(headroom)}{@render lineError(
          within,
          leastHeadroom.id,
        )}{#if several && at}{` at ${at}`}{/if}</span
      >
    {/if}
  {/if}
  {@render pointsTail()}
{/snippet}
<!-- That the circuit leaves the operating point by itself, and the other points that it has. -->
{#snippet pointsTail()}
  {#if points.leftAt}<span class="lv" data-leaves-point
      >the circuit leaves this operating point{points.isSame ? '' : atPoint(points.leftAt)}</span
    >{/if}
  {#if points.several?.isShown}{@render pointsClause(points.several)}{/if}
{/snippet}
<!-- How many operating points there are, with a voltage of each. The count opens their list. -->
{#snippet pointsClause({ at, isShown, text }: NonNullable<typeof points.several>)}
  <span class="lv" data-operating-points
    >{isShown ? '' : '· '}<button
      type="button"
      class="iref lab"
      aria-expanded={isPointsOpen}
      onclick={() => (isPointsOpen = !isPointsOpen)}
      >{text.count}{isShown ? ' more' : ''}{isShown && points.isSame
        ? ''
        : ` operating point${text.count === 1 ? '' : 's'}`}</button
    >{@render line(text.rest)}{isShown ? atPoint(at) : ''}</span
  >
{/snippet}
{#snippet lineError(within: CheckMarks['within'], id: string)}
  {#if within}<span class="within" title={CONTROL_HELP.withinTableError} data-line-within={id}
      >{` ±\u00a0${within.error}`}</span
    >{/if}
{/snippet}

<!-- What follows a margin that is smaller than its table error. -->
{#snippet withinNote(within: CheckMarks['within'], id = '')}
  {#if within}<span class="within" data-within-error={id}
      >, within its table error of {within.error}</span
    >{/if}
{/snippet}

<!-- What a check compares: its label against its limit where its left side is a formula, else the
     relation as the sheet writes it. The check of a region compares magnitudes, and reads as a
     designer writes it: V_DS against V_DSAT. The check of the smallest width names its limit in
     words. -->
{#snippet relation(r: CheckResult)}
  {@const short = shortRelation(r)}
  {#if r.minWidth}W ≥ {SMALLEST_WIDTH_WORDS}{:else if !short}<Equation
      expr={r.region ? r.text.replace('abs(vds)', 'vds') : r.text}
    />{:else}{short.words}
    {#if isNumber(short.limit)}{checkSideText(rr.doc, r.id, Number(short.limit))}{:else}<Equation
        expr={short.limit}
      />{/if}{/if}
{/snippet}

{#snippet line(l: MarkedLine)}
  {#each l as seg, k (k)}{@const label = labelOf(seg)}{#if seg.kind === 'text'}{seg.text}<ErrorMark
        mark={seg.mark}
        about={seg.about ?? ''}
      />{:else if seg.ref && linkable.has(itemKey(seg.ref))}<button
        type="button"
        class="iref"
        class:lab={label !== undefined}
        data-ref={itemKey(seg.ref)}
        onclick={() => goToItem(seg.ref!)}
        ><code
          >{#if label === undefined}{seg.text}{:else}{@html label}{/if}</code
        ></button
      >{:else if label !== undefined}{@html label}{:else}<code class="eqseg">{seg.text}</code
      >{/if}{/each}
{/snippet}

<!-- Sentences of a sweep in a row, each reason followed by its item's own text one click away. -->
{#snippet sentences(list: readonly Sentence[])}
  {#each list as s, k (k)}{@const why = whyLines(s)}{k
      ? ' '
      : ''}{s.text}{#if s.clause}{@render line(s.clause)}.{/if}{why.length
      ? ' '
      : ''}{#if why.length}<details class="swhy cwhy stopwhy" data-stop-why>
        <summary>why</summary>
        {#each why as l, i (i)}<p>{@render line(l)}</p>{/each}
      </details>{/if}{/each}
{/snippet}

<!-- A sized device's full operating point, collapsed: every table quantity at its point. -->
{#snippet opPoint(pt: Record<string, number>, name: string)}
  {@const rows = pointRows(pt).map(([k, v]) => ({
    k,
    v,
    mark: errors.value(`point:${name}.${k}`, shownPoint, name ? `${name}.${k}` : k, pt[k], {
      what: `${qLabel(k)} of ${name ? escapeHtml(name) : 'this sheet’s device'}`,
      unit: QUANTITY_UNIT.get(k),
    }),
  }))}
  <details class="sop" data-op-point={name}>
    <summary title={CONTROL_HELP.operatingPoint}>{name || 'this sheet’s device'}</summary>
    <div class="sopgrid">
      {#each rows as { k, v, mark } (k)}<span class="sopq">{@html qLabel(k)}</span><span
          class="sopv">{v}<ErrorMark {mark} about={k} /></span
        ><ErrorReason {mark} />{/each}
    </div>
  </details>
{/snippet}

<!-- Per-block operating point: one editable field per live bias axis, writing into THIS block's
     givens at `path`. A field the givens must state (vds, no default) but haven't reads "needs"; body
     bias (vsb) pre-fills its default 0. A param-driven declaration shows read-only (edit the param). -->
{#snippet biasCtl(
  givens: SheetGivens | undefined,
  report: SizingReport | undefined,
  path: PartPath,
)}
  {@const axes = biasAxesFor(report)}
  {#if givens && axes.length}
    <div class="sbiasctl">
      {#each axes as ax}
        {@const decl = biasField(givens, ax)}
        {@const need = report?.needs?.includes(ax) ?? false}
        {@const beyond = beyondAxes(report).has(ax)}
        {@const held = report?.bias?.[ax]}
        {#if isLiteral(decl)}
          <label
            class="fld bx"
            class:need={need || beyond}
            title={need
              ? CONTROL_HELP.givensNeeds
              : beyond
                ? CONTROL_HELP.givensBeyond
                : CONTROL_HELP.givensBias}
          >
            <span class="k">{@html qLabel(ax)} <span class="u">V</span></span>
            <input
              class="num"
              type="text"
              inputmode="text"
              spellcheck="false"
              placeholder={need ? 'set' : ''}
              use:fieldMark={decl ?? held}
              value={decl !== undefined
                ? fieldText(+decl, 'V')
                : held !== undefined
                  ? fieldText(held, 'V')
                  : ''}
              onchange={(e) =>
                commitEng(
                  e.currentTarget,
                  report?.bias?.[ax],
                  (v) => setBias(path, ax, v),
                  true,
                  'V',
                )}
            />
          </label>
        {:else}
          <span class="bx ro" title={CONTROL_HELP.givensBias}
            >{@html qLabel(ax)} = <Equation expr={decl ?? ''} /></span
          >
        {/if}
      {/each}
    </div>
  {/if}
{/snippet}

<!-- One composed block as a self-contained card: its sizing, the operating point it's sized at,
     the scalars it hands up, its failing constraints, and — recursively — its own children, so the
     composition tree reads as nested modules. `inRef` marks a card living INSIDE a referenced sheet,
     whose internals belong to the library sheet and are read-only here. -->
{#snippet childCard(path: PartPath, inRef: boolean = false)}
  {@const c = reportAt(result, path)}
  <!-- From the RESOLVED tree: a by-reference child carries its materialized doc plus the ref as
       provenance. -->
  {@const block = partAt(resolved.doc, path)}
  {@const name = path[path.length - 1]}
  <!-- An authored ref+doc pair is a PINNED snapshot: the embedded copy wins (core rule),
       so the block is local and editable — only its badge differs. A ref WITHOUT a local
       doc is live: its internals belong to the library sheet and render read-only. -->
  {@const authored = inRef ? undefined : partAt(storedDoc, path)}
  {@const pinned = authored?.ref !== undefined && authored?.doc !== undefined}
  {@const isRef = inRef || (block?.ref !== undefined && !pinned)}
  <!-- The block's verdict is the core's (blockOver). A block with none was not
       calculated, and says why in its own item's words. It still renders — its device control is
       how a refusal is fixed. -->
  {@const over = cardOver(path)}
  {@const bv = shownAs(over)}
  {@const look = lookOf(bv)}
  {@const why = blockLines(over, c, path)}
  {@const at = path.join(PATH_SEP)}
  {@const bkey = `block:${at}`}
  <!-- The width is held while the error is estimated, so only the current can carry a mark. -->
  {@const blockMark = (k: string, v: number | undefined, place = k) =>
    errors.value(`block:${at}.${place}`, shownPoint, `${at}.${k}`, v, {
      what: `${qLabel(k)} of ${escapeHtml(at)}`,
      unit: QUANTITY_UNIT.get(k),
    })}
  {@const idMark = blockMark('id', c?.sizing?.ok ? c.sizing.id : undefined, 'row')}
  <div
    class="suse"
    data-verdict={bv}
    data-block={at}
    data-item={itemKey({ kind: 'sheet', path: [...path], name: '' })}
  >
    <!-- One row per block: its verdict, its name, the device it is bound to, its sizing, the
         marks of where it comes from, and a column kept free for the sheet's edit controls. -->
    <div class="suseh">
      <button
        type="button"
        class="btoggle"
        aria-expanded={opened.has(bkey)}
        data-block-toggle={at}
        onclick={() => toggleOpen(bkey)}
        ><span class="g {wordClass(bv)}" title={wordOf(bv)}>{look.glyph}</span><span class="vh"
          >{wordOf(bv)}</span
        ><b class="bname">{name}</b></button
      >
      <span class="bdev">
        <!-- Any block whose entry is local gets the control, at any depth: the binding is written
             into the doc that holds it. A block inside a live reference has none (authored is
             undefined there) — its entry belongs to the library sheet. -->
        {#if authored && (bench.options.length > 0 || authored.device)}
          {@const bound = authored.device && listedBinding(authored.device, bench.deviceOf)}
          <span class="dsl" title={CONTROL_HELP.blockDevice}>device</span>
          <select
            class="dsel sel"
            aria-label="device of block {name}"
            title={`${blockDeviceLabel(bound, path.length)}\n\n${CONTROL_HELP.blockDevice}`}
            value={bound ?? ''}
            onchange={(e) => setBlockDevice(path, (e.currentTarget as HTMLSelectElement).value)}
          >
            <option value=""
              >{boundAt(at)
                ? `↳ ${boundAt(at)!.name} · the one ${boundAt(at)!.polarity}-channel device`
                : openAt(at)
                  ? openAt(at)!.candidates.length
                    ? `↳ choose a ${openAt(at)!.polarity}-channel device`
                    : `↳ no ${openAt(at)!.polarity}-channel device loaded`
                  : path.length === 1
                    ? `↳ ${primary?.device ?? 'active device'}`
                    : '↳ parent block’s device'}</option
            >
            {#if bound && !bench.options.some((o) => o.binding === bound)}
              <option value={bound}>{bindingOption(bound)}</option>
            {/if}
            {#each bench.options as o}<option value={o.binding}>{o.label}</option>{/each}
          </select>
          <!-- Several devices of the type the block declares: one click binds it to one. -->
          {@const choice = openAt(at)}
          {#if choice && choice.candidates.length > 1}
            <span class="spick" data-polarity-choice
              >{#each choice.candidates as b, k (b)}{k ? ' · ' : ''}<button
                  type="button"
                  class="spickb"
                  title="bind block {at} to {describeBinding(b)}"
                  onclick={() => setBlockDevice(path, b)}>{describeBinding(b)}</button
                >{/each}</span
            >
          {/if}
        {/if}
      </span>
      <span class="bval">
        {#if c?.sizing?.ok}
          <span class="susebind"
            >W {formatQuantity(c.sizing.W, 'm')} · I<sub>D</sub>
            {formatQuantity(c.sizing.id, 'A')}<ErrorMark mark={idMark} about="id of {at}" /></span
          >
        {:else if !c || c.sizing}
          <span class="v-none">— {VERDICT_WORDS['not-calculated']}</span>
        {/if}
      </span>
      <span class="bmarks">
        {#if block?.ref}
          {#if pinned}
            <span
              class="refb pinned"
              title="pinned snapshot of {block.ref} — the embedded copy wins and no longer tracks the library sheet; internals are local and editable"
              >⤷ {block.ref} · pinned</span
            >
          {:else}
            <span class="refb" title={CONTROL_HELP.refBlock}>⤷ {block.ref}</span>
            <!-- Only a MATERIALIZED ref can detach (an unresolved one has nothing to copy —
                 rendering the button would be a dead control). -->
            {#if !inRef && block.doc}
              <button class="detach" title={CONTROL_HELP.detachRef} onclick={() => detachRef(path)}
                >detach</button
              >
            {/if}
          {/if}
        {/if}
      </span>
      <span class="bfree" data-slot="block">
        {#if c?.simplification}
          {@const ra = readAs(c.simplification, path)}
          <span class="mk {ra.cls}" data-read-as={ra.cls}>{ra.text}</span>
        {/if}
        <!-- The declaration on this block's entry: it covers the block and the blocks below it. -->
        {#if authored}
          {@const bf = formOf(authored.simplifications)}
          <select
            class="sel bsimpl"
            aria-label="simplification declared on block {name}"
            title={CONTROL_HELP.blockSimplification}
            data-block-simplification={at}
            value={bf.form}
            onchange={(e) => {
              const f = (e.currentTarget as HTMLSelectElement).value as Form;
              setSimplification(path, f, f === 'typed' ? bf.vds || typedStart(c) : '');
            }}
          >
            <option value="none"
              >{path.length === 1 ? 'inherit from the sheet' : 'inherit from the parent'}</option
            >
            <option value="bare">{simplificationLabel('own-gate', true)}</option>
            <option value="typed">{simplificationLabel('typed', true)}</option>
          </select>
          {#if bf.form === 'typed'}
            <label class="fld bvds"
              ><input
                value={bf.vds}
                size={Math.max(3, bf.vds.length)}
                aria-label="drain voltage for block {name}"
                onchange={(e) => {
                  // An empty drain voltage is not a declaration: the field keeps the last one.
                  const v = e.currentTarget.value.trim();
                  if (v) setSimplification(path, 'typed', v);
                  else e.currentTarget.value = bf.vds;
                }}
              /><span class="u">V</span></label
            >
          {/if}
        {/if}
      </span>
    </div>
    <ErrorReason mark={idMark} />
    <!-- The rest of the block opens from its row: what the device is, why its verdict is what it
         is, the bias it was sized at, its operating point and the values it hands up. -->
    <div class="bdetail" hidden={!opened.has(bkey)}>
      {#if c?.title ?? block?.doc?.title}<p class="btitle">{c?.title ?? block?.doc?.title}</p>{/if}
      {#if block?.doc?.description}
        <p class="snote sudesc">{@html mathText(block.doc.description)}</p>
      {/if}
      {#if why.length}
        <div class="sblock" data-block-reason>
          {#each why as l, k (k)}<p>{@render line(l)}</p>{/each}
        </div>
      {/if}
      {#if c?.sizing?.ok && c.sizing.bias}
        {@const mark = blockMark('vgs', c.sizing.vgs, 'bias')}
        <p class="sbias" title={biasHelp(c.sizing.assumed)}>
          V<sub>GS</sub>
          {formatQuantity(c.sizing.vgs, 'V')}<ErrorMark {mark} about="vgs of {at}" /> · @ {biasStr(
            c.sizing.bias,
            c.sizing.assumed,
          )}
        </p>
        <ErrorReason {mark} />
      {/if}

      <!-- A referenced block's givens belong to the library sheet — no in-place bias editor
         (the applied operating point still shows in the sizing line; params remain the
         customization channel, and detach makes the internals local). -->
      {#if !isRef}{@render biasCtl(block?.doc?.givens, c?.sizing, path)}{/if}
      {#if c && Object.keys(c.provides).length}
        <div class="prov" title={CONTROL_HELP.provide}>
          {#each Object.entries(c.provides) as [k, v]}<code
              >{@html qLabel(joinProvide(c.name, k))}={provideText(k, v)}<ErrorMark
                mark={blockMark(k, v)}
                about="{k} of {at}"
              /></code
            >{/each}
        </div>
        {#each Object.entries(c.provides) as [k, v] (k)}<ErrorReason
            mark={blockMark(k, v)}
          />{/each}
      {/if}
    </div>
    {#if c?.blocks?.length}
      <div class="skids">
        {#each c.blocks as part}{@render childCard([...path, part.name], isRef)}{/each}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet picker()}
  <!-- The sheet's one picker: a library sheet loads into this one; an open sheet is shown. -->
  <select class="rm" onchange={pickSheet} title={CONTROL_HELP.sheet} data-sheet-select>
    <option value="" selected={!open?.titles.length}>sheet…</option>
    <option value="empty">Empty sheet</option>
    {#each menu as g, gi}
      <optgroup label={g.label}>
        {#each g.sheets as s, si}<option value={`${gi}:${si}`}>{menuLabel(s)}</option>{/each}
      </optgroup>
    {/each}
    {#if open?.titles.length}
      <optgroup label="Open sheets">
        {#each open.titles as t, i (i)}<option value={`open:${i}`} selected={i === open.active}
            >{t || 'untitled sheet'}</option
          >{/each}
      </optgroup>
    {/if}
  </select>
  {#if open?.titles.length}<span class="sopen" data-sheets-open>{open.titles.length} open</span
    >{/if}
{/snippet}

<!-- The verdict of each corner. -->
{#snippet cornerChips(res: SheetResult)}
  {#if res.rangeEnds?.length}
    <!-- The design point's entry reads the same point the compliance count reads. -->
    {@const dpt = refRun?.points[0]}
    {@const dv = cornerVerdict(dpt)}
    {@const dlook = lookOf(dv)}
    {@const dload = loadContext(dpt?.verdict?.verdict)}
    {@const dline =
      !dpt || waiting || unfound || passes(dpt)
        ? undefined
        : (reasonLines[0] ?? (pointSaidAtField ? undefined : pointLines(refRun!, dpt)[0]))}
    {@const dmiss = missAt(refRun, dpt)}
    <!-- An advisory target never decides a corner's verdict, but one that is missed there is
     said beside it, with the mark of a miss, so "compliant" never hides it. -->
    <!-- Every corner chip reads one way: its verdict, then a "·" before the next segment. -->
    {#snippet advisoryFails(at: CompliancePoint['verdict'])}
      {@const n = waiting || at?.verdict === 'undetermined' ? 0 : (at?.missed?.length ?? 0)}
      {#if n}<span class="advf" data-advisory-fails={n}
          ><span class="g fail">{CHIP.fail}</span>
          {n}
          {n === 1 ? 'target missed' : 'targets missed'}</span
        >
        ·{/if}
    {/snippet}
    <div class="sedges">
      <span class="glabel" title={CONTROL_HELP.operatingRange}
        >corners{#if runs.length > 1 && refKey}&nbsp;at {condText(refKey)}{/if}</span
      >
      <!-- The design point is a corner too: the compliance count includes it, so the list
       does. -->
      <span class="sedge" data-design-point data-verdict={dv}>
        <span class="vbadge {dlook.cls}"
          >{@render verdictGlyph(dv)}
          {(dload ? capital : String)(wordOf(dv))}{dload}</span
        >
        ·
        {@render advisoryFails(dpt?.verdict)}
        {designPointName(res.values)}
        {#if missingDevices.length || missingTypes.length}<i data-load-short
            >· {partWords([...missingDevices, ...missingTypes].flatMap((m) => m.blocks))}</i
          >{:else if dmiss && dline}<i
            >· {@render cornerMiss(dmiss, cornerMarks(dmiss), refRun?.design === 'sized')}</i
          >{:else if dline}<i>· {@render line(dline)}</i>{/if}
      </span>
      {#each res.rangeEnds as e (e.name)}
        {@const lines = waiting ? [] : rangeEndLines(e)}
        {@const solved = rangeEndSolved(e)}
        {@const v = waiting ? undefined : e.verdict?.verdict}
        {@const miss = waiting ? undefined : endMiss(e)}
        {@const word = waiting ? undefined : shownAs(e.verdict)}
        {@const look = lookOf(word)}
        <span
          class="sedge"
          title={rangeEndTitle(e, lines)}
          data-range-end={e.name}
          data-corner={e.corner?.map((k) => `${k.param}=${k.end}`).join(',')}
          data-verdict={word ?? 'not-calculated'}
        >
          <!-- An end not calculated says so once, in its sentence; its tag keeps the mark. -->
          <span class="vbadge {look.cls}"
            >{@render verdictGlyph(word)}{v || !lines.length
              ? ` ${wordOf(word ?? 'not-calculated')}`
              : ''}</span
          >
          ·
          {@render advisoryFails(e.verdict)}
          {endName(e.name)}{#if !waiting && rangeEndMark(e)}&nbsp;{rangeEndMark(e)}{/if}
          {#if v === 'compliant'}{#each solved as s (s.name)}<i
                >· {s.text}<ErrorMark mark={s.mark} about={s.name} />&nbsp;</i
              >{/each}{:else if miss}<i
              >· {@render cornerMiss(miss, missMarks(miss, `end:${e.name}`), false)}</i
            >{:else if lines.length}<i
              >· {@render line(
                v ? endLine(e, lines[0]) : unnamedEnd(lowerLead(lines[0]), e.name),
              )}</i
            >{/if}
        </span>
      {/each}
    </div>
    {#each res.rangeEnds as e (e.name)}
      {@const v = waiting ? undefined : e.verdict?.verdict}
      {#if v === 'compliant'}
        {#each rangeEndSolved(e) as s (s.name)}<ErrorReason mark={s.mark} />{/each}
      {:else if v && endMiss(e)}
        {@const marks = missMarks(endMiss(e)!, `end:${e.name}`)}
        <ErrorReason mark={marks.lhs} /><ErrorReason mark={marks.rhs} />
      {:else if v}
        {#each rangeEndLines(e).slice(0, 1) as l, i (i)}
          {#each marksIn(endLine(e, l)) as mark, k (k)}<ErrorReason {mark} />{/each}
        {/each}
      {/if}
    {/each}
    <!-- Over several conditions the count takes every condition's corners, so the list names
     them all: each other condition's, grouped under it, in the words of its own run. -->
    {#if runs.length > 1}
      {#each runs.filter((r) => !refKey || !sameCondition(r.key, refKey)) as r (conditionKeyId(r.key))}
        {@const shared = sharedReason(r)}
        <div class="sedges" data-corners-at={condLabel(r.key)}>
          <span class="glabel">at {condText(r.key)}</span>
          {#if shared}<span class="sshared" data-shared-reason>{@render line(shared)}</span>{/if}
          {#each r.points as pt (pt.rangeEnd ?? '')}
            {@const w = cornerVerdict(pt)}
            {@const [why] = waiting ? [] : pointLines(r, pt)}
            {@const miss = missAt(r, pt)}
            {@const lk = lookOf(w)}
            <span
              class="sedge"
              data-design-point={pt.rangeEnd === undefined ? '' : undefined}
              data-range-end={pt.rangeEnd}
              data-verdict={w}
            >
              <span class="vbadge {lk.cls}">{@render verdictGlyph(w)} {wordOf(w)}</span>
              ·
              {@render advisoryFails(pt.verdict)}
              {pt.rangeEnd !== undefined
                ? endName(pt.rangeEnd)
                : designPointName(r.result?.values ?? {})}
              {#if why && miss}<i
                  >· {@render cornerMiss(
                    miss,
                    cornerMarks(miss),
                    r.design === 'sized' && pt.rangeEnd === undefined,
                  )}</i
                >{:else if why && !shared}<i>· {@render line(why)}</i>{/if}
            </span>
          {/each}
        </div>
      {/each}
    {/if}
  {/if}
{/snippet}

<!-- Of several conditions, the one that the numbers are of. -->
{#snippet shownCondition()}
  {#if file && (multi || holding) && result && refKey}
    <p class="scap sstamp">
      The rows above have the numbers at <b>{condText(refKey)}</b>{#if holding && agg.base}, with
        the hardware sized at <b>{condText(agg.base)}</b>{/if}.
    </p>
  {:else if multi && result && refKey}
    <p class="scap sstamp">
      detail below is <b>{condText(refKey)}</b> — one of {runs.length} conditions
    </p>
  {:else if holding && result && refKey && agg.base}
    <p class="scap sstamp">
      detail below is <b>{condText(refKey)}</b>, with the hardware sized at
      <b>{condText(agg.base)}</b>
    </p>
  {/if}
{/snippet}

<!-- What stops the numbers of a sheet file where nothing is left to set, in the line under the title. -->
{#snippet stops()}
  {#snippet load(name: string, blocks: readonly string[])}<button
      type="button"
      class="iref"
      title="Load a table for {partWords(blocks)}"
      onclick={bench.openLoad}
      data-load-missing>{name}</button
    >{/snippet}
  {#if isClosed}{SEP}tables not open{/if}
  {#each missingDevices as m (m.name)}{SEP}no table for {@render load(m.name, m.blocks)}{/each}
  {#each missingTypes as m (m.name)}{SEP}no {@render load(`${m.type} table`, m.blocks)}{/each}
  {#each unchosenTypes as m (m.type)}<span data-bind-type
      >{` · choose the table of ${partWords(m.blocks)}: `}{#each m.candidates as b, k (b)}{k
          ? ', '
          : ''}<button
          type="button"
          class="iref"
          data-bind-candidate={b}
          onclick={() => bindBlocks(m.blocks, b)}>{describeBinding(b)}</button
        >{/each}</span
    >{/each}
  {#if rows?.unsupported.length}<OpenItems
      items={rows.unsupported}
      kind="not supported"
      onGo={clickField}
    />{/if}
{/snippet}

<!-- What stands after `Undo` in the bar over the rows of a sheet file. -->
{#snippet keepAndCompare()}
  <KeepAndCompare
    counted={host.counted!}
    rows={rows!}
    runs={answeredRun?.runs ?? []}
    isCalculating={!answeredRun && evaluator.busy('run')}
    before={host.before}
    {kept}
    onKept={onKept!}
    sheets={open?.files ?? []}
    {bench}
    {refs}
    onUse={(design) => host.make({ file: design, path: [] })}
    onNetlist={wiring ? openNetlist : undefined}
  />
{/snippet}

<!-- What stands below the equations of a sheet file: each point that is checked, and what the result
     rests on. -->
{#snippet belowEquations()}
  <div class="belowequations">
    {@render conditionTable()}
    {@render shownCondition()}
    {#if result}{@render cornerChips(result)}{/if}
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

{#snippet verdictGlyph(v: ShownVerdict | undefined)}<span class:nearglyph={v === 'borderline'}
    >{lookOf(v).glyph}</span
  >{/snippet}
{#snippet conditionTable()}
  <!-- Every selected condition, each with its own two answers and its own label. The aggregate
   in the verdict sentence is a fold of exactly these rows, and never replaces them. Holding the
   nominal design at one condition is two of them: where it was sized, and in a corner check. -->
  {#if multi || holding}
    <div class="gh" data-corner-head>
      Corners{#if agg.base}
        <span class="x">· the design sized at {condText(agg.base)}, checked at each condition</span
        >{/if}
    </div>
    <div class="sscroll">
      <table class="scorntab" role={ROLE.table}>
        <thead role={ROLE.rowgroup}>
          <tr role={ROLE.row}>
            <th role={ROLE.columnheader}>Condition</th>
            <th role={ROLE.columnheader}>Sized</th>
            <th role={ROLE.columnheader}>Verdict</th>
            {#if hasRange}<th role={ROLE.columnheader} data-range-head>{cornerAxesHead}</th>{/if}
            <th role={ROLE.columnheader}>Detail</th>
          </tr>
        </thead>
        <tbody role={ROLE.rowgroup}>
          {#each runs as r (conditionKeyId(r.key))}
            {@const detail = waiting ? [] : runDetail(r)}
            {@const summary = waiting ? [] : runSummary(r)}
            {@const notes = waiting ? [] : rowNotes(r)}
            {@const count = waiting ? '' : rowCornerCount(r)}
            {@const cls = waiting ? '' : runClass(r)}
            {@const verdict = waiting ? 'not-calculated' : rowVerdict(r)}
            <tr
              role={ROLE.row}
              class="st-{cls}"
              class:hl={cls === 'no'}
              data-corner-row={condLabel(r.key)}
            >
              <td role={ROLE.cell} class="ccond">{condCell(r.key)}</td>
              <td role={ROLE.cell} class="cdes" title={CONTROL_HELP.cornerDesign}
                >{designCell(r)}</td
              >
              <td role={ROLE.cell} class="ccl">{@render verdictGlyph(verdict)} {wordOf(verdict)}</td
              >
              {#if hasRange}<td role={ROLE.cell} class="ccv" title={rangeTitle(r)}
                  >{#if count}{@render verdictGlyph(verdict)}
                    {count}
                    {#if cornerAxesWords}<span class="caxes">{`${cornerAxesWords} `}</span
                      >{/if}corners comply{/if}</td
                >{/if}
              <td role={ROLE.cell} class="ccd"
                >{#if notes.length}≈&nbsp;{/if}{#each summary as s, k (k)}{k
                    ? ' · '
                    : ''}{s.text}{@render withinNote(
                    s.within,
                  )}{/each}{#if detail.length || notes.length}
                  <details class="swhy cwhy">
                    <summary>why</summary>
                    {#each detail as l, k (k)}<p>{@render line(l)}</p>{/each}
                    {#each notes as d, k (k)}<p>{d}</p>{/each}
                  </details>{/if}</td
              >
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/snippet}

{#snippet restsOn()}
  <!-- The values the run imposed instead of solving. An imposed value is not a fault. -->
  {#if imposedLines.length}
    <div class="simposed" data-imposed-values>
      <span class="glabel">Imposed</span>
      {#each imposedLines as l, k (k)}<p>{@render line(l)}</p>{/each}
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
      <!-- A sheet file opens the comparison from the list of `Compare`, and only its result stands here. -->
      {#if netlist.outcome || !file}
        <button
          class={netlist.outcome
            ? `wireb nlres ${netlist.outcome.same ? 'ok' : 'skip'}`
            : 'spickb nlact'}
          title={CONTROL_HELP.netlistCompare}
          onclick={(e) => openNetlist(e.currentTarget)}
          data-netlist-compare={netlist.outcome ? (netlist.outcome.same ? 'same' : 'open') : 'none'}
          >{netlist.outcome
            ? `${netlist.outcome.same ? '✓ ' : ''}${netlist.outcome.text}`
            : 'compare with a netlist'}</button
        >
      {/if}
    {/if}
    {#if refKey && !multi}
      <span class="scond" data-condition={condLabel(refKey)} title={CONTROL_HELP.cornerSelection}
        >at {condText(refKey)}</span
      >
    {/if}
    <!-- What the verdict rests on: a doc-level fact carried on the result, so it costs nothing
      here and reads the same whichever condition the reference run is. -->
    {#if evaluated && result?.assumptions?.length}
      <span class="sassume" title={CONTROL_HELP.assumptions}
        >sized under {result.assumptions.length}
        {result.assumptions.length === 1 ? 'assumption' : 'assumptions'}: {result.assumptions.join(
          ', ',
        )}</span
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
    <!-- What each held expression came to at this run: the gate bias a node under a gate needs,
      or the zero a current balance reads. -->
    {#if evaluated && result?.holdValues && Object.keys(result.holdValues).length}
      <span class="sassume" data-hold-values title={CONTROL_HELP.holdValues}
        >holds {Object.entries(result.holdValues)
          .map(
            ([name, v]) =>
              `${cfg.params.find((p) => p.name === name)?.hold ?? name} at ${paramValueText(name, v)}`,
          )
          .join(' · ')}</span
      >
    {/if}
  </p>
  {#if result}
    {@const res = result}
    {#if delivered.length}
      <div class="sdelivered" title={CONTROL_HELP.deliveredCurrent} data-delivered>
        current delivered at each imposed voltage: {delivered
          .map((x) => `${x.wire}${UNIT_SPACE}${formatQuantity(x.current, 'A')}`)
          .join(' · ')}{#if sizedDesign}{` · ${ERROR_UNKNOWN}`}{@render notCovered(
            'these currents',
          )}{/if}
      </div>
    {/if}
    <!-- The simplified circuit, solved beside the design and reported apart from it: a step
            toward the design, not the design, so its own panel follows all of the design's detail. -->
    {#if res.simplified && !rows}
      <SimplifiedReport report={res.simplified} result={res} />
    {/if}
  {/if}
{/snippet}

{#snippet cornerControl()}
  <!-- Shown also when there is no choice to make, so the control never vanishes: with one
       condition loaded, the choices that need more are disabled and say why. -->
  {#if showCornerCtl || conditions.length === 1}
    <div class="scorners" data-corners={cornerCount}>
      <span class="glabel" title={CONTROL_HELP.cornerSelection}>Check at</span>
      <span
        class="seg"
        role="group"
        aria-label="Check at"
        title={CONTROL_HELP.cornerSelection}
        data-corner-conditions={conditionMode}
      >
        {#each CONDITION_MODES as m (m)}
          <button
            type="button"
            data-mode={m}
            aria-pressed={conditionMode === m}
            use:disabledWhy={oneCondition && m !== 'base'
              ? { reason: oneCondition, by: cornerWhyId }
              : null}
            onclick={() => setConditionMode(m)}
            >{m === 'base'
              ? 'sizing condition'
              : m === 'chosen'
                ? 'chosen'
                : `all conditions (${conditions.length})`}</button
          >
        {/each}
      </span>
      {#if oneCondition}<span class="why-disabled" id={cornerWhyId} data-corner-why
          >{oneCondition}</span
        >{/if}
      {#if conditionMode === 'chosen'}
        {#each conditionOptions as c (conditionKeyId(c.key))}
          <label class="ckey" class:absent={c.absent} data-corner-condition={condLabel(c.key)}>
            <input
              type="checkbox"
              checked={c.on}
              onchange={() => toggleCondition(c.key)}
            />{condText(c.key)}{#if c.absent}<i>not loaded</i>{/if}
          </label>
        {/each}
      {/if}
      <label class="ckey" title={CONTROL_HELP.cornerBase}>
        sized at
        <select
          data-corner-base
          value={selection.base ? conditionKeyId(selection.base) : ''}
          onchange={(e) => {
            const id = (e.currentTarget as HTMLSelectElement).value;
            setSelection({ base: conditions.find((k) => conditionKeyId(k) === id) });
          }}
        >
          <option value="">nominal{nominalKey ? ` (${condText(nominalKey)})` : ''}</option>
          {#each conditions as k (conditionKeyId(k))}
            <option value={conditionKeyId(k)}>{condText(k)}</option>
          {/each}
          {#if selection.base && !conditions.some((k) => sameCondition(k, selection.base!))}
            <option value={conditionKeyId(selection.base)}
              >{condText(selection.base)} (not loaded)</option
            >
          {/if}
        </select>
      </label>
      {#each sheetAxes as a (a)}
        <label class="ckey" data-corner-axis={a} title={CONTROL_HELP.cornerAxes}>
          <input
            type="checkbox"
            checked={!selection.excludeAxes.includes(a)}
            onchange={() => setSelection({ excludeAxes: toggleOut(selection.excludeAxes, a) })}
          />{axisEndsText(a)}
        </label>
      {/each}
      {#each sheetEnds as n (n)}
        <label class="ckey" data-corner-end={n} title={CONTROL_HELP.cornerEnds}>
          <input
            type="checkbox"
            checked={!selection.excludeEnds.includes(n)}
            onchange={() => setSelection({ excludeEnds: toggleOut(selection.excludeEnds, n) })}
          />{n}
        </label>
      {/each}
      <span class="scount" data-corner-count
        >{cornerCount} {cornerCount === 1 ? 'corner' : 'corners'}</span
      >
      {#if leftOut.length}
        <span class="scount" data-corner-left-out>{leftOut.join('; ')}</span>
      {/if}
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
  {#if refusal}
    <!-- A document in a format this app does not read: the reason, and the picker that replaces
       it. Nothing else is read from it. -->
    <div class="shead">
      {@render picker()}{#if onRemove}<button
          class="rm sclose"
          onclick={onRemove}
          title="remove panel">×</button
        >{/if}
    </div>
    <p class="perr prefused" data-refused>{refusal}</p>
    {#if verdictLost.length || (unrestored && restoreStored !== undefined)}
      <div class="srestorebar">
        {#if verdictLost.length}
          <button onclick={acceptRestore} title={CONTROL_HELP.restoreAccept} data-restore-accept
            >evaluate without {verdictLost.length === 1 ? 'this piece' : 'these pieces'}</button
          >
        {/if}
        <button title={CONTROL_HELP.exportStored} onclick={() => exportSheet(false)}
          >⤓ stored json</button
        >
      </div>
    {/if}
  {:else}
    {#if restoreNote}
      <p class="perr srestore" data-restore-lost>{restoreNote}</p>
    {/if}
    <!-- The head row, the verdict sentence and the tabs stay at the top of the sheet's scroll box,
       so the answer is in view in every tab and at any scroll. -->
    <div class="stop" bind:offsetHeight={topHeight}>
      <!-- The head row: what the sheet is and its two answers, and the one menu that sends the design
   out of the app. The busy line sits here, because it says that the answers on the row are
   being worked out. -->
      <div class="shead">
        <div class="stitle">
          {@render picker()}
          {#if file}
            <input
              class="filetitle"
              type="text"
              aria-label="Title of the sheet"
              value={file.title}
              onchange={(e) => {
                const title = e.currentTarget.value.trim();
                if (title) host.make(sheetFile.setKey(file, ['title'], title));
                else e.currentTarget.value = file.title;
              }}
            />
          {:else}<strong>{cfg.title}</strong>{/if}
          <!-- The verdict of the sheet over every point that is checked, then the count of the points
         that comply, with the ones that could not be answered and the ones never run counted apart. -->
          {#if firstRun}
            <!-- Before the first run the verdict line below says the sheet is not calculated yet;
               the badge stays empty rather than say it twice. -->
            <span class="sbusy" data-feasibility data-verdict="none"></span>
          {:else}
            {@const look = lookOf(badgeVerdict)}
            <!-- A screen reader hears the verdict when it is final, because the region is busy until then. -->
            <span
              class="vbadge {look.cls}"
              role="status"
              aria-busy={badgeVerdict === 'calculating'}
              title={waiting
                ? undefined
                : sheetVerdict === 'infeasible'
                  ? VERDICT_TITLE.infeasible
                  : CONTROL_HELP.feasBadge}
              data-feasibility
              data-verdict={badgeVerdict}>{@render verdictGlyph(badgeVerdict)} {verdictWords}</span
            >
            {#if badgeStamp}<span class="sheldat" title={CONTROL_HELP.cornerBase} data-badge-stamp
                >{badgeStamp}</span
              >{/if}
          {/if}
          {#if hasCorners && !waiting}
            <!-- A count, in a neutral outline: the rows below carry which corners fail. -->
            <span class="compb" title={complianceTitle} data-compliance>{complianceText}</span>
          {/if}
          <span class="sgap"></span>
          {#if busyText}
            <span class="sbusy" role="status" data-busy title={CONTROL_HELP.evaluating}
              >{busyText}</span
            >
          {/if}
          <span class="sexp">
            {#if copied}<span class="scopied" role="status">copied ✓</span>{/if}
            <!-- Export: copy the results, the sheet as authored and, when it refers to other sheets,
       flattened, and the netlist. In a narrow sheet the same menu is named "More".
       Escape-to-dismiss is a keyboard ENHANCEMENT on a natively interactive disclosure. -->
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <details
              class="sexpmenu"
              data-export-menu
              onkeydown={(e) => {
                if (e.key !== 'Escape') return;
                const d = e.currentTarget as HTMLDetailsElement;
                d.open = false;
                (d.querySelector('summary') as HTMLElement | null)?.focus();
              }}
            >
              <summary title="export this sheet"
                ><span class="swide">Export ▾</span><span class="snarrow">More ▾</span></summary
              >
              <div class="sexppop" role="menu">
                <button
                  role="menuitem"
                  data-copy-results
                  title={restoreLost?.length
                    ? CONTROL_HELP.restoreHeld
                    : !result || waiting
                      ? NOT_YET
                      : CONTROL_HELP.copyResults}
                  use:disabledWhy={restoreLost?.length
                    ? 'the stored sheet could not be restored whole: edit it to copy its results'
                    : !result || waiting
                      ? { reason: NOT_YET, inline: true }
                      : null}
                  onclick={(e) => {
                    closeMenu(e);
                    copyResults();
                  }}>copy results</button
                >
                <button
                  role="menuitem"
                  title={restoreLost?.length ? CONTROL_HELP.exportStored : CONTROL_HELP.exportSheet}
                  onclick={(e) => {
                    closeMenu(e);
                    exportSheet(false);
                  }}>sheet JSON</button
                >
                {#if hasRefs}
                  <button
                    role="menuitem"
                    use:disabledWhy={{
                      reason: restoreLost?.length
                        ? 'the stored sheet could not be restored whole: edit it to flatten it'
                        : flatBlocked
                          ? 'a reference did not resolve, so a flattened copy could not stand alone'
                          : null,
                      inline: true,
                    }}
                    title={restoreLost?.length
                      ? CONTROL_HELP.restoreHeld
                      : flatBlocked
                        ? 'a reference did not resolve (see warnings) — a flattened export could not be self-contained'
                        : CONTROL_HELP.exportFlat}
                    onclick={(e) => {
                      closeMenu(e);
                      exportSheet(true);
                    }}>flattened JSON</button
                  >
                {/if}
                <button
                  role="menuitem"
                  use:disabledWhy={{ reason: spiceBlocked, inline: true }}
                  title={spiceBlocked ?? CONTROL_HELP.exportSpice}
                  onclick={(e) => {
                    const menu = e.currentTarget.closest('details') as HTMLDetailsElement;
                    menu.open = false;
                    openSpice(menu.querySelector('summary') ?? undefined);
                  }}
                  data-spice-open>Netlist…</button
                >
              </div>
            </details>
            {#if onRemove}<button class="rm sclose" onclick={onRemove} title="remove panel"
                >×</button
              >{/if}
          </span>
        </div>
      </div>

      {@render verdictLine()}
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
            >{t.label}{#if tabState[t.id]}<span class="k">{` · ${tabState[t.id]}`}</span
              >{/if}</button
          >
        {/each}
      </div>
    </div>
    <!-- A condition refused before the engine ran has no items to read: its refusal is said in the
       words the run gives for it. A run that started and did not complete shows what it
       calculated before it stopped, said as such. -->
    {#if refRun && refRun.state === 'not-evaluated' && !refRun.result && closedIn(refRun).length < refRun.issues.length}
      <div class="snotev" data-not-evaluated={condLabel(refRun.key)}>
        {#each pointLines(refRun, refRun.points[0]) as l, k (k)}
          <p class="sissue">{@render line(l)}</p>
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
    {#if warnLines.length || listedUnitLines.length}
      <div class="banner warn swarns" data-warnings>
        <span class="g near" aria-hidden="true">!</span>
        <div class="swarnlist">
          {#each warnLines as w}<p class="pwarn" title={w}>{w}</p>{/each}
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
        This bench was stored when each sheet panel chose its own conditions; its panels now share
        one selection. Before, this panel ran <span data-corner-before>{cornersChange.before}</span
        >; now it runs <span data-corner-now>{cornersChange.now}</span>.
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
      {#if rows}<FileDesign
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
          tools={onKept && keepAndCompare}
          searched={searchedNote}
          {hintHtmlOf}
          isWaiting={waiting}
        />{:else}
        <div class="sside seg" role="group" aria-label="Show" data-side-switch>
          <button
            type="button"
            data-side="design"
            aria-pressed={side === 'design'}
            onclick={() => (side = 'design')}>Design</button
          >
          <button
            type="button"
            data-side="result"
            aria-pressed={side === 'result'}
            onclick={() => (side = 'result')}>Result</button
          >
        </div>
        <div class="scols" data-side={side}>
          <div class="sdesign" data-column="design">
            {#each paramGroups as g (g.label)}
              <div class="sgroup" data-param-group={g.label}>
                <div class="gh">
                  <span class="glabel" title={g.help}>{g.label}</span>{#if g.note}<span class="x"
                      >· {g.note}</span
                    >{/if}
                </div>
                <div class="svars">
                  {#each g.params as p}{@render paramRow(p)}{/each}
                </div>
              </div>
            {/each}
            <!-- The simplification follows the parameters in the design column, because it is a decision
           about the circuit that the engine proves. The mark under it shows only while a
           declaration is in force, and names where it comes from. -->
            <div class="sslot" data-slot="simplification">
              <div class="ssimpl">
                <label class="simpl" title={CONTROL_HELP.simplification}>
                  <span class="lab">Simplification</span>
                  <select
                    class="sel"
                    aria-label="Simplification for the whole sheet"
                    data-sheet-simplification
                    value={sheetTyped ? 'typed' : sheetForm.form}
                    onchange={(e) => {
                      const f = (e.currentTarget as HTMLSelectElement).value as Form;
                      // The typed form is declared once its drain voltage is typed: until then the field
                      // waits, and nothing is written.
                      sheetTypedPending = f === 'typed' && sheetForm.form !== 'typed';
                      if (!sheetTypedPending) setSimplification([], f, sheetForm.vds);
                    }}
                  >
                    <option value="none">none declared</option>
                    <option value="bare">{simplificationLabel('own-gate')}</option>
                    <option value="typed">{simplificationLabel('typed')}</option>
                  </select>
                  {#if sheetTyped}
                    <label class="fld bvds"
                      ><input
                        value={sheetForm.vds}
                        size={Math.max(3, sheetForm.vds.length)}
                        placeholder="V_DS"
                        aria-label="drain voltage for the whole sheet"
                        data-sheet-vds
                        onchange={(e) => {
                          // An empty drain voltage is not a declaration: the field keeps the last one.
                          const v = e.currentTarget.value.trim();
                          if (v) {
                            sheetTypedPending = false;
                            setSimplification([], 'typed', v);
                          } else e.currentTarget.value = sheetForm.vds;
                        }}
                      /><span class="u">V</span></label
                    >
                  {/if}
                </label>
                {#if result?.simplified?.declared.length}
                  <span class="mk sim" data-simplified-mark
                    >simplified circuit · {declaredWords(result.simplified.declared)}</span
                  >
                  <span class="snote"
                    >the design’s values still come from the full circuit; the simplified circuit is
                    reported apart, below the checks</span
                  >
                {/if}
              </div>
              <!-- A group that did not settle, with the simplification the engine names to separate it:
             the button is the designer's declaration, and Undo takes it back. -->
              {#each separable as g (g.key)}
                <div class="sgroup" data-separate={g.key}>
                  <span
                    >{g.members.join(' · ')} did not settle. With {simplificationPhrase(
                      'own-gate',
                    )}, they no longer read each other.</span
                  >
                  <button type="button" class="btn primary" onclick={declareFromOffer}
                    >Declare “{simplificationLabel('own-gate', true)}” on the sheet</button
                  >
                </div>
              {/each}
              {#if declaredUndo}
                <div class="banner info sdeclared" data-declared>
                  <p>
                    <b>Declared on the sheet:</b>
                    {simplificationLabel('own-gate', true)}. The full circuit’s searches now start
                    from the simplified circuit’s values, and the simplified circuit is reported
                    apart. The design is still solved on the full circuit.
                    {#if stillUnsettled}
                      <b data-still-unsettled
                        >The full circuit still did not settle after the declaration.</b
                      >
                    {/if}
                  </p>
                  <span class="act"
                    ><button type="button" class="btn" data-declared-undo onclick={undoDeclared}
                      >Undo</button
                    ></span
                  >
                </div>
              {/if}
            </div>
            <!-- The bench's corner selection: which conditions, which operating axes and which named range
           ends count, and where the design is sized. Bench state, never written into the document —
           the sheet describes the design; which corners count is a property of this bench, and every
           panel, sweep, map and sensitivity view on it reads the same one. -->
            <details
              class="srange"
              data-range-editor
              open={rangeOpen}
              ontoggle={(e) => (rangeOpen = (e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary title={CONTROL_HELP.rangeEditor} data-range-count={ownPoints}
                >Operating range</summary
              >
              {#each ownAxes as a, i (i)}
                <div class="saxis" data-range-axis={a.param}>
                  <select
                    data-axis-param
                    value={a.param}
                    onchange={(e) =>
                      editAxis(i, { param: (e.currentTarget as HTMLSelectElement).value })}
                  >
                    {#each axisChoices as n (n)}
                      <option
                        value={n}
                        disabled={n !== a.param && ownAxes.some((b) => b.param === n)}>{n}</option
                      >
                    {/each}
                    {#if !axisChoices.includes(a.param)}<option value={a.param}>{a.param}</option
                      >{/if}
                  </select>
                  from
                  <input
                    data-axis-lo
                    value={a.lo}
                    onchange={(e) =>
                      editAxis(i, { lo: (e.currentTarget as HTMLInputElement).value })}
                  />
                  to
                  <input
                    data-axis-hi
                    value={a.hi}
                    onchange={(e) =>
                      editAxis(i, { hi: (e.currentTarget as HTMLInputElement).value })}
                  />
                  <button data-axis-drop onclick={() => dropAxis(i)} title="remove this axis"
                    >×</button
                  >
                </div>
              {/each}
              <div class="saxis">
                <button
                  data-axis-add
                  use:disabledWhy={axisChoices.some((n) => !ownAxes.some((a) => a.param === n))
                    ? null
                    : 'every parameter that can be swept already has an axis'}
                  onclick={addAxis}>add axis</button
                >
                {#if axisPlan.cycle}
                  <span class="serr" data-axis-order="refused"
                    >refused: {axisPlan.cycle.join(' → ')} read each other</span
                  >
                {/if}
                {#if cfg.operatingRange?.length}
                  <span data-range-named
                    >named ends: {cfg.operatingRange.map((e) => e.name).join(', ')}</span
                  >
                {/if}
              </div>
            </details>
            <!-- The sizing of a single-device sheet: its device, and the bias it is sized at. -->
            {#if result?.sizing && !multi}
              <div class="sbindrow">
                {#if result.sizing.ok}
                  <!-- The sized device, as each block's row reads its own. -->
                  <span class="susebind bind" data-sized
                    >W {formatQuantity(result.sizing.W, 'm')} · V<sub>GS</sub>
                    {formatQuantity(result.sizing.vgs, 'V')}<ErrorMark
                      mark={ownMark('vgs', result.sizing.vgs)}
                      about="vgs"
                    /> · I<sub>D</sub>
                    {formatQuantity(result.sizing.id, 'A')}<ErrorMark
                      mark={ownMark('id', result.sizing.id)}
                      about="id"
                    /></span
                  >
                  {#if biasText}
                    <span class="sbias" title={biasHelp(result.sizing?.assumed)}>at {biasText}</span
                    >
                  {/if}
                {/if}
                {@render biasCtl(storedDoc.givens, result.sizing, [])}
              </div>
              {#if result.sizing.ok}
                <ErrorReason mark={ownMark('vgs', result.sizing.vgs)} />
                <ErrorReason mark={ownMark('id', result.sizing.id)} />
              {/if}
            {/if}
            <!-- Outside the evaluated gate: these carry each block's device choice, which is exactly what
           a designer reaches for when a condition was refused for want of one. -->
            {#if cfg.blocks?.length}
              <div class="suses">
                <div class="gh">
                  <span class="glabel" title={CONTROL_HELP.provide}>Composed blocks</span><span
                    class="x">· each sized on the device it is bound to</span
                  >
                </div>
                {#each partsIn(storedDoc) as name}{@render childCard([name])}{/each}
              </div>
            {/if}
          </div>
          <!-- The result stays in view while the design column scrolls. A result taller than the
     window scrolls in its own column. -->
          <div class="sresult" data-column="result">
            <div class="sctl">
              {@render cornerControl()}
            </div>
            {@render shownCondition()}
            {#if result}
              {@const res = result}
              <div class="gh">
                <span class="glabel">Checks</span><span class="x"
                  >· {worstByCheck && measuredCorners
                    ? `worst over the ${measuredCorners} ${measuredCorners === 1 ? 'corner' : 'corners'} measured`
                    : refKey
                      ? `at ${condText(refKey)}`
                      : 'at the sizing condition'}</span
                >{@render errorLine('all')}
              </div>
              <div class="sscroll">
                <table class="srules ct" role={ROLE.table}>
                  <tbody role={ROLE.rowgroup}>
                    {#each CHECK_GROUPS as g (g.label)}
                      {@const rows = checkRows(res, g.physical)}
                      {@const ranged = g.physical && inputV !== undefined}
                      {#if rows.length || ranged}
                        <tr class="grp" role={ROLE.row}
                          ><td role={ROLE.cell} colspan="4" title={CONTROL_HELP.checkKind}
                            >{g.label}</td
                          ><td role={ROLE.cell} class="rcrit" title={CONTROL_HELP.checkKind}
                            >{rows.some((r) => markable.has(r.id)) ? 'critical' : ''}</td
                          ></tr
                        >
                        <!-- The input range follows the rows that stand for every transistor. -->
                        {@const lead = rows.findLast((r) => sharedRow(r))}
                        {#if ranged && !lead}{@render inputRangeRows(g.cls)}{/if}
                        {#each rows as r}
                          {@const note = noteOf(r)}
                          <!-- A width is the same at every corner, so it has no worst one. -->
                          {@const w = r.minWidth ? undefined : worstByCheck?.get(r.id)}
                          {@const worstFails = w !== undefined && w.marginPct < 0}
                          {@const wcheck = w && checkAt(w, r.id)}
                          {@const marks = errors.check(
                            `check:${r.id}`,
                            shownPoint,
                            r,
                            checkAs(r.id),
                            w && wcheck && { ...w, check: wcheck },
                          )}
                          <!-- Over several corners the mark follows the worst case: a check that holds
                           here and fails at another corner reads as failing. A margin that is smaller
                           than its table error reads as a near miss. -->
                          {@const isMiss = worstFails || r.status === 'fail'}
                          {@const shown = checkMark(isMiss ? 'fail' : r.status, !!marks.within)}
                          {@const isNear = shown === 'borderline'}
                          {@const key = `check:${r.id}`}
                          <tr
                            role={ROLE.row}
                            class="st-{shown} {g.cls}"
                            class:hl={shown === 'fail' && r.kind !== 'advisory'}
                            title={checkTitle(r)}
                            data-check={r.id}
                            data-item={rowItem(r)}
                          >
                            <td role={ROLE.cell} class="name"
                              ><span
                                class="g {STATUS_GLYPH[shown]}"
                                data-mark={shown}
                                title={shown === 'amber' || isNear
                                  ? marks.within
                                    ? CONTROL_HELP.withinTableError
                                    : CONTROL_HELP.amber
                                  : shown === 'na'
                                    ? CONTROL_HELP.checkNa
                                    : undefined}>{CHIP[shown]}</span
                              ><!-- The check in the designer's words; it opens its note and its scripting
                               name. --><button
                                type="button"
                                class="rid rnote"
                                aria-expanded={opened.has(key)}
                                data-note-toggle={r.id}
                                onclick={() => toggleOpen(key)}>{checkLabelOf(rr.doc, r.id)}</button
                              ></td
                            >
                            {#if r.status === 'na'}
                              <td role={ROLE.cell} class="m rnum na" colspan="3"
                                >— {VERDICT_WORDS['not-calculated']}</td
                              >
                            {:else}
                              <td role={ROLE.cell} class="m rnum"
                                >{checkSideText(rr.doc, r.id, r.lhsValue)}<ErrorMark
                                  mark={marks.lhs}
                                  about={checkLabelOf(rr.doc, r.id)}
                                /> / {checkSideText(rr.doc, r.id, r.rhsValue)}<ErrorMark
                                  mark={marks.rhs}
                                  about="the limit of {checkLabelOf(rr.doc, r.id)}"
                                /></td
                              >
                              <td
                                role={ROLE.cell}
                                class="m rmar"
                                class:neg={r.marginPct < 0 && !isNear}
                                class:near={r.marginPct < 0 && isNear}>{checkMarginText(r)}</td
                              >
                              <td role={ROLE.cell} class="rbar"
                                >{@render marginBar(r.marginPct, isNear)}</td
                              >
                            {/if}
                            <td role={ROLE.cell} class="rcrit"
                              >{#if markable.has(r.id)}<label
                                  ><input
                                    type="checkbox"
                                    aria-label="{checkLabelOf(rr.doc, r.id)} is critical"
                                    data-critical={r.id}
                                    checked={r.kind !== 'advisory'}
                                    onchange={(e) => markCritical(r.id, e.currentTarget.checked)}
                                  /></label
                                >{/if}</td
                            >
                          </tr>
                          <!-- The row keeps its name, value, margin and bar on one line. The relation
                           and the point where the check is tightest follow whole on this line. -->
                          <tr
                            class="rsubrow {g.cls}"
                            class:hl={shown === 'fail' && r.kind !== 'advisory'}
                            role={ROLE.row}
                            data-check-sub={r.id}
                          >
                            <td role={ROLE.cell} class="name rsub" colspan="5"
                              ><span class="m req rrel">{@render relation(r)}</span
                              >{#if w || noNumberText(r)}<span
                                  class="rsworst"
                                  class:neg={worstFails && !isNear}
                                  class:near={worstFails && isNear}
                                  title={worstByCheck ? CONTROL_HELP.worstAt : undefined}
                                  data-worst-at={r.id}>{@render worstText(r, w, marks.within)}</span
                                >{/if}{#if r.region === 'saturation' && noHeadroom.length}<span
                                  class="rsworst"
                                  data-no-headroom
                                  >{VERDICT_WORDS['not-calculated']} for {andWords(
                                    noHeadroom.map((d) => transistor(d.device)),
                                  )}</span
                                >{/if}{#if setsLength.has(r.id)}<span
                                  class="rsets"
                                  data-sets-length={r.id}>{` · sets ${setsLength.get(r.id)}`}</span
                                >{/if}{#if marks.within && !w}<span
                                  class="rsworst within"
                                  data-within-error={r.id}
                                  >margin {marks.within.margin} is within its table error of {marks
                                    .within.error}</span
                                >{/if}</td
                            >
                          </tr>
                          {#if marks.lhs?.open || marks.rhs?.open}
                            <tr class="rnoterow {g.cls}" role={ROLE.row} data-error-row={r.id}>
                              <td role={ROLE.cell} colspan="5"
                                ><ErrorReason mark={marks.lhs} /><ErrorReason
                                  mark={marks.rhs}
                                /></td
                              >
                            </tr>
                          {/if}
                          {#if opened.has(key)}
                            <tr class="rnoterow" role={ROLE.row} data-note={r.id}>
                              <td role={ROLE.cell} colspan="5">
                                {#if r.region === 'saturation'}{@render headroomList()}{/if}
                                {#if r.minWidth}{@render widthList()}{/if}
                                {#if note}<p class="snote">{@html mathText(note)}</p>{/if}
                                {#if r.detail && r.status !== 'na'}<p class="snote sdetail">
                                    {r.detail}
                                  </p>{/if}
                                {#if shortRelation(r)}<p class="snote sname">
                                    relation <Equation expr={r.text} />
                                  </p>{/if}
                                <p class="snote sname">scripting name <code>{r.id}</code></p>
                              </td>
                            </tr>
                          {/if}
                          {#if ranged && r === lead}{@render inputRangeRows(g.cls)}{/if}
                        {/each}
                      {/if}
                    {/each}
                  </tbody>
                </table>
              </div>
              {@render cornerChips(res)}
            {/if}
            {@render conditionTable()}
            {@render restsOn()}
          </div>
        </div>
      {/if}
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
      {#if file && !sweepable.length}
        <p class="feas" data-no-sweep>
          {openItems || undecided ? CONTROL_HELP.analysisUndetermined : NOT_YET}
        </p>
      {/if}
      <div class="sctl">
        <span class="stools">
          {#if sweepable.length}
            <label class="swsel" title={CONTROL_HELP.sheetSweep}>
              sweep
              <select
                value={active}
                onchange={(e) => onSweep((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">off</option>
                {#each sweepable as p}<option value={p.name}>{paramLabel(p)}</option>{/each}
              </select>
            </label>
          {/if}
          {#if active && sweepable2.length}
            <label class="swsel2" title={CONTROL_HELP.sheetSweep2}>
              ×
              <select
                value={active2}
                onchange={(e) => onSweep2((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">off</option>
                {#each sweepable2 as p}<option value={p.name}>{paramLabel(p)}</option>{/each}
              </select>
            </label>
          {/if}
          <!-- Each sample also asked at every range point the selection counts: off by default. -->
          {#if active && !twoD && rangeCount}
            <label class="swrange" title={CONTROL_HELP.sweepRange}>
              <input type="checkbox" data-sweep-range bind:checked={sweepRange} />Also check each
              design at the {cornersWords} ({1 + rangeCount} times the evaluations)
            </label>
          {/if}
          <!-- With several conditions on the page the chart still draws one: this one. -->
          {#if active && !twoD && multi && runs.length}
            <label class="swsel" title={CONTROL_HELP.sweepAt}>
              at
              <select
                data-sweep-at
                value={sweepKey ? conditionKeyId(sweepKey) : ''}
                onchange={(e) => (sweepPick = (e.currentTarget as HTMLSelectElement).value)}
              >
                {#each runs as r (conditionKeyId(r.key))}
                  <option value={conditionKeyId(r.key)}>{condText(r.key)}, {sizedWords(r)}</option>
                {/each}
              </select>
            </label>
          {/if}
          {#if active && !twoD && plotNames.length}
            <label class="swplot" title={CONTROL_HELP.sweepPlot}>
              plot
              <select
                data-plot
                value={plotted}
                onchange={(e) => (plotPick = (e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">margins</option>
                <ResultOptions names={plotNames} />
              </select>
            </label>
          {/if}
          {#if twoD}
            <MapControls
              host={map}
              bind:colour={mapColour}
              results={resultNames}
              at={multi
                ? `${keys.length} conditions`
                : single
                  ? lineText(conditionWords(primary, single))
                  : ''}
              onAt={openCheckAt}
              notReady={unmapped ? CONTROL_HELP.analysisUndetermined : NOT_YET}
            />
          {/if}
        </span>
      </div>
      {#if tab === 'sweep'}
        {#if twoD}
          {#if unmapped}
            <p class="feas" data-no-map>{CONTROL_HELP.analysisUndetermined}</p>
          {/if}
          {#if mapKept}
            <div class="scap" data-kept-lengths>{mapKept}</div>
          {/if}
          <ChoiceMap
            host={map}
            words={mapWords}
            params={[sweptParam, cfg.params.find((p) => p.name === active2)]}
            design={mapDesign}
            colour={mapColour}
            onOpen={openLimit}
            {styleVersion}
          />
        {:else if active && chartData && !twoD && swept}
          {@const at = condText(swept.key)}
          <!-- Which of the two curves this is: the design sized at the chart's condition at every
             sample, or the design sized at the base and held there. -->
          {#if curve}
            <div
              class="scap"
              data-sweep-caption
              data-sweep-design={swept.design}
              data-plot-curve={curve.name}
            >
              The curve is <b>{resultText(curve.name)}</b>{#if curveUnit}&nbsp;in {curveUnit}{/if} against
              <b>{activeLabel}</b>{#if sweptUnit}&nbsp;in {spellUnit(sweptUnit)}{/if} at
              <b>{at}</b>, {swept.design === 'checked'
                ? `with ${hardware} checked there unchanged`
                : 'with the design re-sized for each value'}. {@render sentences(gapNote)}
            </div>
          {:else}
            <div class="scap" data-sweep-caption data-sweep-design={swept.design}>
              {#if swept.design === 'checked'}
                Each line is one check’s margin at <b>{at}</b> for {hardware}, built once and kept
                as
                <b>{activeLabel}</b>
                changes{#if swept.range === 'checked'}; a corner line is that design’s worst margin
                  at that corner{/if}.
              {:else}
                Each line is one check’s margin with the design re-sized at <b>{at}</b> for each
                value of
                <b>{activeLabel}</b>{#if swept.range === 'checked'}; a corner line is each design’s
                  worst margin at that corner{/if}.
              {/if}
              Above 0 the check passes. Critical requirements are in colour, advisory ones dashed; the
              physical limits are one line, the tightest of them, dotted where it is below 0. Past ±{MARGIN_CLIP}&nbsp;%
              a line runs on in a strip beyond the cut.
            </div>
          {/if}
          {#if rangeCount && swept.range !== 'checked'}
            <div class="scap" data-range-not-checked>
              {cornerParamsText}
              {stayWords} along the curves. To check the corners too, tick “Also check each design at
              the
              {cornersWords}”.
            </div>
          {/if}
          {#if sweepKept.note}
            <div class="scap" data-kept-lengths>{sweepKept.note}</div>
          {/if}
          <div class="schart">
            <div class="scy" data-axis-title="y">
              {curve ? axisTitle(resultText(curve.name), curveUnit) : 'margin (%)'}
            </div>
            <div
              class="pchart"
              bind:this={el}
              data-uncalculated={uncalculated.map((u) => `${fmt(u.lo)}–${fmt(u.hi)}`).join(' ')}
              data-x-range={chartData?.x.length
                ? `${fmt(chartData.x[0])}–${fmt(chartData.x[chartData.x.length - 1])}`
                : ''}
            ></div>
            <div class="scx" data-axis-title="x">
              {axisTitle(paramLabelOf(cfg, active), spellUnit(sweptUnit || '1'))}
            </div>
          </div>
          <!-- Colour key: every line, with its own colour, width and dash, grouped by what it is, so
             a line the chart does not label at its end is still named. The chart labels the
             requirement lines at their right ends where it is wide enough; this key is the complete
             one. A line that stays level across the sweep is marked so. -->
          <div class="skey">
            {#if curve}<span class="kitem" data-line-kind="curve"
                ><i style={swatchStyle(lineStyles[0])}></i>{resultText(curve.name)}</span
              >{:else}
              <span class="kzero" data-key-zero
                ><i class="zsw"></i>&nbsp;the pass line at 0&nbsp;%: a check on its limit; above it,
                the check passes</span
              >
              {#each KEY_GROUPS as g (g.kind)}
                {@const members = swept.checks
                  .map((r, i) => ({ r, i }))
                  .filter(({ r }) => r.kind === g.kind)}
                {#if members.length}
                  <span class="kgroup" data-key-group={g.kind}>
                    <span class="klabel">{g.label}</span>
                    {#each members as { r, i } (i)}
                      {@const flat = levelLine(r.marginPct)}
                      {@const clips = clipsOf(r.marginPct)}
                      <span
                        class="kitem"
                        class:req={r.kind === 'spec'}
                        data-line-kind={r.kind}
                        data-check={r.rangeEnd ? undefined : r.id}
                        data-line-color={lineStyles[i]?.color}
                        data-level={flat ? '' : undefined}
                        title={flat ? `${seriesLabel(r)} does not move with ${active}` : undefined}
                        ><i style={swatchStyle(lineStyles[i])}></i><span class="ktext"
                          >{seriesLabel(r)}{#if flat}&nbsp;·&nbsp;level{/if}{#if clips}&nbsp;<span
                              class="kclip"
                              data-clip={clips}>·&nbsp;{clips}</span
                            >{/if}</span
                        ></span
                      >
                    {/each}
                  </span>
                {/if}
              {/each}
              {#if physical.length}
                {@const clips = limits
                  ? clipsOf(limits.values.map((v) => (v == null ? null : v / 100)))
                  : ''}
                <!-- The physical limits are one entry, as they are one line. Hovering it (or the line)
                   draws each of them faintly, the binding one heavier, named with its value. -->
                <span class="kgroup" data-key-group="physical">
                  <button
                    type="button"
                    class="kitem klimits"
                    data-line-kind="physical"
                    data-limits={physical.length}
                    data-line-color={LIMITS_STYLE.color}
                    title={physical.map((i) => seriesLabel(swept.checks[i])).join(', ')}
                    onmouseenter={() => sweepChart.adapter()?.showLimits(true)}
                    onmouseleave={() => sweepChart.adapter()?.showLimits(false)}
                    onfocus={() => sweepChart.adapter()?.showLimits(true)}
                    onblur={() => sweepChart.adapter()?.showLimits(false)}
                    ><i style={swatchStyle(LIMITS_STYLE)}></i><span class="ktext"
                      >physical limits ({physical.length}){#if clips}&nbsp;<span
                          class="kclip"
                          data-clip={clips}>·&nbsp;{clips}</span
                        >{/if}</span
                    ></button
                  >
                </span>
              {/if}
            {/if}
          </div>
          {#if windowNote.length}
            <div class="feas" data-sweep-window>{@render sentences(windowNote)}</div>
          {/if}
          {#if hatchedNote.length}
            <div class="feas" data-uncalculated-note>{@render sentences(hatchedNote)}</div>
          {/if}
        {:else if active && evaluator.busy('sweep')}
          <!-- The sweep is running in the background; the chart appears here when it is done. -->
          <p class="feas sbusy" data-sweeping>sweeping {activeLabel}…</p>
        {:else if active && sweepKey && sweepRun && !sweepReady}
          <!-- The sweep is a statement about a design, and there is no design here yet. -->
          <p class="feas" data-no-sweep>
            There is no design to sweep at {condText(sweepKey)}.
            {#each noSweepLines as l, k (k)}{k ? ' ' : ''}{@render line(l)}{/each}
          </p>
        {/if}
      {/if}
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
      {#if undecided}
        <p class="feas" data-no-changes>{CONTROL_HELP.analysisUndetermined}</p>
      {/if}
      <ChoiceTable
        doc={cfg}
        choices={shownChoices}
        host={choices}
        checks={changeColumns}
        valueOf={(p) => (finds(p) ? (shownParam(p.name)?.value ?? NaN) : p.value)}
        limitOf={limitWords}
        whyText={(why) => namingRangeEnds(why, endNames)}
        notReady={undecided ? CONTROL_HELP.analysisUndetermined : NOT_YET}
        {undecided}
        onSet={setParam}
        noteOf={(name) => rows?.lengthNotes.get(rows.fieldFor(name)?.id ?? '')}
        onMake={(change) => host.make(change)}
      />
      {#if choices.rows}
        {@const count = choices.rows.find((r) => r.results.length)?.results.length}
        {#if count}
          <details class="sfold" data-all-results>
            <summary title={CONTROL_HELP.decisionsView}>All {count} results</summary>
            <DecisionsView rows={choices.rows} doc={cfg} outdated={choices.outdated} />
          </details>
        {/if}
        <details
          class="sfold"
          data-device-properties
          ontoggle={(e) => choices.showProperties(e.currentTarget.open)}
        >
          <summary title={CONTROL_HELP.propertiesView}>Device properties</summary>
          {#if choices.properties}
            <PropertiesView
              view={choices.properties}
              checkText={checkIdText}
              isCheck={(n) => !!result && treeCheckResults(result).has(n)}
            />
          {/if}
        </details>
      {/if}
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
      {#if result}
        {@const res = result}
        {#if cfg.equations.length}
          <details class="svalues" data-values>
            <summary class="gh"
              ><span class="glabel">Values</span><span class="x">· {cfg.equations.length}</span
              >{@render errorLine('here', true)}</summary
            >
            <div class="srows">
              {#each cfg.equations as eq}
                {@const mark = errors.value(
                  `value:${eq.name}`,
                  shownPoint,
                  eq.name,
                  noNumber(eq.name) ? undefined : res.values[eq.name],
                  { what: qLabel(eq.name), unit: unitOf(eq.name) },
                )}
                <div class="srow" data-item={itemKey({ kind: 'value', path: [], name: eq.name })}>
                  <div class="seq">
                    <span><b>{@html qLabel(eq.name)}</b> =</span>
                    <Equation expr={eq.expr} />
                    {#if noNumber(eq.name)}
                      <span class="seqv sval v-none" title={itemTitle(valueItem(eq.name))}
                        >— {VERDICT_WORDS['not-calculated']}</span
                      >
                    {:else}
                      <span class="seqv"
                        ><span class="sval"
                          >{formatDisplay(
                            res.values[eq.name],
                            unitOf(eq.name),
                            undefined,
                            false,
                            true,
                          )}</span
                        ><ErrorMark {mark} about={eq.name} /></span
                      >
                    {/if}
                  </div>
                  <ErrorReason {mark} />
                  {#if eq.note}{@render clamp(`eq:${eq.name}`, mathText(eq.note), 'snote')}{/if}
                </div>
              {/each}
            </div>
          </details>
        {/if}
        <!-- The Design tab of a sheet file has the voltage of each node. -->
        {#if wireRows.length && !rows}
          <details class="swires" data-wires>
            <summary title={CONTROL_HELP.wireLevels}
              >node voltages{#if sizedDesign}{` · ${ERROR_UNKNOWN}`}{/if}</summary
            >
            <table>
              <tbody>
                {#each wireRows as [w, l] (w)}
                  <tr data-wire={w}>
                    <td class="wname">{w}</td>
                    <td class="wlevel">{formatQuantity(l.level, 'V')}</td>
                    <td class="wvia"
                      >{#if l.seed}{w === 'gnd' ? 'ground' : 'set by the sheet'}{:else}from {@html l.via
                          .map(relationHtml)
                          .join(', ')}{/if}</td
                    >
                  </tr>
                {/each}
                {#each res.nodes?.floating ?? [] as group, i (i)}
                  <tr class="wfloat">
                    <td class="wname">{group.join(', ')}</td>
                    <td class="wlevel">—</td>
                    <td class="wvia"
                      >not determined: neither ground nor an imposed voltage reaches {group.length ===
                      1
                        ? 'it'
                        : 'them'}</td
                    >
                  </tr>
                {/each}
              </tbody>
            </table>
            {#if sizedDesign}<div class="wnote">
                {ERROR_UNKNOWN}{@render notCovered('node voltages')}
              </div>{/if}
          </details>
        {/if}
        {#if (res.sizing?.ok && refRun?.design === 'sized') || blockPoints.length}
          <div class="spoints" data-op-points>
            <div class="gh">
              <span class="glabel">Operating points</span><span class="x"
                >· {pointCount} {pointCount === 1 ? 'device' : 'devices'}</span
              >{@render errorLine('here')}
            </div>
            <!-- The sheet's own device, where the design is sized: its full operating point. -->
            {#if res.sizing?.ok && refRun?.design === 'sized'}
              {@render opPoint(operatingPointOf(res.values, res.sizing), '')}
            {/if}
            {#each blockPoints as b (b.key)}{@render opPoint(b.point, b.name)}{/each}
          </div>
        {/if}
      {/if}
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
          {#each restatedWarnings as w, k (k)}<p class="pwarn">{w}</p>{/each}
          {#each rangeNotes as n, k (k)}<p class="pinfo">{n}</p>{/each}
          {#if unitsNote}<p class="pinfo" data-units-note>
              {@html markNames(unitsNote, unitNames, [])}
            </p>{/if}
          {#if widthsNote}<p class="pinfo" data-widths-note>{widthsNote}</p>{/if}
          {#each errorNotes as n, k (k)}<p class="pinfo" data-table-error-note>
              {@html typeset(n)}
            </p>{/each}
          {#each boundGroups as g (g.name)}{@const w = boundWords(g)}
            {#if file}<p class="pinfo" data-bound-note>{capital(boundNote(g))}.</p>{:else}<p
                class="pinfo"
                data-bound-note
              >
                {w.who.split(' ')[0]}
                {#each g.blocks as b, k (b)}{k
                    ? k === g.blocks.length - 1
                      ? ' and '
                      : ', '
                    : ''}<code>{b}</code>{/each}
                {w.verb} no device and {w.decl} polarity {g.polarity}; {w.it} sized on
                <code>{g.name}</code>, the one {g.polarity}-channel device loaded
              </p>{/if}{/each}
        </details>
      {/if}
      {#if cfg.description}
        {@render clamp('desc', mathText(cfg.description), 'sdesc')}
      {/if}
    </div>
  {/if}
</div>
{#if netlistOpen}
  <NetlistDialog
    compare={netlist}
    onclose={() => {
      netlistOpen = false;
      netlistFrom?.focus();
    }}
  />
{/if}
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
  .sopen {
    font-size: 0.8125rem;
    color: var(--muted);
    white-space: nowrap;
  }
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

  /* ---------- Head: title, the two answers, what the numbers rest on, export */
  .stitle {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  .stitle strong {
    font: var(--t-title);
    font-size: calc(1.25rem * var(--text-scale));
    line-height: 1.3;
  }
  /* The title of a sheet file can be typed in its place. It reads as a title until it is pointed at. */
  .filetitle {
    field-sizing: content;
    max-width: 100%;
    margin-left: calc(-1 * var(--s-1));
    padding: 0 var(--s-1);
    font: var(--t-title);
    font-size: calc(1.25rem * var(--text-scale));
    line-height: 1.3;
    color: inherit;
    background: none;
    border-color: transparent;
  }
  .filetitle:hover,
  .filetitle:focus {
    border-color: var(--field-edge);
  }
  /* The row above clips what stands outside it. */
  .filetitle:focus-visible {
    outline-offset: -2px;
  }
  /* The picker is as wide as the sheet it shows, so a long title is never cut. */
  .stitle select.rm {
    font: inherit;
    height: var(--h-field);
    field-sizing: content;
    max-width: 100%;
  }
  .sgap {
    flex: 1 1 0;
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
  .scopied {
    font-size: var(--head);
    color: var(--ok);
  }
  /* The menu is named Export in a wide sheet and More in a narrow one. */
  .snarrow {
    display: none;
  }
  @container (width < 64rem) {
    .swide {
      display: none;
    }
    .snarrow {
      display: inline;
    }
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

  /* ---------- The Design tab: two columns from 64 rem, one at a time below it */
  .scols {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s-3);
    align-items: start;
  }
  .sdesign,
  .sresult {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    min-width: 0;
  }
  /* Each column lays out its fields, blocks and tables from its own width, so nothing in it is
     cut when the two columns stand side by side. */
  .sdesign,
  .sresult {
    container-type: inline-size;
  }
  /* A column is the only scroll box for what it holds: its tables and groups never shrink into
     a box of their own. */
  .sdesign > *,
  .sresult > * {
    flex-shrink: 0;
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
  .sside {
    align-self: flex-start;
  }
  .scols[data-side='design'] .sresult,
  .scols[data-side='result'] .sdesign {
    display: none;
  }
  @container (min-width: 64rem) {
    .sside {
      display: none;
    }
    .scols {
      grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    }
    .scols[data-side] .sdesign,
    .scols[data-side] .sresult {
      display: flex;
    }
    /* The result stays in view while the design column scrolls. A result taller than the
       sheet's box scrolls in its own column. */
    .sresult {
      position: sticky;
      top: var(--stop-h);
      max-height: calc(var(--sheet-h) - var(--stop-h));
      overflow-y: auto;
      padding-left: var(--s-3);
      border-left: 1px solid var(--rule);
      background: var(--bg);
    }
  }
  .sbindrow {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin-top: var(--s-1);
  }
  .vbadge,
  .compb,
  .wireb {
    font: var(--t-head);
    font-size: var(--head);
  }
  .compb,
  .wireb {
    display: inline-flex;
    align-items: center;
    height: var(--h-chip);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid var(--rule);
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
  }
  .simposedat {
    font-size: var(--head);
    color: var(--muted);
  }
  /* The count of corners can be longer than a narrow panel is wide, so it wraps. */
  .compb {
    height: auto;
    min-height: var(--h-chip);
    white-space: normal;
  }
  .sshared {
    font-size: var(--head);
    color: var(--muted);
  }
  .wireb.ok,
  .sedge.ok {
    color: var(--ok);
  }
  .sedge.no {
    color: var(--fail);
  }
  /* A wiring finding never decides feasibility, so it is never the failure red. */
  .wireb.warn {
    color: var(--near);
  }
  /* A point that was not run, or that could not be answered: neither status colour. */
  .sedge.skip,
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
  .sbusy {
    font-size: var(--head);
    font-style: italic;
    color: var(--muted);
    animation: sbusy 1.2s ease-in-out infinite alternate;
  }
  @keyframes sbusy {
    from {
      color: var(--faint);
    }
    to {
      color: var(--muted);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sbusy {
      animation: none;
    }
  }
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
  .sassume,
  .snoise {
    font-size: var(--head);
    color: var(--muted);
  }

  /* ---------- Buttons of the panel: the shared button, at row size */
  .detach,
  .sexp button {
    font: var(--t-row);
    font-size: var(--row);
    line-height: 1;
    height: var(--h-button);
    padding: 0 0.625rem;
    border-radius: var(--r-button);
    border: 1px solid var(--rule);
    background: var(--bg);
    color: var(--ink);
    cursor: pointer;
    white-space: nowrap;
  }
  .detach {
    height: var(--h-field);
    padding: 0 var(--s-2);
  }
  .detach:hover,
  .sexp button:hover {
    border-color: var(--field-edge);
  }
  .sexp button:disabled,
  .sexp button:global([aria-disabled='true']),
  .saxis button:global([aria-disabled='true']) {
    color: var(--faint);
    background: var(--sunk);
    border-color: var(--rule);
    cursor: not-allowed;
  }
  .sexp {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--s-1);
  }
  .sexpmenu {
    position: relative;
  }
  .sexpmenu summary {
    list-style: none;
    display: inline-flex;
    align-items: center;
    height: var(--h-button);
    padding: 0 0.625rem;
    cursor: pointer;
    font-size: var(--row);
    color: var(--ink);
    border: 1px solid var(--rule);
    border-radius: var(--r-button);
    white-space: nowrap;
  }
  .sexpmenu summary::-webkit-details-marker {
    display: none;
  }
  .sexpmenu summary:hover,
  .sexpmenu[open] summary {
    border-color: var(--field-edge);
  }
  .sexppop {
    position: absolute;
    right: 0;
    top: calc(100% + 3px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    padding: var(--s-1);
    background: var(--bg);
    border: 1px solid var(--rule);
    border-radius: var(--r-button);
    box-shadow: 0 2px 10px var(--shadow);
  }
  .sexppop button {
    text-align: left;
  }
  /* On a phone the menu spans the sheet's top block, so it never opens past the window's edge. */
  @media (max-width: 600px) {
    .sexpmenu {
      position: static;
    }
    .sexppop {
      top: auto;
      left: 0;
      right: 0;
      margin-top: 3px;
    }
  }

  /* ---------- The verdict sentence: first, at 16/23, the verdict word in its status colour */
  .sverdict {
    margin: var(--s-1) 0 var(--s-1);
  }
  .slead {
    margin: 0;
    font-size: calc(1rem * var(--text-scale));
    line-height: 1.4375;
  }
  .vw {
    font-weight: 650;
  }
  .shint {
    margin: var(--s-1) 0 0;
    color: var(--muted);
  }
  /* One value of the line, with its name and its place. The line breaks only at a dot, unless the value alone is longer than the line. */
  .lv {
    display: inline-block;
    max-width: 100%;
  }
  .lv:has(+ .lv)::after {
    content: '·';
    margin: 0 0.5ch 0 0.75ch;
    color: var(--muted);
  }
  .lv .g.fail {
    width: auto;
  }
  .spick {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.4ch;
    white-space: pre;
    font: var(--t-value);
    color: var(--muted);
  }
  /* A candidate device: its name, in the value face, clicked to bind. */
  .spickb {
    padding: 0;
    border: 0;
    background: none;
    font: var(--t-value);
    font-size: inherit;
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .spickb.nlact {
    font: var(--t-head);
    font-size: var(--head);
    font-weight: 500;
  }
  .spickb:hover {
    text-decoration-thickness: 2px;
  }
  .sload {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: var(--s-2);
    row-gap: var(--s-1);
    margin-bottom: var(--s-1);
  }
  .sl + .sl::before {
    content: ' ';
  }
  .vw.ok {
    color: var(--ok);
  }
  .vw.fail {
    color: var(--fail);
  }
  .vw.near {
    color: var(--near);
  }
  .vw.calc {
    color: var(--muted);
  }
  .vw.und,
  .vw.no {
    color: var(--und);
  }
  .srest,
  .simposed {
    margin-top: var(--s-1);
    color: var(--muted);
  }
  .srest p,
  .simposed p {
    margin: 0;
  }
  .sreason :global(code),
  .simposed :global(code),
  .sedge :global(code),
  .sblock :global(code) {
    font-family: var(--mono);
    font-size: 0.95em;
  }
  .iref {
    font: inherit;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
    text-decoration: underline dotted;
    /* Below the descenders, so an underscore in a name (V_tail) stays visible. */
    text-underline-offset: 0.3em;
  }
  /* A label is words, set in the text face; a scripting name stays in the code face. */
  .iref.lab code {
    font-family: inherit;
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
  /* Kept free for the edit controls that sit after the verdict line. */
  .sslot:empty {
    display: none;
  }
  .swarns {
    font-size: var(--row);
  }
  .swarnlist {
    min-width: 0;
  }

  /* ---------- Check at, and the tools beside it */
  .sctl {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-3);
  }
  .scorners,
  .stools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  .stools {
    min-height: var(--h-button);
  }
  .scorners .seg button {
    font-size: var(--row);
  }
  .ckey {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  .ckey select,
  .swsel select,
  .swsel2 select,
  .swplot select {
    font: var(--t-row);
    font-size: var(--row);
    height: var(--h-field);
  }
  .ckey.absent {
    color: var(--faint);
  }
  .ckey i {
    font-style: normal;
    color: var(--muted);
  }
  .scount {
    font-size: var(--head);
    color: var(--muted);
  }
  .swsel,
  .swsel2,
  .swplot,
  .swrange {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    color: var(--muted);
  }
  .srange summary,
  .sop summary,
  .swires summary {
    cursor: pointer;
    color: var(--muted);
  }
  .saxis {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin: var(--s-1) 0;
  }
  .saxis input {
    width: 7rem;
  }
  .serr {
    color: var(--fail);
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
  /* A condition that was refused, and why. Not a verdict colour: nothing was measured here. */
  .snotev {
    border: 1px dashed var(--field-edge);
    border-radius: var(--r-panel);
    padding: var(--s-1) var(--s-2);
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }
  .snotev p {
    margin: 0;
  }
  .sissue {
    color: var(--muted);
  }
  .snomctl {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1);
  }
  .sstamp {
    color: var(--muted);
  }

  /* ---------- Group heads: sentence case, a hairline under, the qualifier faint */
  .gh {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--s-2);
    align-items: baseline;
    margin: var(--s-3) 0 var(--s-1);
    padding-bottom: var(--s-0);
    border-bottom: 1px solid var(--rule);
    font: var(--t-head);
    font-size: var(--head);
    color: var(--muted);
  }
  .gh .x {
    font-weight: 400;
    color: var(--faint);
  }
  .gh .x[data-table-error-state] {
    color: var(--muted);
  }
  .glabel {
    font: var(--t-head);
    font-size: var(--head);
    color: var(--muted);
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
  .sdetail {
    font-style: italic;
  }

  /* ---------- Inputs: four columns of fields, each label left and its box right */
  .svars {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--s-1) var(--s-5);
    /* The reasons of a length take a whole row, and the fields after them fill the row before. */
    grid-auto-flow: row dense;
  }
  @container (max-width: 40rem) {
    .svars {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  /* In a grid of several columns each field puts its name on a line above its box, so a row of
     fields reads the same whatever the length of each name. In one column the name stands left of
     its box. */
  .svars > :global(.lwhy) {
    grid-column: 1 / -1;
  }
  .svars .vn {
    flex-basis: 100%;
  }
  @container (max-width: 30rem) {
    .svars {
      grid-template-columns: minmax(0, 1fr);
    }
    .svars .vn {
      flex-basis: auto;
    }
  }
  .sfield {
    min-width: 0;
  }
  .svar {
    display: flex;
    flex-wrap: wrap;
    width: 100%;
    align-items: center;
    gap: var(--s-1);
  }
  /* The name and its unit wrap rather than being cut: a long unit (V/sqrt(Hz)) takes a second
     line. */
  .vn {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    line-height: 1.3;
  }
  .vn i {
    font-style: normal;
    margin-left: var(--s-1);
    white-space: nowrap;
  }
  /* The field look is the shared .fld; here only the panel's text scale. */
  .svar :global(.num) {
    flex: none;
    width: 6.5rem;
    font-size: var(--row);
  }
  /* What is wrong with a typed value, with its correction, in the full width of the row. */
  .scorrect {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin: var(--s-1) 0;
    white-space: normal;
  }
  .svar :global(.num.solved) {
    cursor: default;
  }
  /* A selector a table sets is a reading, not a field: no edge, a sunken fill. */
  .svar :global(.num.fromtable) {
    border-color: transparent;
    background: var(--sunk);
    cursor: default;
  }
  /* A length and the list that says who sets it stand on one line. */
  .svar:has(.sprefer) :global(.num) {
    flex: 1 1 4.25rem;
    width: 4.25rem;
    max-width: 6.5rem;
  }
  .svar .sprefer {
    flex: none;
    font-size: var(--head);
    padding-inline: var(--s-1) 0;
    height: var(--h-field);
  }
  /* A length before the last edit, while the one that belongs to it is not known. */
  .svar.stale :global(.num) {
    border: 1px dashed var(--field-edge);
  }
  .svar.none :global(.num) {
    font-style: italic;
  }
  .sfound {
    display: block;
    white-space: normal;
  }
  .sfound.busy {
    font-style: italic;
  }
  .lact {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-style: normal;
    color: var(--accent);
    cursor: pointer;
  }
  .lact:hover {
    text-decoration: underline;
  }
  .rsets {
    white-space: pre-wrap;
  }

  /* ---------- Numbers that wait for a length: grey, with no mark of pass or fail */
  .swaiting {
    font-style: italic;
    color: var(--muted);
  }
  .waiting .srules :is(td, .rsworst, .within) {
    color: var(--muted);
  }
  .waiting .srules :is(.g, .bar i) {
    visibility: hidden;
  }
  .waiting .srules tr.hl {
    background: none;
  }
  .waiting :is(.susebind, .scurr, .sstatus) {
    color: var(--muted);
  }

  /* The slider is not a field: no box around it. */
  .svar .sld {
    flex: 0 1 3.5rem;
    width: 3.5rem;
    min-width: 0;
    height: auto;
    padding: 0;
    border: 0;
    background: none;
  }
  .ssearch,
  .ssweep,
  .ssel {
    display: block;
  }
  .ssel {
    white-space: normal;
  }
  .pnote {
    display: block;
    font-size: var(--note);
    line-height: 1.3;
    color: var(--faint);
  }
  .ssearch.outside {
    color: var(--near);
  }

  /* ---------- Composed blocks: a grid of one-line rows; a row opens to its detail */
  .suses {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0 var(--s-5);
  }
  .suses > .gh,
  .suse:has(> .bdetail:not([hidden])),
  .suse:has(> .skids) {
    grid-column: 1 / -1;
  }
  @container (max-width: 60rem) {
    .suses {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @container (max-width: 30rem) {
    .suses {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  /* A row never spills into its neighbour: what does not fit wraps inside it. Its controls draw
     their focus ring inside their own edge, so the clip never cuts it. */
  .suse :focus-visible {
    outline-offset: -2px;
  }
  .suse {
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--rule);
    min-width: 0;
    overflow: hidden;
  }
  .suseh {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--s-2);
    min-height: var(--h-button);
    min-width: 0;
  }
  .btoggle {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    flex: none;
  }
  .bname {
    font-weight: 600;
    white-space: nowrap;
  }
  .bdev {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--s-1);
    min-width: 0;
    max-width: 100%;
    flex: 0 1 auto;
  }
  .dsl {
    display: none;
  }
  /* The device name is read whole: the box takes the width of the device chosen and, when that
     does not fit beside the block's name, drops to a line of its own. A name longer than the
     whole row is held to it; the full name is then in the box's tooltip and its open list. (A
     browser without field-sizing sizes the box to the longest name, held to the row.) */
  .bdev .dsel {
    flex: 0 0 auto;
    min-width: 0;
    max-width: 100%;
    field-sizing: content;
    font: var(--t-value);
    font-size: var(--head);
    height: var(--h-field);
    border-color: transparent;
    background: transparent;
    color: var(--muted);
  }
  .bdev .dsel:hover,
  .bdev .dsel:focus-visible {
    border-color: var(--field-edge);
  }
  .bval {
    margin-left: auto;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bmarks {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--s-1);
    align-items: center;
    min-width: 0;
    max-width: 100%;
  }
  /* The simplification: the sheet's control after the verdict line, a block's in its row. A mark
     of the simplified circuit is dotted in its own hue, never a status colour. */
  .ssimpl {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  .simpl {
    display: inline-flex;
    flex-wrap: wrap;
    max-width: 100%;
    align-items: center;
    gap: var(--s-1);
    padding: 1px 2px 1px var(--s-2);
    border: 1px solid var(--rule);
    border-radius: 4px;
  }
  /* On a narrow sheet the select gives way rather than run past the edge. */
  .simpl .sel {
    min-width: 0;
    max-width: 100%;
  }
  .simpl .lab {
    font-size: var(--note);
    font-weight: 600;
    color: var(--muted);
  }
  .mk {
    display: inline-block;
    padding: 0 var(--s-1);
    border: 1px solid var(--rule);
    border-radius: 3px;
    font-size: var(--note);
    line-height: 1.5;
    color: var(--muted);
  }
  .ssimpl .mk {
    margin: 2px 0;
  }
  .mk.sim,
  .mk.own {
    border: 1.5px dotted var(--sim);
    color: var(--sim);
  }
  .mk.own {
    background: var(--sim-tint);
  }
  .sgroup {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin-top: var(--s-1);
    padding: var(--s-1) var(--s-2);
    border-left: 3px solid var(--und);
    background: var(--und-tint);
    font-size: var(--row);
  }
  /* The heading stands above the fields, also where a short one leaves room beside it. */
  .sgroup > .gh {
    flex: 1 0 100%;
  }
  .sdeclared {
    margin-top: var(--s-1);
  }
  .bfree {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1);
  }
  /* Wide enough for its longest option, so no form of the label is cut; narrower than that only
     where the panel itself is. */
  .bsimpl {
    width: auto;
    max-width: 100%;
    font-size: var(--note);
  }
  .bvds input {
    width: auto;
  }
  .bmarks:empty,
  .bfree:empty {
    display: none;
  }
  .bdetail {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    padding: 0 0 var(--s-2) var(--s-5);
  }
  .bdetail[hidden] {
    display: none;
  }
  .btitle {
    margin: 0;
    color: var(--muted);
  }
  .bdetail .sudesc {
    margin: 0;
    font-size: var(--head);
    line-height: 1.4;
  }
  .susebind {
    font-family: var(--mono);
    font-size: var(--head);
    color: var(--muted);
  }
  .sbias {
    font-family: var(--mono);
    font-size: var(--head);
    color: var(--faint);
  }
  .sblock {
    color: var(--muted);
  }
  .sblock p {
    margin: 0;
  }
  /* by-reference badge: the block's library id, as a chip that reads as provenance */
  .refb {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-family: var(--mono);
    font-size: var(--head);
    color: var(--muted);
    border: 1px solid var(--rule);
    border-radius: var(--r-chip);
    padding: 0 var(--s-2);
    white-space: nowrap;
  }
  .refb.pinned {
    color: var(--faint);
  }
  /* nested children: indented under a rail so the hierarchy is visible at a glance */
  .skids {
    display: flex;
    flex-direction: column;
    margin-top: var(--s-1);
    padding-left: var(--s-3);
    border-left: 1px solid var(--rule);
  }
  .prov {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--s-3);
    font-size: var(--head);
  }
  .prov code {
    color: var(--muted);
  }
  /* per-block operating-point editor: one compact field per live bias axis (vds/vsb). */
  .sbiasctl {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-3);
    font-size: var(--head);
  }
  .bx {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    color: var(--muted);
  }
  .bx .u {
    color: var(--faint);
  }
  .bx i {
    color: var(--faint);
    font-style: normal;
  }
  .bx.need i {
    color: inherit;
  }
  .bx.ro code {
    color: var(--muted);
  }
  /* a bias the givens MUST state but haven't — the fail-closed remedy, flagged for the eye. */
  .bx.need {
    color: var(--fail);
  }
  .bx.need .num {
    border-color: var(--fail);
  }

  /* ---------- Operating point and wire voltages, folded */
  .sop,
  .swires {
    font-size: var(--head);
  }
  .sopgrid {
    display: grid;
    /* A value has room for its table error, which comes later, so no value moves then. */
    grid-template-columns: repeat(auto-fill, 5rem minmax(10rem, 1fr));
    column-gap: var(--s-1);
    grid-auto-flow: dense; /* the values after an open reason stay beside the one it explains */
  }
  .sopgrid :global(.terrwhy) {
    grid-column: 1 / -1;
  }
  .sopv {
    font-family: var(--mono);
  }
  .swires td {
    padding: 0 var(--s-2) 0 0;
  }
  .swires .wname,
  .swires .wlevel {
    font-family: var(--mono);
    white-space: nowrap;
  }
  .swires .wfloat,
  .swires .wnote {
    color: var(--muted);
  }

  /* ---------- Values the sheet calculates */
  .srows {
    display: flex;
    flex-direction: column;
  }
  .srow {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: var(--s-0) 0;
    border-bottom: 1px solid var(--rule);
  }
  /* The name, the equation, and the value in a column of its own. */
  .seq {
    display: grid;
    /* On a wide screen the space past 48rem is a column of its own, so the value stays near its
       equation. An equation on its own line can use it. */
    grid-template-columns: auto minmax(0, 1fr) auto max(0px, 100% - 48rem);
    align-items: baseline;
    color: var(--ink);
  }
  .seq :global(.eqbox) {
    justify-self: start;
    margin-left: var(--s-2);
    max-width: calc(100% - var(--s-2));
  }
  /* An equation too long for the line of its name takes the next line, over the whole row. */
  .seq :global(.eqbox.long) {
    grid-area: 2 / 1 / auto / -1;
  }
  .seqv {
    grid-area: 1 / 3;
    margin-left: var(--s-3);
  }
  .seq .sval {
    font-family: var(--mono);
    font-weight: 600;
  }
  .v-none {
    font-style: normal;
  }

  /* ---------- Checks table (the shared .ct), and the corner table in the same rows */
  .srules,
  .scorntab {
    font-size: var(--row);
  }
  .srules td,
  .scorntab td {
    height: auto;
    min-height: var(--h-row);
    line-height: var(--h-row);
  }
  .srules td.name {
    white-space: nowrap;
  }
  .rid {
    font-weight: 400;
  }
  .srules td.na {
    text-align: left;
    color: var(--muted);
    font-family: var(--sans);
  }
  .rmar.neg {
    color: var(--fail);
  }
  .rmar.near,
  .rsworst.near {
    color: var(--near);
  }
  /* Each check keeps its name, value, margin and bar on one line. Its relation and the point
     where it is tightest follow whole on a second line, red where it fails there. */
  .srules td.name {
    width: 100%;
  }
  .srules tr:has(+ tr.rsubrow) > td {
    border-bottom: 0;
  }
  .srules td.rsub {
    white-space: normal;
    line-height: 1.3;
    padding-block: 0 var(--s-0);
    font-size: var(--head);
    color: var(--muted);
  }
  .rsworst::before {
    content: ' · ';
  }
  .rsworst.neg,
  .rsub .neg {
    color: var(--fail);
  }
  .srules tr.outdated :is(td, .neg) {
    color: var(--muted);
  }
  .within {
    color: var(--near);
  }
  .rnoterow :global(.terrwhy) {
    padding: 0;
  }
  @container (max-width: 40rem) {
    .srules td.rbar .bar {
      width: 2.5rem;
    }
  }
  /* The box that marks a requirement as critical. The whole cell takes the click. */
  .srules td.rcrit {
    padding-right: var(--s-2);
    text-align: right;
  }
  .srules td.rcrit label {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    min-width: 2.5rem;
    height: var(--h-row);
    cursor: pointer;
  }
  .srules td.rcrit input {
    margin: 0;
  }
  /* On a phone-width column the value and the margin of a check take a line of their own under
     its name, and the box stays at the right end of the name. Nothing runs past the edge. */
  @container (max-width: 28rem) {
    .srules,
    .srules > tbody {
      display: block;
    }
    .srules > tbody > tr:not(.grp):not(.rnoterow):not(.rsubrow) {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      column-gap: var(--s-2);
      padding-top: var(--s-0);
    }
    .srules > tbody > tr.grp {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .srules > tbody > tr.rnoterow,
    .srules > tbody > tr.rsubrow {
      display: block;
    }
    .srules > tbody > tr.rsubrow > td {
      display: block;
      border-bottom: 1px solid var(--rule);
    }
    .srules td.name {
      grid-column: 1 / 3;
    }
    .srules tr:not(.grp) > td.rcrit {
      grid-area: 1 / 3;
      border-bottom: 0;
    }
    .srules td.rnum,
    .srules td.rmar {
      text-align: left;
    }
    .srules td.rnum {
      grid-column: 1;
    }
    .srules td.rbar {
      display: none;
    }
  }
  /* A check's name opens its note, in a row of its own under it. */
  .rnote,
  .vn,
  .btoggle {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    padding: 0;
    margin: 0;
    text-align: left;
    cursor: pointer;
  }
  .rnote:hover,
  button.vn:hover,
  .btoggle:hover .bname {
    text-decoration: underline dotted var(--faint);
  }
  .rnoterow td {
    padding: var(--s-1) 0 var(--s-2) var(--s-5);
    white-space: normal;
    line-height: 1.4;
  }
  /* The headroom or the width of each transistor, in the note of its row. */
  .hlist {
    border-collapse: collapse;
    font-size: var(--head);
  }
  .hlist :is(th, td) {
    padding: 0 var(--s-4) 0 0;
    border: 0;
    text-align: left;
    font-weight: 400;
    line-height: var(--h-row);
    white-space: nowrap;
  }
  .hlist thead th,
  .hlist .hat {
    color: var(--muted);
  }
  .hlist tbody th {
    font-weight: 600;
  }
  .hlist :is(th, td).hnum {
    text-align: right;
  }
  .hlist .neg {
    color: var(--fail);
  }
  .rnoterow .snote {
    margin: 0;
    font-size: var(--head);
  }
  /* The rest of the evaluation, one click away. */
  .svalues > summary {
    cursor: pointer;
    list-style-position: inside;
  }
  .sfold {
    margin-top: var(--s-3);
  }
  .sfold > summary {
    cursor: pointer;
    font-size: var(--row);
    color: var(--muted);
  }
  .scorntab th {
    font: var(--t-head);
    font-size: var(--head);
    color: var(--muted);
    text-align: left;
    padding: var(--s-1) var(--s-3) var(--s-0) 0;
    border-bottom: 1px solid var(--ink);
    white-space: nowrap;
  }
  .scorntab td {
    padding: 0 var(--s-3) 0 0;
    border-bottom: 1px solid var(--rule);
  }
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .bar .b-ok {
    background: var(--ok);
  }
  .bar .b-fail {
    background: var(--fail);
  }
  .bar .b-near {
    background: var(--near);
  }
  .bar .b-zero {
    left: 50%;
    width: 1px;
    background: var(--ink);
  }
  .scorntab td {
    vertical-align: top;
  }
  .scorntab .cdes {
    color: var(--muted);
    white-space: nowrap;
  }
  .scorntab .ccond {
    font-family: var(--mono);
    font-weight: 600;
    white-space: nowrap;
  }
  /* The detail is the run's own words, often long: one line, whole in the row's tooltip. */
  .scorntab .ccd {
    color: var(--muted);
    width: 100%;
    max-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scorntab .ccl,
  .scorntab .ccv {
    white-space: nowrap;
  }
  /* The axes the corners are on: the column head names them wide; narrow, where the head is
     hidden, the row names them itself. */
  .scorntab .caxes {
    display: none;
  }
  .scorntab tr.st-ok .ccl {
    color: var(--ok);
  }
  .scorntab tr.hl {
    background: var(--fail-tint);
  }
  .scorntab tr.st-near .ccl {
    color: var(--near);
  }
  .scorntab tr.st-no .ccl {
    color: var(--fail);
  }
  .scorntab tr.st-skip {
    color: var(--muted);
  }
  /* A table wider than a narrow panel scrolls in its own box, not the whole panel. */
  .sscroll {
    overflow-x: auto;
    min-width: 0;
  }
  /* The corner table reads the width of the result column, as the checks table does. Where its
     columns do not fit side by side, each row lays out as a line of condition, design, verdict
     and corners, with its detail on a line of its own underneath, whole and wrapped:
     nothing is cut at the edge and nothing scrolls. Wide, it is the table as it is. */
  @container (max-width: 40rem) {
    /* hidden as .vh hides, which a class cannot apply from inside a container query */
    .scorntab thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .scorntab,
    .scorntab tbody {
      display: block;
    }
    .scorntab tr {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      column-gap: var(--s-3);
      padding: var(--s-1) 0;
      border-bottom: 1px solid var(--rule);
    }
    .scorntab td {
      border-bottom: 0;
      padding: 0;
    }
    /* The axes make the count longer; it wraps inside the line rather than run past the panel. */
    .scorntab .ccv {
      white-space: normal;
    }
    .scorntab .caxes {
      display: inline;
    }
    /* An empty cell (a condition not sized) takes no place and no gap in the line. */
    .scorntab td:empty {
      display: none;
    }
    .scorntab .ccd {
      flex-basis: 100%;
      width: auto;
      max-width: none;
      overflow: visible;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  .scorntab {
    border-collapse: collapse;
    width: 100%;
  }

  /* ---------- Range ends of the operating range */
  .sedges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
    margin-top: var(--s-2);
  }
  /* An advisory target missed at a corner, in the colour that its row in the checks table has. */
  .advf {
    color: var(--fail);
  }
  /* A corner chip holds its reason in full: it wraps, and is never cut. */
  .sedge {
    display: inline-block;
    font-size: var(--head);
    padding: 0 var(--s-2);
    border-radius: var(--r-chip);
    border: 1px solid currentColor;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .sedge i {
    font-style: normal;
  }
  .sdelivered,
  .scap {
    color: var(--muted);
  }

  .scap,
  .sdelivered {
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
  }
  /* The sweep chart with its axis titles, laid out like the map: y title left, x title below. */
  .schart {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-rows: auto auto;
    gap: 0.1rem 0.2rem;
    min-width: 0;
  }
  /* The chart sets its own height: its plot a third of its width, between 320 and 480 px. */
  .pchart {
    grid-column: 2;
    grid-row: 1;
    min-width: 0;
  }
  .scy {
    grid-column: 1;
    grid-row: 1;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    justify-self: center;
    align-self: center;
    font-size: calc(0.72rem * var(--text-scale));
    opacity: 0.85;
    white-space: nowrap;
  }
  .scx {
    grid-column: 2;
    grid-row: 2;
    text-align: center;
    font-size: calc(0.72rem * var(--text-scale));
    opacity: 0.85;
    white-space: nowrap;
  }
  /* Colour key for the margin chart — the chart canvas carries no legend of its own. */
  .skey {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: calc(0.72rem * var(--text-scale));
    font-family: var(--sans);
  }
  .kgroup {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.7rem;
  }
  .klabel {
    font-family: var(--sans);
    color: var(--muted);
  }
  .kitem {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--muted);
  }
  .kitem.req {
    color: var(--ink);
  }
  .kzero {
    color: var(--muted);
  }
  /* The zero band's swatch, as the chart draws it: a soft, heavy ink stroke. */
  .zsw {
    display: inline-block;
    vertical-align: middle;
    width: 0.9rem;
    border-top: 3px solid var(--ink);
    opacity: 0.3;
  }
  .kitem {
    white-space: nowrap;
  }
  .kclip {
    color: var(--muted);
  }
  /* The physical limits' entry is a button only so that it can be hovered and focused. */
  .klimits {
    font: inherit;
    background: none;
    border: 0;
    padding: 0;
    cursor: default;
  }
  .kitem i {
    flex: none;
    width: 0.9rem;
    height: 0;
  }
  /* The text behind a sentence's "why" is set in from the sentences, so the next one reads apart. */
  .stopwhy[open] {
    margin-bottom: var(--s-1);
  }
  .stopwhy p {
    padding-left: var(--s-4);
  }
  .feas {
    margin: 0;
    font-family: var(--sans);
    font-size: calc(0.78rem * var(--text-scale));
    color: var(--muted);
  }

  /* ---------- Errors, warnings and notes */
  .perr,
  .pwarn,
  .pinfo {
    margin: 0;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .perr {
    color: var(--fail);
  }
  .pinfo {
    color: var(--muted);
  }
  .srestorebar {
    display: flex;
    gap: var(--s-2);
    margin-top: var(--s-1);
  }
</style>
