<script lang="ts">
  // The topology picker: type the spec you have, and the catalog answers which design-types
  // close on the loaded table, at what current, at what margin, and what binds each one. It
  // holds no numerics and no rules — pickTopology searches one sheet and never throws, and
  // rankCandidates owns the order and the honesty rules that go with showing results in one.
  // What is here is the entry form, the queue that keeps the page responsive, and the cell text.
  import {
    andList,
    marginSpeaksFor,
    pickedDesign,
    pickTopology,
    preflightCondition,
    projectingResolver,
    tablesRead,
    conditionKeyId,
    valuesOf,
    rankCandidates,
    conditionIssueText,
    conditionTextIn,
    conditionWords,
    deviceProblemText,
    fingerProblemText,
    fingerText,
    fingersAsked,
    lineText,
    nm,
    SPEC_FIELDS,
    t,
    checkLabelOf,
    checkSideText,
    formatQuantity,
    paramLabelOf,
    upperFirst,
    type AnyTable,
    type CharacterizedDevice,
    type CriticalTargets,
    type DeviceLookup,
    type LinedSheet,
    type PickerCandidate,
    type PickerSortKey,
    type PickerSpec,
    type PickerVerdict,
    type SpecName,
    type ConditionKey,
    sheetFile,
    parseDisplay,
    checkMarginText,
    VERDICT_WORDS,
  } from '@gmid/mostab-core';
  import { SvelteSet } from 'svelte/reactivity';
  import Help from './Help.svelte';
  import { CONTROL_HELP } from './help';
  import { fieldMark, fieldText, markInvalid, valueText } from './eng';
  import FileField from './FileField.svelte';
  import type { FieldView } from './filefields';
  import { fingerOffers, hasFingers } from './fingerrows';
  import { disabledWhy } from './disabled';
  import {
    SPEC_VIEW,
    conversionText,
    shownValue,
    typedValue,
    type SpecFieldView,
  } from './pickerSpec';
  import { lookOf } from './verdict';
  import { exampleAt, linesAt, NOT_SEARCHED_TITLES, SEARCHABLE_SHEETS } from './library';
  import { tableUid } from './dashboard';
  import { pickerBudget, solverSettings } from './solver.svelte';
  import { type Bench } from './families';
  import { readValues } from './tablevalues.svelte';

  // The picker reads the bench's devices and the curated library; `onOpen` hands a chosen
  // candidate to the dashboard. The open/close toggle stays in App, which renders this only
  // while open (and only once a device is loaded — the search needs a table).
  //
  // It searches at the primary device's NOMINAL condition, always: whether a design complies there
  // is the question a design-type search answers, and a cross-corner search is a different feature
  // rather than a wider default. That is also why nothing here falls back to the active table —
  // an undesignated device means the bench has not said what nominal IS, and searching some
  // other condition would answer a question nobody asked.
  const { FINGER } = sheetFile;

  let {
    bench,
    onOpen,
    onSettings,
  }: {
    bench: Bench;
    onOpen: (pair: sheetFile.Pair) => void;
    /** Open Settings where the per-sheet bounds are set. */
    onSettings?: () => void;
  } = $props();

  // The spec being typed. A field is absent, never zero, when the designer has not stated it:
  // an empty box means "not my requirement, keep the sheet's own default".
  let spec = $state<PickerSpec>({});
  /** The targets whose critical box the designer changed; the others are as their field starts. */
  let marks = $state<CriticalTargets>({});
  const isCritical = (t: NonNullable<SpecFieldView['target']>, m: CriticalTargets): boolean =>
    m[t.name] ?? t.critical;
  // Both per-sheet bounds, set in Settings: either one can be the one that stops a search, and a
  // designer who cannot move the binding one cannot buy a deeper search. The clock binds on a
  // real PDK table (~180 ms an evaluation, so 1.5 s buys under ten); the evaluation cap binds
  // on a small one (~0.1 ms an evaluation, so 200 of them go by in a fraction of the clock).
  const bounds = $derived(pickerBudget());
  const msBudget = $derived(bounds.msBudget);
  const evalBudget = $derived(bounds.evalBudget);
  let sortKey = $state<PickerSortKey>('margin');
  /** The rows whose "what limits it" text is open in full. */
  const whyOpen = new SvelteSet<string>();
  /** The rows whose missed library targets are listed. */
  const libraryOpen = new SvelteSet<string>();
  function toggle(open: SvelteSet<string>, path: string): void {
    if (open.has(path)) open.delete(path);
    else open.add(path);
  }
  /** Whether the explanation of how the search works is open. Closed by default. */
  let about = $state(false);

  // `$state.raw`: results are replaced wholesale as each sheet lands, and a candidate is
  // read-only plain data — nothing here mutates one, so the deep proxy would be pure cost.
  let results = $state.raw<PickerCandidate[]>([]);
  let running = $state(false);
  let cancelled = $state(false);
  let elapsed = $state(0);
  /** The spec the CURRENT results were searched against — frozen at run start, so editing a
   *  field mid-run cannot make the table a mix of two questions or restate the coverage
   *  denominator under rows that were scored against a different one. */
  let ranSpec = $state.raw<PickerSpec>({});
  /** The critical boxes the current results were searched with, frozen with the spec. */
  let ranMarks = $state.raw<CriticalTargets>({});
  /** The device the current results were searched on, for the same reason. */
  let ranCondition = $state('');
  /** The bench state the current results were searched against: which devices exist, what is
   *  in them, and which condition each designates. A result is an answer about all of it, and
   *  the active table's uid cannot detect a change to any of it — importing a sibling corner or
   *  redesignating a child device's nominal moves what a search would find without the active
   *  table moving at all. */
  let ranRevision = $state('');
  /** The solver settings the current results were searched under: a changed tolerance or cap
   *  moves what a search would find, so the rows then answer the previous settings. */
  let ranSettings = $state('');
  /** Sheets that were never searched, and why: a device the sheet needs is not characterized at
   *  the condition being searched. Reported apart from the verdicts, like a crash, because
   *  "this was not searched" is not one of the three answers a candidate gives. */
  let unsearched = $state.raw<{ path: string; why: string }[]>([]);
  /** Each reason once, with the sheets that it keeps from the search. */
  const unsearchedFor = $derived(
    [...new Set(unsearched.map((u) => u.why))].map(
      (why) => [why, unsearched.filter((u) => u.why === why).map((u) => u.path)] as const,
    ),
  );
  /** Sheets whose evaluation threw — only reachable if the core ever breaks its never-throws
   *  contract. Listed by name so a run that is missing a design type says which one and why,
   *  rather than quietly returning 24 answers to a 25-sheet question. */
  let crashed = $state.raw<{ path: string; why: string }[]>([]);
  /** The last candidate handed to the dashboard. The new panel is appended at the end of a grid
   *  this panel is sitting on top of, so without a word here a click can look like nothing. */
  let opened = $state<string | null>(null);

  // One run is identified by a token. Cancelling, restarting, or unmounting bumps it, and
  // every queue step checks it before doing anything — the search itself is synchronous and
  // cannot be interrupted mid-sheet, so a cancel takes effect at the next sheet boundary.
  let token = 0;

  const total = SEARCHABLE_SHEETS.length;

  // The condition every candidate is searched at: the primary device's designated nominal.
  const primary = $derived(bench.primary);
  /** Where more than one table claims the nominal condition: that, and its fix. */
  const twice = $derived.by(() => {
    if (!primary?.ambiguousAt) return undefined;
    const at = conditionWords(primary, primary.ambiguousAt);
    const [what, fix] = deviceProblemText('ambiguous', nm(primary.device), at);
    return `${lineText(upperFirst(what))}. ${lineText(fix)}`;
  });
  const nominalKey = $derived(primary?.nominal);

  /** The first thing this bench cannot supply for a sheet at `key`, in words — or undefined when
   *  the primary and every named child project. A sheet whose children all inherit the primary
   *  names nothing of its own and turns on the primary alone.
   *
   *  The walk is the run transition's own preflight (`preflightCondition`), so the picker never
   *  ranks a candidate the sheet panel would then refuse: same grounds, same order, same words,
   *  from one definition rather than two kept in step by hand.
   *
   *  The bench arguments are parameters, not the live props: they are the run's frozen snapshot,
   *  so a bench edit mid-run cannot preflight a later sheet against one bench and evaluate it
   *  against another. */
  function unavailableDevice(
    sheet: LinedSheet,
    primaryDevice: CharacterizedDevice,
    key: ConditionKey,
    deviceOf: DeviceLookup,
  ): string | undefined {
    const [issue] = preflightCondition(sheet, primaryDevice, key, deviceOf).issues;
    if (issue?.kind === 'finger-width') {
      // The same for each library sheet, whichever of its transistors lack a table.
      const { finger, loaded } = issue;
      const has = t`The library sheets have`;
      const [what, fix] = fingerProblemText(nm(issue.device), {
        ...{ candidates: loaded.map(fingerText), finger, has },
      });
      return `${lineText(what)}. ${finger === undefined ? 'Type one above.' : lineText(fix)}`;
    }
    if (issue && 'device' in issue && bench.isClosed(issue.device, key))
      return lineText(
        t`The table of ${nm(issue.device)} at ${conditionTextIn(primaryDevice, key)} is not open.`,
      );
    return (
      issue &&
      conditionIssueText(issue, key, primaryDevice, undefined, deviceOf.nameOf)
        .lines.map(lineText)
        .join(' ')
    );
  }

  /** Commit a field: what was typed is read in the field's display unit and stored as the SI
   *  value the engine receives; an empty field states nothing, and text that cannot be read
   *  marks the field invalid with the reason and keeps the value in force. */
  function commitField(f: SpecFieldView, el: HTMLInputElement): void {
    const current = spec[f.name];
    if (el.value.trim() === '') {
      markInvalid(el, null);
      setField(f.name, null);
      return;
    }
    try {
      const v = typedValue(f, el.value);
      markInvalid(el, null);
      el.value = shownValue(f, v);
      setField(f.name, v);
    } catch (e) {
      // Main's rule for every value field: the text stays, the field is marked with the reason,
      // and the value in force is kept.
      markInvalid(
        el,
        `${(e as Error).message}${current === undefined ? '' : `; still ${valueText(current, f.siUnit, f.display)}`}`,
      );
    }
  }

  // ── The finger width. A library sheet states none, so with tables of several the designer gives one to each
  // circuit that is searched.
  let typedFinger = $state<number>();
  const fingersOfSheets = $derived(
    primary
      ? SEARCHABLE_SHEETS.flatMap(({ path }) => {
          const doc = linesAt(path);
          return doc ? fingersAsked(doc, primary, bench.deviceOf) : [];
        })
      : [],
  );
  const hasFinger = $derived(hasFingers(fingersOfSheets));
  const finger = $derived(hasFinger ? typedFinger : undefined);
  let ranFinger = $state<number>();
  const fingerField = $derived<FieldView>({
    ...{ path: [FINGER], id: FINGER, labelHtml: 'finger width', unit: 'm', units: { unit: 'm' } },
    state: finger === undefined ? 'empty' : 'typed',
    text: finger === undefined ? '' : fieldText(finger, 'm'),
    isLeft: finger === undefined,
  });
  /** Takes the typed finger width, or gives the reason why it can't be one. */
  function typeFinger(text: string): string | undefined {
    if (text === '') {
      typedFinger = undefined;
      return undefined;
    }
    try {
      const v = parseDisplay(text, 'm', undefined);
      if (!(v > 0 && Number.isFinite(v))) return `${text} is not a finger width.`;
      typedFinger = v;
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  }

  function setField(name: SpecName, v: number | null): void {
    if (v === null) {
      const { [name]: _drop, ...rest } = spec;
      spec = rest;
    } else spec = { ...spec, [name]: v };
  }

  function run(): void {
    if (!primary || !nominalKey) return; // the button is disabled in this state
    const mine = ++token;
    // Everything the run is an answer ABOUT is frozen here as ONE coherent snapshot: the spec,
    // the budgets, the primary table at its nominal condition, and the
    // lookup that every named child is projected to that same condition by. They are props, so
    // reading them inside the queue would let a bench edit mid-run produce one table of rows
    // answered on two different benches, ranked against each other with nothing saying so.
    const frozen = { ...$state.snapshot(spec) } as PickerSpec;
    const critical = { ...$state.snapshot(marks) } as CriticalTargets;
    const key = nominalKey;
    const device = primary;
    const deviceOf = bench.deviceOf;
    const width = finger;
    // The search runs on the page, so the page holds the tables that it sizes on until it ends: each
    // device with the values of its table at that condition, read when the first sheet needs it.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one search
    const read = new Map<string, AnyTable>();
    const readFor = async (doc: LinedSheet): Promise<void> => {
      for (const at of tablesRead(doc, device, [key], deviceOf)) {
        const uid = tableUid(at);
        if (!read.has(uid)) read.set(uid, await readValues(at));
      }
    };
    /** A device with the values of its tables that are read. */
    const withValues = (d: CharacterizedDevice): CharacterizedDevice => ({
      ...d,
      conditions: d.conditions.map((t) => read.get(tableUid(t)) ?? t),
    });
    const budget = { msBudget, evalBudget };
    const settings = solverSettings();
    ranSpec = frozen;
    ranMarks = critical;
    ranFinger = width;
    ranCondition = conditionKeyId(key);
    ranRevision = bench.revision;
    ranSettings = JSON.stringify(settings);
    results = [];
    cancelled = false;
    crashed = [];
    unsearched = [];
    running = true;
    elapsed = 0;
    const t0 = performance.now();
    let i = 0;
    // One sheet per slice, handed back to the event loop between sheets. That is what keeps
    // the cancel button (and the rest of the page) alive during a run: the per-sheet budget
    // bounds how long a single slice can hold the thread. Unlike the sheet panel's evaluations,
    // the search does not run in a worker: the budget already limits each slice, so moving it
    // would make the page smoother during a search but would not fix a freeze.
    const step = async (): Promise<void> => {
      if (mine !== token) return;
      const path = SEARCHABLE_SHEETS[i]?.path;
      const lines = path && linesAt(path);
      const doc = lines && width !== undefined ? { ...lines, [FINGER]: width } : lines;
      if (!doc) {
        running = false;
        elapsed = performance.now() - t0;
        return;
      }
      // A design type that needs a device this bench cannot supply AT the searched condition is
      // not searched at all: entering the repair loop with a child that fails to resolve would
      // spend the budget improving a number whose failure has nothing to do with the design.
      let missing = unavailableDevice(doc, device, key, deviceOf);
      try {
        if (!missing) await readFor(doc);
      } catch (e) {
        missing = (e as Error).message;
      }
      if (mine !== token) return;
      if (missing) {
        unsearched = [...unsearched, { path, why: missing }];
        i += 1;
        elapsed = performance.now() - t0;
        setTimeout(step, 0);
        return;
      }
      let c: PickerCandidate | undefined;
      try {
        const own = withValues(device);
        const lookup = Object.assign(
          (binding: string) => {
            const d = deviceOf(binding);
            return d && withValues(d);
          },
          { nameOf: deviceOf.nameOf, byPolarity: deviceOf.byPolarity },
        );
        c = pickTopology(
          frozen,
          { path, doc },
          valuesOf(preflightCondition(doc, own, key, lookup).primary),
          projectingResolver(lookup, key, own),
          {
            settings,
            critical,
            ...budget,
            now: () => performance.now(),
          },
        );
      } catch (e) {
        // The core's contract is that it never throws. If that ever stops holding, ONE bad
        // sheet must not cost the designer the other 24: the failure is recorded against the
        // sheet that caused it and the queue keeps draining. It is reported separately from
        // the verdicts because "the search crashed here" is not one of the three answers a
        // candidate can give — folding it into `did not close` would be the exact conflation
        // the three verdicts exist to prevent.
        crashed = [...crashed, { path, why: e instanceof Error ? e.message : String(e) }];
      }
      if (mine !== token) return;
      i += 1;
      if (c) results = [...results, c];
      elapsed = performance.now() - t0;
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }

  function cancel(): void {
    token += 1;
    running = false;
    cancelled = true;
  }

  // A closed panel must not leave a queue evaluating sheets nobody is watching.
  $effect(() => () => {
    token += 1;
  });

  /** The results on screen answer the spec the run STARTED with. Editing a field afterwards
   *  leaves a table that reads as an answer to the question now on the form, so say it. */
  const staleCause = $derived.by((): 'spec' | 'bench' | 'settings' | null => {
    if (results.length === 0) return null;
    if (SPEC_FIELDS.some((f) => (spec[f.name] ?? null) !== (ranSpec[f.name] ?? null)))
      return 'spec';
    if (finger !== ranFinger) return 'spec';
    // The box of an empty field is not on the form, so only a typed target can differ by it.
    const boxMoved = ({ name, target: t }: SpecFieldView): boolean =>
      t !== undefined &&
      spec[name] !== undefined &&
      isCritical(t, marks) !== isCritical(t, ranMarks);
    if (SPEC_VIEW.some(boxMoved)) return 'spec';
    const nominalId = nominalKey ? conditionKeyId(nominalKey) : '';
    if (nominalId !== ranCondition || bench.revision !== ranRevision) return 'bench';
    return JSON.stringify(solverSettings()) !== ranSettings ? 'settings' : null;
  });

  // The ordering, the partition and the coverage denominator are the core's: they are rules
  // about the results, not about the page, and they are pinned by the core suite.
  const view = $derived(rankCandidates(results, sortKey));

  // ── Cell text.
  /** How the search went, beside the engine's verdict on the point it stopped at. */
  const SEARCH: Record<PickerVerdict, string> = {
    closed: 'search closed',
    'did-not-close': 'search did not close; verdict at the point it reached',
    'could-not-be-searched': 'not searched',
  };
  /** A search that reached a limit left choices untried, so its line names the limit. */
  const RAN_OUT: Record<NonNullable<PickerCandidate['limit']>, string> = {
    time: 'search ran out of time; verdict at the point it reached',
    evaluations: 'search ran out of evaluations; verdict at the point it reached',
  };
  /** A limit can also end the last step of a search that closed, which looks for the lowest current. */
  const LAST_STEP: typeof RAN_OUT = {
    time: 'search closed; out of time before the lowest current',
    evaluations: 'search closed; out of evaluations before the lowest current',
  };
  function searchText(c: PickerCandidate): string {
    const ended = {
      closed: LAST_STEP,
      'did-not-close': RAN_OUT,
      'could-not-be-searched': undefined,
    };
    const how = (c.limit && ended[c.verdict]?.[c.limit]) ?? SEARCH[c.verdict];
    return `${how} · ${c.evals} ${c.evals === 1 ? 'eval' : 'evals'}`;
  }

  /** The cause column, which is never blank: a candidate that did not close always carries the core's
   *  composed cause, and a closed one names the check with the least room left. */
  // ── Names, as the library sheets give them: the one source. The scripting names replace them
  // on a click, never on a hover.
  let showNames = $state(false);
  const titleAt = (path: string): string => linesAt(path)?.title ?? path;
  const checkName = (path: string, id: string): string =>
    showNames ? id : checkLabelOf(linesAt(path), id);
  const knobName = (path: string, name: string): string =>
    showNames ? name : paramLabelOf(linesAt(path), name);
  const knobValue = (path: string, name: string, v: number): string => {
    const p = linesAt(path)?.params.find((q) => q.name === name);
    return valueText(v, p?.unit, p?.displayUnit);
  };

  /** The end of the operating range that a value was read at, where it is not the design point. */
  const placeText = (m: { place?: string }): string => (m.place ? ` at ${m.place}` : '');

  function why(c: PickerCandidate): string {
    if (c.cause) return c.cause;
    return c.worstMargin
      ? `tightest: ${checkName(c.path, c.worstMargin.id)}${placeText(c.worstMargin)}`
      : 'no critical requirement could be measured at this point';
  }

  interface Advisory {
    id: string;
    /** Whether the target is one that you typed. The others are the library's. */
    typed: boolean;
    missed: boolean;
    text: string;
  }

  /** The advisory targets that a row names, the worst first: each that the design misses, with its
   *  value and its limit, and on a closed row each that gives no number, because the row would
   *  otherwise read as if the design met it. */
  function advisories(c: PickerCandidate, typed: boolean): Advisory[] {
    const end = typed ? ', advisory' : '';
    const side = (id: string, v: number): string => checkSideText(linesAt(c.path), id, v);
    return [
      ...(c.missed ?? []).map((m) => ({
        id: m.id,
        typed: m.name !== undefined,
        missed: true,
        text: `${checkName(c.path, m.id)} ${side(m.id, m.value)} / ${side(m.id, m.target)}${placeText(m)}${end}`,
      })),
      ...(c.verdict === 'closed' ? (c.notCalculated ?? []) : []).map((n) => ({
        id: n.id,
        typed: n.name !== undefined,
        missed: false,
        text: `${checkName(c.path, n.id)} ${VERDICT_WORDS['not-calculated']}${placeText(n)}${end}`,
      })),
    ].filter((a) => a.typed === typed);
  }

  /** The count of the library targets that a row lists on a click. */
  function libraryText(all: Advisory[]): string {
    const missed = all.filter((a) => a.missed).length;
    const unknown = all.length - missed;
    const targets = (n: number): string => `${n} library target${n === 1 ? '' : 's'}`;
    const none = VERDICT_WORDS['not-calculated'];
    if (!missed) return `${targets(unknown)} ${none}`;
    return `✗ ${targets(missed)} missed${unknown ? `, ${unknown} ${none}` : ''}`;
  }

  /** The margin column, and the one case where it must refuse to print a number: when the core
   *  says the margin does not speak for this candidate, the cell prints "—" and puts the number,
   *  with what it does and does not cover, in the tooltip. */
  function margin(c: PickerCandidate): string {
    return c.worstMargin && marginSpeaksFor(c) ? checkMarginText(c.worstMargin) : '—';
  }

  function marginTitle(c: PickerCandidate): string {
    if (!c.worstMargin) return 'no critical requirement could be measured at this point';
    const name = checkName(c.path, c.worstMargin.id);
    const at = placeText(c.worstMargin);
    if (marginSpeaksFor(c)) return `worst critical margin of this design: ${name}${at}`;
    // No requirement fails here, so the margin of one that passes says nothing about the reason.
    return `No critical requirement of this design fails. The smallest margin is ${checkMarginText(c.worstMargin)}, for ${name}${at}.`;
  }

  /** Quiescent current, qualified when the back-off ended on the author's slider floor: that
   *  value is a limit of the SEARCH, not a property of the design, and must not read as one. */
  function iq(c: PickerCandidate): string {
    if (c.I_q === undefined) return 'not published';
    const v = formatQuantity(c.I_q, 'A');
    return c.currentAtRangeFloor ? `≤ ${v} (range floor)` : v;
  }

  /** How much of the typed spec this sheet answers. With nothing typed there is no fraction to
   *  report — every sheet was screened at its own defaults, and saying "0 of your 0" would read
   *  as a failure to consume something. */
  function coverage(c: PickerCandidate): string {
    const { consumed, supplied: n } = c.specCoverage;
    return n === 0 ? 'defaults' : `${consumed} of your ${n}`;
  }

  /** Everything the sheet could not use, for the coverage cell's tooltip — this is where the
   *  name-and-unit match discloses itself. */
  function ignoredText(c: PickerCandidate): string {
    if (c.specCoverage.supplied === 0)
      return 'no spec was typed, so this sheet was searched at its own values, and its targets are advisory';
    if (!c.specIgnored.length) return 'every field you supplied was used by this sheet';
    return c.specIgnored.map((m) => `${m.name}: ${m.reason}`).join('\n');
  }

  function open(c: PickerCandidate): void {
    const pair = exampleAt(c.path);
    if (!pair) return;
    const design = pickedDesign(pair, c, ranSpec, ranMarks);
    // The circuit is sized with the finger width that it was searched with.
    const own = ranFinger === undefined ? {} : { [FINGER]: ranFinger };
    onOpen({ sheet: pair.sheet, design: { ...design, ...own } });
    opened = c.title;
  }
</script>

{#snippet head()}
  <thead>
    <tr>
      <th>Verdict</th>
      <th>Design type</th>
      <th>Margin <Help text={CONTROL_HELP.pickerMargin} /></th>
      <th>What limits it</th>
      <th>I<sub>q</sub></th>
      <th>Spec used <Help text={CONTROL_HELP.pickerCoverage} /></th>
    </tr>
  </thead>
{/snippet}

<!-- The advisory targets that you typed: the worst, with the count of the others, which a click
     lists. -->
{#snippet advisoryLines(c: PickerCandidate)}
  {@const all = advisories(c, true)}
  {@const open = whyOpen.has(c.path)}
  {#each open ? all : all.slice(0, 1) as a, i (a.id)}
    <div class="adv" data-advisory={a.id}>
      <span class="item"
        >{#if a.missed}<span class="g fail" role="img" aria-label="missed">✗</span>
        {/if}{a.text}</span
      >{#if i === 0 && all.length > 1}&nbsp;· <button
          type="button"
          class="btn quiet"
          aria-expanded={open}
          title={open ? 'show only the first' : 'show each of them'}
          onclick={() => toggle(whyOpen, c.path)}
          data-more>{open ? 'less' : `${all.length - 1} more`}</button
        >{/if}
    </div>
  {/each}
{/snippet}

<!-- The library targets that a row misses. You did not type them, so they are a count, which a click
     lists. -->
{#snippet libraryLines(c: PickerCandidate)}
  {@const all = advisories(c, false)}
  {@const open = libraryOpen.has(c.path)}
  {#if all.length}
    <div class="lib">
      <button
        type="button"
        aria-expanded={open}
        title={open ? 'show only the count' : 'show each of them'}
        onclick={() => toggle(libraryOpen, c.path)}
        data-library>{libraryText(all)}</button
      >
      {#if open}
        {#each all as a (a.id)}<div class="item" data-advisory={a.id}>{a.text}</div>{/each}
      {/if}
    </div>
  {/if}
{/snippet}

<!-- One row markup for both tables: a partitioned candidate is shown exactly what a ranked
     one is, because clicking either applies the same knobs. -->
{#snippet resultRow(c: PickerCandidate)}
  {@const w = why(c)}
  {@const look = lookOf(c.sheetVerdict)}
  <tr class="row v-{c.verdict}" data-path={c.path} data-verdict={c.sheetVerdict ?? 'none'}>
    <td class="verdict">
      <!-- The engine's verdict on the point the search stopped at, in its four words and looks;
           a sheet refused before any point was reported has none. -->
      <span class="vbadge {look.cls}" title={CONTROL_HELP.pickerVerdict} data-sheet-verdict
        >{look.glyph}
        {c.sheetVerdict ? VERDICT_WORDS[c.sheetVerdict] : VERDICT_WORDS['not-calculated']}</span
      >
      <span class="sub vchip" title={CONTROL_HELP.pickerSearch}>{searchText(c)}</span>
      <!-- What the reported point rests on that the spec did not state (the γ estimate, a
           lesser noise form, an assumed temperature or bias, a DC input, a clamped coordinate):
           a closed row can rest on any of them, so it is marked beside the verdict. -->
      {#if c.caveats?.length}
        <span
          class="caveat"
          title={[CONTROL_HELP.pickerCaveats, ...c.caveats].join('\n\n')}
          data-caveats
          >{`≈ ${c.caveatItems ?? c.caveats.length} ${(c.caveatItems ?? c.caveats.length) === 1 ? 'caveat' : 'caveats'}`}</span
        >
      {/if}
    </td>
    <td class="name">
      <span class="ttl"
        ><b>{c.title}</b>
        <button
          class="btn quiet open"
          aria-label="Open {c.title}"
          onclick={() => open(c)}
          title="open {c.title} as a new sheet panel, with the values the search found">Open</button
        ></span
      >
      <span class="grp">{c.group}</span>
      {#if Object.keys(c.knobs).length}
        <span class="knobs"
          >{#each Object.entries(c.knobs) as [k, v], i (k)}{i ? ', ' : ''}<code data-knob={k}
              ><span class="kl">{knobName(c.path, k)}</span>
              <span class="kv">{knobValue(c.path, k, v)}</span></code
            >{/each}</span
        >
      {/if}
    </td>
    <td class="mar" title={marginTitle(c)}>{margin(c)}</td>
    <td class="why">
      <!-- What keeps the design from the whole spec comes first: a missed advisory target that you
           typed where a design was found, else the reason that none was. The library's targets come
           last, because you did not ask for them. -->
      {#if c.verdict === 'closed'}{@render advisoryLines(c)}{/if}
      <!-- Three lines until clicked; a click opens the whole of it in place, and closes it again. -->
      <button
        type="button"
        class="clamp"
        class:full={whyOpen.has(c.path)}
        class:second={c.verdict === 'closed' && advisories(c, true).length > 0}
        aria-expanded={whyOpen.has(c.path)}
        title={whyOpen.has(c.path) ? 'show less' : 'show all of it'}
        onclick={() => toggle(whyOpen, c.path)}
        data-why>{w}</button
      >
      {#if c.verdict !== 'closed'}{@render advisoryLines(c)}{/if}
      {@render libraryLines(c)}
    </td>
    <td class="iq">{iq(c)}</td>
    <td class="cov" title={ignoredText(c)}>{coverage(c)}</td>
  </tr>
{/snippet}

<aside class="picker">
  <h2>
    Pick a topology
    <!-- How the search works, closed until asked for: a click opens the explanation in place. -->
    <button
      type="button"
      class="about"
      aria-expanded={about}
      aria-controls="picker-about"
      aria-label="How the search works"
      title={about ? 'Hide how the search works' : 'How the search works'}
      onclick={() => (about = !about)}
      data-about-toggle>?</button
    >
  </h2>
  <p class="lede">
    Type the spec you have. Every amplifier and buffer sheet in the library is searched against it,
    and each says whether it closes, at what current, and what binds it. A target that you do not
    type is advisory.
  </p>
  <div class="honesty" id="picker-about" hidden={!about} data-about>
    <p>{CONTROL_HELP.picker}</p>
    <p>
      Each sheet gets a bounded search — {msBudget}&nbsp;ms of wall clock or {evalBudget} evaluations,
      whichever runs out first (on a small table it is the evaluations; on a full PDK table, the clock).
      A design type that did not close was not shown to be impossible: it means no closing point was found
      inside that budget, and a longer budget (Settings, under Solver) or a different starting point may
      find one.
    </p>
    <p>
      Searched: the {total} amplifier and buffer sheets. Application sheets translate a spec into amplifier
      requirements rather than answering one, and mirror and bias sheets answer a different question in
      a different vocabulary — neither is searched here. {andList(NOT_SEARCHED_TITLES)} are not searched
      either, because they have no supply current of their own.
    </p>
    <p>
      The search moves the author's design choices only. The input common mode (CM_dc) is a spec the
      engine solves around, not a choice: when a common-mode check binds, the first thing a designer
      would move is out of the search's reach, and yours to change in the sheet.
    </p>
  </div>

  <div class="ghrow">
    <h3>Specification</h3>
    <!-- The labels are the sheets' words; the names a script reads replace them on a click. -->
    <span class="seg"
      ><button
        type="button"
        aria-pressed={showNames}
        data-show-names
        onclick={() => (showNames = !showNames)}>scripting names</button
      ></span
    >
  </div>
  <div class="spec">
    {#each SPEC_VIEW as f (f.name)}
      {@const v = spec[f.name]}
      <div class="sf">
        <label
          class="fld"
          class:changed={v !== undefined}
          title="{f.note}{f.converted
            ? ` · typed in ${f.unit}, passed to the engine in ${f.siUnit}`
            : ''}"
        >
          <span class="k">{showNames ? f.name : f.label} <span class="u">{f.unit}</span></span>
          <input
            data-spec={f.name}
            placeholder={f.unset}
            spellcheck="false"
            use:fieldMark={v}
            value={v === undefined ? '' : shownValue(f, v)}
            onchange={(e) => commitField(f, e.currentTarget)}
          />
        </label>
        {#if v !== undefined && (f.converted || f.target)}
          <div class="under">
            {#if f.converted}<div class="rng" data-conversion={f.name}>
                {conversionText(f, v)}
              </div>{/if}
            {#if f.target}
              {@const t = f.target}
              <label class="crit" title={CONTROL_HELP.pickerCritical}
                ><input
                  type="checkbox"
                  aria-label="{f.word} is critical"
                  checked={isCritical(t, marks)}
                  onchange={(e) => (marks = { ...marks, [t.name]: e.currentTarget.checked })}
                  data-critical={t.name}
                /> critical</label
              >
            {/if}
          </div>
        {/if}
      </div>
    {/each}
    {#if hasFinger}
      <div class="sf fld" data-spec-finger>
        <span class="k">finger width <span class="u">m</span></span>
        <FileField
          view={fingerField}
          onType={typeFinger}
          offersNow={() => fingerOffers(fingersOfSheets)}
          onPick={({ typed }) => void typeFinger(typed!)}
        />
      </div>
    {/if}
  </div>

  <!-- The search runs at one named condition. Without a designated nominal there is no such
       condition, and no other one stands in for it. -->
  {#if primary && !nominalKey}
    <div class="empty-state" data-blocked="nominal">
      <h3>Nothing to search yet</h3>
      {#if twice}
        <p>{twice}</p>
      {:else}
        <p>
          <b>{primary.device}</b> is loaded at {primary.keys.length}
          {primary.keys.length === 1 ? 'condition' : 'conditions'} and none is designated nominal. The
          search always asks about the nominal condition, so designate one: pick it in the header's Conditions
          chips, then choose “Make … the nominal condition” from their … menu.
        </p>
      {/if}
    </div>
  {/if}

  <div class="go">
    {#if running}
      <button class="btn pbtn" onclick={cancel}>stop</button>
    {:else}
      <button
        class="btn primary pbtn"
        use:disabledWhy={nominalKey
          ? null
          : twice
            ? 'more than one table claims the nominal condition'
            : 'designate a nominal condition first, from the Conditions chips in the header'}
        onclick={run}
        >Search {total} sheets{#if nominalKey}{` at ${conditionTextIn(primary, nominalKey)}`}{/if}</button
      >
    {/if}
    <span class="prog" data-progress
      >{results.length + unsearched.length} of {total}{elapsed
        ? ` · ${(elapsed / 1000).toFixed(1)}\u00a0s`
        : ''}{cancelled ? ' · stopped' : ''}</span
    >
    <span class="budget" data-budget
      >each sheet: {msBudget}&nbsp;ms or {evalBudget} evaluations, from Settings{#if onSettings}
        <button class="btn quiet" onclick={onSettings} data-budget-change>change</button>{/if}</span
    >
  </div>
  {#each crashed as c (c.path)}
    <p class="fail">
      The search of {titleAt(c.path)} stopped on an error in the app: “{c.why}”. Search again.
    </p>
  {/each}
  {#each unsearchedFor as [why, paths] (why)}
    <p class="fail" data-unsearched={paths.join(' ')}>
      {paths.length === total
        ? 'No circuit is searched.'
        : `${andList(paths.map(titleAt))} ${paths.length > 1 ? 'are' : 'is'} not searched.`}
      {why}
    </p>
  {/each}
  {#if opened}
    <p class="hint" data-opened>{opened} — opened in the Sheets view.</p>
  {/if}

  {#if results.length}
    <div class="sortbar">
      <label
        >sort by
        <select bind:value={sortKey} data-sort>
          <option value="margin">margin</option>
          <option value="current">current</option>
        </select>
      </label>
      <span class="hint" data-stale={staleCause ?? undefined}
        >{staleCause === 'spec'
          ? 'the spec has been edited — these rows answer the previous one; search again'
          : staleCause === 'bench'
            ? 'the devices have changed — these rows answer the previous bench; search again'
            : staleCause === 'settings'
              ? 'the solver settings have changed — these rows answer the previous ones; search again'
              : sortKey === 'margin'
                ? `best margin first; a design that misses a typed advisory target ranks lower; ${VERDICT_WORDS['non-compliant']}, ${VERDICT_WORDS['no-operating-point']} and ${VERDICT_WORDS.undetermined} below · ${view.supplied} field${view.supplied === 1 ? '' : 's'} supplied`
                : `lowest current first; a design that misses a typed advisory target ranks lower; the rest below · ${view.supplied} field${view.supplied === 1 ? '' : 's'} supplied`}</span
      >
    </div>

    <div class="scroll">
      <table class="res" data-section="ranked">
        {@render head()}
        <tbody>
          {#each view.ranked as c (c.path)}{@render resultRow(c)}{/each}
        </tbody>
      </table>
    </div>

    {#if view.other.length}
      <h3>answers a different question</h3>
      <p class="hint">
        These consumed fewer than {view.threshold} of the {view.supplied} field{view.supplied === 1
          ? ''
          : 's'} you supplied, so they are not comparable with the results above and are not ranked against
        them.
      </p>
      <div class="scroll">
        <table class="res" data-section="partition">
          {@render head()}
          <tbody>
            {#each view.other as c (c.path)}{@render resultRow(c)}{/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</aside>

<style>
  .picker {
    width: min(48rem, 62vw);
    flex: none;
    overflow: auto;
    border-left: 1px solid var(--rule);
    padding: 0.6rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .picker h2 {
    font-size: calc(0.95rem * var(--text-scale));
    margin: 0;
  }
  .picker h3 {
    font-size: calc(0.85rem * var(--text-scale));
    margin: 0.6rem 0 0;
    padding-top: 0.5rem;
    border-top: 1px solid var(--rule);
  }
  .caveat {
    display: block;
    font-size: 0.8em;
    color: var(--near);
    cursor: help;
  }
  .lede,
  .hint {
    margin: 0;
    font-size: 0.85em;
    color: var(--faint);
  }
  .ghrow {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--s-2);
    margin-top: 0.25rem;
    padding-bottom: 0.125rem;
    border-bottom: 1px solid var(--rule);
  }
  .ghrow h3 {
    margin: 0;
    font: var(--t-head);
    color: var(--muted);
  }
  .ghrow .seg {
    flex: none;
    margin-bottom: 0.125rem;
  }
  .gh {
    margin: 0.25rem 0 0;
    font: var(--t-head);
    color: var(--muted);
    padding-bottom: 0.125rem;
    border-bottom: 1px solid var(--rule);
  }
  .gh .x {
    font-weight: 400;
    color: var(--faint);
  }
  /* Three columns of label and field, as the sheet panel lays out its params. */
  .spec {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: 0.25rem 1.125rem;
  }
  /* Positioned, so a refused entry's reason sits just under its own field. */
  .sf {
    position: relative;
    min-width: 0;
  }
  /* Under a typed field: what the engine receives at the left, the critical box at the right. */
  .under {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
  }
  .crit {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    margin-left: auto;
    min-height: var(--h-row);
    font: var(--t-note);
    color: var(--muted);
    cursor: pointer;
  }
  .crit input {
    margin: 0;
  }
  /* flex: none, or the column shrinks a box that scrolls sideways to nothing. */
  .scroll {
    flex: none;
    overflow-x: auto;
  }
  .res {
    min-width: 44rem;
  }
  /* On a narrow screen the picker takes the whole width while it is open. */
  @media (max-width: 760px) {
    .picker {
      width: 100%;
      border-left: 0;
    }
  }
  .spec .fld {
    display: flex;
    justify-content: space-between;
    width: 100%;
  }
  .spec .k {
    font: var(--t-row);
    white-space: nowrap;
  }
  .picker .sortbar select {
    font: inherit;
  }
  .go {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
    margin-top: 0.4rem;
  }
  .budget {
    font: var(--t-note);
    color: var(--muted);
  }
  .fail {
    margin: 0;
    font-size: 0.85em;
    color: var(--fail);
  }
  .prog {
    font-size: 0.85em;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .sortbar {
    display: flex;
    align-items: baseline;
    gap: 0.8rem;
    font-size: 0.85em;
  }
  .res {
    width: 100%;
    border-collapse: collapse;
    font-size: calc(0.8rem * var(--text-scale));
  }
  .res th {
    text-align: left;
    font-weight: 500;
    color: var(--faint);
    white-space: nowrap;
    padding: 0.15rem 0.3rem;
    border-bottom: 1px solid var(--rule);
  }
  .res td {
    padding: 0.2rem 0.3rem;
    vertical-align: top;
    border-bottom: 1px solid var(--rule);
  }
  .res .name {
    min-width: 11rem;
  }
  .res .name b {
    font-weight: 600;
  }
  .res .ttl {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .res .open {
    flex: none;
  }
  .about {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.05em;
    height: 1.05em;
    padding: 0;
    margin-left: 0.25rem;
    border-radius: 50%;
    border: 1px solid var(--field-edge);
    font: inherit;
    font-size: 0.72em;
    font-weight: 600;
    line-height: 1;
    color: var(--faint);
    background: none;
    cursor: pointer;
    vertical-align: 0.1em;
  }
  .about:hover,
  .about[aria-expanded='true'] {
    color: var(--ink);
    border-color: var(--ink);
  }
  .res .vbadge {
    white-space: nowrap;
  }
  .res .grp,
  .res .sub,
  .res .caveat,
  .res .knobs {
    display: block;
    font-size: 0.85em;
    color: var(--faint);
  }
  .res .knobs code {
    font-size: inherit;
  }
  .res .mar,
  .res .iq,
  .res .cov {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  /* Three lines, enough for what ended the search and the requirement that fails, and the whole
     text when it is clicked. A button with its chrome reset, so it reads as the text it is. */
  .res .why .clamp.second {
    color: var(--faint);
  }
  /* An advisory target of a row. A name, its value and its unit stay on one line. */
  .res .adv .item,
  .res .lib .item {
    white-space: nowrap;
  }
  /* The count of the other misses reads as part of the line, so it keeps no padding of a button. */
  .res .adv .btn {
    height: auto;
    padding: 0;
  }
  .res .adv .g {
    width: auto;
    margin-right: 0.35em;
  }
  .res .lib {
    color: var(--muted);
  }
  .res .lib button {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    text-decoration: underline dotted;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .res .lib .item {
    margin-left: 1.1em;
  }
  .res .why .clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    max-width: 20rem;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .res .why .clamp.full {
    display: block;
    -webkit-line-clamp: unset;
    line-clamp: none;
  }
  .res .cov {
    text-decoration: underline dotted;
    text-underline-offset: 2px;
  }
  .honesty {
    padding: 0.5rem 0.75rem;
    border-left: 2px solid var(--accent);
    background: var(--sunk);
    font-size: 0.8em;
    color: var(--muted);
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .honesty p {
    margin: 0;
  }
  .honesty[hidden] {
    display: none;
  }
</style>
