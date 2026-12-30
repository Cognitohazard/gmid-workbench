// Every library sheet's verdict and numbers, pinned on both test devices: the library fixture
// device and the full-range EKV device. Verdicts must match exactly, and every number to 6
// significant figures: values, each check's two sides, each block's provides and checks, and each
// range end's solved values, checks and blocks. A change to the engine that moves a number on
// purpose rewrites the file:
//
//   GMID_PIN_WRITE=1 npx vitest run src/sheet/library.pin.test.ts
//
// and the diff of library.pin.json shows what moved. Such a change also moves lengths that were found
// and stored with a sheet, so raise METHOD in src/find/inputs.ts with it.

import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { runSheet } from './index';
import { loadLibrary, table } from './library.fixtures';
import { addressOf, type CheckResult, type SheetResult, TreeReports } from './types';

const FILE = new URL('./fixtures/library.pin.json', import.meta.url);
const WRITE = !!process.env.GMID_PIN_WRITE;
/** Equal to 6 significant figures. */
const REL = 5e-6;

type Pinned = number | string;
interface Run {
  verdict: string | undefined;
  point: string | undefined;
  ends: Record<string, string | undefined>;
  numbers: Record<string, Pinned>;
}

const num = (x: number): Pinned => (Number.isFinite(x) ? Number(x.toPrecision(8)) : String(x));

/** Every number a run reports, by where it is: values, each check's two sides, each
 *  transistor's values and checks, each block's provides and checks, and the solved values, checks,
 *  transistors and blocks of each range end. */
function numbersOf(res: SheetResult): Record<string, Pinned> {
  const out: Record<string, Pinned> = {};
  const level = (
    at: string,
    checks: readonly CheckResult[],
    { transistors = [], blocks = [] }: TreeReports,
  ): void => {
    for (const c of checks) {
      out[`${at}${c.id}.status`] = c.status;
      out[`${at}${c.id}.lhs`] = num(c.lhsValue);
      out[`${at}${c.id}.rhs`] = num(c.rhsValue);
    }
    const given = (name: string, values: Readonly<Record<string, number>>): void => {
      for (const [k, v] of Object.entries(values)) out[`${at}${name}.${k}`] = num(v);
    };
    for (const t of transistors) {
      given(t.name, t.values);
      level(`${at}${t.name}.`, t.checks, {});
    }
    for (const b of blocks) {
      given(b.name, b.provides);
      level(`${at}${b.name}.`, b.checks, b);
    }
  };
  // A number that has an address in place of a name stands with the part that has it.
  for (const [k, v] of Object.entries(res.values))
    if (typeof v === 'number' && addressOf(k) === k) out[k] = num(v);
  level('', res.checks, res);
  for (const e of res.rangeEnds ?? []) {
    for (const [k, v] of Object.entries(e.solved)) out[`[${e.name}]${k}`] = num(v);
    level(`[${e.name}]`, e.checks, e);
  }
  return out;
}

function runs(): Record<string, Run> {
  const devices = { fixture: table, ekv: ekvTable() };
  const out: Record<string, Run> = {};
  for (const { file, doc } of loadLibrary())
    for (const [name, device] of Object.entries(devices)) {
      const res = runSheet(doc, device);
      out[`${file} | ${name}`] = {
        verdict: res.verdict?.verdict,
        point: res.designPoint?.verdict,
        ends: Object.fromEntries((res.rangeEnds ?? []).map((e) => [e.name, e.verdict?.verdict])),
        numbers: numbersOf(res),
      };
    }
  return out;
}

const same = (a: Pinned, b: Pinned): boolean =>
  typeof a === 'number' && typeof b === 'number'
    ? a === b || Math.abs(a - b) <= REL * Math.max(Math.abs(a), Math.abs(b))
    : a === b;

describe('library pin', () => {
  it('keeps every verdict, and every number to 6 significant figures, on both devices', () => {
    const now = runs();
    if (WRITE) {
      const lines = Object.entries(now).map(
        ([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`,
      );
      writeFileSync(FILE, `{\n${lines.join(',\n')}\n}\n`);
      return;
    }
    const pinned = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, Run>;
    expect(Object.keys(now).sort()).toEqual(Object.keys(pinned).sort());
    const moved: string[] = [];
    for (const [k, run] of Object.entries(now)) {
      const was = pinned[k];
      expect({ verdict: run.verdict, point: run.point, ends: run.ends }, k).toEqual({
        verdict: was.verdict,
        point: was.point,
        ends: was.ends,
      });
      expect(Object.keys(run.numbers).sort(), k).toEqual(Object.keys(was.numbers).sort());
      for (const [n, v] of Object.entries(run.numbers))
        if (!same(v, was.numbers[n])) moved.push(`${k}: ${n} ${String(was.numbers[n])} → ${v}`);
    }
    expect(moved).toEqual([]);
  }, 120_000);
});
