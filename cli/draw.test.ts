// The command as a user runs it: one built file in a directory of its own, with plain Node.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const BUILD = fileURLToPath(new URL('../scripts/build-draw.mjs', import.meta.url));

describe('the command that draws a netlist', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'gmid-draw-'));
    const { status, stderr } = spawnSync(process.execPath, [BUILD, join(dir, 'draw.mjs')], {
      encoding: 'utf8',
    });
    expect([status, stderr]).toEqual([0, '']);
    writeFileSync(
      join(dir, 'amp.sp'),
      '.subckt amp in out vdd vss\nM1 out in vss vss modn\nR1 vdd out 1k\n.ends\n',
    );
    return () => rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  const draw = (...args: string[]): { status: number | null; stdout: string; stderr: string } =>
    spawnSync(process.execPath, ['draw.mjs', ...args], { cwd: dir, encoding: 'utf8' });

  it('writes the picture and prints the report', () => {
    const { status, stdout, stderr } = draw(
      ...[
        'amp.sp',
        'amp.svg',
        '--nmos',
        'modn',
        '--no-symmetry',
        '--no-gate-lines',
        '--line-jumps',
        '--sizes',
      ],
    );
    expect([status, stderr]).toEqual([0, '']);
    expect(JSON.parse(stdout)).toMatchObject({ circuit: 'amp', untyped: [], faults: [] });
    const picture = readFileSync(join(dir, 'amp.svg'), 'utf8');
    expect(picture).toMatch(/^<svg .*data-part="M1".*<\/svg>$/);
    expect(picture).toContain('>1k<');
  });

  it('writes no picture where there is nothing to draw, and says why', () => {
    const { status, stdout, stderr } = draw('amp.sp', 'none.svg', '--circuit', 'ota');
    expect(status).toBe(1);
    expect(stderr).toContain('no circuit ota');
    expect(JSON.parse(stdout).circuits[0].name).toBe('amp');
    expect(existsSync(join(dir, 'none.svg'))).toBe(false);
  });

  it('names a file that it cannot read', () => {
    const { status, stdout, stderr } = draw('nowhere.sp', 'none.svg');
    expect([status, stdout]).toEqual([1, '']);
    expect(stderr).toContain('nowhere.sp');
  });

  it('shows its usage, also after a mistake in the arguments', () => {
    const help = draw('--help');
    expect([help.status, help.stderr]).toEqual([0, '']);
    expect(help.stdout).toContain('--circuit <name>');
    for (const args of [['amp.sp'], ['amp.sp', 'amp.svg', '--colour']]) {
      const { status, stdout, stderr } = draw(...args);
      expect([status, stdout]).toEqual([2, '']);
      expect(stderr).toContain('Usage:');
    }
  });
});
