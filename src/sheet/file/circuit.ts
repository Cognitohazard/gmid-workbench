// The circuit of a sheet file as the plain list that a drawing is made from, with each part of its blocks.
// A part or a node inside a block has the name of the block before its own, `bias.M1`.
//
// Pure; zero DOM.

import { withDots } from '../types';
import type { Part } from '@gmid/circuit-drawing';
import { circuitOfSheet, flatCircuit, type CircuitOfSheet } from '../flat';
import type { LinedSheet } from '../lines';
import { treeOf } from '../structure';

const withDottedNodes = (p: Part): Part => {
  if ('between' in p) {
    const [a, b] = p.between;
    return { ...p, between: [withDots(a), withDots(b)] };
  }
  if ('terminals' in p)
    return { ...p, terminals: p.terminals.map((t) => ({ ...t, node: withDots(t.node) })) };
  if ('g' in p)
    return { ...p, d: withDots(p.d), g: withDots(p.g), s: withDots(p.s), b: withDots(p.b) };
  const s = p.s === undefined ? {} : { s: withDots(p.s) };
  return { ...p, c: withDots(p.c), b: withDots(p.b), e: withDots(p.e), ...s };
};

export function circuitOf(lines: LinedSheet): CircuitOfSheet {
  const { parts, ports, undrawn } = circuitOfSheet(flatCircuit(treeOf(lines).levels.values()));
  return { parts: parts.map(withDottedNodes), ports: ports.map(withDots), undrawn };
}
