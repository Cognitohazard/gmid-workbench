// The voltages and the currents that a sheet requires of a circuit whose transistors have a typed width and length.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { openCircuit, withSearches } from './circuit';
import { lineText, noPointLine, textOf } from './describe';
import { boundTo, evaluateSheet, type EvaluateOptions } from './eval';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import { readSheet, type FileSheet } from './file';
import { statedCircuit } from './statedcircuit';
import { heldIn, type Item } from './states';

const n = ekvTable();
const p = signedMirrorDemo(n);
const byName = Object.assign((name: string) => ({ n, p })[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const linesOf = (file: Partial<FileSheet>) =>
  linesOfFile({ formatVersion: 3, title: 'A circuit', ...file });
const statedOf = (file: Partial<FileSheet>) => {
  const { doc } = boundTo(linesOf(file), n, byName);
  const asked = { doc, table: n, resolveDevice: byName };
  return statedCircuit(openCircuit({ ...asked, doc: withSearches(asked) }));
};
function run(file: Partial<FileSheet>, options: EvaluateOptions = {}) {
  const res = evaluateSheet(linesOf(file), n, byName, { rangePoint: 'none', ...options });
  const failed = (res.items ?? []).flatMap((i) => (i.status === 'failed' ? [i] : []));
  const said = (i: Extract<Item, { status: 'failed' }>): string =>
    textOf(i.cause, i).body.map(lineText).join(' ').replaceAll('\u00a0', ' ');
  const line = res.verdict && noPointLine(res.verdict);
  return {
    ...{ res, failed, values: res.values, verdict: res.verdict?.verdict, said: failed.map(said) },
    line: line && lineText(line).replaceAll('\u00a0', ' '),
  };
}
const sized = (name: string, type: 'n' | 'p', nodes: string, W: unknown, L = 5e-7) =>
  ({ ...wired(name, type, nodes), L, W }) as (FileSheet['transistors'] & object)[number];

/** A five-transistor OTA with typed sizes. The voltage at the gate of the tail transistor is to be found. */
const ota = (required: FileSheet['required'], over: Partial<FileSheet> = {}) =>
  ({
    imposed: { vdd: 1.8, inp: 1, inn: 1, vb: 'find' },
    transistors: [
      sized('M5', 'n', 'tail vb gnd gnd', 5e-6),
      sized('M1', 'n', 'mir inp tail gnd', 5e-6),
      sized('M2', 'n', 'out inn tail gnd', 5e-6),
      sized('M3', 'p', 'mir mir vdd vdd', 1e-5),
      sized('M4', 'p', 'out mir vdd vdd', 1e-5),
    ],
    required,
    ...over,
  }) as Partial<FileSheet>;

/** The two inputs of this amplifier, where the tool finds one of them. */
const PAIR = { vdd: 1.8, inp: 1, inn: 'find', vb: 'find' };

/** Two amplifiers in series, each with a resistor as its load. The input of the first one is to be found. */
const stages = (vdd: number, required: FileSheet['required']): Partial<FileSheet> => ({
  imposed: { vdd, in: 'find' },
  transistors: [sized('M1', 'n', 'x in gnd gnd', 5e-6), sized('M2', 'n', 'out x gnd gnd', 5e-6)],
  elements: [
    { name: 'R1', kind: 'R', between: ['vdd', 'x'], value: 1e4 },
    { name: 'R2', kind: 'R', between: ['vdd', 'out'], value: 1e3 },
  ],
  required,
});

describe('a required value that a circuit of known sizes can not give', () => {
  it('makes the design non-compliant, and is named with its number', () => {
    const most = run(ota({ 'M5.id': 1e-2 }));
    expect(most.verdict).toBe('non-compliant');
    expect(most.said).toContain('KCL has no solution with M5.id = 10 mA.');
    const { why } = textOf(most.failed[0].cause, most.failed[0]);
    expect(why?.rows.map(({ name, value }) => `${lineText(name)} ${value}`)).toEqual(
      ['tail', 'mir', 'out'].map((node) => `V(${node}) searched 0\u00a0V to 1.8\u00a0V`),
    );
    expect(most.line).toBe('no operating point with M5.id = 10 mA');
    // A current of a transistor beside the one that sets it.
    const pair = run(ota({ 'M1.id': 1e-2 }));
    expect(pair.verdict).toBe('non-compliant');
    expect(pair.said.join()).toContain('M1.id = 10 mA');
  });

  it('is a voltage in the same way', () => {
    const above = run(ota({ 'V(tail)': 1.9 }));
    expect(above.verdict).toBe('non-compliant');
    const low = run(stages(1.8, { 'V(out)': 0.1 }));
    expect(low.verdict).toBe('non-compliant');
    expect(low.said.join()).toContain('KCL has no solution with V(out) at 0.1 V.');
  });

  it('can be the voltage of another node', () => {
    // M1 carries no current without a V_DS, so M5 would take all of its current from M2, at a V(tail) of 1.8 V.
    const imposed = { vdd: 1.8, inp: 1, vb: 0.7, inn: 'find' };
    const { verdict, said, line } = run(ota({ 'V(mir)': 'V(tail)' }, { imposed }));
    expect(verdict).toBe('non-compliant');
    expect(line).toBe('no operating point with V(mir) = V(tail)');
    expect(said.join()).toContain('KCL has no solution with V(mir) = V(tail).');
  });

  // Without a named supply, the gate of M5 can lie above its table. KCL still limits its current, and so its gm.
  it.each([
    ['without a named supply', {}],
    ['with a named supply', { supplies: ['vdd'] }],
  ])('can be a gm, %s', (_, over) => {
    const { verdict, said, line } = run(ota({ 'M5.gm': 0.1 }, over));
    expect(verdict).toBe('non-compliant');
    expect(line).toBe('no operating point with M5.gm = 0.1 S');
    expect(said.join()).toContain('the lines of the sheet have no solution with M5.gm = 0.1 S.');
  });

  it('says so in place of a search that has no range', () => {
    // V(tail) is between ground and V(out), and V(out) is at ground.
    const { verdict, failed, said } = run(ota({ 'V(out)': 0, 'M5.id': 2e-5 }, { imposed: PAIR }));
    expect(verdict).toBe('non-compliant');
    expect(failed.map(({ kind, name }) => `${kind} ${name}`)).toContain('search V(tail)');
    expect(said.join()).toContain('KCL has no solution with V(out) at 0 V.');
    expect(said.join()).not.toContain('has no range to search');
  });

  it('does not depend on the size of a transistor without a direct current', () => {
    const { transistors, ...rest } = ota({ 'M5.id': 1e-2 });
    const size = sized('MC', 'n', 'gnd out gnd gnd', '1u*M5.id/20u');
    const capacitor = { ...size, region: 'none' as const };
    const { verdict, line } = run({ ...rest, transistors: [...transistors!, capacitor] });
    expect(verdict).toBe('non-compliant');
    expect(line).toBe('no operating point with M5.id = 10 mA');
  });

  it('is not said where the sheet has a statement too many', () => {
    const { verdict, failed } = run(ota({ 'M5.id': 1e-2, 'V(tail)': 0.2 }));
    expect(verdict).toBe('undetermined');
    expect(failed.map((i) => i.cause.kind)).toEqual(['not-determined']);
  });

  it('names the value that each part of the circuit misses', () => {
    // The second stage is beside the amplifier. It would need more current at V(o2) than its transistor carries.
    const { imposed, transistors, elements } = stages(1.8, {});
    const beside = ota({ 'M5.id': 1e-2, 'V(o2)': 0.01 }, {
      imposed: { vdd: 1.8, inp: 1, inn: 1, vb: 'find', in: imposed!.in },
      transistors: [
        ...ota({}).transistors!,
        ...transistors!.map((t, i) => ({
          ...{ ...t, name: ['M7', 'M8'][i] },
          ...(i ? { d: 'o2' } : {}),
        })),
      ],
      elements: elements!.map((e) => (e.name === 'R2' ? { ...e, between: ['vdd', 'o2'] } : e)),
    } as Partial<FileSheet>);
    const { verdict, failed } = run(beside);
    expect(verdict).toBe('non-compliant');
    const tail = failed.find((i) => i.name === 'V(tail)')!;
    expect(heldIn(tail.cause).map(({ name }) => name)).toEqual(['M5.id']);
  });

  it('is not named where a part of the circuit has no operating point without it either', () => {
    // The tail source would need less than 0 V, whatever V(out) is.
    const { transistors } = ota({});
    const { verdict, failed, res } = run({
      imposed: { vdd: 1.8, inp: 1, inn: 'find' },
      transistors: transistors!.filter((t) => t.name !== 'M5'),
      elements: [{ name: 'IT', kind: 'I', between: ['tail', 'gnd'], value: 5e-3 }],
      required: { 'V(out)': 0.9 },
    } as Partial<FileSheet>);
    expect(verdict).toBe('no-operating-point');
    expect(failed.flatMap((i) => heldIn(i.cause))).toEqual([]);
    expect(res.warnings.map(({ message }) => message).join(' ')).not.toContain('V(out)');
  });

  it('is named beside a part that has no operating point for another reason', () => {
    // The source would have less than 0 V across it, because the resistor needs 10 V.
    const { imposed, transistors } = ota({});
    const { verdict, failed } = run({
      imposed,
      transistors,
      elements: [
        { name: 'IR', kind: 'I', between: ['vdd', 'r'], value: 1e-3 },
        { name: 'R', kind: 'R', between: ['r', 'gnd'], value: 1e4 },
      ],
      required: { 'M5.id': 1e-2 },
    } as Partial<FileSheet>);
    expect(verdict).toBe('no-operating-point');
    const tail = failed.find((i) => i.name === 'V(tail)')!;
    expect(heldIn(tail.cause).map(({ name }) => name)).toEqual(['M5.id']);
  });

  it('has the value of the sheet that requires it, in a block too', () => {
    const { imposed: _, ...stage } = stages(1.8, { 'V(out)': 0.1 });
    const ports = { vdd: 'vdd', in: 'in' };
    const sheet = { formatVersion: 3, title: 'A stage', ports: Object.keys(ports), ...stage };
    const { verdict, failed, said } = run({
      sheets: [{ name: 'stage', sheet }],
      imposed: { vdd: 1.8, in: 'find' },
      blocks: [{ name: 'a', ref: 'stage', ports }],
    } as Partial<FileSheet>);
    expect(verdict).toBe('non-compliant');
    expect(failed.map((i) => [...i.path, i.name])).toContainEqual(['a', 'V(out)']);
    expect(said.join()).toContain('V(out) in block a at 0.1 V');
  });
});

describe('a required value that a circuit misses by less than the error of its tables', () => {
  const statuses = (items: readonly Item[] = []) =>
    items.flatMap((i) =>
      i.status === 'ok' ? [] : [`${i.status} ${[...i.path, i.name].join('.')}`],
    );
  // V(x) reaches the supply at a V(out) of 215.4 mV. With the error of the table, M2 can take V(out) down to 215 mV.
  const near = stages(1.8, { 'V(out)': 0.2152 });

  it('is borderline, and the transistor that has no current for it waits on it', () => {
    const { verdict, res, line } = run(near);
    expect(verdict).toBe('borderline');
    expect(line).toBe(
      'no operating point found with V(out) = 0.215 V, but the table error allows one',
    );
    expect(statuses(res.items).filter((x) => x.startsWith('failed'))).toEqual(['failed V(out)']);
    const waiting = res.items!.flatMap((i) => (i.status === 'withheld' ? i.on : []));
    expect(waiting.length).toBeGreaterThan(1);
    expect(new Set(waiting.map((o) => o.name))).toEqual(new Set(['V(out)']));
    expect(run(stages(1.8, { 'V(out)': 0.2156 })).failed.map((i) => i.name)).not.toContain(
      'V(out)',
    );
    expect(run(stages(1.8, { 'V(out)': 0.2145 })).verdict).toBe('non-compliant');
  });

  it('is a current in the same way', () => {
    expect(run(stages(1.8, { 'M2.id': 1.5848e-3 })).verdict).toBe('borderline');
    expect(run(stages(1.8, { 'M2.id': 1.5856e-3 })).verdict).toBe('non-compliant');
  });

  it('is told by the node that lies above the supply, where the sheet has its voltage', () => {
    // M2 is out of saturation there, and this test is not about that.
    const { transistors, ...rest } = stages(0.9, { 'V(out)': 0.37165 });
    const free = transistors!.map((t) => ({ ...t, region: 'none' as const }));
    const { verdict, failed, said } = run({ ...rest, transistors: free });
    expect(verdict).toBe('borderline');
    expect(failed.map((i) => i.name)).toEqual(['V(x)']);
    expect(said.join()).toContain(
      'V(x) 900.01 mV / 900 mV +0.014 mV ± 170 µV, the highest it can take',
    );
  });

  it('is borderline in a block too', () => {
    const { imposed: _, ...stage } = near;
    const ports = { vdd: 'vdd', in: 'in' };
    const sheet = { formatVersion: 3, title: 'A stage', ports: Object.keys(ports), ...stage };
    const { verdict, res } = run({
      sheets: [{ name: 'stage', sheet }],
      imposed: { vdd: 1.8, in: 'find' },
      blocks: [{ name: 'a', ref: 'stage', ports }],
    } as Partial<FileSheet>);
    expect(verdict).toBe('borderline');
    expect(statuses(res.items)).toContain('failed a.V(out)');
    expect(res.blocks!.find((b) => b.name === 'a')!.verdict?.verdict).toBe('borderline');
  });

  it('does not hide a miss that no table error explains', () => {
    // M3 is beside the two stages, and it would need more than its largest current.
    const beside = (id: number) => ({
      ...near,
      imposed: { ...near.imposed, vg: 'find' },
      transistors: [...near.transistors!, sized('M3', 'n', 'vdd vg gnd gnd', 5e-6)],
      required: { ...near.required, 'M3.id': id },
    });
    expect(run(beside(1e-5) as Partial<FileSheet>).verdict).toBe('borderline');
    expect(run(beside(1) as Partial<FileSheet>).verdict).not.toBe('borderline');
  });

  it('stays undetermined where the sheet requires something that the circuit does not show', () => {
    const { verdict } = run({ ...near, required: { ...near.required, 'M1.gm': 0.1 } });
    expect(verdict).not.toBe('borderline');
  });
});

describe('a width that is not typed', () => {
  const L = 5e-7;

  it('changes nothing where it follows from a table and from no required value', () => {
    // The diode MB sets its own gate voltage, with a width from its gm/ID.
    const { transistors } = ota({});
    const biased = ota(
      { 'M5.id': 1e-2 },
      {
        transistors: [...transistors!, { ...wired('MB', 'n', 'b b gnd gnd'), L, gm_id: 10 }],
        elements: [{ name: 'IB', kind: 'I', between: ['vdd', 'b'], value: 1e-5 }],
      },
    );
    const stated = statedOf(biased);
    expect([stated.isKnown, stated.isSizedByRequired(stated.required)]).toEqual([false, false]);
    expect(run(biased).verdict).toBe('non-compliant');
  });

  it('changes nothing where it follows from a required value that the circuit can give', () => {
    // M7 takes the current of R7 at the required V(o2). The amplifier beside it can't carry 10 mA.
    const { transistors } = ota({});
    const beside = ota(
      { 'M5.id': 1e-2, 'V(o2)': 0.9 },
      {
        imposed: { vdd: 1.8, inp: 1, inn: 1, vb: 'find', b2: 0.8 },
        transistors: [...transistors!, { ...wired('M7', 'n', 'o2 b2 gnd gnd'), L }],
        elements: [{ name: 'R7', kind: 'R', between: ['vdd', 'o2'], value: 1e4 }],
      },
    );
    const { verdict, said } = run(beside);
    expect(verdict).toBe('non-compliant');
    expect(said.join()).toContain('KCL has no solution with M5.id = 10 mA.');
  });

  it('leaves no circuit without the required value that it follows from', () => {
    // M2 takes the current of M1 at the required V(out), and that gives its width.
    const follower = (out: number): Partial<FileSheet> => ({
      imposed: { vdd: 0.9, in: 'find', vb: 0.7 },
      transistors: [
        { ...sized('M1', 'n', 'vdd in out gnd', 1e-5), id: 2e-5 },
        { ...wired('M2', 'n', 'out vb gnd gnd'), L },
      ],
      required: { 'V(out)': out },
    });
    const stated = statedOf(follower(0.3));
    expect(stated.isSizedByRequired(stated.required)).toBe(true);
    expect(run(follower(0.3)).verdict).toBe('compliant');
    expect(run(follower(1)).verdict).toBe('no-operating-point');
  });
});

describe('a circuit that can give what is required of it', () => {
  it('has the required value, and the voltages that follow', () => {
    const { verdict, values } = run(ota({ 'M5.id': 2e-5 }));
    expect(verdict).toBe('compliant');
    expect(values['M1__id'] + values['M2__id']).toBeCloseTo(2e-5, 10);
  });

  it('is never refused for a value that it has', () => {
    for (const vb of [0.4, 0.55, 0.7, 0.9, 1.2, 1.5]) {
      const given = ota(undefined, { imposed: { vdd: 1.8, inp: 1, inn: 1, vb } });
      const { values } = run(given);
      for (const name of ['M5__id', 'M1__id', 'V(tail)', 'V(out)', 'V(mir)']) {
        const x = values[name];
        expect(Number.isFinite(x), `${name} at ${vb}`).toBe(true);
        const stated = statedOf(ota({ [name.replace('__', '.')]: x }));
        expect(stated.canHaveOne(stated.required), `${name} = ${x}`).toBe(true);
      }
    }
  });

  it('is known with a width that follows from another one', () => {
    const { transistors } = ota({});
    const tied = transistors!.map((t) =>
      t.name === 'M4' ? sized('M4', 'p', 'out mir vdd vdd', 'M3.W * 3 / 3') : t,
    );
    const stated = statedOf(ota({ 'M5.id': 1e-2 }, { transistors: tied }));
    expect(stated.isKnown).toBe(true);
    expect(stated.canHaveOne(stated.required)).toBe(false);
    expect(run(ota({ 'M5.id': 1e-2 }, { transistors: tied })).verdict).toBe('non-compliant');
  });
});

describe('a circuit that has no operating point without its required values either', () => {
  it('has none, whatever the sheet requires', () => {
    // The source has less than 0 V across it, because the diode needs more than the supply.
    const file = (vdd: number): Partial<FileSheet> => ({
      imposed: { vdd, in: 'find' },
      transistors: [
        sized('M1', 'n', 'a a gnd gnd', 1e-6),
        sized('M2', 'n', 'out in gnd gnd', 5e-6),
      ],
      elements: [
        { name: 'I1', kind: 'I', between: ['vdd', 'a'], value: 2e-5 },
        { name: 'R2', kind: 'R', between: ['vdd', 'out'], value: 1e4 },
      ],
      required: { 'V(out)': 0.3 },
    });
    expect(run(file(1.8)).verdict).toBe('compliant');
    const low = run(file(0.5));
    expect(low.verdict).toBe('no-operating-point');
    const stated = statedOf(file(0.5));
    expect(stated.canHaveOne([])).toBe(false);
  });

  it('has none where a size follows from the required value', () => {
    // R2 follows from V(out), so there is no circuit without that voltage.
    const file = stages(1.62, { 'V(out)': 1.7 });
    const open = {
      ...file,
      params: [
        { name: 'R', owner: 'choice', value: 'find', unit: 'Ohm', range: { min: 100, max: 1e6 } },
      ],
      imposed: { vdd: 1.62, in: 0.6 },
      elements: file.elements!.map((e) => (e.name === 'R2' ? { ...e, value: 'R' } : e)),
    } as Partial<FileSheet>;
    expect(statedOf(open).isKnown).toBe(false);
    expect(run(open).verdict).toBe('no-operating-point');
  });
});

describe('the voltages that a proof goes through', () => {
  /** Two transistors in series, each with its gate on its drain, below node `top`. */
  const pair = (top: string) => [
    sized('M1', 'n', `${top} ${top} mid gnd`, 1e-6),
    sized('M2', 'n', 'mid mid gnd gnd', 1e-6),
  ];
  const part = (kind: 'I' | 'R' | 'V', from: string, to: string, value: number) => ({
    ...{ name: `${kind}1`, kind, value },
    between: [from, to] as [string, string],
  });
  const amplifier = ota({}).transistors!.filter((t) => t.name !== 'M5');
  const causes = (items: readonly Item[] = []) =>
    items.flatMap((i) => (i.status === 'failed' ? [i.cause.kind] : []));

  it.each([
    ['without a value', { imposed: { vdd: null, inp: 0.9 } }],
    ['that is only a port', { imposed: { inp: 0.9 }, ports: ['vdd', 'inp'] }],
  ])('have no known end above with a supply %s', (_, over) => {
    const circuit = {
      ...{ transistors: amplifier, elements: [part('I', 'tail', 'gnd', 2e-5)] },
      ...{ required: { 'V(out)': 0.9 }, feedback: { out: 'inn' } },
    };
    const known = run({ ...circuit, imposed: { vdd: 1.8, inp: 0.9 } });
    expect(known.verdict).toBe('compliant');
    const open = run({ ...circuit, ...over } as Partial<FileSheet>);
    expect(open.verdict).toBe('undetermined');
    expect(causes(open.failed)).not.toContain('no-point');
  });

  it('have none where a current of the test bench has no supply', () => {
    const { verdict, failed } = run({
      imposed: { low: 0.3 },
      transistors: [...pair('top'), sized('M3', 'n', 'top low gnd gnd', 1e-6)],
      elements: [{ ...part('I', 'gnd', 'top', 1e-6), testbench: true }],
    });
    expect(verdict).not.toBe('no-operating-point');
    expect(causes(failed)).not.toContain('no-point');
  });

  it('have none where a part without a value can be a source', () => {
    const { lines } = readSheet({
      ...{ formatVersion: 3, title: 'A circuit', imposed: { vdd: 1.8 } },
      transistors: pair('top'),
      elements: [
        { ...part('V', 'x', 'vdd', 0), value: null },
        part('R', 'x', 'top', 100),
        part('I', 'top', 'gnd', 1e-3),
      ],
    });
    const { verdict, items } = evaluateSheet(lines!, n, byName, { rangePoint: 'none' });
    expect(verdict?.verdict).toBe('undetermined');
    expect(causes(items)).toEqual(['not-determined']);
  });

  it('go up to a voltage source on top of the supply', () => {
    // R1 takes a few millivolts, so V(top) is above the supply.
    const { range, canHaveOne } = statedOf({
      imposed: { vdd: 1.8 },
      transistors: pair('top'),
      elements: [part('V', 'x', 'vdd', 0.6), part('R', 'x', 'top', 100)],
    });
    expect(range).toEqual([0, 2.4]);
    expect(canHaveOne([])).toBe(true);
  });

  it('are known where the open part is on sources alone', () => {
    const nodes = { c: 'vdd', b: 'inp', e: 'gnd' };
    const { verdict } = run({
      imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
      transistors: amplifier,
      elements: [
        part('I', 'tail', 'gnd', 5e-3),
        { name: 'Q1', kind: 'unsupported', nodes, model: 'npn' },
      ],
    });
    expect(verdict).toBe('no-operating-point');
  });
});

describe('a circuit with one voltage to find', () => {
  it('is non-compliant where no voltage gives the required gm', () => {
    const { verdict } = run({
      imposed: { vdd: 1.8, in: 'find' },
      transistors: [sized('M1', 'n', 'out in gnd gnd', 5e-6)],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1e4 }],
      required: { 'M1.gm': 0.1 },
    });
    expect(verdict).toBe('non-compliant');
  });
});
