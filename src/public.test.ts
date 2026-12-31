// Each public function that takes a design sheet takes it as a script holds it: the sheet that the reading
// of a sheet file gives. The table below calls each of them once with a sheet of the library. The compiler
// checks the arguments, and the first test finds a function that the table does not list.

import { describe, expect, it } from 'vitest';
import * as core from './index';
import type { ConditionKey, LinedSheet } from './index';
import { sheet, table } from './sheet/library.fixtures';

const doc: LinedSheet = sheet('otas/five-transistor-ota.json');

const [device] = core.groupDevices([table]);
const key: ConditionKey = core.conditionKeyOf(table.id);
const none = (): undefined => undefined;
const res = core.runSheet(doc, table);
const net = core.sizedNetlist(doc, res);
const spice = core.readSpice(core.spiceText(net));
const circuit = core.spiceCircuit(spice, spice.circuits[0].name, (m) => ({
  polarity: m === 'pmos' ? 'p' : 'n',
}))!;
const compared = core.compareNetlist(doc, net, circuit);
const [errors] = core.tableErrors(doc, device, key, none, key);
const gain = 'gain-spec';

const CALLS: Record<string, () => unknown> = {
  circuitGraph: () => core.circuitGraph(doc),
  bindDeclaredPolarity: () => core.bindDeclaredPolarity(doc, 'n', core.channelLookup(none, table)),
  compareNetlist: () => core.compareNetlist(doc, net, circuit),
  boundForRun: () => core.boundForRun(doc, device, () => undefined),
  devicePropertySensitivities: () => core.devicePropertySensitivities(doc, table, undefined),
  equationsAt: () => core.equationsAt(doc, []),
  evaluateSheet: () => core.evaluateSheet(doc, table),
  findLength: () => core.findLength(doc, device, [key], none, undefined, key),
  findableLengths: () => core.findableLengths(doc),
  fingersAsked: () => core.fingersAsked(doc, device, none),
  foundFor: () => core.foundFor(doc, device, [key], none, key),
  lengthsBetween: () => core.lengthsBetween(doc, device, [key], none, { result: res }),
  namedBindings: () => core.namedBindings(doc),
  namedResults: () => core.namedResults(doc),
  nearestInLimit: () => core.nearestInLimit(doc, device, key, none),
  nextLengths: () => core.nextLengths(doc, device, key, none),
  pointProbe: () => core.pointProbe(doc, device, [key], none, key).doc,
  preflightCondition: () => core.preflightCondition(doc, device, key, none),
  resultAt: () => core.resultAt(doc, device, { key, rangeEnd: 'CM_dc=lo' }, none),
  runCondition: () => core.runCondition(doc, device, key, none),
  runConditions: () => core.runConditions(doc, device, [key], none, key),
  runSheet: () => core.runSheet(doc, table),
  searchLength: () => core.searchLength(doc, device, [key], none, key).result,
  searchOrder: () => core.searchOrder(doc),
  sheetReason: () =>
    core.sheetReason(doc, table, undefined, {
      ...{ param: 'gm_id_in', side: 'more', of: { result: 'Av' } },
    }),
  sheetSensitivities: () => core.sheetSensitivities(doc, table, undefined),
  openLength: () => core.openLength(doc),
  sizedDevices: () => core.sizedDevices(res),
  sizedNetlist: () => core.sizedNetlist(doc, res),
  sweepAtCondition: () => core.sweepAtCondition(doc, 'gm_id_in', device, key, none, { points: 3 }),
  sweepOf: () => {
    const sample = (d: LinedSheet) => {
      const at = core.evaluateSheet(d, table);
      return { res: at, verdict: at.verdict?.verdict ?? null, complete: core.isComplete(at) };
    };
    return core.sweepOf(doc, 'gm_id_in', 3, sample, 'not-checked');
  },
  sweepSheet: () => core.sweepSheet(doc, 'gm_id_in', table, 3),
  tableErrorDevice: () =>
    core.tableErrorDevice(doc, device, key, none, key, errors, { value: 'Av' }),
  tableErrors: () => core.tableErrors(doc, device, key, none, key),
  tablesRead: () => core.tablesRead(doc, device, [key], none),
  typedAxisReads: () => core.typedAxisReads(doc),
  choiceMap: () => core.choiceMap(['gm_id_in', 'L_in'], doc, table, undefined, none),
  differenceTexts: () => core.differenceTexts(compared, doc),
  axisOrder: () => core.axisOrder(doc),
  checkDisplayUnit: () => core.checkDisplayUnit(doc, doc.checks[0]),
  checkLabelOf: () => core.checkLabelOf(doc, gain),
  checkSideText: () => core.checkSideText(doc, gain, 20),
  checkUnit: () => core.checkUnit(doc, doc.checks[0]),
  checkUnitOf: () => core.checkUnitOf(doc, gain),
  choiceKnobs: () => core.choiceKnobs(doc),
  choicesIn: () => core.choicesIn(doc),
  composedWiringProblems: () => core.composedWiringProblems(doc),
  cornersOf: () => core.cornersOf(device, doc, core.ALL_CORNERS),
  docExpressions: () => core.docExpressions(doc),
  expressionSites: () => core.expressionSites(doc),
  foundIsCurrent: () => core.foundIsCurrent(doc, ''),
  costOf: () => core.costOf(doc, res),
  gateArea: () => core.gateArea(doc, res),
  supplyCurrent: () => core.supplyCurrent(doc, res),
  markTargets: () => core.markTargets(doc, ['GBW_target'], { GBW_target: false }),
  paramLabelOf: () => core.paramLabelOf(doc, 'VDD'),
  rangeEndNames: () => core.rangeEndNames(doc, res.rangeEnds ?? []),
  rangePoints: () => core.rangePoints(doc),
  requirementOf: () => core.requirementOf(doc, 'GBW_target'),
  selectedRange: () => core.selectedRange(doc, core.ALL_CORNERS),
  selectionRun: () => core.selectionRun(device, doc, core.ALL_CORNERS),
  solvedValuesIn: () => core.solvedValuesIn(res),
  typedOutside: () => core.typedOutside(doc, res),
  unitOfSides: () => core.unitOfSides(doc, 'VDD'),
  unwiredDevices: () => core.unwiredDevices(doc),
  validateSheet: () => core.validateSheet(doc),
  wiringRefusal: () => core.wiringRefusal(doc),
  withEnds: () => core.withEnds(doc, 'gm_id_in', { min: 8, max: 16 }),
  withFindResult: () => core.withFindResult(doc, { for: '' }),
  withFound: () => core.withFound(doc),
  withParams: () => core.withParams(doc, { L_in: 1e-6 }),
  withTableErrors: () => {
    const runs = core.runConditions(doc, device, [key], none, key, { trial: true });
    return core.withTableErrors(doc, runs, () => () => core.noErrors('no-answer'));
  },
  withoutRange: () => core.withoutRange(doc),
  // These take the sheet after another argument.
  inWordsOfCause: () => core.inWordsOfCause(res.warnings[0], doc),
  runCaveats: () => core.runCaveats(res),
  sameStructure: () => core.sameStructure(structuredClone(doc), doc),
  structureOrigin: () => core.structureOrigin(doc),
  withVerdict: () => core.withVerdict(res.items),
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
});
