# Circuit drawing

This package draws the schematic of an analog circuit from its connections alone. You give it the parts and the ports. It gives you the place of each part, the line of each node, and the ports and names, on one grid. The same list of parts and ports always gives the same drawing.

It is pure TypeScript with no dependency. Bundle it with your program, for example with esbuild or Vite, because its files import each other without an extension. The bundle runs in a browser and in Node.

![The schematic of a bandgap reference, drawn from its connections](pictures/bandgap.svg)

## Input

A circuit is plain data, so you can also send it as JSON:

```ts
import { drawCircuit, svgOf } from '@gmid/circuit-drawing';

const drawing = drawCircuit({
  parts: [
    { name: 'M1', kind: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    { name: 'R1', kind: 'R', between: ['vdd', 'out'] },
  ],
  ports: ['vdd', 'in', 'out'],
});
const picture = svgOf(drawing);
```

- A MOS transistor has the kind `n` or `p`, and its nodes `d`, `g`, `s` and `b`. Where you don't know the channel type, the kind is `mos`, and its symbol has no arrow.
- A bipolar transistor has the kind `npn`, `pnp` or `bipolar`, its nodes `c`, `b` and `e`, and its substrate `s` where you want to state it.
- A resistor `R`, an inductor `L`, a capacitor `C`, a diode `D`, a current source `I` and a voltage source `V` stand between two nodes, in the order of a SPICE line.
- Any other part has the kind `box`. It has a list of `terminals`, each with its `name` and its `node`, and an optional `text` under the name of the part. A terminal can also have a `side`: `left`, `right`, `top` or `bottom`.
- The ports are the nodes that something outside connects to.
- The reference node has the name `gnd`.
- Any part but a box can have a `label`, such as `load current`. It stands in place of the name. A label of some words stands on two lines.
- A part can also have a `value`, such as `5/0.5` or `100k`, which stands under its name.
- One symbol can stand for equal parts in parallel. Give the names of the others as `parallel`, and their number as part of the `value`, such as `×8`. A browser shows all the names while the pointer is on the part.
- To write values into the drawing later, give the most letters that they have: `room` for the value under the name of a part, and `rooms` for the value after the name of a port, such as `rooms: { out: 7 }`. The drawing keeps this room free.

Nothing else is needed. The connections tell which port is a supply, an input or an output. They also tell which transistors form a mirror or belong to the two halves of a differential circuit. The side of each terminal of a box that states none follows from them too.

Nothing is known about the inside of a box, so a port that has only boxes on it is drawn as a signal. To draw it as a supply, give its terminal the side `top`. Where the box stands for a circuit that you have, `sidesOf` gives the side of each of its ports.

## Output

All places are whole steps of the grid, and `y` grows downwards.

| Field | Content |
|---|---|
| `parts` | Each part with the middle of its symbol, and the side of its gate. A part with `turned` lies down, and a transistor then has its gate at the lower side. The line of its gate runs through a transistor with `through`, so its name stands above that line. A box has a `shape`, with its size and the places of its terminals. |
| `lines` | The straight pieces of each node |
| `dots` | The points where lines of one node join |
| `crossings` | The points where two nodes cross without a connection. You can draw a jump there. |
| `rails` | The lines of the supplies and of ground |
| `ports` | The end of each port at the left or the right edge |
| `names` | The names that stand in place of a long line |
| `style` | The style, where you gave one |
| `left`, `top`, `width`, `height` | The edges of the drawing |
| `cost` | How hard the lines are to read: their length, corners and crossings, and each name in place of a line |
| `tight` | The points where a name still has too little room |

`svgOf` gives the drawing as SVG text. It takes the colour of the text around it, so it fits a light or a dark page. For a file of its own, `svgOf(drawing, { page: true })` draws dark lines on a white page. The places have room for the letters of each name as wide as Arial has them. The picture fixes a text to that width in any font, except a value and a name with a value beside it. Each part is a group with the name of the part in `data-part`. The lines of a node are a group with its name in `data-line`, and each place of its name is one with `data-node`. The group of a part or of a name also has a rectangle with `data-area` that shows nothing, so that you can point at it or fill it. Where a part or a port has room for a value, its group has an empty text with `data-value`, for you to fill. To draw the symbols yourself, use `SHAPES`, which has each of them as SVG path data, and `transformOf`, which brings one to its place.

Some habits of designers differ, so each of them has a switch in the third argument, for example `drawCircuit(circuit, {}, { gateLines: false })`. The first two are on unless you turn them off, and the last one is off unless you turn it on:

- `symmetry` puts the matched transistors of each amplifier stage around the axis of its input pair, even where a line gets longer. Only a branch that would cost many crossings stands beside them. Without it, they stand where the lines are short.
- `gateLines` joins the gates of one node in a row by one straight line, which runs through the transistors between them. Without it, a line goes around each transistor. A transistor whose body is tied to its source shows that connection in the same place, so no line runs through it. A gate on a supply or a ground keeps its own line, so a transistor connected as a diode still shows its loop.
- `lineJumps` draws a small arc where a line crosses another one that it does not join. Without it, the two lines cross straight, and only a dot marks a connection.

You can keep parts and ports at places of your own. Give them as the second argument, and the other parts keep their usual places:

```ts
drawCircuit(circuit, { parts: new Map([['M1', { x: 12, y: 8, side: 1 }]]) });
```

`drawAgain(circuit, drawing)` draws a circuit whose parts changed, for example after you learned the type of a transistor. Every part stays where the earlier drawing has it. If current now passes a transistor the other way, the old places no longer suit the circuit, and the drawing is a new one.

## Method

1. Parts that one current passes from the supply down to ground form a column. A part that leads from one half of a differential circuit to the other one lies down between the columns, for example a reset switch.
2. The columns get the order from left to right in which the lines are short and cross rarely. The matched columns of a stage stand around one axis. A stage is the parts that share a direct current, also through a mirror, so each stage of a long amplifier has its own axis. The search builds the order one column at a time and keeps up to 30 of the best beginnings. A circuit with more than about 50 transistors gets a shorter search, so its drawing can have longer lines than it needs.
3. Terminals that stand in one line are joined straight, and so are gates in one row. A search on the grid finds the other lines, for each of the best orders. The order with the lowest cost is the drawing. The gates of two matched transistors look away from each other, and those of a latch look at each other. Then the two gates turn together where that lowers the cost of the finished drawing.
4. Where a line would be too long, the name of the node stands at both ends.

`@gmid/circuit-drawing/readback` reads a drawing back into its connections, as a person reads it. The tests use it to compare each drawing with its circuit.
