<script lang="ts">
  // A leaf design-sheet panel: pick a vetted example, tune the design variables, and
  // watch the author equations and pass/fail checks recompute with signed margins.
  // It holds no numerics — the core does all evaluation and never throws, in this panel's
  // evaluation worker (sheetEvaluator.svelte.ts), off the page's thread.
  import {
    addressOf,
    conditionKeyId,
    sameCondition,
    engineSolved,
    sweepable as isSweepable,
    limitName,
    limitPlace,
    lengthText,
    hintLine,
    setByText,
    conditionWords,
    treeCheckResults,
    namingRangeEnds,
    namedResults,
    PATH_SEP,
    pathOfItem,
    checkLabelOf,
    paramLabelOf,
    lineText,
    otherValueLines,
    sizedNetlist,
    sheetFile,
    type Limit,
    type LinedSheet,
    type SheetVar,
    type SweepEnds,
    type SolveRange,
    type CheckResult,
    type ItemRef,
    type Line,
    type NetlistDevice,
  } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { calculationHost } from './calculationHost.svelte';
  import { choiceHost } from './choiceHost.svelte';
  import BriefValues from './BriefValues.svelte';
  import ChoiceMap from './ChoiceMap.svelte';
  import ChoiceRange from './ChoiceRange.svelte';
  import type { OpenSheet } from './Compare.svelte';
  import { conversionLine } from './conversion';
  import ConversionNote from './ConversionNote.svelte';
  import CornerControl from './CornerControl.svelte';
  import CornerCount from './CornerCount.svelte';
  import Corners from './Corners.svelte';
  import type { CornersBefore, SheetSide } from './dashboard';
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
  import EarlierCorners from './EarlierCorners.svelte';
  import { deviceOfModel, devicePdk, modelFactsOf, type Bench } from './families';
  import FileDesign from './FileDesign.svelte';
  import { fileHost } from './fileHost.svelte';
  import { fileValues, NO_VALUES } from './filevalues';
  import { CONTROL_HELP, NOT_YET } from './help';
  import { nodeRowId } from './filefields';
  import { movesHtml, rowHints } from './hints';
  import InViewer from './InViewer.svelte';
  import { markOfWarning, nameInRow, type RowMark } from './finding';
  import FindingWhy from './FindingWhy.svelte';
  import ItemLine, { type ItemLinks } from './ItemLine.svelte';
  import KeepAndCompare from './KeepAndCompare.svelte';
  import { escapeHtml, htmlPlain, mathText } from './labels';
  import type { LimitWords } from './LimitName.svelte';
  import Listed from './Listed.svelte';
  import MapControls from './MapControls.svelte';
  import { mapHost } from './mapHost.svelte';
  import { comparedText } from './mapwords';
  import { NetlistCompare } from './netlistcompare.svelte';
  import NetlistExport from './NetlistExport.svelte';
  import type { Imported } from './netlistimport.svelte';
  import NotesFold from './NotesFold.svelte';
  import type { SheetReport } from './opensheet';
  import Remarks from './Remarks.svelte';
  import RestsOn from './RestsOn.svelte';
  import { ERROR_UNKNOWN, resultNotes } from './resultNotes.svelte';
  import { itemKey, keyOf, resultWords } from './resultWords.svelte';
  import Sensitivity from './Sensitivity.svelte';
  import SheetHead, { type OpenSheets } from './SheetHead.svelte';
  import { sheetTables } from './sheetTables.svelte';
  import type { SheetViewer } from './sheetviewer.svelte';
  import Sides from './Sides.svelte';
  import { ignoredIn, placesToCover } from './simplifications';
  import { foundList, type FoundWords } from './sumlist';
  import Sweep from './Sweep.svelte';
  import { sweepHost } from './sweepHost.svelte';
  import { arrowStep } from './tabkeys';
  import Topology from './Topology.svelte';
  import { topologyHost } from './topologyHost.svelte';
  import TopologyLine from './TopologyLine.svelte';
  import WarningCount from './WarningCount.svelte';
  import { sideOf } from './topologyrows';
  import VerdictLine from './VerdictLine.svelte';
  import { NEAR_MISS } from './verdict';
  import { verdictWords } from './verdictWords.svelte';
  import WholeFingers from './WholeFingers.svelte';
  import Why from './Why.svelte';

  let {
    designs,
    imported,
    sweep = '',
    sweep2 = '',
    side: stored,
    cornersBefore = undefined,
    bench,
    styleVersion = 0,
    onDesigns,
    onSweep,
    open,
    onSweep2,
    onSide,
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
    /** The side that is open. Absent until the sheet is shown for the first time. */
    side?: SheetSide;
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
    onSide: (side: SheetSide | undefined) => void;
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
  const { conditions, keys, baseKey, multi, single } = $derived(calculation);
  const { runs, refRun, refKey, result } = $derived(calculation);
  const { answeredRun, undecided } = $derived(calculation);
  const { agg, openItems, isUnanswered } = $derived(calculation);

  const tables = sheetTables({ bench: () => bench, files: host, calculation });
  const { boundBy, tableOfTransistor, spiceTable, spiceTableOf } = tables;

  const words = resultWords({
    bench: () => bench,
    files: host,
    calculation,
    tables,
    values: () => values,
  });
  const { labelOf, sizedWords, unitOf } = words;
  const { endName, pointLines, ownLines, headroomAt, checkIdText } = words;
  const { findWords, endNames, sizedDesign, missed } = $derived(words);

  const verdict = verdictWords({ bench: () => bench, files: host, calculation, tables, words });
  const { isUpdating } = $derived(verdict);

  const notes = resultNotes({
    files: host,
    calculation,
    tables,
    words,
    verdict,
    values: () => values,
    report: () => report,
  });
  const { errorState, wiring } = $derived(notes);

  // ── The two sides: the design with its numbers, and what the circuit can do with other ones.
  const topology = topologyHost({
    bench: () => bench,
    files: host,
    calculation,
    words,
    verdict,
  });
  /** The side is chosen where the sheet opens, and typing never moves the designer to the other one. */
  const side = $derived(stored ?? sideOf(topology.open, topology.targets.length > 0));
  $effect(() => {
    if (!stored) onSide(side);
  });
  /** How far each side is scrolled. The two have one scroll box. */
  const scrolled: Record<SheetSide, number> = { design: 0, topology: 0 };
  /** Opens a side where the designer left it. */
  async function openSide(to: SheetSide): Promise<void> {
    if (to === side) return;
    if (root) scrolled[side] = root.scrollTop;
    onSide(to);
    await tick();
    if (root) root.scrollTop = scrolled[to];
  }

  const primary = $derived(bench.primary);
  /** The id of the corner reason line: one per panel, so two panels never share it. */
  const panelUid = $props.id();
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
  /** Bind each block at a path (block names joined by PATH_SEP) to one device, in one edit. */
  function bindBlocks(paths: readonly string[], binding: string): void {
    host.make(sheetFile.setTable(pair, paths, binding));
  }
  /** How far a small error moves a node, where the numbers on the screen are those of the design point. */
  function movesOf(node: string): string | undefined {
    const moves =
      refKey && baseKey && sameCondition(refKey, baseKey)
        ? errorsOfDesign?.held?.nodes[node]
        : undefined;
    return moves && movesHtml(node, moves);
  }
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
          movesOf,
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
    // Another transistor that would do has a row of its own.
    const isInRow = [...values.fits.values()].some(({ param }) => param === name);
    const lines = line ? [line] : range && !isInRow ? otherValueLines(range, unitOf(name)) : [];
    const html = (l: Line): string => l.map((s) => labelOf(s) ?? escapeHtml(s.text)).join('');
    return lines.length ? lines.map(html).join(' ') : undefined;
  };
  /** What small errors do to the design. It is known at the condition where the design is sized. */
  const errorsOfDesign = $derived(baseKey && errors.at({ key: baseKey }));
  const hints = $derived(
    errorsOfDesign &&
      rowHints(
        errorsOfDesign,
        (loose, typed) => 'pair' in sheetFile.typeInPlace(pair, loose, typed),
      ),
  );
  let root = $state<HTMLElement>();
  const inSheet = (attribute: string, value: string): HTMLElement | null | undefined =>
    root?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(value)}"]`);
  /** Brings a row into view, and marks it for a moment. The side and the tab that hold the row open first. Only
   *  the open side is on the page, so `find` looks for the row there. */
  async function showRow(
    find: () => HTMLElement | null | undefined,
    on: SheetSide = 'design',
  ): Promise<void> {
    await openSide(on);
    // A row that was opened just now is not on the page yet either.
    await tick();
    const row = find();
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
  }
  /** The row of a sheet file for what an item text names. What is inside a block has the row of the
   *  block. */
  const rowOfItem = ({ kind, path, name }: ItemRef): string | undefined =>
    kind === 'requirement'
      ? values.rowOf([...path, name].join(PATH_SEP))
      : (rows.rowOf(path[0] ?? name) ??
        rows.equations.find((equation) => !path.length && equation.name === name)?.id);
  /** Opens the row or the card that a name in a text is about, where the panel has one. */
  const openItem = (ref: ItemRef): (() => void) | undefined => {
    const row = rowOfItem(ref);
    return row === undefined ? undefined : () => void goToField(row);
  };
  /** What stands under each row: a finding that the verdict rests on, or a warning. */
  const rowMarks = $derived.by((): { row: string; about: string; mark: RowMark }[] => [
    ...verdict.findings.flatMap(({ mark, text, where }) => {
      const { device } = text.brief?.row ?? {};
      const row = device && rows.rowOf(device.split(PATH_SEP)[0]);
      return row ? [{ row, about: device, mark: { look: mark, text, where } }] : [];
    }),
    ...notes.marks.flatMap((warning) =>
      warning.items.flatMap((ref) => {
        const row = rowOfItem(ref);
        // The line of an expression shows its units itself.
        const isSaid = warning.warning.rule === 'sheet-units' && rows.unitNotes.has(row ?? '');
        const mark: RowMark = {
          look: markOfWarning(warning),
          text: warning.text,
          isWarning: true,
        };
        return row && !isSaid ? [{ row, about: pathOfItem(ref), mark }] : [];
      }),
    ),
  ]);
  /** What the names in a line of an item text are here, and where they lead. */
  const links: ItemLinks = { labelOf, openItem, openCheck: (id) => openCheck(id) };
  /** Brings a field of a sheet file into view and puts the cursor in it. A mistake without a field
   *  leads to its row. */
  async function goToField(id: string, on: SheetSide = 'design'): Promise<void> {
    let field: HTMLElement | null | undefined;
    let row: HTMLElement | null | undefined;
    await showRow(() => {
      field = inSheet('data-field', id);
      row = field?.closest<HTMLElement>('[data-row]') ?? inSheet('data-row', id);
      // The finger width of the sheet has no row, because it stands at the heading of the transistors.
      const place = row ?? field;
      if (place?.closest('[data-parts]')) {
        // On the canvas, only the row that was opened last is on the screen.
        if (row) host.canvas.row = row.dataset.row;
        // The rows are not on the screen beside the voltages.
        if (host.canvas.view === 'voltages') host.canvas.view = 'rows';
      }
      return place;
    }, on);
    // Without a field, the cursor goes to the name in the row. It never stays in the Viewer, which is
    // hidden now.
    const at = field ?? row?.querySelector<HTMLElement>('[data-curves], [data-opens]');
    at?.focus({ preventScroll: true });
  }
  /** Opens the form of a node, with the cursor in the field that states the loop around it. */
  async function openFeedback(node: string): Promise<void> {
    const id = nodeRowId(node);
    await goToField(id);
    const name = inSheet('data-opens', id);
    if (name?.ariaExpanded === 'false') name.click();
    await tick();
    const field = inSheet('data-row', id)?.querySelector<HTMLElement>('select[name="feedback"]');
    // On a phone, the form can be higher than the space for it.
    field?.scrollIntoView({ block: 'center' });
    field?.focus({ preventScroll: true });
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
    void showRow(simplifiedSection);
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

  // ── The Sensitivity tab: how the design moves with each choice, and how far each choice can go.
  /** The check that the line under the title names first: what the design misses at the operating point that the
   *  sheet shows, or its tightest requirement there. */
  const firstCheck = $derived(
    missed[0]?.fails && !missed[0].otherPoint ? keyOf(missed[0].ref) : verdict.tightest?.id,
  );
  const sweepEnds = $derived(sheetFile.sweepEnds(pair.design));
  /** The sheet with the ends that its file keeps for a sweep, on each value that has no range of its own. */
  const withSweepEnds = (doc: LinedSheet): LinedSheet => ({
    ...doc,
    params: doc.params.map((p) => {
      const ends = isSweepable(p) || engineSolved(p) ? undefined : sweepEnds.get(addressOf(p.name));
      return ends ? { ...p, ...ends } : p;
    }),
  });
  const choices = choiceHost({
    calculation,
    withSweepEnds,
    check: () => firstCheck,
    open: () => isShown('sensitivity'),
    needsRows: () =>
      isShown('design') && host.canvas.view === 'voltages' && host.canvas.transistor !== undefined,
    needsSearched: () => isShown('sweep') || viewer?.isShown(id) === true,
    needsRange: () => (isShown('sweep') && active && !active2 ? active : undefined),
  });
  /** Opens the row or the card of a check in the Design tab, where it has one. */
  const openCheck = (id: string): (() => void) | undefined => {
    const row = values.rowOf(id);
    return row === undefined ? undefined : () => void goToField(row);
  };
  /** What the list of a found length takes from the panel. */
  const foundWords = (nameHtml: string): FoundWords => ({
    nameHtml,
    find: findWords,
    compared: values.comparedText,
    openCheck,
  });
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
    withSweepEnds,
    write: typeValues,
  });
  /** What the words of a limit name their items from, with the checks of the design. */
  const mapWords = $derived({
    ...findWords,
    checks: result ? treeCheckResults(result) : new Map<string, CheckResult>(),
  });
  /** The first critical requirement that is missed, as the map names it. The map reads the operating point that
   *  the sheet shows. */
  const missedLabel = $derived.by(() => {
    const miss = missed.find((m) => m.critical && !m.otherPoint);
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

  /** The fingers of the open design. They stay while the design is calculated again. */
  let lastFingers: sheetFile.WholeFingers | undefined;
  const fingers = $derived.by(() => {
    if (presentDesign.isCalculating) return lastFingers;
    const at = answeredRun && sizedDesign ? calculation.homeRun?.result : undefined;
    lastFingers = at && sheetFile.wholeFingers(pair, boundBy(host.counted.lines).doc, at);
    return lastFingers;
  });

  // ── The netlist export, and the comparison with a netlist.
  let spiceOpen = $state(false);
  /** Opens the netlist export. `from` gets the cursor back. */
  function openSpice(from: HTMLElement | undefined): void {
    spiceFrom = from;
    spiceOpen = true;
  }
  /** The export menu the dialog was opened from, which takes focus back when it closes. */
  let spiceFrom: HTMLElement | undefined;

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

  /** The example of the sheet, while the design has no numbers. */
  const example = $derived(sheetFile.isEmpty(pair.design) ? examplePair(list) : undefined);
  async function useExample(): Promise<void> {
    if (host.make(sheetFile.takeExample(pair, example!)) !== undefined) return;
    // The values that a conversion moved are those of the design with these numbers.
    if (report) onReport({ ...report, moved: undefined });
    await focusUndo();
  }
  /** Gives the keyboard focus to `Undo` after a button whose change removes the button itself. The Viewer shows the row
   *  of the verdict too, and has its own `undo` beside it. */
  async function focusUndo(viewer?: Element | null): Promise<void> {
    await tick();
    const undo = viewer?.querySelector<HTMLElement>('[data-viewer-undo]');
    (undo ?? inSheet('data-file-undo', ''))?.focus({ preventScroll: true });
  }
  /** Types a number that the row of the verdict offers. */
  async function typeOffered(name: string, value: number, from: HTMLElement): Promise<void> {
    const viewer = from.closest('[data-viewbar]');
    typeValues({ [name]: value });
    await focusUndo(viewer);
  }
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
  const isShown = (t: Tab): boolean => side === 'design' && tab === t;
  /** The heights of the sheet's scroll box and of the block that stays at its top. */
  let sheetHeight = $state(0);
  let topHeight = $state(0);
  let sheetWidth = $state(0);
  /** Whether the panel is as narrow as on a phone. */
  const isNarrow = $derived(sheetWidth > 0 && sheetWidth < 480);
  /** The lines that were not read in the netlist that the sheet is from, and the notes on the others. */
  const unreadLines = $derived(imported?.unread ?? []);
  const netlistNotes = $derived(imported?.notes ?? []);
  /** What each tab holds now, after its label: the swept values, whether a map or feasible ranges are
   *  being calculated, and the count of notes. */
  const tabState = $derived.by((): Record<Tab, string> => {
    const count = notes.count + netlistNotes.length;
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
        ...(count ? [`${count} ${count === 1 ? 'note' : 'notes'}`] : []),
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
     the length. For one that was found before the file was opened, that is not known. `labelHtml` is the
     name of its field. -->
{#snippet searchedNote(name: string, labelHtml: string)}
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
      >{#if finding}{finding}{:else if found}{@const by =
          found.by ?? found.misses?.[0]}{@const label = lineText(
          setByText(found, findWords),
        )}<Listed
          listOf={() => foundList(found, foundWords(labelHtml))}
          labelOf={() => `why ${htmlPlain(labelHtml)} has this length`}
          >{#if found.value === undefined}{label}{:else}<button
              type="button"
              class="whylength"
              class:near={found.misses}
              data-list-of={found.name}
              aria-expanded="false"
              >{#if found.misses}<span class="half" aria-hidden="true">{NEAR_MISS}</span
                >&nbsp;{/if}{by?.id === undefined
                ? label
                : `${lineText(limitName(by, findWords))} sets it`}</button
            >{/if}</Listed
        >{/if}{@render searchButton()}</span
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

<!-- How many warnings the result has. The two sides have them, because the verdict of the topology rests on the design
     too. -->
{#snippet warnings()}<WarningCount marks={notes.marks} names={notes.unitNames} {links} />{/snippet}

{#snippet verdictLine()}
  <VerdictLine
    {calculation}
    {words}
    {verdict}
    {links}
    onField={clickField}
    onRow={goToField}
    onExample={example && useExample}
    onFeedback={openFeedback}
    onReach={() =>
      showRow(() => root?.querySelector<HTMLElement>('[data-find-reach], [data-works-over]'))}
    onSimplified={() => showRow(simplifiedSection)}
    onIgnore={ignoreDrainEffects}
    onSimulate={openSpice}
    onLoad={bench.openLoad}
    onBind={bindBlocks}
    onType={typeOffered}
    {warnings}
  />
{/snippet}

{#snippet rowMark({ look: [look, glyph, says], text, where, isWarning }: RowMark)}
  {@const { brief, body, why } = text}
  <span class="g {look}" role="img" aria-label={says}>{glyph}</span>
  {#if brief}<BriefValues
      brief={{ ...brief, name: nameInRow(brief) }}
      isProved={look === 'fail'}
      {words}
      {links}
    />{where && (brief.at || brief.with || brief.limitIs) ? `,${where}` : where}{:else}<ItemLine
      line={body[0]}
      {links}
    />{/if}{#if isWarning && why}&nbsp;· <FindingWhy {why} {links} />{/if}
{/snippet}

{#snippet errorsHere()}{@render errorLine('here')}{/snippet}

<!-- Beside numbers that the estimate does not cover: without it, a missing mark would read as a
     small error. -->
{#snippet notCovered(what: string)}
  <Why text="The estimate does not cover {what}." about="is there no table error of {what}" />
{/snippet}

<!-- What stands after `Undo` in the bar over the rows of a sheet file. -->
{#snippet keepAndCompare(isOpen: boolean, onOpen: (isOpen: boolean) => void)}
  <KeepAndCompare
    {...presentDesign}
    {isOpen}
    {onOpen}
    {errors}
    before={host.before}
    designs={list}
    {onDesigns}
    sheets={open?.sheets ?? []}
    {netlist}
    isCircuit={!!wiring}
  />
{/snippet}

<!-- What stands under the heading of the transistors while the designer looks at whole fingers. -->
{#snippet wholeFingers(onClose: (isChanged: boolean) => void)}
  {#if fingers}<WholeFingers
      {...presentDesign}
      {fingers}
      {errors}
      onUse={(change) => {
        host.make(change);
        onClose(true);
      }}
      onCancel={() => onClose(false)}
    />{/if}
{/snippet}

{#snippet cornerControl()}<CornerControl {calculation} {bench} />{/snippet}

<!-- What stands below the equations of a sheet file: each point that is checked, and what the result
     rests on. -->
{#snippet belowEquations()}
  <div class="belowequations" class:old={isUpdating || isUnanswered}>
    <Corners {calculation} files={host} {tables} {words} {verdict} {links} />
    <RestsOn {calculation} {notes} {netlist} isSized={sizedDesign} />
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

<div
  class="sheet"
  class:waiting
  bind:this={root}
  bind:clientHeight={sheetHeight}
  bind:clientWidth={sheetWidth}
  style:--stop-h="{topHeight}px"
  style:--sheet-h="{sheetHeight}px"
>
  <!-- The head row, the two sides with their verdicts, the verdict sentence and the tabs stay at the top of
       the sheet's scroll box, so the answer is in view in every tab and at any scroll. -->
  <div class="stop" bind:offsetHeight={topHeight}>
    <SheetHead
      {calculation}
      files={host}
      designs={list}
      {open}
      presented={presentDesign}
      {onDesigns}
      onPick={(designs) => {
        onDesigns(designs);
        onSide(undefined);
      }}
      onGo={goToField}
      onUndo={focusUndo}
      resultsText={notes.resultsText}
      onNetlist={openSpice}
      {onRemove}
      bind:asksToClose
    />
    <Sides
      {calculation}
      {words}
      {verdict}
      {topology}
      {side}
      {isNarrow}
      uid={panelUid}
      onSide={(to) => void openSide(to)}
    />
    {#if side === 'design'}
      {@render verdictLine()}
      {#if isNarrow}<CornerCount {calculation} {words} />{/if}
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
            >{t.label}{#if tabState[t.id]}<span class="k">{` · ${tabState[t.id]}`}</span
              >{/if}</button
          >
        {/each}
      </div>
    {:else}
      <TopologyLine
        {calculation}
        {verdict}
        {topology}
        {warnings}
        onGo={(to) => void (topology.has(to) ? goToField(to, 'topology') : clickField(to))}
      />
    {/if}
  </div>
  <!-- A condition refused before the engine ran has no items to read: its refusal is said in the
       words the run gives for it. -->
  {#if refRun && refRun.state === 'not-evaluated' && !refRun.result && closedIn(refRun, bench.isClosed).length < refRun.issues.length}
    {@const refusal = ownLines(refRun, refRun.points[0])}
    {#if refusal.length}
      <div class="snotev" data-not-evaluated={condLabel(refRun.key)}>
        {#each refusal as l, k (k)}
          <p class="sissue"><ItemLine line={l} {links} /></p>
        {/each}
      </div>
    {/if}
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

  {#if cornersBefore}
    <EarlierCorners {calculation} before={cornersBefore} onDismiss={onDismissCornersBefore} />
  {/if}

  <div
    class="side"
    role="tabpanel"
    id="{panelUid}-of-{side}"
    aria-labelledby="{panelUid}-side-{side}"
  >
    {#if side === 'topology'}
      <Topology {calculation} files={host} {topology} checkAt={cornerControl} />
    {:else}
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
          tableOf={tableOfTransistor}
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
          wholeFingers={fingers?.change && wholeFingers}
          searched={searchedNote}
          {hintHtmlOf}
          {hints}
          marks={{ rows: rowMarks, show: rowMark }}
          onFeedback={openFeedback}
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
          words={{ hardware, seriesLabel, sizedWords }}
          {pointLines}
          {links}
          {styleVersion}
        >
          {#snippet feasible(plot)}
            {@const swept = calculation.shownParam(active)}
            {#if swept}
              <ChoiceRange
                {choices}
                doc={cfg}
                name={active}
                value={swept.value}
                typed={active !== search.open}
                limitOf={limitWords}
                endOf={rangeEndOf}
                under={{
                  ...plot,
                  lead: multi ? `Feasible range at ${keys.length} conditions` : 'Feasible range',
                }}
              />
            {/if}
          {/snippet}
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
              isNear={choices.isNear}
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
          {words}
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
        <Details
          {calculation}
          doc={cfg}
          howFor={values.howFor}
          {unitOf}
          {itemKey}
          {errorLine}
          {clamp}
        />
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
        <NotesFold
          {notes}
          {tables}
          files={host}
          {report}
          onGo={clickField}
          onRemoveReport={() => onReport(undefined)}
        />
        {#if file.description}
          {@render clamp('desc', mathText(file.description), 'sdesc')}
        {/if}
      </div>
    {/if}
  </div>
</div>
{#if spiceOpen}
  <NetlistExport
    {calculation}
    files={host}
    {tables}
    {words}
    {verdict}
    isCalculating={evaluator.busy('run')}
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
  .side,
  .spane {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    min-width: 0;
  }
  .spane[hidden] {
    display: none;
  }
  /* What a link or the cursor leads to comes into view below the block at the top. */
  .spane :global(*) {
    scroll-margin-top: var(--stop-h);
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
  .whylength {
    padding: 0;
    font: inherit;
    text-align: left;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
    text-decoration: underline dotted;
    text-underline-offset: 0.3em;
  }
  .whylength.near {
    color: var(--near);
  }
  /* The other font cuts the circle off. */
  .half {
    font-family: var(--mono);
  }
  .whylength:global([aria-expanded='true']) {
    background: var(--accent-tint);
  }
  /* ---------- Errors, warnings and notes */
</style>
