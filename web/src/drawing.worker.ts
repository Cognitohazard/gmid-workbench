// Draws a circuit off the page's thread, because a circuit of 100 transistors takes seconds.

import { drawAgain, drawCircuit, type Circuit, type Drawing } from '@gmid/mostab-core';

self.onmessage = (e: MessageEvent<{ circuit: Circuit; before?: Drawing }>): void => {
  const { circuit, before } = e.data;
  self.postMessage(before ? drawAgain(circuit, before) : drawCircuit(circuit));
};
