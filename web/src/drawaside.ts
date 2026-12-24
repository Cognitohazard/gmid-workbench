// The drawing of a circuit as SVG text, made in a worker of its own, so that the page answers meanwhile.

import { drawCircuit, svgOf, type Circuit } from '@gmid/mostab-core';
import DrawingWorker from './drawing.worker.ts?worker&inline';

/** Draws a circuit and gives the picture to `done`. The result stops the work. A browser that can't run
 *  the worker draws on the page. */
export function drawAside(circuit: Circuit, done: (svg: string) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drawHere = (): void => {
    timer = setTimeout(() => done(svgOf(drawCircuit(circuit))));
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
  worker.onmessage = (e: MessageEvent<string>) => {
    stop();
    done(e.data);
  };
  worker.onerror = (e) => {
    e.preventDefault();
    stop();
    drawHere();
  };
  worker.postMessage(circuit);
  return stop;
}
