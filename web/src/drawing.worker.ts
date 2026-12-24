// Draws a circuit off the page's thread, because a circuit of 100 transistors takes seconds.

import { drawCircuit, svgOf, type Circuit } from '@gmid/mostab-core';

self.onmessage = (e: MessageEvent<Circuit>): void => {
  self.postMessage(svgOf(drawCircuit(e.data)));
};
