// The drawing of a circuit, made in a worker of its own, so that the page answers meanwhile.

import { drawAgain, drawCircuit, type Circuit, type Drawing } from '@gmid/mostab-core';
import DrawingWorker from './drawing.worker.ts?worker&inline';

/** The last drawing of each circuit, by the name of the circuit, and what it was made from. */
export type Drawings = Map<string, { readonly from: string; readonly drawing: Drawing }>;

/** Draws a circuit and gives the drawing to `done`. The parts stay where they are in `before`, an earlier
 *  drawing of the circuit. The result stops the work. A browser that can't run the worker draws on the
 *  page. */
export function drawAside(
  circuit: Circuit,
  before: Drawing | undefined,
  done: (drawing: Drawing) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drawHere = (): void => {
    timer = setTimeout(() => done(before ? drawAgain(circuit, before) : drawCircuit(circuit)));
  };
  let worker: Worker | undefined;
  const stop = (): void => {
    worker?.terminate();
    clearTimeout(timer);
  };
  try {
    worker = new DrawingWorker();
  } catch {
    drawHere();
    return stop;
  }
  worker.onmessage = (e: MessageEvent<Drawing>) => {
    stop();
    done(e.data);
  };
  worker.onerror = (e) => {
    e.preventDefault();
    stop();
    drawHere();
  };
  worker.postMessage({ circuit, before });
  return stop;
}
