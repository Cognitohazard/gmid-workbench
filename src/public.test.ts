// Each public function that takes a design sheet takes it as a script holds it: the document that a
// sheet file parses to. The table below calls each of them once with a sheet of the library. The
// compiler checks the arguments, and the first test finds a function that the table does not list.

import { describe, expect, it } from 'vitest';
import * as core from './index';
import type { ConditionKey, SheetDoc } from './index';
import { REFS, sheet, table } from './sheet/library.fixtures';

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

const CALLS: Record<string, () => unknown> = {
  analyzeStructure: () => core.analyzeStructure(file, { refs: REFS, givensAt: (_path, g) => g }),
  applyWiringProposal: () => core.applyWiringProposal(doc, core.proposeWiring(doc)),
  axisOrder: () => core.axisOrder(doc),
  bindDeclaredPolarity: () => core.bindDeclaredPolarity(doc, 'n', core.channelLookup(none, table)),
  checkDisplayUnit: () => core.checkDisplayUnit(doc, doc.checks[0]),
  checkLabelOf: () => core.checkLabelOf(doc, gain),
  checkSideText: () => core.checkSideText(doc, gain, 20),
  checkUnit: () => core.checkUnit(doc, doc.checks[0]),
  checkUnitOf: () => core.checkUnitOf(doc, gain),
  choiceKnobs: () => core.choiceKnobs(doc),
  cloneDoc: () => core.cloneDoc(doc),
  compareNetlist: () => core.compareNetlist(doc, net, circuit),
  composedWiringProblems: () => core.composedWiringProblems(doc),
  configEligibility: () => core.configEligibility(doc, '', 'VDD'),
  cornersOf: () => core.cornersOf(device, doc, core.ALL_CORNERS),
  dcInputs: () => core.dcInputs(doc),
  declarationWhy: () => core.declarationWhy(doc, ['VDD']),
  devicePropertySensitivities: () =>
    core.devicePropertySensitivities(file, table, undefined, { refs: REFS }),
  docExpressions: () => core.docExpressions(doc),
  equationsAt: () => core.equationsAt(doc, []),
  evaluateSheet: () => core.evaluateSheet(doc, table),
  exprProvenance: () => core.exprProvenance(doc, '', 'VDD'),
  exprRoots: () => core.exprRoots(doc, '', 'VDD', 'provenance'),
  expressionSites: () => core.expressionSites(doc),
  findLengths: () => core.findLengths(file, device, [key], none, REFS, key),
  findOrderOf: () => core.findOrderOf(doc),
  findableLengths: () => core.findableLengths(doc),
  flattenSheetDoc: () => core.flattenSheetDoc(file, REFS),
  formatOf: () => core.formatOf(doc),
  foundFor: () => core.foundFor(file, device, [key], none, REFS, key),
  foundIsCurrent: () => core.foundIsCurrent(doc, ''),
  inputRanges: () => core.inputRanges(file, device, key, none, REFS),
  inputVoltage: () => core.inputVoltage(file, REFS),
  levelEligibility: () => core.levelEligibility(doc, '', 'VDD'),
  markTargets: () => core.markTargets(doc, ['GBW_target'], { GBW_target: false }),
  namedBindings: () => core.namedBindings(file, REFS),
  namedResults: () => core.namedResults(doc, res),
  paramLabelOf: () => core.paramLabelOf(doc, 'VDD'),
  pointProbe: () => core.pointProbe(file, device, [key], none, REFS, key),
  preflightCondition: () => core.preflightCondition(file, device, key, none, REFS),
  proposeWiring: () => core.proposeWiring(doc),
  rangeEndNames: () => core.rangeEndNames(doc, res.rangeEnds ?? []),
  rangePoints: () => core.rangePoints(doc),
  requirementOf: () => core.requirementOf(doc, 'GBW_target'),
  resolveSheetRefs: () => core.resolveSheetRefs(file, REFS),
  resolvedSheet: () => core.resolvedSheet(file, REFS),
  runCondition: () => core.runCondition(file, device, key, none, REFS),
  runConditions: () => core.runConditions(file, device, [key], none, REFS, key),
  runSheet: () => core.runSheet(file, table, undefined, REFS),
  searchLengths: () => core.searchLengths(file, device, [key], none, REFS, key),
  searchOrder: () => core.searchOrder(doc),
  selectedRange: () => core.selectedRange(doc, core.ALL_CORNERS),
  selectionRun: () => core.selectionRun(device, doc, core.ALL_CORNERS),
  sheetSensitivities: () => core.sheetSensitivities(file, table, undefined, { refs: REFS }),
  sizedNetlist: () => core.sizedNetlist(doc, res),
  solvedReads: () => core.solvedReads(doc),
  solvedValuesIn: () => core.solvedValuesIn(doc, res),
  sweepAtCondition: () =>
    core.sweepAtCondition(file, 'gm_id_in', device, key, none, REFS, { points: 3 }),
  sweepOf: () => {
    const sample = (d: SheetDoc) => {
      const at = core.evaluateSheet(d, table);
      return { res: at, verdict: at.verdict?.verdict ?? null, complete: core.isComplete(at) };
    };
    return core.sweepOf(file, 'gm_id_in', 3, REFS, sample, undefined, 'not-checked');
  },
  sweepSheet: () => core.sweepSheet(file, 'gm_id_in', table, 3, undefined, REFS),
  sweepSheet2: () => core.sweepSheet2(file, 'gm_id_in', 'L_in', table, 2, undefined, REFS),
  tableErrorDevice: () =>
    core.tableErrorDevice(file, device, key, none, REFS, key, errors, { value: 'Av' }),
  tableErrors: () => core.tableErrors(file, device, key, none, REFS, key),
  typedAxisReads: () => core.typedAxisReads(doc),
  unitOfSides: () => core.unitOfSides(doc, 'VDD'),
  unwiredDevices: () => core.unwiredDevices(doc),
  validateSheet: () => core.validateSheet(doc),
  wiringRefusal: () => core.wiringRefusal(doc),
  withFindPlace: () => core.withFindPlace(doc, 'L_in', 0),
  withFindResult: () => core.withFindResult(doc, { lengths: [], for: '' }),
  withFound: () => core.withFound(doc),
  withOverrides: () => core.withOverrides(file, { L_in: 1e-6 }, REFS),
  withParams: () => core.withParams(doc, { L_in: 1e-6 }),
  withPreferred: () => core.withPreferred(doc, 'L_in', 'min'),
  withoutRange: () => core.withoutRange(doc),
  // These take the sheet after another argument.
  differenceTexts: () => core.differenceTexts(compared, doc),
  inWordsOfCause: () => core.inWordsOfCause(res.warnings[0], doc),
  runCaveats: () => core.runCaveats(res, doc),
  sameStructure: () => core.sameStructure(core.cloneDoc(doc), doc),
  structureOrigin: () => core.structureOrigin(doc),
  withVerdict: () => core.withVerdict(res.items, doc),
};

describe('the public functions that take a sheet', () => {
  it('are all in the table of this test', () => {
    // A function that takes a sheet first names that argument `doc`.
    const takesDoc = Object.entries(core)
      .filter(([, f]) => typeof f === 'function' && /^[^(]*\(\s*(doc|authored)\b/.test(String(f)))
      .map(([name]) => name);
    expect(takesDoc.length).toBeGreaterThan(50);
    expect(takesDoc.filter((name) => !(name in CALLS))).toEqual([]);
  });

  it.each(Object.keys(CALLS))('%s takes a sheet of the library', (name) => {
    expect(CALLS[name]).not.toThrow();
  });
});
