// An expression of a sheet as MathML, which the browser draws with fraction bars, roots and
// subscripts. It reads the tree that the engine evaluates, so the drawing shows the order in which
// the engine calculates: `(-a)^2` is drawn as (−a)², and `-a^2` as −a².
import { parse, plainNumber, type ExprNode } from '@gmid/mostab-core';
import { escapeHtml, qLabel } from './labels';

/** How an expression is drawn. */
interface Form {
  /** How many levels of nested roots and argument lists stand one part below the other, which makes a
   *  long equation narrower. */
  readonly stack: number;
  /** Whether a name opens the list of what adds up to it. It is then a button. */
  readonly opens?: (name: string) => boolean;
}

// How tightly each form binds in the drawing. A part that binds less than its place needs gets
// brackets. A fraction needs none, because its bar groups it, except under a power.
const COND = 0;
const OR = 1;
const AND = 2;
const NOT = 3;
const COMPARE = 4;
const PAR = 5; // below a sum, so `x + par(a, b)` keeps brackets around a ∥ b
const SUM = 6;
const PRODUCT = 7;
const UNARY = 8;
const POWER = 9;
const ATOM = 10;

type Binary = Extract<ExprNode, { type: 'BinaryExpression' }>;
type Call = Extract<ExprNode, { type: 'CallExpression' }>;

const COMPARISONS: Readonly<Record<string, string>> = {
  '>=': '≥',
  '<=': '≤',
  '>': '&gt;',
  '<': '&lt;',
  '==': '=',
  '!=': '≠',
};

const isBinary = (n: ExprNode, ops: string): n is Binary =>
  n.type === 'BinaryExpression' && n.operator.length === 1 && ops.includes(n.operator);
const callee = (n: ExprNode): string =>
  n.type === 'CallExpression' && n.callee.type === 'Identifier' ? n.callee.name : '';
const isPar = (n: ExprNode): n is Call => callee(n) === 'par' && (n as Call).arguments.length > 1;
/** A name whose symbol is itself a ratio or a product, such as gm/ID. */
const isCompound = (n: ExprNode): boolean =>
  n.type === 'Identifier' && /[^<]\/|·/.test(qLabel(n.name));

function binding(n: ExprNode): number {
  switch (n.type) {
    case 'ConditionalExpression':
      return COND;
    case 'UnaryExpression':
      return n.operator === 'not' ? NOT : UNARY;
    case 'BinaryExpression':
      if (n.operator === 'or') return OR;
      if (n.operator === 'and') return AND;
      if (n.operator in COMPARISONS) return COMPARE;
      if (n.operator === '+' || n.operator === '-') return SUM;
      if (n.operator === '*') return PRODUCT;
      return n.operator === '^' ? POWER : ATOM;
    default:
      return isPar(n) ? PAR : ATOM;
  }
}

/** Whether the drawing starts with a sign, which needs brackets after an operator. */
const startsSigned = (n: ExprNode): boolean =>
  n.type === 'UnaryExpression' || (isBinary(n, '*') && startsSigned(n.left));
/** Whether a part needs brackets in a place that asks for `needs`. `first` is a place with no
 *  operator before it, where a sign needs none. */
const inBrackets = (part: ExprNode, needs: number, first: boolean): boolean =>
  binding(part) < needs || (!first && startsSigned(part));
/** Whether the drawing starts with a digit, which would run into a number before it. */
const startsWithDigit = (n: ExprNode): boolean =>
  n.type === 'Literal' || (isBinary(n, '^') && startsWithDigit(n.left));

const isNumber = (n: ExprNode): boolean =>
  n.type === 'Literal' || (n.type === 'Identifier' && n.name === 'pi');
/** Whether two factors need a dot even where a number or a bracket sets them apart. */
const needsDot = (before: ExprNode, next: ExprNode): boolean =>
  startsWithDigit(next) || isBinary(before, '/') || isBinary(next, '/') || isCompound(before);

const row = (html: string): string => `<mrow>${html}</mrow>`;
const word = (text: string): string => `<mi mathvariant="normal">${text}</mi>`;
// The row around the subscript carries its size, because Firefox drops the size of a part whose own
// rule also sets a font.
const subscript = (base: string, sub: string): string => `<msub>${base}${row(sub)}</msub>`;
const operator = (text: string): string => `<mo form="infix">${text}</mo>`;
const brackets = (html: string): string =>
  row(`<mo stretchy="true">(</mo>${html}<mo stretchy="true">)</mo>`);
const COMMA = '<mo separator="true">,</mo>';
const lines = (rows: readonly string[]): string =>
  `<mtable>${rows.map((r) => `<mtr><mtd>${r}</mtd></mtr>`).join('')}</mtable>`;

/** A name as qLabel typesets it, with its subscripts as MathML. */
function symbol(name: string, { opens }: Form): string {
  if (name === 'pi') return word('π');
  if (opens?.(name))
    return `<mtext><button type="button" class="opens" data-list-of="${escapeHtml(name)}" aria-expanded="false">${qLabel(name)}</button></mtext>`;
  const parts = [...qLabel(name).matchAll(/([^<·/()]+)(?:<sub>([^<]*)<\/sub>)?|[·/()]/g)];
  return row(
    parts
      .map(([sign, base, sub]) =>
        base === undefined
          ? `<mo stretchy="false"${sign === '·' ? '' : ' lspace="0" rspace="0"'}>${sign}</mo>`
          : sub === undefined
            ? word(base)
            : subscript(word(base), `<mtext>${sub}</mtext>`),
      )
      .join(''),
  );
}

/** The terms of a sum, each with the sign before it. */
function terms(n: ExprNode, sign = '+'): { sign: string; term: ExprNode }[] {
  if (!isBinary(n, '+-')) return [{ sign, term: n }];
  return [
    ...terms(n.left, sign),
    ...(n.operator === '+' ? terms(n.right) : [{ sign: '-', term: n.right }]),
  ];
}
const factors = (n: ExprNode): ExprNode[] =>
  isBinary(n, '*') ? [...factors(n.left), ...factors(n.right)] : [n];

const FUNCTIONS: Readonly<Record<string, string>> = {
  ln: word('ln'),
  log10: subscript(word('log'), '<mn>10</mn>'),
  atan: word('arctan'),
};

/** Draws one tree. */
function draw(n: ExprNode, form: Form): string {
  const at = (part: ExprNode, needs: number): string => place(part, needs, true, form);

  switch (n.type) {
    case 'Literal':
      if (typeof n.value !== 'number') break;
      // Rounded, because `20u` reaches the tree as 0.000019999999999999998.
      return `<mn>${plainNumber(n.value, 12)}</mn>`;
    case 'Identifier':
      return symbol(n.name, form);
    case 'UnaryExpression': {
      const sign = { '-': '−', '+': '+', not: 'not' }[n.operator];
      if (!sign) break;
      if (sign === 'not') return row(`<mtext>not&nbsp;</mtext>${at(n.argument, NOT)}`);
      return row(`<mo form="prefix">${sign}</mo>${place(n.argument, PRODUCT, false, form)}`);
    }
    case 'ConditionalExpression':
      return row(
        `<mo stretchy="true">{</mo><mtable class="cases"><mtr><mtd>${draw(n.consequent, form)}</mtd>` +
          `<mtd><mtext>if&nbsp;</mtext>${draw(n.test, form)}</mtd></mtr>` +
          `<mtr><mtd>${draw(n.alternate, form)}</mtd><mtd><mtext>otherwise</mtext></mtd></mtr></mtable>`,
      );
    case 'CallExpression':
      return drawCall(n, form);
    case 'BinaryExpression': {
      const { operator: op, left, right } = n;
      if (op === '+' || op === '-') return row(sumParts(n, form).join(''));
      if (op === '*') {
        const parts = factors(n);
        const grouped = parts.map((f, i) => inBrackets(f, PRODUCT, i === 0));
        return row(
          parts
            .map((f, i) => {
              const drawn = place(f, PRODUCT, i === 0, form);
              if (i === 0) return drawn;
              const apart = grouped[i - 1] || grouped[i] || isNumber(parts[i - 1]);
              const dot = !apart || needsDot(parts[i - 1], f);
              return (dot ? operator('·') : '<mspace width="0.17em"></mspace>') + drawn;
            })
            .join(''),
        );
      }
      if (op === '/') return `<mfrac>${row(draw(left, form))}${row(draw(right, form))}</mfrac>`;
      if (op === '^') {
        const plain =
          (left.type === 'Identifier' && !isCompound(left)) ||
          (left.type === 'Literal' && !/e/.test(String(left.value))) ||
          ['sqrt', 'abs'].includes(callee(left));
        const base = draw(left, form);
        return `<msup>${plain ? row(base) : brackets(base)}${row(draw(right, form))}</msup>`;
      }
      if (op in COMPARISONS) return row(at(left, PAR) + operator(COMPARISONS[op]) + at(right, PAR));
      if (op === 'and' || op === 'or') {
        const mine = op === 'and' ? AND : OR;
        const between = `<mtext>&nbsp;${op}&nbsp;</mtext>`;
        return row(at(left, mine) + between + at(right, mine + 1));
      }
    }
  }
  throw new Error(`no drawing for ${n.type}`);
}

function place(part: ExprNode, needs: number, first: boolean, form: Form): string {
  const drawn = draw(part, form);
  return inBrackets(part, needs, first) ? brackets(drawn) : drawn;
}

/** The terms of a sum, each drawn with the sign before it. */
function sumParts(n: ExprNode, form: Form): string[] {
  const all = terms(n);
  if (all.length === 1) return [draw(n, form)];
  return all.map(({ sign, term }, i) => {
    const drawn = place(term, PRODUCT, i === 0, form);
    return i === 0 ? drawn : operator(sign === '-' ? '−' : '+') + drawn;
  });
}

function drawCall(n: Call, form: Form): string {
  if (n.callee.type !== 'Identifier') throw new Error('no drawing for a call without a name');
  const fn = n.callee.name;
  const args = n.arguments;
  const inner = { ...form, stack: form.stack - 1 };
  if (isPar(n)) return row(args.map((a) => place(a, PRODUCT, false, form)).join(operator('∥')));
  if (args.length === 1) {
    const [a] = args;
    if (fn === 'sqrt') {
      const parts = form.stack > 0 ? sumParts(a, inner) : [];
      return `<msqrt>${parts.length > 1 ? lines(parts.map(row)) : draw(a, form)}</msqrt>`;
    }
    if (fn === 'abs')
      return row(
        `<mo form="prefix" stretchy="true">|</mo>${draw(a, form)}<mo form="postfix" stretchy="true">|</mo>`,
      );
    if (fn === 'exp') return `<msup>${word('e')}${row(draw(a, form))}</msup>`;
  }
  const name = Object.hasOwn(FUNCTIONS, fn) ? FUNCTIONS[fn] : symbol(fn, form);
  const list = (as: Form): string[] =>
    args.map((a, i) => draw(a, as) + (i < args.length - 1 ? COMMA : ''));
  return row(
    name +
      brackets(
        form.stack > 0 && args.length > 1 ? lines(list(inner).map(row)) : list(form).join(''),
      ),
  );
}

/**
 * An expression in typeset form, as safe markup for {@html}. Each term of the sum is a formula of
 * its own, so a line can break before a plus, a minus or a comparison. Text that the parser refuses,
 * or that has no drawing, shows as typed.
 */
export function equationHtml(expr: string, stack = 0, opens?: Form['opens']): string {
  const form = { stack, opens };
  let body: string;
  try {
    const tree = parse(expr);
    const parts =
      tree.type === 'BinaryExpression' && tree.operator in COMPARISONS
        ? comparisonParts(tree, form)
        : sumParts(tree, form);
    body = parts.map((p) => `<math displaystyle="true">${p}</math>`).join('<wbr>');
  } catch {
    body = `<code>${escapeHtml(expr)}</code>`;
  }
  return `<span class="eqn" data-typed="${escapeHtml(expr)}">${body}</span>`;
}

function comparisonParts(n: Binary, form: Form): string[] {
  const side = (s: ExprNode): string[] =>
    binding(s) < PAR ? [brackets(draw(s, form))] : sumParts(s, form);
  const [first, ...rest] = side(n.right);
  return [...side(n.left), operator(COMPARISONS[n.operator]) + first, ...rest];
}

/** On a copy, writes each equation of the selection as it was typed, because the parts of a
 *  fraction or a subscript copied one after the other are no expression. */
export function copyAsTyped(e: ClipboardEvent): void {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed || !e.clipboardData) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  const range = selection.getRangeAt(0).cloneRange();
  const around = (n: Node): Element | null | undefined =>
    (n instanceof Element ? n : n.parentElement)?.closest('[data-typed]');
  // A selection that starts or ends inside an equation takes the whole equation.
  const start = around(range.startContainer);
  const end = around(range.endContainer);
  if (start) range.setStartBefore(start);
  if (end) range.setEndAfter(end);
  const copy = document.createElement('div');
  copy.append(range.cloneContents());
  const equations = copy.querySelectorAll<HTMLElement>('[data-typed]');
  if (!equations.length) return;
  for (const eq of equations) eq.replaceWith(eq.dataset.typed ?? '');
  // Only text in the page has line breaks between its rows.
  copy.style.cssText = 'position:fixed;left:-9999px';
  document.body.append(copy);
  e.clipboardData.setData('text/plain', copy.innerText);
  copy.remove();
  e.preventDefault();
}
