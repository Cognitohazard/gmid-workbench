// The command as a user runs it: one built file in a directory of its own, with plain Node.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const BUILD = fileURLToPath(new URL('../scripts/build-commands.mjs', import.meta.url));
const VERSIONS = fileURLToPath(new URL('../src/tablefile/versions', import.meta.url));

describe('the command for device tables', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'gmid-table-'));
    const { status, stderr } = spawnSync(process.execPath, [BUILD, dir], { encoding: 'utf8' });
    expect([status, stderr]).toEqual([0, '']);
    cpSync(join(VERSIONS, 'form-1.csv'), join(dir, 'nch.mostab.csv'));
    return () => rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  const table = (...args: string[]): { status: number | null; stdout: string; stderr: string } =>
    spawnSync(process.execPath, ['table.mjs', ...args], { cwd: dir, encoding: 'utf8' });

  it('makes a table file beside the CSV, and the CSV again from it', () => {
    expect(table('pack', 'nch.mostab.csv')).toMatchObject({ status: 0, stdout: 'nch.gmid\n' });
    expect(readFileSync(join(dir, 'nch.gmid'))).toEqual(
      readFileSync(join(VERSIONS, 'form-1.gmid')),
    );
    expect(table('csv', 'nch.gmid')).toMatchObject({ status: 0, stdout: 'nch.csv\n' });
    expect(readFileSync(join(dir, 'nch.csv'), 'utf8')).toBe(
      readFileSync(join(dir, 'nch.mostab.csv'), 'utf8'),
    );
  });

  it('does not replace a CSV that is there', () => {
    writeFileSync(join(dir, 'nch.csv'), 'mine');
    const { status, stderr } = table('csv', 'nch.gmid');
    expect([status, stderr]).toEqual([1, 'nch.gmid: nch.csv is there already.\n']);
    expect(readFileSync(join(dir, 'nch.csv'), 'utf8')).toBe('mine');
  });

  it('goes on after a file that it cannot use, and leaves no half of a file', () => {
    writeFileSync(join(dir, 'bad.csv'), 'VGS,ID\n0,0\n');
    writeFileSync(join(dir, 'half.gmid'), readFileSync(join(dir, 'nch.gmid')).subarray(0, 8000));
    const packed = table('pack', 'bad.csv', 'nowhere.csv', 'nch.mostab.csv');
    expect(packed).toMatchObject({ status: 1, stdout: 'nch.gmid\n' });
    expect(packed.stderr).toMatch(/^bad\.csv: The file has no gm column\..*\nnowhere\.csv: ENOENT/);
    expect(table('csv', 'half.gmid').stderr).toMatch(
      /^half\.gmid: The file is not complete, 8.kB of/,
    );
    expect(readdirSync(dir).filter((f) => /part$|bad\.gmid|half\.csv/.test(f))).toEqual([]);
  });

  it('shows its usage, also after a mistake in the arguments', () => {
    const help = table('--help');
    expect([help.status, help.stderr]).toEqual([0, '']);
    expect(help.stdout).toContain('table.mjs pack');
    for (const args of [[], ['pack'], ['zip', 'a.csv'], ['pack', 'a.csv', '--all']]) {
      const { status, stdout, stderr } = table(...args);
      expect([status, stdout]).toEqual([2, '']);
      expect(stderr).toContain('Usage: node table.mjs pack');
    }
  });
});
