import { execFileSync } from 'node:child_process';
import { defineConfig } from '@playwright/test';

// Visual self-check pipeline: Playwright boots the Vite dev server, drives the
// real app in a real browser, and captures screenshots (so rendering + cursor —
// the parts type-check/build can't confirm — are actually verified).
//
// Every run starts its own dev server on a port of its own and stops it when it ends. A run that
// reused a server another run had started lost it when that run finished: its pages then failed
// to load, or reloaded mid-test when the server came back. Set E2E_PORT to choose the port;
// otherwise a free one is picked here, once, and kept in the environment so the worker processes,
// which read this file again, agree on it.
function freePort(): string {
  return execFileSync(process.execPath, [
    '-e',
    "const s = require('node:net').createServer(); s.listen(0, 'localhost', () => { process.stdout.write(String(s.address().port)); s.close(); });",
  ])
    .toString()
    .trim();
}
process.env.E2E_PORT ??= freePort();
const PORT = process.env.E2E_PORT;
const HOST = `http://localhost:${PORT}`;

const WAIT = 60_000;

export default defineConfig({
  testDir: './e2e',
  // Regenerates e2e/fixtures/demo.mostab.csv from the EKV oracle before the suite runs (the app
  // no longer boots with built-in data, so tests load the demo device from this file).
  globalSetup: './e2e/global-setup.ts',
  // One limit for each wait and each action, and one for each test. They only end a test that hangs: a wait
  // ends as soon as its condition holds, and a test of speed measures the time itself. On two processor
  // cores, a calculation or the loading of tables took up to 20 s, and a test up to 68 s. A search of the
  // whole library and a map have a longer limit where they are.
  expect: { timeout: WAIT },
  timeout: 3 * WAIT,
  // Where the app itself is broken, most tests fail, each after a full wait.
  maxFailures: 20,
  use: { baseURL: HOST, trace: 'on-first-retry', actionTimeout: WAIT },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: HOST,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
