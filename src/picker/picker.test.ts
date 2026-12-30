// The picker's contract, pinned against the synthetic demo device so every number here is
// reproducible on any machine: the tests inject the EVALUATION budget and never a clock, so
// the wall-clock cap — the UI's default budget — is out of play and the search is a pure
// function of the library and the spec.
//
// The goldens are deliberately behavioural rather than structural. Three of them exist for the
// measured ways a picker of this shape lies: a spec matched by name alone applies a noise DENSITY
// as an integrated target; a sheet whose solve cannot bracket reports "did not close within N
// evaluations" for a search that never ran; a back-off that hits the author's slider
// floor reports the floor as if it were the design's answer.

import { describe, it, expect } from 'vitest';
import {
  block,
  designOf,
  wholeFile,
  LIBRARY,
  libraryEntries,
  loadLibrary,
  sheet,
  table,
  va,
  VGS_GMID10_L05,
} from '../sheet/library.fixtures';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, oneTransistor, searching, sought } from '../sheet/file/file.fixtures';
import { generateDemoDevice, signedMirrorDemo, withoutColumns } from '../demo';
import { EKV_DEFAULT_LENGTHS, generateEkvDevice } from '../demo/ekv';
import { ekvTable } from '../demo/ekv.fixtures';
import { runSheet, bindingCheck, sheetFile, withParams, type LinedSheet } from '../sheet';
import { nameAt } from '../sheet/types';
import type { DeviceResolver } from '../sheet/eval';
import type { DeviceTable } from '../types';
import {
  markTargets,
  marginSpeaksFor,
  NOT_SEARCHABLE,
  pickTopology,
  pickedDesign,
  rankCandidates,
  requirementOf,
  searchable,
  SEARCHABLE_GROUPS,
  SPEC_FIELDS,
  type CriticalTargets,
  type PickerCandidate,
  type PickerSpec,
} from './index';

/** A sheet of values and requirements alone, with nothing to size. */
const valuesOnly = (over: Partial<sheetFile.FileSheet>): LinedSheet =>
  linesOfFile({ formatVersion: 3, title: 'values', ...over });

// The searchable set, read through the core's own curation predicate rather than restated here:
// the amplifier and buffer classes, minus the composable leaf with no supply branch and the
// sampling switch (a passive element between two nodes, with no quiescent current to report).
const SEARCHABLE = libraryEntries()
  .filter((e) => searchable(e.path))
  .map(({ path }) => ({ path, doc: sheet(`${path}.json`) }));

/** One library sheet through the picker, by its on-disk `group/file.json` path, budgeted by
 *  evaluations only. The candidate reports the library id — the same path without the
 *  extension — which is what the app and the ref index key sheets by. */
const pick = (
  file: string,
  spec: PickerSpec,
  evalBudget?: number,
  critical?: CriticalTargets,
  on: DeviceTable = table,
) =>
  pickTopology(spec, { path: file.replace(/\.json$/, ''), doc: sheet(file) }, on, undefined, {
    ...(critical === undefined ? {} : { critical }),
    ...(evalBudget === undefined ? {} : { evalBudget }),
  });

/** A sheet that one evaluation takes a few milliseconds for. */
const CS = 'stages/cascode-cs-amp.json';

/** The fields of the vocabulary that are targets. */
const TARGETS = SPEC_FIELDS.filter((f) => 'critical' in f).map((f) => f.name);

/** A spec that asks a sheet for its own targets, as a designer who types each of them does. */
const ownTargets = (file: string): PickerSpec =>
  Object.fromEntries(
    sheet(file)
      .params.filter((p) => TARGETS.some((name) => name === p.name))
      .map((p) => [p.name, p.value]),
  );

// The sheets that carry a vocabulary NAME under a different unit — the whole reason the match
// key is a pair. Both are `vn_target` as an integrated RMS in volts rather than a density:
// the sampling switch's kT/C target, and the filter pole's. Listed rather than filtered out,
// so a THIRD such sheet fails the gate below instead of quietly joining them.
const KNOWN_UNIT_CLASHES: readonly string[] = [
  'applications/gm-c-filter-pole.json',
  'stages/sampling-switch.json',
];

describe('the searchable set', () => {
  // A tripwire, deliberately: a new sheet under stages/, otas/ or multistage/ has to be
  // decided about — searchable or not — rather than joining the search by being filed there.
  it('is the set the picker is specified against', () => {
    expect(SEARCHABLE).toHaveLength(24);
  });

  // The curation is written in library ids, and nothing about a string forces one to exist.
  // A group renamed or a sheet moved would leave a line here quietly doing nothing: the group
  // would contribute no candidates, and the exclusion would stop excluding.
  it('names groups and exclusions that are really in the library', () => {
    const paths = libraryEntries().map((e) => e.path);
    expect(NOT_SEARCHABLE.filter((p) => !paths.includes(p))).toEqual([]);
    expect(SEARCHABLE_GROUPS.filter((g) => !paths.some((p) => p.startsWith(g)))).toEqual([]);
  });
});

describe('the spec vocabulary', () => {
  // The gate that keeps authoring drift from becoming a silent wrong answer. `vn_target` is a
  // noise density on the amplifier sheets and an integrated RMS on two others; a picker
  // matching on name alone would apply one as the other, ~5000x out, and report the design as
  // failing its own noise spec.
  //
  // This walks the WHOLE library rather than the searchable set, which is the point: a name
  // that means two things is a hazard wherever it is authored, and the searchable set is
  // exactly the filter that would hide the two sheets already doing it.
  it('gives each spec name one unit library-wide, save the clashes it names', () => {
    for (const field of SPEC_FIELDS) {
      for (const { file, doc } of loadLibrary()) {
        const p = doc.params.find((q) => q.name === field.name);
        if (!p || KNOWN_UNIT_CLASHES.includes(file)) continue;
        expect(p.unit ?? '', `${file} declares ${field.name} in an unexpected unit`).toBe(
          field.unit,
        );
      }
    }
  });

  // The exception list has to stay true, or it silently becomes a blanket exemption for two
  // sheets: each listed file must really carry a vocabulary name under a different unit.
  it('lists only sheets that really do clash', () => {
    for (const file of KNOWN_UNIT_CLASHES) {
      const doc = sheet(file);
      const clashing = SPEC_FIELDS.filter((f) => {
        const p = doc.params.find((q) => q.name === f.name);
        return p !== undefined && (p.unit ?? '') !== f.unit;
      });
      expect(
        clashing.map((f) => f.name),
        `${file} no longer clashes`,
      ).not.toHaveLength(0);
    }
  });
});

describe('the requirement of a target', () => {
  // The picker marks the requirement of a typed target as critical or advisory, and finds it by the
  // name of the field alone on one side. A sheet with no such row would search without the target,
  // and one with two would mark only the first.
  it('is one row in each searchable sheet, for each target field that it takes', () => {
    let rows = 0;
    for (const { path, doc } of SEARCHABLE)
      for (const name of TARGETS) {
        if (!doc.params.some((p) => p.name === name)) continue;
        const own = doc.checks.filter((c) => [c.lhs, c.rhs].some((e) => e.trim() === name));
        expect(own, `${path} ${name}`).toHaveLength(1);
        expect(requirementOf(doc, name)).toBe(own[0]);
        rows += 1;
      }
    expect(rows).toBeGreaterThan(SEARCHABLE.length);
  });

  it('is not there for a condition, such as the supply or an end of the common-mode range', () => {
    const ota = sheet('otas/five-transistor-ota.json');
    for (const name of ['VDD', 'CL', 'CM_lo', 'CM_hi']) {
      expect(ota.params.some((p) => p.name === name)).toBe(true);
      expect(requirementOf(ota, name), name).toBeUndefined();
    }
  });

  // A target that the spec does not give is advisory. A critical requirement of a searchable sheet
  // that is not a target is a limit of the circuit and still rejects a design, so each one is named
  // here.
  it('is the only critical requirement of a sheet, save the rules it names', () => {
    const rules = new Set<string>();
    const walk = (d: LinedSheet): void => {
      for (const c of d.checks) if (c.kind === 'spec') rules.add(c.id);
      for (const b of d.blocks) if (b.doc) walk(b.doc);
    };
    for (const { doc } of SEARCHABLE) walk(markTargets(doc, []));
    expect([...rules].sort()).toEqual([
      'branch-headroom', // The supply holds the voltages stacked in one branch.
      'fold-current', // The folding branch carries more current than the input transistor takes.
      'loop-gain-peak', // A loop gain that comes back up to 1 makes the phase margin untrue.
      'no-dead-zone', // The ranges of the two input pairs meet.
      'stack-fits',
      'stacked-headroom',
    ]);
  });

  it('is not a requirement that reads only conditions, which stays as the sheet states it', () => {
    const doc = valuesOnly({
      params: [
        { name: 'CM_lo', owner: 'spec', value: 0.9, unit: 'V' },
        { name: 'CM_in', owner: 'spec', value: 1.1, unit: 'V' },
        { name: 'swing_target', owner: 'spec', value: 0.3, unit: 'V' },
      ],
      checks: [
        { id: 'cm', kind: 'critical', lhs: 'CM_in', op: '>=', rhs: 'CM_lo' },
        { id: 'swing', kind: 'critical', lhs: 'CM_in', op: '>=', rhs: 'CM_lo + swing_target' },
      ],
    });
    // Nobody asked for the swing of the sheet, so it is advisory. A limit with a condition still
    // rejects a design.
    expect(markTargets(doc, []).checks.map((c) => [c.id, c.kind])).toEqual([
      ['cm', 'spec'],
      ['swing', 'advisory'],
    ]);
  });

  it('takes the mark of the designer over the kind in the sheet', () => {
    const ota = sheet('otas/five-transistor-ota.json');
    const kinds = (d: LinedSheet) => Object.fromEntries(d.checks.map((c) => [c.id, c.kind]));
    const before = kinds(ota);
    expect(before['noise-spec']).toBe('advisory');
    expect(before['gbw-spec']).toBe('spec');
    // Unmarked, each target is as its field starts: noise advisory, and the others critical.
    expect(kinds(markTargets(ota, TARGETS))).toEqual(before);
    const marked = markTargets(ota, ['GBW_target', 'vn_target'], {
      GBW_target: false,
      vn_target: true,
      Av_target: false,
    });
    // The targets that are not among the fields are advisory, whatever their mark, and what is no
    // target keeps its kind.
    expect(kinds(marked)).toEqual({
      ...before,
      'gbw-spec': 'advisory',
      'noise-spec': 'spec',
      'gain-spec': 'advisory',
      'sr-spec': 'advisory',
      'offset-spec': 'advisory',
      'pm-spec': 'advisory',
    });
    const follower = sheet('multistage/flipped-voltage-follower.json');
    expect(kinds(markTargets(follower, []))['branch-headroom']).toBe('spec');
    // The library sheet is shared, so it is not changed.
    expect(kinds(ota)).toEqual(before);
  });
});

describe('the design that a result opens as', () => {
  const PATH = 'otas/five-transistor-ota';
  const circuit = LIBRARY.get(PATH)!;
  const example = designOf(PATH);
  const spec = { GBW_target: 2e7, Av_target: 40, A_max: 1 } as PickerSpec;
  const specApplied = ['GBW_target', 'Av_target'] as PickerCandidate['specApplied'];
  const opened = (knobs: Record<string, number>, critical?: CriticalTargets) =>
    pickedDesign({ sheet: circuit, design: example }, { knobs, specApplied }, spec, critical);

  it('has the values of the spec and those that were found, at their places', () => {
    const design = opened({ [nameAt('in.gm_id')]: 12, L_ld: 8e-7 });
    const { range, note } = example.values!['in.gm_id'] as { range: object; note: string };
    expect(design.values).toEqual({
      ...example.values,
      GBW_target: 2e7,
      Av_target: 40,
      'in.gm_id': { value: 12, range, note },
      L_ld: { value: 8e-7, range: { min: 1.8e-7, max: 2e-6 } },
    });
  });

  it('has each target as the search read it', () => {
    const design = opened({}, { GBW_target: false });
    const kinds = (doc: LinedSheet) => doc.checks.map((c) => [c.id, c.kind]);
    const { lines, findings } = sheetFile.readSheet(circuit, design);
    expect(findings).toEqual([]);
    expect(kinds(lines!)).toEqual(
      kinds(markTargets(sheet(`${PATH}.json`), specApplied, { GBW_target: false })),
    );
    // The sheet already says that the noise is advisory.
    expect(design.requirements).not.toHaveProperty('noise-spec');
    expect(design.requirements).toHaveProperty('input-sat-margin', 0.1);
  });
});

describe('spec application', () => {
  // A sheet that does not carry a field cannot answer for it, and the designer has to be able
  // to see that: a candidate consuming one of nine fields is answering a different question.
  it('discloses the fields a sheet has no parameter for', () => {
    const c = pick('multistage/two-stage-miller-ota.json', { vn_target: 2e-8 });
    expect(c.specApplied).toEqual([]);
    expect(c.specCoverage).toEqual({ consumed: 0, supplied: 1 });
    expect(c.specIgnored).toHaveLength(1);
    expect(c.specIgnored[0].name).toBe('vn_target');
    expect(c.specIgnored[0].reason).toContain('no "vn_target" parameter');
  });

  // The false friend, pinned on the sheet that carries it. The sampling switch's `vn_target` is
  // an INTEGRATED kT/C target in volts; typing 20 nV/sqrt(Hz) must not be read as a 20 nV total
  // noise target. The verdict stays `closed` — the sheet is compliant at its own defaults — and
  // the ignored field says why the number was not used.
  it('refuses a name match whose unit is a different quantity', () => {
    const c = pick('stages/sampling-switch.json', { vn_target: 2e-8 });
    expect(c.specApplied).toEqual([]);
    expect(c.specIgnored[0].reason).toContain('is in V, not V/sqrt(Hz)');
    expect(c.verdict).toBe('closed');
    expect(c.sheetVerdict).toBe('compliant');
  });

  // The remaining refusals have no example in the library today, which is the argument FOR
  // pinning them: they exist to catch authoring drift, so the drift they catch must not be
  // able to arrive without a test failing. A minimal synthetic document is enough — the
  // picker takes the lines of any sheet.

  it('refuses a spec name a sheet declares as an implementation choice', () => {
    const doc = valuesOnly({ params: [{ name: 'CL', owner: 'choice', value: 2e-12, unit: 'F' }] });
    const c = pickTopology({ CL: 1e-12 }, { path: 'synthetic/probe', doc }, table);
    expect(c.specIgnored[0].reason).toContain('implementation choice');
  });

  // A field outside the vocabulary is disclosed rather than dropped. TypeScript blocks it at
  // this module's boundary, but the spec arrives from an entry form and from persisted layout.
  it('discloses a spec field it has no vocabulary for', () => {
    const c = pickTopology(
      { VDD: 1.8, nonsense: 1 } as PickerSpec,
      { path: 'otas/five-transistor-ota', doc: sheet('otas/five-transistor-ota.json') },
      table,
      undefined,
      { evalBudget: 1 },
    );
    expect(c.specIgnored.map((m) => m.name)).toEqual(['nonsense']);
    expect(c.specIgnored[0].reason).toContain('not one of the spec fields');
  });
});

describe('the search', () => {
  // The five-transistor OTA is NON-COMPLIANT at its shipped defaults on the demo device, binding
  // `offset-spec` at -143%: three sigmas of the Pelgrom offset of the input pair and the mirror
  // load, plus the systematic offset, come out at 24.26 mV against a 10 mV target. `vos_target` is
  // the only relaxing field here, and this spec asks 40 mV. Every other field of the spec is at or
  // below the sheet's own default, so nothing else in it can be doing the work.
  const RELAXED: PickerSpec = {
    VDD: 1.8,
    CL: 2e-12,
    Av_target: 10,
    GBW_target: 5e6,
    SR_target: 2e6,
    vn_target: 1e-7,
    vos_target: 0.04,
  };

  it('closes the five-transistor OTA on a relaxed offset target, with no repair needed', () => {
    const c = pick('otas/five-transistor-ota.json', RELAXED);
    expect(c.verdict).toBe('closed');
    expect(c.specCoverage).toEqual({ consumed: 7, supplied: 7 });
    expect(c.specIgnored).toEqual([]);
    // One screening evaluation, and eight steps of the current back-off at three points each: the
    // repair stage never ran, which is the point of this golden — the spec closed the sheet, not
    // the search.
    expect(c.evals).toBe(1 + 8 * 3);
    expect(c.bindingCheck).toBeUndefined();
    // The bandwidth stops the back-off, at the low end of the common-mode range, where the tail
    // delivers the least. GBW is proportional to the tail current here, and six halvings of the
    // range between the least current of the slider and the current of the sheet find it. So one
    // step of 1/64 of that range less would be below 5 MHz there.
    expect(Object.keys(c.knobs)).toEqual(['I_tail']);
    expect(c.worstMargin?.id).toBe('gbw-spec');
    const low = runSheet(
      withParams(sheet('otas/five-transistor-ota.json'), { ...RELAXED, ...c.knobs }),
      table,
    ).rangeEnds?.find((e) => e.name === 'CM_dc=lo');
    const gbw = low?.checks.find((k) => k.id === 'gbw-spec')?.lhsValue;
    expect(gbw).toBeGreaterThanOrEqual(5e6);
    const { value, min } = sheet('otas/five-transistor-ota.json').params.find(
      (p) => p.name === 'I_tail',
    )!;
    expect(gbw! * (1 - (value! - min!) / 64 / c.knobs.I_tail)).toBeLessThan(5e6);
  });

  // The same sheet at the tight spec — which is its shipped default — is the repair case. The
  // search ranks the knobs against `offset-spec` and moves three of them: the input pair goes to
  // the top of its gm/ID slider, and the pair and the load get longer. Stage 2 then backs the
  // programmed current off until the bandwidth target binds at the low end of the common-mode range, at
  // 12.1 µA. The assertion below
  // re-evaluates that point standalone rather than trusting the search's own verdict.
  it('repairs the five-transistor OTA at its tight spec, and the endpoint stands alone', () => {
    const c = pick('otas/five-transistor-ota.json', {
      VDD: 1.8,
      CL: 2e-12,
      Av_target: 15,
      GBW_target: 8e6,
      SR_target: 5e6,
      vn_target: 3e-8,
      vos_target: 0.01,
      CM_lo: 1.0,
      CM_hi: 1.35,
    });
    expect(c.verdict).toBe('closed');
    expect(c.specCoverage).toEqual({ consumed: 9, supplied: 9 });
    expect(Object.keys(c.knobs)).toEqual(['I_tail', 'L_in', 'L_ld', nameAt('in.gm_id')]);
    expect(c.knobs.I_tail).toBeCloseTo(1.2125e-5, 12);
    expect(c.knobs[nameAt('in.gm_id')]).toBe(18);
    expect(c.knobs.L_in).toBeCloseTo(2e-6, 12);
    expect(c.knobs.L_ld).toBeCloseTo(2e-6, 12);
    expect(c.atRangeFloor).toEqual([]);
    // The knob values above are a SEARCH OUTCOME: where this search lands on this sheet, pinned
    // so a change to either is noticed. They are not derived by hand and say nothing on their
    // own about the design, which is why the re-evaluation below is the check that they describe
    // a compliant one.

    const hand = runSheet(withParams(sheet('otas/five-transistor-ota.json'), c.knobs), table);
    expect(hand.verdict?.verdict).toBe('compliant');
    expect(bindingCheck(hand)).toBeUndefined();
  });

  // A sheet that ran out of budget says so with the numbers that bounded it, and never says
  // "cannot close". The cascode CS amp takes a few milliseconds per evaluation, so the golden is
  // cheap. 20 evaluations buys one ranking pass, with one for each side that a knob can move
  // to, and leaves no room to scan. So nothing but the sheet's own point was ever evaluated,
  // and the cause must say THAT rather than leaving a bare check miss standing as the answer.
  it('reports a starved search as did-not-close, with the budget it was given', () => {
    const c = pick(CS, ownTargets(CS), 20);
    expect(c.verdict).toBe('did-not-close');
    // The design the search stopped on is the engine's to name: a requirement fails there.
    expect(c.sheetVerdict).toBe('non-compliant');
    expect(c.budgetExhausted).toBe(true);
    expect(c.limit).toBe('evaluations');
    expect(c.budget.evalBudget).toBe(20);
    expect(c.budget.msBudget).toBeGreaterThan(0);
    expect(c.evals).toBe(17);
    expect(c.evals).toBeLessThanOrEqual(c.budget.evalBudget);
    // No clock was supplied, so the wall-clock cap was never in play and must not be reported
    // as if it had been.
    expect(c.elapsedMs).toBe(0);
    expect(c.knobs).toEqual({});
    // The WHOLE disclosure, pinned verbatim. A `toContain` on the check name would pass on a
    // cause that reads as a design property, which is the exact failure this golden exists to
    // catch: the stop has to come first, with the limit that caused it, and the requirement has
    // to be labelled as read at the point where the search stands.
    expect(c.cause).toBe(
      "The search stopped at its limit of 20 evaluations. With the sheet's own choices, gain fails: " +
        '31.71\u00a0dB\u00a0/\u00a046.02\u00a0dB\u00a0\u221281\u00a0%. Raise picker evaluations per sheet in Settings.',
    );
  });

  // A budget too small to rank must still buy the search something. Ranking an 8-knob sheet
  // reserves 17 evaluations; a scan costs 7. At a budget of 8 the ranking cannot be afforded,
  // and the search falls back to scanning unranked rather than giving up — which is the common
  // case on a real PDK table, where one evaluation costs ~180 ms and a wall-clock budget buys
  // a scan but not a ranking.
  it('falls back to an unranked scan when the budget cannot afford a ranking', () => {
    const c = pick(CS, ownTargets(CS), 8);
    expect(c.verdict).toBe('did-not-close');
    expect(c.budgetExhausted).toBe(true);
    expect(c.evals).toBe(8); // 1 screening + one 7-point scan, no ranking
    // Moving to the best sample takes one evaluation more, so the numbers are still those of the
    // sheet's own choices, and the text says so.
    expect(c.knobs).toEqual({});
    expect(c.cause).toMatch(
      /^The search stopped at its limit of 8 evaluations\. With the sheet's own choices, gain fails: /,
    );
  });

  // The wall-clock half of the budget contract. An injected counting clock is as deterministic
  // as the evaluation cap, so the branch that produces the app's own default behaviour is not
  // left to the UI to discover.
  it('honours a wall-clock budget through the injected clock, deterministically', () => {
    const run = () => {
      let t = 0;
      return pickTopology(
        ownTargets(CS),
        { path: 'stages/cascode-cs-amp', doc: sheet(CS) },
        table,
        undefined,
        { msBudget: 10, now: () => (t += 4) },
      );
    };
    const c = run();
    expect(c.verdict).toBe('did-not-close');
    expect(c.budgetExhausted).toBe(true);
    expect(c.budget.msBudget).toBe(10);
    expect(c.elapsedMs).toBeGreaterThan(0);
    // The limit that ended it is the one named: the time, with 200 evaluations still allowed.
    expect(c.cause).toMatch(/^The search stopped at its time limit of 10\u00a0ms\. /);
    expect(c.cause).not.toContain('200');
    // The clock stopped it well inside the evaluation cap — the two budgets are independent,
    // and whichever trips first ends the search.
    expect(c.evals).toBeLessThan(c.budget.evalBudget);
    expect(run()).toEqual(c);
  });

  // The pair that makes the doctrine concrete: ONE
  // sheet at ONE spec, closing or not depending only on which budget bounds it. Whatever the
  // clock-cut run reports is therefore a fact about the clock — so its cause must lead with
  // that, and its margin must never stand alone as the design's answer.
  it('closes a sheet under the evaluation cap that a tight clock cuts short', () => {
    const f = 'otas/five-transistor-ota.json';
    const withEvals = pick(f, ownTargets(f));
    expect(withEvals.verdict).toBe('closed');

    // 60 ms of a 20-ms-per-read clock: enough to scan, not enough to close. The clock has to be
    // tighter than the evaluation cap by more than the search costs — every evaluation this
    // sheet no longer spends is time it does not spend either, so a budget that once cut the
    // search short can stop doing so.
    let t = 0;
    const withClock = pickTopology(
      ownTargets(f),
      { path: 'otas/five-transistor-ota', doc: sheet(f) },
      table,
      undefined,
      { msBudget: 60, now: () => (t += 20) },
    );
    expect(withClock.verdict).toBe('did-not-close');
    expect(withClock.budgetExhausted).toBe(true);
    expect(withClock.limit).toBe('time');
    expect(withClock.cause).toMatch(
      /^The search stopped at its time limit of 60\u00a0ms\. .*, offset fails: [\d.]+\u00a0mV\u00a0\/\u00a010\u00a0mV\u00a0.* Raise picker time per sheet in Settings\.$/,
    );
    // Not "cannot close": the same sheet and the same spec close when the clock is not the
    // thing bounding the search.
    expect(withClock.evals).toBeLessThan(withEvals.evals);
  });

  // The margin at a cut is an artifact OF the cut. Two budgets on one sheet and one spec give
  // two different "fails by X%" numbers, because the search stopped in two different places: at the
  // sheet's own choices, the offset is 129% over its target, and after one knob it is 100% over.
  // Neither may be read as the design's property — which is why both causes lead with the stop
  // rather than the number.
  it('never lets a margin quoted at a search cut stand as the design property', () => {
    const f = 'otas/telescopic-cascode-ota.json';
    const spec = ownTargets(f);
    const tight = pick(f, spec, 28);
    const looser = pick(f, spec, 36);
    expect(tight.verdict).toBe('did-not-close');
    expect(looser.verdict).toBe('did-not-close');
    // Where each search stopped is a SEARCH OUTCOME, recorded rather than derived by hand. What
    // each number is the margin OF is checked beside it: the sheet evaluated by itself at the
    // knobs that cut left standing binds on the same check by the same amount.
    expect(tight.worstMargin?.marginPct).toBeCloseTo(-1.2927, 3);
    expect(looser.worstMargin?.marginPct).toBeCloseTo(-0.9955, 3);
    for (const [c, at] of [
      [tight, "With the sheet's own choices"],
      [looser, 'There'],
    ] as const) {
      expect(c.worstMargin?.id).toBe('offset-spec');
      expect(c.cause).toContain(`evaluations. ${at}, offset fails: `);
      expect(c.cause).toMatch(/^The search stopped at its limit of \d+ evaluations\. /);
      const hand = runSheet(withParams(sheet(f), c.knobs), table);
      expect(bindingCheck(hand)?.id).toBe(c.worstMargin?.id);
      expect(bindingCheck(hand)?.marginPct).toBeCloseTo(c.worstMargin?.marginPct ?? NaN, 9);
    }
  });

  // A search that stops on its own terms owes two facts, not one: what binds the design, and
  // what stopped the search. Reporting only the constraint reads as though the search had
  // established something about it; reporting only the stop hides what to go and fix.
  it('names both the binding check and the reason the search stopped', () => {
    const c = pick(CS, ownTargets(CS));
    expect(c.verdict).toBe('did-not-close');
    expect(c.budgetExhausted).toBe(false);
    expect(c.limit).toBeUndefined();
    expect(c.cause).toMatch(
      /^The search stopped at its limit of 8 rounds\. There, gain fails: .*\u00a0\/\u00a0.*\u00a0%\. Open the sheet to continue from this point\.$/,
    );
    // The search got the gain within a few percent of closing without reaching it — a
    // statement about this search, and about nothing else.
    expect(c.bindingCheck?.id).toBe('gain-spec');
    expect(c.bindingCheck?.marginPct).toBeGreaterThan(-0.05);
  });

  // The search moves the knobs at the design point alone, and its last step asks the design that it
  // found at the range ends, so a closed candidate passes at each of them.
  it('asks the design that it found at the range ends, and names the end of the worst margin', () => {
    // It needs k >= 4.5 and starts at 2, so it has no operating point until the scan raises k. Its worst
    // margin at the design point grows with k to the top of the slider, where the range end, which
    // caps k at `lowest`, leaves the least room.
    const doc = (lowest?: number): LinedSheet =>
      valuesOnly({
        params: [
          {
            name: 'CM_hi',
            owner: 'spec',
            value: 100,
            ...(lowest === undefined ? {} : { operatingRange: { min: lowest } }),
          },
          { name: 'k', owner: 'choice', value: 2, range: { min: 1, max: 9 } },
        ],
        checks: [
          { id: 'need', kind: 'critical', lhs: 'k', op: '>=', rhs: 4.5 },
          { id: 'cap', kind: 'critical', lhs: 'k', op: '<=', rhs: 'CM_hi' },
        ],
      });
    const at = (d: LinedSheet) => pickTopology({}, { path: 'synthetic/ranged', doc: d }, table);
    // At k = 9 the margins are (9 - 4.5)/4.5 = 100 % and (100 - 9)/100 = 91 %.
    const alone = at(doc());
    expect(alone).toMatchObject({ verdict: 'closed', knobs: { k: 9 } });
    expect(alone.worstMargin).toEqual({ id: 'cap', marginPct: 0.91 });
    // At the range end the cap is 10, so 10 % of room is left there.
    const ranged = at(doc(10));
    expect(ranged).toMatchObject({ verdict: 'closed', knobs: { k: 9 } });
    expect(ranged.worstMargin).toMatchObject({
      id: 'cap',
      place: 'CM_hi\u00a0=\u00a010',
    });
    expect(ranged.worstMargin?.marginPct).toBeCloseTo(0.1, 12);
    // The check of the ends is one evaluation at the design point and one at each end.
    expect(ranged.evals).toBe(alone.evals + 3);
    // A cap of 8 fails there, and no current is there to raise. The row names the end.
    const failing = at(doc(8));
    expect(failing).toMatchObject({ verdict: 'did-not-close', sheetVerdict: 'non-compliant' });
    expect(failing.bindingCheck).toMatchObject({
      id: 'cap',
      place: 'CM_hi\u00a0=\u00a08',
    });
    expect(failing.cause).toBe(
      'At CM_hi\u00a0=\u00a08, cap fails: 9\u00a0/\u00a08\u00a0\u221213\u00a0%.',
    );
  });

  describe('the last step, on a design whose current pays for its bandwidth', () => {
    // GBW is k times the current, and the range end takes `loss` of it away. The current starts at
    // 10 uA and its slider goes from 1 uA to `max`.
    const file = (loss: number, max = 40e-6, start = 10e-6): sheetFile.FileSheet => ({
      formatVersion: 3,
      title: 'current',
      params: [
        { name: 'GBW_target', owner: 'spec', value: 5e6, unit: 'Hz' },
        { name: 'I', owner: 'choice', value: start, unit: 'A', range: { min: 1e-6, max } },
        { name: 'k', owner: 'spec', value: 1e12 },
        { name: 'share', owner: 'spec', value: 1, operatingRange: { min: 1 - loss } },
      ],
      equations: [{ name: 'GBW', expr: 'k*I*share', unit: 'Hz' }],
      checks: [{ id: 'gbw-spec', kind: 'critical', lhs: 'GBW', op: '>=', rhs: 'GBW_target' }],
    });
    const doc = (...of: Parameters<typeof file>): LinedSheet => linesOfFile(file(...of));
    const at = (d: LinedSheet, GBW_target: number, opts: { evalBudget?: number } = {}) =>
      pickTopology({ GBW_target }, { path: 'synthetic/current', doc: d }, table, undefined, opts);

    it('lowers the current until the target is just met at the range end', () => {
      // 5 MHz takes 5 uA at the design point and 6.25 uA at the end.
      const c = at(doc(0.2), 5e6);
      expect(c.verdict).toBe('closed');
      expect(c.knobs.I).toBeGreaterThanOrEqual(6.25e-6);
      expect(c.knobs.I).toBeLessThan(1.03 * 6.25e-6);
      expect(c.worstMargin).toMatchObject({
        id: 'gbw-spec',
        place: 'share\u00a0=\u00a00.8',
      });
      // One screening evaluation, then the ends once, the lowest current and six halvings, each at
      // three points.
      expect(c.evals).toBe(1 + 3 * 8);
    });

    it('raises the current where the design that it found fails at the range end', () => {
      // 9 MHz passes at the design point with 10 uA, and takes 11.25 uA at the end.
      const c = at(doc(0.2), 9e6);
      expect(c.verdict).toBe('closed');
      expect(c.knobs.I).toBeGreaterThanOrEqual(11.25e-6);
      expect(c.knobs.I).toBeLessThan(1.02 * 11.25e-6);
    });

    it('stays inside the slider, and names the range end where no current passes there', () => {
      const c = at(doc(0.2, 11e-6), 9e6);
      expect(c.verdict).toBe('did-not-close');
      expect(c.knobs).toEqual({});
      expect(c.sheetVerdict).toBe('non-compliant');
      expect(c.cause).toBe(
        'At share\u00a0=\u00a00.8, gbw-spec fails: 8\u00a0MHz\u00a0/\u00a09\u00a0MHz\u00a0\u221211\u00a0%.',
      );
      expect(c.budgetExhausted).toBe(false);
    });

    it('stops raising the current where that no longer makes the worst miss smaller', () => {
      // The tail has 0.152 V at the end and needs 0.155 V, at every current.
      const f = file(0.2);
      const tail = linesOfFile({
        ...f,
        params: [...f.params!, { name: 'V_tail', owner: 'spec', value: 0.19, unit: 'V' }],
        checks: [
          ...f.checks!,
          {
            id: 'tail',
            kind: 'critical',
            lhs: 'V_tail*share',
            op: '>=',
            rhs: 0.155,
          },
        ],
      });
      const cause =
        'At share\u00a0=\u00a00.8, tail fails: 0.152\u00a0/\u00a00.155\u00a0\u22122\u00a0%.';
      // It is the only miss, so the first larger current ends the step.
      const alone = at(tail, 5e6);
      expect(alone).toMatchObject({ verdict: 'did-not-close', budgetExhausted: false, cause });
      expect(alone.evals).toBe(1 + 3 * 2);
      // At 9 MHz the bandwidth misses by more, so the current goes up until the tail is the worst
      // miss, and once more.
      const both = at(tail, 9e6);
      expect(both).toMatchObject({ verdict: 'did-not-close', budgetExhausted: false });
      expect(both.evals).toBe(1 + 3 * 4);
    });

    it('keeps the lowest current that passed where the limit ends the last step', () => {
      // Twelve evaluations end the step after two of the six halvings.
      const c = at(doc(0.2), 5e6, { evalBudget: 13 });
      expect(c).toMatchObject({ verdict: 'closed', budgetExhausted: true, limit: 'evaluations' });
      expect(c.knobs.I).toBeGreaterThan(6.25e-6);
      expect(c.knobs.I).toBeLessThan(10e-6);
    });

    it('says that a limit ended the step where the design still fails at the range end', () => {
      const c = at(doc(0.2), 9e6, { evalBudget: 3 });
      expect(c).toMatchObject({ verdict: 'did-not-close', limit: 'evaluations' });
      expect(c.cause).toBe(
        'The search stopped at its limit of 3 evaluations. At share\u00a0=\u00a00.8, ' +
          'gbw-spec fails: 8\u00a0MHz\u00a0/\u00a09\u00a0MHz\u00a0\u221211\u00a0%. Raise picker evaluations ' +
          'per sheet in Settings.',
      );
    });
  });

  it('still refuses a sheet whose operating range does not validate', () => {
    // The search leaves the range out until its last step, but a sheet with a structurally broken
    // range is a broken sheet: it must not come back closed because the search set that part aside.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'broken-range',
      params: [
        { name: 'k', owner: 'choice', value: 5, range: { min: 1, max: 9 } },
        { name: 'T_op', owner: 'spec', value: 2, operatingRange: { min: 'nothing', max: 3 } },
      ],
      checks: [{ id: 'floor', kind: 'critical', lhs: 'k', op: '>=', rhs: 1 }],
    });
    const c = pickTopology({}, { path: 'synthetic/broken-range', doc }, table);
    expect(c.verdict).not.toBe('closed');
    expect(c.verdict).toBe('could-not-be-searched');
    expect(c.cause).toContain('nothing');
  });

  // On a library sheet: with a looser offset target, the five-transistor OTA meets every critical spec
  // where it is sized on the demo device. The upper end of its range is asked at 1.6 V, and the tail
  // node has no answer there, by less than the error of the table. That end does not show that the design
  // fails, and it does not show that it passes, so the row stays open and says where.
  it('does not close a sheet that has no answer at a range end, and names the end', () => {
    const f = 'otas/five-transistor-ota.json';
    const asked = { vos_target: 0.04, CM_hi: 1.6 };
    const own = runSheet(withParams(sheet(f), asked), table);
    expect(own.designPoint?.verdict).toBe('compliant');
    expect(own.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'borderline']);
    const c = pick(f, { ...ownTargets(f), ...asked });
    expect(c).toMatchObject({ verdict: 'did-not-close', sheetVerdict: 'undetermined', knobs: {} });
    expect(c.bindingCheck).toBeUndefined();
    expect(c.cause).toMatch(/^At CM_dc\u00a0=\u00a01\.6\u00a0V, the design is undetermined\. /);
    // A current says nothing of an end with no answer, so none is tried.
    expect(c.evals).toBe(4);
    expect(c.budgetExhausted).toBe(false);
  });

  // A second repair golden, on a sheet with held cascode nodes. The folded-cascode OTA misses its
  // offset target at its defaults on this table; the search closes it, and the point it reports
  // is compliant when evaluated by itself, across its common-mode range.
  it('repairs the folded-cascode OTA, and the point it reports stands alone', () => {
    const f = 'otas/folded-cascode-ota.json';
    const c = pick(f, ownTargets(f));
    expect(c.verdict).toBe('closed');
    expect(Object.keys(c.knobs)).toContain(nameAt('in.gm_id'));
    const doc = markTargets(sheet(f), c.specApplied);
    const hand = runSheet(withParams(doc, c.knobs), table);
    expect(hand.verdict?.verdict).toBe('compliant');
    expect(hand.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'compliant']);
  });

  describe('the length of a transistor', () => {
    const storing = (...lengths: number[]): DeviceTable =>
      generateEkvDevice({
        lengths,
        vgs: { min: 0, max: 1.8, step: 0.02 },
        vds: { min: 0, max: 1.8, step: 0.1 },
        vsb: { min: 0, max: 0.6, step: 0.3 },
      });
    const n = storing(5e-7, 1e-6, 2e-6);

    it('moves only to a length that the table stores', () => {
      const spec = { CL: 1e-12, Av_target: 80, GBW_target: 5e6 };
      const c = pick(CS, spec, undefined, undefined, ekvTable());
      expect(c.verdict).toBe('closed');
      expect(EKV_DEFAULT_LENGTHS).toContain(c.knobs[nameAt('load.L')]);
    });

    it.each([
      ['the longest one', 'L', [5e-7, 1e-6, 2e-6], 2e-6],
      ['one that both tables store', 'L', [2.5e-7, 1e-6], 1e-6],
      ['one that gives each transistor a stored length', '2*L', [5e-7, 1e-6, 2e-6], 1e-6],
      ['none where the tables share none', 'L', [2.5e-7, 7e-7], undefined],
    ])('moves to %s', (_, ofM2, lengths, found) => {
      const p = signedMirrorDemo(storing(...lengths));
      const both = Object.assign((name: string) => ({ n, p })[name], {
        byPolarity: (type: 'n' | 'p') => [type],
      });
      const range = { min: 1.8e-7, max: 2e-6 };
      const doc = valuesOnly({
        params: [{ name: 'L', owner: 'choice', unit: 'm', value: 5e-7, range }],
        imposed: { vdd: 1.8 },
        transistors: [
          { ...wired('M1', 'n', 'a a gnd gnd'), L: 'L', gm_id: 12 },
          { ...wired('M2', 'p', 'b b vdd vdd'), L: ofM2, gm_id: 12 },
        ],
        elements: [
          { name: 'R1', kind: 'R', between: ['vdd', 'a'], value: 5e4 },
          { name: 'R2', kind: 'R', between: ['b', 'gnd'], value: 5e4 },
        ],
        // No length gives this gain, and a longer one gives more.
        checks: [{ id: 'gain', kind: 'critical', lhs: 'M1.gm/M1.gds', op: '>=', rhs: 1e6 }],
      });
      const c = pickTopology({}, { path: 'two lengths', doc }, n, both);
      expect(c.verdict).toBe('did-not-close');
      expect(c.knobs).toEqual(found === undefined ? {} : { L: found });
    });
  });

  /** A sheet with a choice k, and with a value x that no search finds at any k: y is from 1 to 31. */
  const unmet = (k: number, checks: sheetFile.FileCheck[]): LinedSheet =>
    linesOfFile(
      searching(
        [
          sought('x', 0, 10),
          { name: 'Target', owner: 'spec', value: 100 },
          { name: 'k', owner: 'choice', value: k, range: { min: 1, max: 9 } },
        ],
        { y: 'Target' },
        { equations: [{ name: 'y', expr: '2*x + x^3/100 + 1' }], checks },
      ),
    );

  // The descent has to keep a gradient across a region where the evaluation does not settle —
  // measurably a third of a slider on the library's OTAs. A point there has no design, and its
  // score sits in a band below every real design's. If the band were flat, every point in the
  // region would read the same, `beats` would never fire (it is strict), and the search would
  // report "ran out of knobs" without having moved. Ordered inside the band by the one thing
  // that IS readable there — the point's own worst margin — the same scan walks the knob to the
  // far end of its range.
  it('keeps a gradient across a region where no point has a design', () => {
    const doc = unmet(1, [{ id: 'need-k', kind: 'critical', lhs: 'k', op: '>=', rhs: 8 }]);
    const c = pickTopology({}, { path: 'synthetic/stuck', doc }, table, undefined, {});
    expect(c.verdict).toBe('did-not-close');
    expect(c.knobs).toEqual({ k: 9 });
    // And the candidate still says nothing settled, so a reader cannot take the check it now
    // passes for a design that works.
    expect(c.cause).toContain('The tool found no x that meets y = Target.');
  });

  // A requirement that gives no number leaves the verdict undetermined, and no check fails. The
  // cause is then why the requirement gives none, never a verdict the engine did not reach.
  it('gives the reason of an undetermined sheet with no failing check', () => {
    const doc = sheetFile.readSheet({
      formatVersion: 3,
      title: 'undefined-name',
      params: [{ name: 'k', owner: 'choice', value: 1, range: { min: 0, max: 9 } }],
      equations: [{ name: 'y', expr: '2*k' }],
      checks: [{ id: 'gain-spec', kind: 'critical', lhs: 'nope', op: '>=', rhs: 1 }],
    }).lines!;
    const c = pickTopology({}, { path: 'synthetic/undefined-name', doc }, table, undefined, {});
    expect(c.sheetVerdict).toBe('undetermined');
    expect(c.bindingCheck).toBeUndefined();
    expect(c.cause).toBe(
      'The left side of gain-spec reads nope, and the sheet does not define nope. Define nope, ' +
        'or change gain-spec.',
    );
  });

  // The other half of that: the incumbent is scored from a full result and a move from a sweep,
  // so the two readings of the objective must agree about which points have no design — if only
  // one demoted them, every sample would outrank the point the search is standing on (or none
  // could), and it would accept a move that makes the design worse. Both read the evaluation's
  // own standing flag. Here nothing ever settles, and the sheet's own k = 4 misses its floor by
  // less than any point the scan visits misses one of the two bounds (the samples land at 1,
  // 2.33, 3.67, 5, …), so the honest answer is to move nothing at all.
  it('scores a point with no design the same way from a result and from a sweep', () => {
    const doc = unmet(4, [
      { id: 'k-floor', kind: 'critical', lhs: 'k', op: '>=', rhs: 4.2 },
      { id: 'k-ceiling', kind: 'critical', lhs: 'k', op: '<=', rhs: 4.5 },
    ]);
    const c = pickTopology({}, { path: 'synthetic/no-range', doc }, table, undefined, {});
    expect(c.verdict).toBe('did-not-close');
    expect(c.knobs).toEqual({});
  });

  // A sheet with nothing to turn cannot be searched — but the reason it fails is still the
  // most useful thing anyone can be told about it, so the stop does not displace it.
  it('keeps the binding check when a sheet has no choices to search', () => {
    const c = pickTopology(
      {},
      {
        path: 'synthetic/knobless',
        doc: valuesOnly({
          params: [{ name: 'A', owner: 'spec', value: 1, unit: 'V' }],
          checks: [{ id: 'impossible', kind: 'critical', lhs: 'A', op: '<=', rhs: 0.02 }],
        }),
      },
      table,
    );
    expect(c.verdict).toBe('could-not-be-searched');
    expect(c.cause).toBe(
      "The sheet has no design choice with a range to search. With the sheet's own choices, " +
        'impossible fails: 1\u00a0V\u00a0/\u00a020\u00a0mV\u00a0\u22124900\u00a0%. Give a choice a range.',
    );
  });

  // Two equal numbers would hide a miss that is smaller than the digits shown.
  it('gives the margin where both sides of a failing requirement print the same', () => {
    const doc = valuesOnly({
      params: [{ name: 'A', owner: 'spec', value: 0.99998 }],
      checks: [{ id: 'c1', kind: 'critical', lhs: 'A', op: '>=', rhs: 1 }],
    });
    const c = pickTopology({}, { path: 'synthetic/near', doc }, table, undefined, {});
    expect(c.cause).toContain('c1 fails: 1\u00a0/\u00a01\u00a0\u22120.002\u00a0%. ');
  });

  // A cell has room for one cause and one fix. A supply too low for the sheets gives the longest
  // reasons: no voltage is left across a current source of a block.
  it('keeps each reason to one cause and one fix, and says where to read the rest', () => {
    const at = (file: string) => pick(file, { VDD: 0.5 }, 60);
    const single = at('otas/five-transistor-ota.json');
    expect(single.bindingCheck?.id).toBe('bias.voltage across iref');
    expect(single.cause).toMatch(
      / voltage across iref of bias fails: \u2212110\.1\u00a0mV\u00a0\/\u00a00\u00a0V\u00a0\u2212110\u00a0mV\. /,
    );
    const stack = at('multistage/fd-telescopic-ota.json');
    expect(stack.bindingCheck?.id).toBe('cbn.voltage across icb');
    expect(stack.cause).toMatch(
      / voltage across icb of cbn fails: \u2212695\.1\u00a0mV\u00a0\/\u00a00\u00a0V\u00a0\u2212695\u00a0mV\. /,
    );
    for (const c of [single, stack, at('otas/folded-cascode-ota.json')]) {
      expect(c.cause!.length).toBeLessThan(280);
      expect(c.cause).toMatch(/ Open the sheet for the full reason\.$/);
    }
  });

  // The distinct third verdict. This sheet has no operating point with NO failing check anywhere: its solve
  // cannot bracket, so nothing settles and the one check it has passes at wherever the solve
  // stopped. A search here would descend on a margin that was never the problem and report
  // progress, so it does not run at all — and the outcome must not borrow the language of a
  // search that did. The cause is the solver's own message.
  it('says a sheet could not be searched when nothing failing can be named', () => {
    const doc = unmet(5, [{ id: 'k-floor', kind: 'critical', lhs: 'k', op: '>=', rhs: 1 }]);
    const c = pickTopology({}, { path: 'synthetic/unsettled', doc }, table, undefined, {});
    expect(c.verdict).toBe('could-not-be-searched');
    expect(c.bindingCheck).toBeUndefined();
    expect(c.cause).toContain('The tool found no x that meets y = Target.');
    expect(c.evals).toBe(1);
    expect(c.budgetExhausted).toBe(false);
  });

  // A device its table cannot answer for. The sheet has a knob and a failing check — everything
  // a search needs — and neither is the problem: no value of the knob sizes the device, and the
  // check failed on a design with that device missing. So nothing is searched, and the failing
  // check is not offered as what binds.
  it('does not search a sheet whose device the table cannot answer for', () => {
    const doc = linesOfFile(
      oneTransistor(
        { L: 5e-7, id: 'I', gm_id: 12, vds: 0.6, vsb: 0.3 },
        {
          title: 'source above the body',
          params: [
            { name: 'I', owner: 'choice', value: 2e-5, unit: 'A', range: { min: 5e-6, max: 8e-5 } },
          ],
          checks: [{ id: 'budget', kind: 'critical', lhs: 'I', op: '<=', rhs: 1e-5 }],
        },
      ),
    );
    const noBody = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
    const c = pickTopology({}, { path: 'synthetic/refused', doc }, noBody, undefined, {});
    expect(c.verdict).toBe('could-not-be-searched');
    // Refused before any point was reported: the engine has no verdict to give on one.
    expect(c.sheetVerdict).toBeUndefined();
    expect(c.cause).toMatch(
      /^Transistor M1 cannot be sized\. .* asks for a source-body voltage of 0\.3\u00a0V\./,
    );
    expect(c.cause).not.toContain('budget is ');
    expect(c.bindingCheck).toBeUndefined();
    expect(c.worstMargin).toBeUndefined();
    expect(c.evals).toBe(1);

    // On a table that carries the sweep, the same sheet is searched and its check is what binds.
    const searched = pickTopology({}, { path: 'synthetic/refused', doc }, table, undefined, {});
    expect(searched.verdict).not.toBe('could-not-be-searched');
    expect(searched.evals).toBeGreaterThan(1);
  });

  // Every other finding of the run follows from the missing table, so the cause gives that alone.
  it('says which device type has no table loaded, and nothing that follows from it', () => {
    const nmos: DeviceTable = {
      ...table,
      id: { ...table.id, device: 'nch' },
      meta: { ...table.meta, polarity: { device: 'n', signedInput: false } },
    };
    const onlyNmos: DeviceResolver = Object.assign(
      (name: string) => (name === 'nch' ? nmos : undefined),
      {
        byPolarity: (p: 'n' | 'p') => (p === 'n' ? ['nch'] : []),
        nameOf: (name: string) => name,
      },
    );
    const c = pickTopology(
      {},
      { path: 'otas/five-transistor-ota', doc: sheet('otas/five-transistor-ota.json') },
      nmos,
      onlyNmos,
    );
    expect(c.verdict).toBe('could-not-be-searched');
    expect(c.cause).toBe(
      'No p-channel device is loaded, and transistors ldr and ld declare that type. Load a p-channel table.',
    );
    expect(c.evals).toBe(1);
  });
});

describe('a critical and an advisory target', () => {
  const FAST: PickerSpec = {
    VDD: 1.8,
    CL: 2e-12,
    Av_target: 15,
    GBW_target: 100e6,
    SR_target: 5e6,
    vos_target: 0.04,
  };
  const OTA = 'otas/five-transistor-ota.json';

  it('decide what the search works towards, and a missed advisory one is reported', () => {
    const critical = pick(OTA, FAST);
    expect(critical.verdict).toBe('closed');
    expect(critical.missed).toBeUndefined();

    const advisory = pick(OTA, FAST, undefined, { GBW_target: false });
    expect(advisory.verdict).toBe('closed');
    expect(advisory.sheetVerdict).toBe('compliant');
    // GBW follows the current here, so the design that need not reach it takes far less.
    expect(advisory.I_q!).toBeLessThan(critical.I_q! / 5);
    const typed = advisory.missed!.filter((m) => m.name);
    expect(typed).toHaveLength(1);
    const [miss] = typed;
    expect(miss).toMatchObject({ name: 'GBW_target', id: 'gbw-spec', target: 100e6 });
    expect(miss.marginPct).toBeCloseTo(miss.value / 100e6 - 1, 9);

    // The same point, evaluated on its own with the marks on its sheet, has the same verdict.
    const doc = markTargets(sheet(OTA), advisory.specApplied, { GBW_target: false });
    const hand = runSheet(withParams(doc, { ...FAST, ...advisory.knobs }), table);
    expect(hand.verdict?.verdict).toBe('compliant');
    expect(hand.values.fu).toBe(miss.value);
  });

  it('are listed the worst first', () => {
    const c = pick(OTA, { ...FAST, vn_target: 3e-9 }, undefined, { GBW_target: false });
    expect(c.missed?.map((m) => m.name)).toEqual(['vn_target', 'GBW_target']);
    expect(c.missed![0].marginPct).toBeLessThan(c.missed![1].marginPct);
    // As critical, the same noise target is what the search works towards.
    const tight = pick(OTA, { ...FAST, vn_target: 3e-9 }, 60, { vn_target: true });
    expect(tight.verdict).toBe('did-not-close');
    expect(tight.missed).toBeUndefined();
  });

  // The degenerated pair asks for a linear range of 0.25 V, an example value that the spec has no
  // field for. The bandwidth needs a smaller source resistor than that range does. The spec gives an
  // offset that the pair meets, so the linear range is the largest miss.
  it('is advisory where the spec does not give it, and the row names it as the sheet’s own', () => {
    const pair = 'otas/degenerated-differential-pair.json';
    const spec = { GBW_target: 5e6, vos_target: 0.01 };
    const c = pick(pair, spec);
    expect(c.verdict).toBe('closed');
    expect(c.sheetVerdict).toBe('compliant');
    const [first, ...rest] = c.missed!;
    expect(first).toMatchObject({ id: 'linrange-spec', target: 0.25 });
    expect(first.value).toBeLessThan(0.25);
    for (const m of [first, ...rest]) expect(m.name).toBeUndefined();

    // At the same point, the sheet with its own kinds is non-compliant, and for that reason.
    const at = { ...spec, ...c.knobs };
    const own = runSheet(withParams(sheet(pair), at), table);
    expect(own.verdict?.verdict).toBe('non-compliant');
    expect(bindingCheck(own)?.id).toBe('linrange-spec');

    // A target that the spec gives comes first, however small its miss.
    const noisy = pick(pair, { GBW_target: 5e6, vn_target: 2e-8 });
    expect(noisy.missed!.map((m) => m.name)).toEqual([
      'vn_target',
      ...noisy.missed!.slice(1).map(() => undefined),
    ]);
    expect(noisy.missed!.length).toBeGreaterThan(1);

    // A physical limit still rejects. At this supply, the current source of the bias would need less
    // than 0 V across it.
    const wall = pick(CS, { VDD: 0.9 }, 1);
    expect(wall.verdict).toBe('did-not-close');
    expect(wall.bindingCheck?.id).toBe('cb.voltage across iref');
  });

  it('report an advisory target that gives no number', () => {
    const noCaps = withoutColumns(table, ['cgg', 'cgs', 'cgd', 'cgb', 'cdb', 'cdd', 'css', 'cbb']);
    const c = pick(OTA, { PM_target: 45 }, 1, { PM_target: false }, noCaps);
    // The bandwidth reads the capacitances of the drains too.
    expect(c.notCalculated).toEqual([{ name: 'PM_target', id: 'pm-spec' }, { id: 'gbw-spec' }]);
    // The same without a typed value, where the target is the sheet's own.
    expect(pick(OTA, {}, 1, undefined, noCaps).notCalculated).toEqual([
      { id: 'gbw-spec' },
      { id: 'pm-spec' },
    ]);
  });
});

describe('the current back-off', () => {
  // One scale factor across every current knob, so the topology's authored branch ratios
  // survive. On the Miller OTA that factor moves I1 alone: the second stage's load is a mirror
  // output of the same bias reference at K2 = 3 times its width, so the stage-2 current follows
  // I1 down by construction, and the 1:3 between the stages is the circuit's, not the search's.
  // The slew limit stops this back-off, so the test asks for a bandwidth that the sheet meets with
  // room at any of these currents.
  it('scales all current choices by a single factor', () => {
    const f = 'multistage/two-stage-miller-ota.json';
    const doc = sheet(f);
    const c = pick(f, { ...ownTargets(f), GBW_target: 3e6 });
    expect(c.verdict).toBe('closed');
    // What stops the back-off is the stage-1 slew limit: the tail current over Cc against
    // 5 V/us, which the shipped 20 uA would meet at a scale of 0.75 if the tail delivered all
    // of it. The tail is a mirror output, and on this model it delivers
    // (VA + V_tail)/(VA + vgs of its diode reference) of what the reference is programmed to,
    // so the limit sits at 0.75 over that fraction, about 0.815. The six probes from the
    // sliders' floor (0.6, 0.8, 0.9, 0.85, 0.825, 0.8125) leave 0.825 as the last compliant one.
    const at = runSheet(withParams(doc, c.knobs), table);
    const delivered = at.values.tail__id / c.knobs.I1;
    const VA = va(0.5e-6);
    expect(delivered).toBeCloseTo((VA + at.values['V(tail)']) / (VA + VGS_GMID10_L05), 3);
    expect(0.75 / delivered).toBeGreaterThan(0.8125);
    expect(0.75 / delivered).toBeLessThanOrEqual(0.825);
    expect(c.knobs.I1).toBeCloseTo(0.825 * 2e-5, 12);
    // I1 is the one current knob the sheet has; the mirror ratio is a width ratio, not a current.
    expect(Object.keys(c.knobs)).toEqual(['I1']);
    // The 1:3 survives the back-off as the circuit delivers it. Each mirror output misses its
    // share of the reference by its own drain voltage against the reference's diode drop — the
    // tail at the tail node, the load at the 0.9 V output — so what the load delivers over what
    // the tail delivers is K2·(VA + 0.9)/(VA + V(tail)), the reference's own drop cancelling.
    const stages = block(at, 'ld2.load').id / at.values.tail__id;
    expect(Math.abs(stages / ((3 * (VA + 0.9)) / (VA + at.values['V(tail)'])) - 1)).toBeLessThan(
      1e-6,
    );
    expect(c.I_q).toBeCloseTo(at.values.tail__id + block(at, 'ld2.load').id, 12); // both delivered
    expect(c.atRangeFloor).toEqual([]);
  });

  // The same sheet misses the systematic offset that it asks for, because the mirror load and the
  // second stage have different gate-source voltages. The spec has no field for that target, so
  // the search leaves the two gm/ID alone, names the miss, and lowers the current to the bandwidth. The
  // test asks for 4.5 MHz, because the example meets its own 5 MHz with less than one step to spare.
  it('stops at the bandwidth, and leaves a missed target that the spec does not give', () => {
    const f = 'multistage/two-stage-miller-ota.json';
    const c = pick(f, { ...ownTargets(f), GBW_target: 4.5e6 });
    expect(c.verdict).toBe('closed');
    expect(Object.keys(c.knobs)).toEqual(['I1']);
    expect(c.worstMargin?.id).toBe('gbw-spec');
    expect(c.missed?.map((m) => m.id)).toEqual(['systematic-offset']);
    const at = runSheet(withParams(sheet(f), c.knobs), table).values;
    expect(c.missed![0].value).toBe(at.vos_sys);
    expect(at.vos_sys).toBeGreaterThan(at.vos_sys_target);
    expect(at.fu).toBeGreaterThanOrEqual(4.5e6);
    expect(at.fu).toBeLessThan(4.6e6);
  });

  // When the back-off runs all the way to the author's slider floor, the current is a bound on
  // the SEARCH, not the design's answer — the same doctrine as a starved budget. The gain of a
  // follower hardly depends on its current, which lands on its authored 2 µA minimum.
  it('marks a back-off that stopped at the authored floor', () => {
    const c = pick('stages/source-follower.json', { Av_target: 0.6 });
    expect(c.verdict).toBe('closed');
    expect(c.knobs).toEqual({ I_bias: 2e-6 });
    expect(c.atRangeFloor).toEqual(['I_bias']);
    expect(c.currentAtRangeFloor).toBe(true);
    expect(c.I_q).toBeCloseTo(2e-6, 12);
  });

  it('stops at the smallest width of the table, and rejects a design that is narrower', () => {
    const f = 'stages/source-follower.json';
    const spec = { Av_target: 0.6 };
    const { W } = block(runSheet(withParams(sheet(f), { ...spec, I_bias: 5e-6 }), table), 'in');
    const c = pick(f, spec, undefined, undefined, {
      ...table,
      meta: { ...table.meta, minWidth: W },
    });
    expect(c.verdict).toBe('closed');
    expect(c.worstMargin?.id).toBe('in.min-width');
    expect(c.knobs.I_bias).toBeGreaterThanOrEqual(5e-6);
    expect(c.knobs.I_bias).toBeLessThan(5.2e-6);
    expect(c.atRangeFloor).toEqual([]);
  });

  // With nothing critical to reach, the lowest current is only the end of a slider, so each sheet
  // keeps its own. A supply, a load and an advisory target ask for nothing either.
  it('runs only where the spec has a critical target', () => {
    const f = 'otas/five-transistor-ota.json';
    const spec: PickerSpec = { GBW_target: 3e6 };
    expect(pick(f, spec).knobs.I_tail).toBeLessThan(2e-5);
    for (const [asked, critical] of [
      [{}, {}],
      [{ VDD: 1.8, CL: 2e-12 }, {}],
      [spec, { GBW_target: false }],
      [{ vn_target: 1e-7 }, {}],
    ] as const) {
      const c = pick(f, asked, undefined, critical);
      expect(c.verdict).toBe('closed');
      expect(c.knobs).toEqual({});
      // The sheet as it is, and then the same design at its three points.
      expect(c.evals).toBe(4);
    }
  });

  // A sheet whose current is an OUTPUT of the sizing rather than a knob has nothing to back
  // off; that is a no-op, not an error.
  it('is a no-op on a sheet with no current choice', () => {
    const f = 'stages/cs-amp-current-source-load.json';
    const c = pick(f, ownTargets(f));
    expect(c.verdict).toBe('closed');
    expect(c.knobs).toEqual({});
    expect(c.evals).toBe(1);
  });
});

describe('over the whole searchable set', () => {
  /** Every candidate for one spec. A caller drains its own list — there is no collect-all
   *  entry point — so the suite drains one the same way the app does. */
  const pickAll = (spec: PickerSpec, sheets: typeof SEARCHABLE, evalBudget?: number) =>
    sheets.map((s) =>
      pickTopology(spec, s, table, undefined, {
        ...(evalBudget === undefined ? {} : { evalBudget }),
      }),
    );

  it('answers once per offered sheet, in the order offered, and repeats itself exactly', () => {
    const some = SEARCHABLE.filter(({ path }) =>
      ['otas/current-mirror-ota', 'stages/source-follower'].includes(path),
    );
    const spec: PickerSpec = { VDD: 1.8, Av_target: 4 };
    const a = pickAll(spec, some);
    expect(a.map((c) => c.path)).toEqual(some.map((s) => s.path));
    expect(a.map((c) => c.group)).toEqual(['otas', 'stages']);
    expect(a).toEqual(pickAll(spec, some));
  });

  it('leaves the offered documents untouched', () => {
    const before = JSON.stringify(SEARCHABLE.map((s) => s.doc));
    pickAll({ VDD: 1.2, CL: 5e-12 }, SEARCHABLE.slice(0, 3));
    expect(JSON.stringify(SEARCHABLE.map((s) => s.doc))).toBe(before);
  });

  // Two promises the module makes about EVERY candidate, checked across the whole library
  // rather than sheet by sheet. Both were previously only observable through rendered DOM in
  // the browser suite, where a regression on the seventeenth sheet costs a two-minute run to
  // find. A deliberately small budget: this is about what every candidate says, not about how
  // deep the search gets, and starving it is what puts both outcomes in one run.
  it('never leaves a cause blank beside a verdict that is not closed', () => {
    const all = pickAll({ VDD: 1.8, CL: 2e-12, Av_target: 200 }, SEARCHABLE, 20);
    expect(all).toHaveLength(24);
    const silent = all.filter((c) => c.verdict !== 'closed' && !c.cause?.trim());
    expect(silent.map((c) => c.path)).toEqual([]);
    expect([...new Set(all.map((c) => c.verdict))].sort()).toEqual(['closed', 'did-not-close']);
    // The engine's verdict never contradicts how the search went: a search closes exactly when
    // the point it stopped on is compliant.
    for (const c of all) expect(c.sheetVerdict === 'compliant').toBe(c.verdict === 'closed');
  });

  // The partition against the REAL library rather than synthetic rows: the sheets held out of
  // the ranking are the ones that really did consume less of the spec than the threshold asks,
  // and every candidate lands in exactly one of the two sections.
  it('holds back exactly the candidates that consumed too little of the spec', () => {
    const all = pickAll({ VDD: 1.8, CL: 2e-12, Av_target: 200 }, SEARCHABLE, 20);
    const view = rankCandidates(all, 'margin');
    expect(view.threshold).toBe(2);
    expect(view.other.length).toBeGreaterThan(0);
    expect(view.other.filter((c) => c.specCoverage.consumed >= view.threshold)).toEqual([]);
    expect(view.ranked.length + view.other.length).toBe(all.length);
  });
});

describe('reading the results', () => {
  /** A candidate carrying only the fields the ordering rules read. Synthetic on purpose: these
   *  are data-in/data-out rules, and pinning them to real sheets would make them move whenever
   *  a sheet does. */
  const candidate = (title: string, o: Partial<PickerCandidate> = {}): PickerCandidate => ({
    path: `synthetic/${title}`,
    title,
    group: 'synthetic',
    verdict: 'closed',
    knobs: {},
    atRangeFloor: [],
    currentAtRangeFloor: false,
    specApplied: [],
    specIgnored: [],
    specCoverage: { consumed: 2, supplied: 2 },
    evals: 1,
    elapsedMs: 0,
    budget: { evalBudget: 200, msBudget: 1500 },
    budgetExhausted: false,
    ...o,
  });
  const titles = (cs: readonly PickerCandidate[]): string[] => cs.map((c) => c.title);
  const permutations = <T>(xs: readonly T[]): T[][] =>
    xs.length <= 1
      ? [[...xs]]
      : xs.flatMap((x, i) =>
          permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]),
        );

  it('puts every closed candidate above the rest, whatever the key', () => {
    const closedButTight = candidate('closed', { worstMargin: { id: 'r', marginPct: 0.01 } });
    const failedButRoomy = candidate('failed', {
      verdict: 'did-not-close',
      worstMargin: { id: 'r', marginPct: 0.9 },
    });
    for (const key of ['margin', 'current'] as const) {
      expect(titles(rankCandidates([failedButRoomy, closedButTight], key).ranked)).toEqual([
        'closed',
        'failed',
      ]);
    }
  });

  it('puts a design that misses an advisory target below those that miss nothing', () => {
    const miss = { name: 'GBW_target' as const, id: 'gbw-spec' };
    const at = (marginPct: number, I_q: number): Partial<PickerCandidate> => ({
      worstMargin: { id: 'r', marginPct },
      I_q,
    });
    const all = [
      candidate('failed', { ...at(-0.1, 1e-6), verdict: 'did-not-close' }),
      candidate('misses', {
        ...at(0.9, 2e-6),
        missed: [{ ...miss, value: 1e6, target: 1e8, marginPct: -0.99 }],
      }),
      candidate('not known', { ...at(0.8, 3e-6), notCalculated: [miss] }),
      candidate('meets all', at(0.01, 1e-4)),
      // The sheet's own target, which the designer did not ask for, moves nothing.
      candidate('misses its own', {
        ...at(0.005, 2e-4),
        missed: [{ id: 'linrange-spec', value: 0.1, target: 0.25, marginPct: -0.6 }],
        notCalculated: [{ id: 'swing' }],
      }),
    ];
    for (const key of ['margin', 'current'] as const)
      for (const order of permutations(all))
        expect(titles(rankCandidates(order, key).ranked), key).toEqual([
          'meets all',
          'misses its own',
          'misses',
          'not known',
          'failed',
        ]);
  });

  // The margin order reads the verdicts in their order: compliant, non-compliant, no operating point,
  // undetermined. Only the first two are ordered by margin; one with no operating point or an undetermined
  // row has no margin that speaks for it and never mixes into one, so its group reads by title.
  it('groups by the engine verdict under the margin key, and orders by margin only where one speaks', () => {
    const m = (marginPct: number) => ({ worstMargin: { id: 'r', marginPct } });
    const cs = [
      candidate('und b', { verdict: 'did-not-close', sheetVerdict: 'undetermined', ...m(0.9) }),
      candidate('inf z', {
        verdict: 'did-not-close',
        sheetVerdict: 'no-operating-point',
        ...m(0.8),
      }),
      candidate('nc tight', {
        verdict: 'did-not-close',
        sheetVerdict: 'non-compliant',
        ...m(-0.5),
      }),
      candidate('ok tight', { sheetVerdict: 'compliant', ...m(0.01) }),
      candidate('not searched', { verdict: 'could-not-be-searched' }),
      candidate('inf a', {
        verdict: 'did-not-close',
        sheetVerdict: 'no-operating-point',
        ...m(-0.9),
      }),
      candidate('nc near', {
        verdict: 'did-not-close',
        sheetVerdict: 'non-compliant',
        bindingCheck: { id: 'r', marginPct: -0.02 },
        ...m(-0.02),
      }),
      candidate('ok roomy', { sheetVerdict: 'compliant', ...m(0.4) }),
      candidate('und a', { verdict: 'did-not-close', sheetVerdict: 'undetermined', ...m(0.1) }),
    ];
    for (const order of [cs, [...cs].reverse()])
      expect(titles(rankCandidates(order, 'margin').ranked)).toEqual([
        'ok roomy',
        'ok tight',
        'nc near',
        'nc tight',
        'inf a',
        'inf z',
        'not searched',
        'und a',
        'und b',
      ]);
  });

  it('sorts by the key, and a candidate with no value for it sorts last', () => {
    const cs = [
      candidate('none'),
      candidate('thirsty', { I_q: 1e-3 }),
      candidate('frugal', { I_q: 1e-6 }),
    ];
    expect(titles(rankCandidates(cs, 'current').ranked)).toEqual(['frugal', 'thirsty', 'none']);
  });

  // The interaction between the two rules, which is where the hazard actually lives: each is
  // safe alone. A candidate gated by something no check measures keeps a COMFORTABLE margin —
  // its interior checks all pass — so a comparator reading the number directly floats exactly
  // the rows whose margin cell prints "—" above the genuine near misses. Row position is a
  // presentation of the key, so a margin no surface may print may not order the table either.
  it('never lets a margin it refuses to print outrank one it does', () => {
    const cs = [
      candidate('near miss', {
        verdict: 'did-not-close',
        worstMargin: { id: 'gain-spec', marginPct: -0.02 },
        bindingCheck: { id: 'gain-spec', marginPct: -0.02 },
      }),
      candidate('nothing settled', {
        verdict: 'could-not-be-searched',
        worstMargin: { id: 'interior', marginPct: 0.056 },
      }),
    ];
    expect(titles(rankCandidates(cs, 'margin').ranked)).toEqual(['near miss', 'nothing settled']);
    // And two of them, both silent on the key, fall through to the title rather than to the
    // hidden numbers.
    const both = [
      candidate('zulu', {
        verdict: 'could-not-be-searched',
        worstMargin: { id: 'i', marginPct: 0.9 },
      }),
      candidate('alpha', {
        verdict: 'could-not-be-searched',
        worstMargin: { id: 'i', marginPct: 0.1 },
      }),
    ];
    expect(titles(rankCandidates(both, 'margin').ranked)).toEqual(['alpha', 'zulu']);
  });

  it('answers the same whatever order the candidates land in', () => {
    // The comparator has to stay TRANSITIVE, which is what makes this test the shape it is: a
    // sort over an intransitive comparator gives an order that depends on the input permutation,
    // so a streaming table would reshuffle for no reason. The two hazards are both here — one
    // side missing the key (the difference is ±Infinity, a real answer) and BOTH sides missing
    // it (NaN, which is not an answer and must fall through to the title).
    const cs = [
      candidate('alpha', { I_q: 2e-5 }),
      candidate('bravo'),
      candidate('charlie', { I_q: 2e-5 }),
      candidate('delta', { I_q: 1e-5 }),
      candidate('echo', { verdict: 'could-not-be-searched' }),
    ];
    const orders = permutations(cs).map((p) => titles(rankCandidates(p, 'current').ranked));
    expect([...new Set(orders.map((o) => o.join(',')))]).toEqual([
      'delta,alpha,charlie,bravo,echo',
    ]);
  });

  it('partitions the candidates that answer a smaller question, and does not rank them', () => {
    const cs = [
      candidate('full', { specCoverage: { consumed: 3, supplied: 3 } }),
      candidate('zeta', { specCoverage: { consumed: 1, supplied: 3 }, I_q: 1e-9 }),
      candidate('alpha', { specCoverage: { consumed: 0, supplied: 3 } }),
    ];
    const r = rankCandidates(cs, 'current');
    expect(r.supplied).toBe(3);
    expect(r.threshold).toBe(2);
    expect(titles(r.ranked)).toEqual(['full']);
    // Alphabetical, NOT by the key: the frugal one is not "the best of the rest".
    expect(titles(r.other)).toEqual(['alpha', 'zeta']);
  });

  it('degrades the threshold with the spec, so nothing is partitioned out of nothing', () => {
    const one = rankCandidates(
      [candidate('a', { specCoverage: { consumed: 1, supplied: 1 } })],
      'margin',
    );
    expect(one.threshold).toBe(1);
    expect(one.other).toEqual([]);
    const none = rankCandidates(
      [candidate('a', { specCoverage: { consumed: 0, supplied: 0 } })],
      'margin',
    );
    expect(none.threshold).toBe(0);
    expect(none.other).toEqual([]);
  });

  it('says when the worst margin does not speak for the candidate', () => {
    expect(marginSpeaksFor(candidate('closed'))).toBe(true);
    expect(
      marginSpeaksFor(
        candidate('failed', {
          verdict: 'did-not-close',
          bindingCheck: { id: 'r', marginPct: -0.2 },
        }),
      ),
    ).toBe(true);
    // The hazard: checks that all pass, on a sheet whose solve never settled.
    expect(
      marginSpeaksFor(
        candidate('unsearchable', {
          verdict: 'could-not-be-searched',
          worstMargin: { id: 'r', marginPct: 0.4 },
        }),
      ),
    ).toBe(false);
  });
});

describe('a sheet that does not validate as it will be searched', () => {
  const five = 'otas/five-transistor-ota.json';
  /** The five-transistor OTA with a mistake in its file, and what the reader says of the file. */
  const mistaken = (change: (f: sheetFile.FileSheet) => sheetFile.FileSheet) => {
    const { lines, findings } = sheetFile.readSheet(change(wholeFile(five.replace('.json', ''))));
    return { findings, doc: lines! };
  };
  const { doc: doc0 } = mistaken((f) => f);
  // A tolerance below zero on the gain requirement: the reader raises an error on that entry and on
  // nothing else. The picker refuses the sheet before any search, at every spec: the answer is that
  // one entry cannot be read, never a search that could not close.
  const { doc, findings } = mistaken((f) => ({
    ...f,
    checks: f.checks!.map((c) => (c.id === 'gain-spec' ? { ...c, tolPct: -1 } : c)),
  }));
  const bad = (spec: PickerSpec) =>
    pickTopology(spec, { path: 'synthetic/bad-tolerance', doc }, table, undefined);
  const plain = (spec: PickerSpec) =>
    pickTopology(spec, { path: 'otas/five-transistor-ota', doc: doc0 }, table, undefined);
  const relaxed: PickerSpec = {
    VDD: 1.8,
    CL: 2e-12,
    Av_target: 10,
    GBW_target: 5e6,
    SR_target: 2e6,
    vn_target: 1e-7,
    vos_target: 0.04,
  };

  it('is refused before any search, with the finding as its cause, at every spec', () => {
    // Without the error, the same sheet closes at both specs.
    expect(plain(relaxed).verdict).toBe('closed');
    expect(plain({}).verdict).toBe('closed');
    const [finding, ...others] = findings;
    expect(finding.location).toBe('gain-spec');
    expect(others).toEqual([]);
    for (const spec of [relaxed, {}]) {
      const c = bad(spec);
      expect(c.verdict).toBe('could-not-be-searched');
      expect(c.cause).toBe(finding.message);
      // One screening evaluation and no search.
      expect(c.evals).toBe(1);
      expect(c.knobs).toEqual({});
      expect(c.bindingCheck).toBeUndefined();
      expect(marginSpeaksFor(c)).toBe(false);
    }
  });

  // The OTA with no value for its load capacitance. The picker reads the sheet as it will be
  // searched, with the spec applied.
  const { doc: openLoad } = mistaken((f) => ({
    ...f,
    params: f.params!.map((p) => (p.name === 'CL' ? { name: 'CL', owner: 'spec', unit: 'F' } : p)),
  }));
  const withOpenLoad = (spec: PickerSpec) =>
    pickTopology(spec, { path: 'synthetic/open-load', doc: openLoad }, table, undefined);

  it('searches a sheet whose only missing value the spec gives, as if the sheet had it', () => {
    // The relaxed spec gives CL, so the sheet that is searched is complete: it closes as the
    // shipped sheet does, with the same knobs and the same evaluations.
    expect(relaxed.CL).toBeDefined();
    const c = withOpenLoad(relaxed);
    const ref = plain(relaxed);
    expect(c.verdict).toBe('closed');
    expect(c.cause).toBeUndefined();
    expect([c.knobs, c.evals, c.worstMargin]).toEqual([ref.knobs, ref.evals, ref.worstMargin]);
  });

  it('refuses a sheet with a missing value that the spec does not give, with no search', () => {
    const c = withOpenLoad({});
    expect(c.verdict).toBe('could-not-be-searched');
    expect(c.cause).toContain('CL is left to set. Give it a value.');
    expect(c.evals).toBe(1);
    expect(c.knobs).toEqual({});
    expect(c.bindingCheck).toBeUndefined();
    expect(marginSpeaksFor(c)).toBe(false);
  });
});
