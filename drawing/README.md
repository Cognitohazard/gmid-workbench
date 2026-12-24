# Circuit drawing

This package draws the schematic of an analog circuit from its connections alone. You give it the parts and the ports. It gives you the place of each part, the line of each node, and the ports and names, on one grid. The same list of parts and ports always gives the same drawing.

It is pure TypeScript with no dependency. Bundle it with your program, for example with esbuild or Vite, because its files import each other without an extension. The bundle runs in a browser and in Node.

## Input

A circuit is plain data, so you can also send it as JSON:

```ts
import { drawCircuit } from '@gmid/circuit-drawing';

const drawing = drawCircuit({
  parts: [
    { name: 'M1', kind: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    { name: 'R1', kind: 'R', between: ['vdd', 'out'] },
  ],
  ports: ['vdd', 'in', 'out'],
});
```

- A transistor has the kind `n` or `p`, and its drain, gate, source and body nodes.
- A resistor `R`, a capacitor `C`, a current source `I` and a voltage source `V` stand between two nodes, in the order of a SPICE line.
- The ports are the nodes that something outside connects to.
- The reference node has the name `gnd`.

Nothing else is needed. The connections tell which port is a supply, an input or an output, and which transistors form a pair or a mirror.

## Output

All places are whole steps of the grid, and `y` grows downwards.

| Field | Content |
|---|---|
| `parts` | Each part with the middle of its symbol, and the side of its gate. A part with `turned` lies down. |
| `lines` | The straight pieces of each node |
| `dots` | The points where lines of one node join |
| `crossings` | The points where two nodes cross without a connection. You can draw a jump there. |
| `rails` | The lines of the supplies and of ground |
| `ports` | The end of each port at the left or the right edge |
| `names` | The names that stand in place of a long line |
| `left`, `top`, `width`, `height` | The edges of the drawing |
| `cost` | How hard the lines are to read: their length, corners and crossings, and each name in place of a line |
| `tight` | The points where a name still has too little room |

You can keep parts and ports at places of your own. Give them as the second argument, and the other parts keep their usual places:

```ts
drawCircuit(circuit, { parts: new Map([['M1', { x: 12, y: 8, side: 1 }]]) });
```

## Method

1. Parts that one current passes from the supply down to ground form a column.
2. The columns get the order from left to right in which the lines are short and cross rarely. The search builds the order one column at a time and keeps the 30 best beginnings.
3. A search on the grid finds the lines of the best orders. The order with the lowest cost is the drawing.
4. Where a line would be too long, the name of the node stands at both ends.

`@gmid/circuit-drawing/readback` reads a drawing back into its connections, as a person reads it. The tests use it to compare each drawing with its circuit.
