import { translate } from './i18n.js';

const operations = {
  add: ['加法', 2, (a, b) => a + b],
  subtract: ['减法', 2, (a, b) => a - b],
  multiply: ['乘法', 2, (a, b) => a * b],
  divide: ['除法', 2, (a, b) => a / b],
  power: ['乘方', 2, (a, b) => a ** b],
  mod: ['取余', 2, (a, b) => a % b],
  sin: ['正弦', 1, Math.sin],
  cos: ['余弦', 1, Math.cos],
  tan: ['正切', 1, Math.tan],
  sqrt: ['平方根', 1, Math.sqrt],
  exp: ['指数', 1, Math.exp],
  log: ['自然对数', 1, Math.log],
  abs: ['绝对值', 1, Math.abs],
  min: ['取最小值', 2, Math.min],
  max: ['取最大值', 2, Math.max],
  clamp: ['限制范围', 3, (a, low, high) => Math.min(Math.max(a, low), high)],
  mix: ['线性插值', 3, (a, b, t) => a + (b - a) * t]
};

const kinds = {
  parameter: ['读取参数', 0],
  constant: ['常数', 0],
  time: ['时间', 0],
  output: ['写入参数', 1],
  ...operations
};

const element = (tag, className, label) => {
  const node = document.createElement(tag);
  node.className = className;
  if (label) node.textContent = label;
  return node;
};

export class MathNodes {
  constructor(onChange) {
    this.onChange = onChange;
    this.board = document.getElementById('node-board');
    this.scroll = document.getElementById('node-scroll');
    this.cards = this.board.querySelector('.node-cards');
    this.svg = this.board.querySelector('svg');
    this.kind = document.getElementById('node-kind');
    this.status = document.getElementById('node-status');
    this.removeButton = document.getElementById('delete-math-node');
    this.load();
    document.getElementById('add-math-node').addEventListener('click', () => this.add(this.kind.value));
    this.removeButton.addEventListener('click', () => this.remove());
    this.board.addEventListener('pointerdown', event => this.pointerDown(event));
    this.board.addEventListener('click', event => this.portClick(event));
    this.board.addEventListener('dblclick', event => {
      const input = event.target.closest('[data-input]');
      if (!input) return;
      const node = this.byId.get(input.closest('.math-node').dataset.id);
      node.inputs[Number(input.dataset.input)] = null;
      this.changed();
    });
    this.scroll.addEventListener('keydown', event => {
      if (event.key === 'Delete' && !event.target.matches('input, select')) {
        this.remove();
        event.stopPropagation();
      }
    });
    new ResizeObserver(() => this.drawLinks()).observe(this.board);
  }

  load(data) {
    this.selected = null;
    this.pending = null;
    this.nodes = [];
    this.byId = new Map();
    for (const record of (Array.isArray(data) ? data.slice(0, 200) : [])) {
      if (!record || typeof record.id !== 'string' || this.byId.has(record.id) || !Object.hasOwn(kinds, record.kind)) continue;
      const node = {
        id: record.id,
        kind: record.kind,
        x: Number.isFinite(record.x) ? Math.max(8, Math.min(10000, record.x)) : 18,
        y: Number.isFinite(record.y) ? Math.max(8, Math.min(10000, record.y)) : 18,
        parameter: typeof record.parameter === 'string' ? record.parameter : 'A',
        value: Number.isFinite(record.value) ? record.value : 1,
        inputs: Array.from({length: kinds[record.kind][1]}, (_, i) =>
          typeof record.inputs?.[i] === 'string' ? record.inputs[i] : null)
      };
      this.nodes.push(node);
      this.byId.set(node.id, node);
    }
    this.render();
  }

  serialize() { return structuredClone(this.nodes); }

  add(kind) {
    if (!Object.hasOwn(kinds, kind) || this.nodes.length >= 200) return;
    const count = this.nodes.length;
    const id = globalThis.crypto.randomUUID();
    const node = {
      id, kind, x: this.scroll.scrollLeft + 18 + count % 4 * 177,
      y: this.scroll.scrollTop + 18 + Math.floor(count / 4) % 5 * 120,
      value: 1, parameter: 'A', inputs: Array(kinds[kind][1]).fill(null)
    };
    this.nodes.push(node);
    this.byId.set(id, node);
    this.selected = id;
    this.changed();
    this.nodeElement(id).scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  remove() {
    if (!this.selected) return;
    const id = this.selected;
    this.nodes = this.nodes.filter(node => node.id !== id);
    this.byId.delete(id);
    for (const node of this.nodes) node.inputs = node.inputs.map(input => input === id ? null : input);
    this.selected = this.pending = null;
    this.changed();
  }

  evaluate(scope) {
    if (!this.nodes.some(node => node.kind === 'output' && node.inputs[0])) return scope;
    const cache = new Map();
    const visiting = new Set();
    const read = id => {
      if (cache.has(id)) return cache.get(id);
      const node = this.byId.get(id);
      if (!node || visiting.has(id)) return NaN;
      visiting.add(id);
      let value;
      if (node.kind === 'parameter') value = Object.hasOwn(scope, node.parameter) ? scope[node.parameter] : NaN;
      else if (node.kind === 'time') value = scope.t;
      else if (node.kind === 'constant') value = node.value;
      else if (Object.hasOwn(operations, node.kind)) {
        value = operations[node.kind][2](...node.inputs.map((input, index) => input ? read(input) : index === 0 ? 0 : 1));
      }
      visiting.delete(id);
      cache.set(id, value);
      return value;
    };
    const result = { ...scope };
    for (const node of this.nodes) {
      if (node.kind !== 'output' || !node.inputs[0] || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(node.parameter)) continue;
      if (['x','y','z','u','v','t','pi','e','__proto__','constructor','prototype','toString','valueOf','hasOwnProperty','isPrototypeOf','propertyIsEnumerable','toLocaleString'].includes(node.parameter)) continue;
      const value = read(node.inputs[0]);
      if (Number.isFinite(value)) result[node.parameter] = value;
    }
    return result;
  }

  connect(source, target, slot) {
    const node = this.byId.get(target);
    const queue = [source];
    const visited = new Set();
    while (queue.length) {
      const id = queue.pop();
      if (id === target) {
        this.status.textContent = '连接会形成循环';
        return;
      }
      if (visited.has(id)) continue;
      visited.add(id);
      queue.push(...(this.byId.get(id)?.inputs.filter(Boolean) || []));
    }
    if (node && this.byId.has(source) && this.byId.get(source).kind !== 'output' && slot < node.inputs.length) {
      node.inputs[slot] = source;
      this.changed();
    }
  }

  changed() {
    this.render();
    this.onChange();
  }

  render() {
    const choice = this.kind.value;
    const groups = [
      ['参数与时间', ['parameter', 'constant', 'time', 'output']],
      ['运算', ['add', 'subtract', 'multiply', 'divide', 'power', 'mod']],
      ['函数组', ['sin', 'cos', 'tan', 'sqrt', 'exp', 'log', 'abs']],
      ['范围与混合', ['min', 'max', 'clamp', 'mix']]
    ];
    this.kind.replaceChildren(...groups.map(([label, entries]) => {
      const group = document.createElement('optgroup');
      group.label = translate(label);
      group.append(...entries.map(kind => new Option(translate(kinds[kind][0]), kind)));
      return group;
    }));
    if (Object.hasOwn(kinds, choice)) this.kind.value = choice;
    this.cards.replaceChildren(...this.nodes.map(node => this.createCard(node)));
    this.updateBounds();
    this.select(this.selected);
    this.status.textContent = this.nodes.length ? '拖动端口连线，双击输入端口断开' : '添加参数或数学节点，连接到写入参数节点';
    this.drawLinks();
  }

  createCard(node) {
    const card = element('article', 'math-node');
    card.dataset.id = node.id;
    card.style.left = `${node.x}px`;
    card.style.top = `${node.y}px`;
    const header = element('header', 'math-node-title', kinds[node.kind][0]);
    card.append(header);
    if (node.kind === 'constant' || node.kind === 'parameter' || node.kind === 'output') {
      const input = element('input', 'win11-input node-field');
      input.type = node.kind === 'constant' ? 'number' : 'text';
      input.setAttribute('aria-label', node.kind === 'constant' ? '常数' : '参数名称');
      input.value = node.kind === 'constant' ? node.value : node.parameter;
      if (node.kind === 'constant') input.step = 'any';
      input.addEventListener('change', () => {
        if (node.kind === 'constant') node.value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : node.value;
        else node.parameter = input.value.trim();
        this.onChange();
      });
      card.append(input);
    }
    node.inputs.forEach((_, index) => {
      const row = element('div', 'node-port-row');
      const port = element('button', 'node-port');
      port.type = 'button';
      port.dataset.input = String(index);
      port.setAttribute('aria-label', '输入端口');
      row.append(port, String.fromCharCode(65 + index));
      card.append(row);
    });
    if (node.kind !== 'output') {
      const row = element('div', 'node-port-row node-output');
      const port = element('button', 'node-port');
      port.type = 'button';
      port.dataset.output = '';
      port.setAttribute('aria-label', '输出端口');
      row.append(port);
      card.append(row);
    }
    return card;
  }

  nodeElement(id) {
    return [...this.cards.children].find(card => card.dataset.id === id);
  }

  select(id) {
    this.selected = id;
    for (const card of this.cards.children) card.classList.toggle('selected', card.dataset.id === id);
    this.removeButton.disabled = !id;
  }

  portClick(event) {
    if (this.suppressClick) return;
    const port = event.target.closest('.node-port');
    if (!port) return;
    const id = port.closest('.math-node').dataset.id;
    if ('output' in port.dataset) {
      this.pending = this.pending === id ? null : id;
      this.drawLinks();
    } else if (this.pending) {
      const source = this.pending;
      this.pending = null;
      this.connect(source, id, Number(port.dataset.input));
      this.drawLinks();
    }
  }

  pointerDown(event) {
    if (event.button !== 0) return;
    const card = event.target.closest('.math-node');
    this.select(card?.dataset.id || null);
    const node = this.byId.get(this.selected);
    const port = event.target.closest('[data-output]');
    const header = event.target.closest('.math-node-title');
    if (!node || (!port && !header)) return;
    const start = [event.clientX, event.clientY];
    const origin = [node.x, node.y];
    let moved = false;
    const move = next => {
      const dx = next.clientX - start[0], dy = next.clientY - start[1];
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      if (port) {
        const rect = this.board.getBoundingClientRect();
        this.drawLinks(node.id, [next.clientX - rect.left, next.clientY - rect.top]);
      } else {
        node.x = Math.max(8, Math.min(10000, origin[0] + dx));
        node.y = Math.max(8, Math.min(10000, origin[1] + dy));
        card.style.left = `${node.x}px`;
        card.style.top = `${node.y}px`;
        this.updateBounds();
        this.drawLinks();
      }
    };
    const finish = next => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      if (!port || !moved) return;
      this.suppressClick = true;
      setTimeout(() => { this.suppressClick = false; }, 0);
      this.pending = null;
      const input = next.type === 'pointerup' && document.elementFromPoint(next.clientX, next.clientY)?.closest('[data-input]');
      if (input) this.connect(node.id, input.closest('.math-node').dataset.id, Number(input.dataset.input));
      this.drawLinks();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  updateBounds() {
    this.board.style.width = `${Math.max(0, ...this.nodes.map(node => node.x + 185))}px`;
    this.board.style.height = `${Math.max(0, ...this.nodes.map(node => node.y + 170))}px`;
  }

  drawLinks(previewId, previewEnd) {
    if (!this.board.clientWidth) return;
    const origin = this.board.getBoundingClientRect();
    const cards = new Map([...this.cards.children].map(card => [card.dataset.id, card]));
    const paths = [];
    const center = port => {
      const r = port.getBoundingClientRect();
      return [r.left + r.width / 2 - origin.left, r.top + r.height / 2 - origin.top];
    };
    const wire = (from, to) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const bend = Math.max(35, Math.abs(to[0] - from[0]) * 0.45);
      path.setAttribute('d', `M ${from.join(' ')} C ${from[0] + bend} ${from[1]}, ${to[0] - bend} ${to[1]}, ${to.join(' ')}`);
      paths.push(path);
    };
    for (const node of this.nodes) {
      const card = cards.get(node.id);
      const out = card.querySelector('[data-output]');
      out?.classList.toggle('pending', node.id === this.pending);
      node.inputs.forEach((source, slot) => {
        const output = cards.get(source)?.querySelector('[data-output]');
        const input = card.querySelector(`[data-input="${slot}"]`);
        input.classList.toggle('linked', Boolean(output));
        if (output) wire(center(output), center(input));
      });
    }
    const preview = cards.get(previewId)?.querySelector('[data-output]');
    if (preview) wire(center(preview), previewEnd);
    this.svg.replaceChildren(...paths);
  }
}
