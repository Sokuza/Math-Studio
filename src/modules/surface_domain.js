import { parse } from 'mathjs';

const constants = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };
const functions = {
  abs: [Math.abs, 'abs', 1],
  sqrt: [Math.sqrt, 'sqrt', 1],
  cbrt: [Math.cbrt, 'cbrt', 1],
  sin: [Math.sin, 'sin', 1],
  cos: [Math.cos, 'cos', 1],
  tan: [Math.tan, 'tan', 1],
  asin: [Math.asin, 'arcsin', 1],
  acos: [Math.acos, 'arccos', 1],
  atan: [Math.atan, 'arctan', 1],
  atan2: [Math.atan2, 'arctan2', 2],
  sinh: [Math.sinh, 'sinh', 1],
  cosh: [Math.cosh, 'cosh', 1],
  tanh: [Math.tanh, 'tanh', 1],
  exp: [Math.exp, 'exp', 1],
  log: [Math.log, 'log', 1],
  log10: [Math.log10, 'log10', 1],
  floor: [Math.floor, 'floor', 1],
  ceil: [Math.ceil, 'ceil', 1],
  min: [Math.min, 'minimum', 2],
  max: [Math.max, 'maximum', 2],
  hypot: [Math.hypot, 'hypot', 2]
};
const binary = {
  add: ['+', (a, b) => a + b],
  subtract: ['-', (a, b) => a - b],
  multiply: ['*', (a, b) => a * b],
  divide: ['/', (a, b) => a / b],
  pow: ['**', (a, b) => a ** b],
  mod: ['%', (a, b) => a - b * Math.floor(a / b)]
};
const comparisons = new Set(['equal', 'smaller', 'smallerEq', 'larger', 'largerEq']);

function unsupported() {
  return new SyntaxError('Expected a numeric comparison or a combination with and/or.');
}

function arithmetic(node) {
  if (node.isParenthesisNode) return arithmetic(node.content);
  if (node.isConstantNode && Number.isFinite(node.value)) {
    return { evaluate: () => node.value, js: String(node.value), py: String(node.value) };
  }
  if (node.isSymbolNode && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(node.name)) {
    const { name } = node;
    if (Object.hasOwn(constants, name)) {
      const value = constants[name];
      return { evaluate: () => value, js: String(value), py: String(value) };
    }
    const key = JSON.stringify(name);
    if (name === 'x' || name === 'y') return { evaluate: (x, y) => name === 'x' ? x : y, js: name, py: name };
    return {
      evaluate: (x, y, scope) => Object.hasOwn(scope, name) && Number.isFinite(scope[name]) ? scope[name] : NaN,
      js: `p[${key}]`,
      py: `params.get(${key}, np.nan)`
    };
  }
  if (node.isFunctionNode && node.fn.isSymbolNode && Object.hasOwn(functions, node.name)) {
    const [fn, numpy, count] = functions[node.name];
    if (node.args.length !== count) throw unsupported();
    const args = node.args.map(arithmetic);
    return {
      evaluate: (x, y, scope) => fn(...args.map(arg => arg.evaluate(x, y, scope))),
      js: `Math.${node.name}(${args.map(arg => arg.js).join(', ')})`,
      py: `np.${numpy}(${args.map(arg => arg.py).join(', ')})`
    };
  }
  if (node.isOperatorNode && [1, 2].includes(node.args.length)) {
    const [a, b] = node.args.map(arithmetic);
    if (!b && (node.fn === 'unaryMinus' || node.fn === 'unaryPlus')) {
      const sign = node.fn === 'unaryMinus' ? -1 : 1;
      return { evaluate: (x, y, scope) => sign * a.evaluate(x, y, scope), js: `(${sign} * ${a.js})`, py: `(${sign} * ${a.py})` };
    }
    if (b && Object.hasOwn(binary, node.fn)) {
      const [op, evaluate] = binary[node.fn];
      const js = node.fn === 'mod' ? `(${a.js} - ${b.js} * Math.floor(${a.js} / ${b.js}))` : `(${a.js} ${op} ${b.js})`;
      return {
        evaluate: (x, y, scope) => evaluate(a.evaluate(x, y, scope), b.evaluate(x, y, scope)),
        js,
        py: `(${a.py} ${op} ${b.py})`
      };
    }
  }
  throw unsupported();
}

function comparison(name, left, right) {
  if (!comparisons.has(name)) throw unsupported();
  const [a, b] = (name === 'larger' || name === 'largerEq') ? [arithmetic(left), arithmetic(right)]
    : [arithmetic(right), arithmetic(left)];
  const strict = name === 'smaller' || name === 'larger';
  const difference = (x, y, scope) => a.evaluate(x, y, scope) - b.evaluate(x, y, scope);
  const js = `(${a.js} - ${b.js})`;
  const py = `(${a.py} - ${b.py})`;
  return {
    evaluate: (x, y, scope) => {
      const value = difference(x, y, scope);
      return strict && value === 0 ? -Number.EPSILON : value;
    },
    js: strict ? `strictMargin(${js})` : js,
    py: strict ? `strict_margin(${py})` : py
  };
}

function combine(operator, a, b) {
  const and = operator === 'and';
  const fn = and ? Math.min : Math.max;
  return {
    evaluate: (x, y, scope) => {
      const left = a.evaluate(x, y, scope), right = b.evaluate(x, y, scope);
      if (and) return fn(left, right);
      return fn(Number.isFinite(left) ? left : -Infinity, Number.isFinite(right) ? right : -Infinity);
    },
    js: and ? `Math.min(${a.js}, ${b.js})` : `domainUnion(${a.js}, ${b.js})`,
    py: and ? `np.minimum(${a.py}, ${b.py})` : `domain_union(${a.py}, ${b.py})`
  };
}

function condition(node) {
  if (node.isParenthesisNode) return condition(node.content);
  if (node.isRelationalNode) {
    const parts = node.conditionals.map((name, index) => comparison(name, node.params[index], node.params[index + 1]));
    return parts.reduce((a, b) => combine('and', a, b));
  }
  if (node.isOperatorNode && node.args.length === 2) {
    const [left, right] = node.args;
    if (node.fn === 'and' || node.fn === 'or') return combine(node.fn, condition(left), condition(right));
    return comparison(node.fn, left, right);
  }
  throw unsupported();
}

export function parseSurfaceDomain(expression) {
  if (typeof expression !== 'string' || !expression.trim()) return null;
  if (expression.length > 512) throw unsupported();
  const normalized = expression.replace(/≤/g, '<=').replace(/≥/g, '>=')
    .replace(/²/g, '^2').replace(/³/g, '^3').replace(/−/g, '-').replace(/\*\*/g, '^')
    .replace(/(?<![<>=!])=(?!=)/g, '==')
    .replace(/&&/g, ' and ').replace(/\|\|/g, ' or ');
  return condition(parse(normalized));
}

export function compileSurfaceDomain(expression) {
  const domain = parseSurfaceDomain(expression);
  return domain ? (x, y, scope = {}) => domain.evaluate(x, y, scope) : null;
}
