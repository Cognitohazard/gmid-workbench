// The checks of what only a sheet file of format version 2 or earlier can write wrongly: a key of
// another format, a mark that is no word of its list, and two statements of one connection. The reader
// of a later format takes one key at a time and refuses these there, so no other check asks for them.
//
// Pure; zero DOM.

import type { NetlistAbout, PlacementFault, QAWarning } from '../types';
import {
  formatOf,
  isDiodePlacement,
  membersOf,
  ownLine,
  placementsOf,
  transistorOf,
  type LinedSheet,
  type TransistorLine,
} from './lines';
import { formatProblems } from './nodes';
import { NODE_KEYS, REGIONS, deviceName } from './types';

/** What is wrong with the form of one sheet, its blocks left out. */
export const oldFormProblems = (sheet: LinedSheet): QAWarning[] => [
  ...markProblems(sheet),
  ...polarityProblems(sheet),
  ...formatProblems(sheet),
  ...(formatOf(sheet) === 2 ? placementFormProblems(sheet) : []),
];

/** The marks of the sheet's own transistor: whether it is a diode, and the region it must stay in. */
function markProblems(sheet: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const line = ownLine(sheet);
  if (!line) return out;
  // A flag that is not a boolean is not a connection either way; the sizing reads only `true`.
  if (line.diode !== undefined && typeof line.diode !== 'boolean')
    out.push({
      rule: 'sheet-givens',
      severity: 'error',
      message: 'given diode must be true or false',
      location: 'givens',
      about: { kind: 'entry', field: 'diode', value: line.diode, problem: 'flag' },
    });
  // A region sets the check the engine adds, and `none` leaves it out; any other word would be a
  // requirement that nothing tests.
  if (line.region !== undefined && !REGIONS.has(line.region))
    out.push({
      rule: 'sheet-givens',
      severity: 'error',
      message: 'given region must be "saturation", "triode" or "none"',
      location: 'givens',
      about: { kind: 'entry', field: 'region', value: line.region, problem: 'region' },
    });
  return out;
}

/**
 * A sheet that sizes a device and declares no channel type (or one that is neither n nor p) has
 * that device read as n-channel: the check of the wiring runs its current in at the drain and reads its
 * voltages with the n signs, and a child naming no device is compared with its parent's table as
 * n. Said, never silent: an information finding where the key is absent, a warning where it is
 * present and unreadable. A sheet with no device of its own reads its polarity nowhere.
 */
function polarityProblems(sheet: LinedSheet): QAWarning[] {
  const p: unknown = sheet.polarity;
  if (!ownLine(sheet) || p === 'n' || p === 'p') return [];
  return [
    {
      rule: 'sheet-polarity',
      severity: p === undefined ? 'info' : 'warning',
      message:
        (p === undefined
          ? 'this sheet declares no polarity'
          : `this sheet's polarity reads ${JSON.stringify(p)}, which is neither "n" nor "p"`) +
        ', so its device is read as n-channel: the wiring check runs its current in at the drain ' +
        'and reads its voltages with the n signs. Declare "polarity" to state it',
      location: 'polarity',
    },
  ];
}

/** Each `nodes` entry of a sheet: its shape and its keys, and a diode flag that the nodes contradict. */
function placementFormProblems(sheet: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const check = (
    raw: unknown,
    who: string,
    location: string,
    line: TransistorLine | undefined,
    device: string,
  ): void => {
    const err = (message: string, about: NetlistAbout): void =>
      void out.push({
        rule: 'sheet-nodes',
        severity: 'error',
        message,
        location,
        about: { kind: 'netlist', ...about },
      });
    const placed = (fault: PlacementFault): NetlistAbout => ({
      problem: 'placement',
      devices: [device],
      placement: fault,
    });
    const list = placementsOf(raw);
    if (!list) {
      err(
        `${who}: nodes must be one placement {d, g, s, b} or a non-empty list of them` +
          (location === 'nodes' ? ', or "none"' : ''),
        placed({ fault: 'shape', ...(location === 'nodes' ? { none: true as const } : {}) }),
      );
      return;
    }
    list.forEach((p, i) => {
      const at = list.length > 1 ? `${who}, placement ${i}` : who;
      const index = list.length > 1 ? { index: i } : {};
      for (const k of Object.keys(p))
        if (!NODE_KEYS.has(k))
          err(
            `${at}: nodes has unknown key "${k}" — a placement names d, g, s and b`,
            placed({ fault: 'unknown-key', key: k, ...index }),
          );
      if (p.intent !== undefined && p.intent !== 'off')
        err(
          `${at}: intent may only be "off", got ${JSON.stringify(p.intent)}`,
          placed({ fault: 'intent', value: p.intent, ...index }),
        );
    });
    const diodes = list.filter(isDiodePlacement).length;
    if (diodes === list.length && line?.diode === false)
      err(
        `${who}: the nodes put the gate on the drain node, which is a diode connection, but the ` +
          `givens say diode: false — drop the flag, or move the gate`,
        { problem: 'diode-flag', devices: [device], diodeFlag: false },
      );
    if (diodes === 0 && line?.diode === true)
      err(
        `${who}: the givens say diode: true, but the nodes put the gate on node ${String(list[0]?.g)} ` +
          `and the drain on node ${String(list[0]?.d)} — a diode connection is the gate on the drain ` +
          `node. Drop the flag, or connect it as one`,
        { problem: 'diode-flag', devices: [device], diodeFlag: true },
      );
  };
  if (sheet.nodes !== undefined && sheet.nodes !== 'none')
    check(sheet.nodes, deviceName('givens'), 'nodes', ownLine(sheet), 'givens');
  for (const m of membersOf(sheet))
    if (m.nodes !== undefined) check(m.nodes, `block "${m.name}"`, m.name, transistorOf(m), m.name);
  return out;
}
