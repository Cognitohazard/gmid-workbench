// Each public function that takes a design sheet takes it as a script holds it: the document that a
// sheet file parses to. The table below calls each of them once with a sheet of the library. The
// compiler checks the arguments, and the first test finds a function that the table does not list. A
// function that calculates from a sheet also takes the transistor lines of it, and answers the same.

import { describe, expect, it } from 'vitest';
import * as core from './index';
import type { ConditionKey, LinedSheet, SheetDoc } from './index';
import { REFS, sheet, table } from './sheet/library.fixtures';
import { linesOf } from './sheet/lines';

const file: SheetDoc = sheet('otas/five-transistor-ota.json');
/** The same sheet with each referenced block in it, for a function that takes no library. */
const doc = core.resolvedSheet(file, REFS).doc;

const [device] = core.groupDevices([table]);
const key: ConditionKey = core.conditionKeyOf(table.id);
const none = (): undefined => undefined;
const res = core.runSheet(file, table, undefined, REFS);
const net = core.sizedNetlist(doc, res);
const spice = core.readSpice(core.spiceText(net));
const circuit = core.spiceCircuit(spice, spice.circuits[0].name, (m) => ({
  polarity: m === 'pmos' ? 'p' : 'n',
}))!;
const compared = core.compareNetlist(doc, net, circuit);
const [errors] = core.tableErrors(file, device, key, none, REFS, key);
const gain = 'gain-spec';

/** The functions that calculate from a sheet. Each takes the document, or the transistor lines that the
 *  calculation reads. */
const questionsOf = (asked: SheetDoc | LinedSheet): Record<string, () => unknown> => ({
  analyzeStructure: () => core.analyzeStructure(asked, { refs: REFS, givensAt: (_path, g) => g }),
  bindDeclaredPolarity: () =>
    core.bindDeclaredPolarity(asked, 'n', core.channelLookup(none, table)),
  compareNetlist: () => core.compareNetlist(asked, net, circuit),
  boundForRun: () => core.boundForRun(asked, device, () => undefined),
  devicePropertySensitivities: () =>
    core.devicePropertySensitivities(asked, table, undefined, { refs: REFS }),
  equationsAt: () => core.equationsAt(asked, []),
  evaluateSheet: () => core.evaluateSheet(asked, table),
  findLengths: () => core.findLengths(asked, device, [key], none, REFS, key),
  findableLengths: () => core.findableLengths(asked),
  foundFor: () => core.foundFor(asked, device, [key], none, REFS, key),
  inputRanges: () => core.inputRanges(asked, device, key, none, REFS),
  inputVoltage: () => core.inputVoltage(asked, REFS),
  lengthsBetween: () =>
    core.lengthsBetween(asked, device, [key], none, { refs: REFS, result: res }),
  namedBindings: () => core.namedBindings(asked, REFS),
  namedResults: () => core.namedResults(asked, res),
  pointProbe: () => core.pointProbe(asked, device, [key], none, REFS, key).doc,
  preflightCondition: () => core.preflightCondition(asked, device, key, none, REFS),
  resultAt: () => core.resultAt(asked, device, { key, rangeEnd: 'CM_dc=lo' }, none, REFS),
  runCondition: () => core.runCondition(asked, device, key, none, REFS),
  runConditions: () => core.runConditions(asked, device, [key], none, REFS, key),
  runSheet: () => core.runSheet(asked, table, undefined, REFS),
  searchLengths: () => core.searchLengths(asked, device, [key], none, REFS, key).result,
  searchOrder: () => core.searchOrder(asked),
  sheetSensitivities: () => core.sheetSensitivities(asked, table, undefined, { refs: REFS }),
  sizedDevices: () => core.sizedDevices(asked, res),
  sizedNetlist: () => core.sizedNetlist(asked, res),
  sweepAtCondition: () =>
    core.sweepAtCondition(asked, 'gm_id_in', device, key, none, REFS, { points: 3 }),
  sweepOf: () => {
    const sample = (d: LinedSheet) => {
      const at = core.evaluateSheet(d, table);
      return { res: at, verdict: at.verdict?.verdict ?? null, complete: core.isComplete(at) };
    };
    return core.sweepOf(asked, 'gm_id_in', 3, REFS, sample, undefined, 'not-checked');
  },
  sweepSheet: () => core.sweepSheet(asked, 'gm_id_in', table, 3, undefined, REFS),
  tableErrorDevice: () =>
    core.tableErrorDevice(asked, device, key, none, REFS, key, errors, { value: 'Av' }),
  tableErrors: () => core.tableErrors(asked, device, key, none, REFS, key),
  tablesRead: () => core.tablesRead(asked, device, [key], none, { refs: REFS }),
  typedAxisReads: () => core.typedAxisReads(asked),
  choiceMap: () => core.choiceMap(['gm_id_in', 'L_in'], asked, table, undefined, none, REFS),
  differenceTexts: () => core.differenceTexts(compared, asked),
});

const CALLS: Record<string, () => unknown> = {
  ...questionsOf(file),
  axisOrder: () => core.axisOrder(doc),
  checkDisplayUnit: () => core.checkDisplayUnit(doc, doc.checks[0]),
  checkLabelOf: () => core.checkLabelOf(doc, gain),
  checkSideText: () => core.checkSideText(doc, gain, 20),
  checkUnit: () => core.checkUnit(doc, doc.checks[0]),
  checkUnitOf: () => core.checkUnitOf(doc, gain),
  choiceKnobs: () => core.choiceKnobs(doc),
  cloneDoc: () => core.cloneDoc(doc),
  composedWiringProblems: () => core.composedWiringProblems(doc),
  configEligibility: () => core.configEligibility(doc, '', 'VDD'),
  cornersOf: () => core.cornersOf(device, doc, core.ALL_CORNERS),
  declarationWhy: () => core.declarationWhy(doc, ['VDD']),
  docExpressions: () => core.docExpressions(doc),
  exprProvenance: () => core.exprProvenance(doc, '', 'VDD'),
  expressionSites: () => core.expressionSites(doc),
  findOrderOf: () => core.findOrderOf(doc),
  flattenSheetDoc: () => core.flattenSheetDoc(file, REFS),
  formatOf: () => core.formatOf(doc),
  foundIsCurrent: () => core.foundIsCurrent(doc, ''),
  gateArea: () => core.gateArea(doc, res),
  levelEligibility: () => core.levelEligibility(doc, '', 'VDD'),
  markTargets: () => core.markTargets(doc, ['GBW_target'], { GBW_target: false }),
  paramLabelOf: () => core.paramLabelOf(doc, 'VDD'),
  rangeEndNames: () => core.rangeEndNames(doc, res.rangeEnds ?? []),
  rangePoints: () => core.rangePoints(doc),
  requirementOf: () => core.requirementOf(doc, 'GBW_target'),
  resolveSheetRefs: () => core.resolveSheetRefs(file, REFS),
  resolvedSheet: () => core.resolvedSheet(file, REFS),
  selectedRange: () => core.selectedRange(doc, core.ALL_CORNERS),
  selectionRun: () => core.selectionRun(device, doc, core.ALL_CORNERS),
  solvedValuesIn: () => core.solvedValuesIn(res),
  typedOutside: () => core.typedOutside(doc, res),
  typedVoltages: () => core.typedVoltages(doc),
  unitOfSides: () => core.unitOfSides(doc, 'VDD'),
  unwiredDevices: () => core.unwiredDevices(doc),
  validateSheet: () => core.validateSheet(doc),
  wiringRefusal: () => core.wiringRefusal(doc),
  withEnds: () => core.withEnds(doc, 'gm_id_in', { min: 8, max: 16 }),
  withFindPlace: () => core.withFindPlace(doc, 'L_in', 0),
  withFindResult: () => core.withFindResult(doc, { lengths: [], for: '' }),
  withFound: () => core.withFound(doc),
  withOverrides: () => core.withOverrides(file, { L_in: 1e-6 }, REFS),
  withParams: () => core.withParams(doc, { L_in: 1e-6 }),
  withPreferred: () => core.withPreferred(doc, 'L_in', 'min'),
  withTableErrors: () => {
    const runs = core.runConditions(doc, device, [key], none, REFS, key, { trial: true });
    return core.withTableErrors(doc, runs, () => () => core.noErrors('no-answer'));
  },
  withoutRange: () => core.withoutRange(doc),
  // These take the sheet after another argument.
  inWordsOfCause: () => core.inWordsOfCause(res.warnings[0], doc),
  runCaveats: () => core.runCaveats(res),
  sameStructure: () => core.sameStructure(core.cloneDoc(doc), doc),
  structureOrigin: () => core.structureOrigin(doc),
  withVerdict: () => core.withVerdict(res.items, doc),
};

describe('the public functions that take a sheet', () => {
  it('are all in the table of this test', () => {
    // A function that takes a sheet first names that argument `doc`, `authored` or `from`.
    const takesDoc = Object.entries(core)
      .filter(
        ([, f]) => typeof f === 'function' && /^[^(]*\(\s*(doc|authored|from)\b/.test(String(f)),
      )
      .map(([name]) => name);
    expect(takesDoc.length).toBeGreaterThan(50);
    expect(takesDoc.filter((name) => !(name in CALLS))).toEqual([]);
  });

  it.each(Object.keys(CALLS))('%s takes a sheet of the library', (name) => {
    expect(CALLS[name]).not.toThrow();
  });

  // The map asks the same questions at each of its places, so it is left out for its time.
  it.each(Object.keys(questionsOf(doc)).filter((name) => name !== 'choiceMap'))(
    '%s gives the same answer from the transistor lines',
    (name) => {
      const answer = questionsOf(doc)[name]();
      expect(questionsOf(linesOf(doc))[name]()).toEqual(answer);
    },
  );
});
