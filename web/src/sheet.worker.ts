// The sheet evaluation worker: runs the panel's jobs (sheetjobs.ts) off the page's thread, so a
// sheet that takes seconds to evaluate never freezes the page. The page cancels a run that has been
// replaced by terminating this worker and starting a new one, because a run in progress cannot be
// interrupted from inside.

import { partReader } from './filereading';
import { jobRunner, type ToWorker, type WorkerReady } from './sheetjobs';

const run = jobRunner((m, handedOver = []) => self.postMessage(m, { transfer: handedOver }));
self.onmessage = (e: MessageEvent<ToWorker>): void => run(e.data);

self.postMessage({ ready: true, readsFiles: !!partReader() } satisfies WorkerReady);
