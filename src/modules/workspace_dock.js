const panelDefinitions = [
  ['function', '.function-panel', 'Function'],
  ['tools', '.program-panel', 'Program'],
  ['viewport', '.viewport-pane', 'View'],
  ['attribute', '.attribute-panel', 'Attribute'],
  ['layer', '.layer-panel', 'Layer'],
  ['timeline', '.timeline-panel', 'Timeline']
];

const panelIds = new Set(panelDefinitions.map(([id]) => id));
const stack = id => ({ type: 'stack', panels: [id], active: id });
const split = (axis, ratio, first, second) => ({ type: 'split', axis, ratio, children: [first, second] });

function defaultLayout() {
  return split('y', 0.78,
    split('x', 0.14,
      split('y', 0.4, stack('function'), stack('tools')),
      split('x', 0.85, stack('viewport'), stack('attribute'))),
    split('x', 0.4, stack('layer'), stack('timeline')));
}

function readLayout(value) {
  const found = new Set();
  const read = (node, depth) => {
    if (!node || depth > 12) return null;
    if (node.type === 'stack') {
      if (!Array.isArray(node.panels) || !node.panels.length || node.panels.length > panelIds.size) return null;
      const panels = [];
      for (const id of node.panels) {
        if (!panelIds.has(id) || found.has(id)) return null;
        found.add(id);
        panels.push(id);
      }
      return { type: 'stack', panels, active: panels.includes(node.active) ? node.active : panels[0] };
    }
    if (node.type !== 'split' || !['x', 'y'].includes(node.axis) ||
        !Array.isArray(node.children) || node.children.length !== 2 ||
        !Number.isFinite(node.ratio) || node.ratio <= 0 || node.ratio >= 1) return null;
    const children = node.children.map(child => read(child, depth + 1));
    return children.every(Boolean) ? { type: 'split', axis: node.axis, ratio: node.ratio, children } : null;
  };
  const result = read(value, 0);
  return result && found.size === panelIds.size ? result : null;
}

function findStack(node, id) {
  if (node.type === 'stack') return node.panels.includes(id) ? node : null;
  return findStack(node.children[0], id) || findStack(node.children[1], id);
}

function removePanel(node, id) {
  if (node.type === 'stack') {
    const index = node.panels.indexOf(id);
    if (index < 0) return node;
    node.panels.splice(index, 1);
    if (!node.panels.length) return null;
    if (node.active === id) node.active = node.panels[Math.min(index, node.panels.length - 1)];
    return node;
  }
  const [first, second] = node.children.map(child => removePanel(child, id));
  if (!first) return second;
  if (!second) return first;
  node.children = [first, second];
  return node;
}

function replaceNode(node, target, replacement) {
  if (node === target) return replacement;
  if (node.type === 'split') node.children = node.children.map(child => replaceNode(child, target, replacement));
  return node;
}

export class WorkspaceDock {
  constructor(root, { onChange = () => {}, onActivate = () => {} } = {}) {
    this.root = root;
    this.onChange = onChange;
    this.onActivate = onActivate;
    this.panels = new Map(panelDefinitions.map(([id, selector, label]) => {
      const element = root.querySelector(selector);
      if (!element) throw new Error(`Missing workspace panel: ${id}`);
      element.dataset.dockPanel = id;
      return [id, { element, label }];
    }));
    this.tree = defaultLayout();
    this.stackElements = new WeakMap();
    this.root.classList.add('workspace-docked');
    this.root.addEventListener('pointerdown', event => {
      this.suppressClick = false;
      this.startTabDrag(event);
    });
    this.root.addEventListener('click', event => {
      const tab = event.target.closest('.dock-tab');
      if (!tab || (event.detail > 0 && this.suppressClick)) return;
      this.activate(tab.dataset.panel);
    });
    this.root.addEventListener('keydown', event => this.tabKey(event));
    this.onEscape = event => {
      if (event.key === 'Escape' && this.cancelDrag) {
        event.preventDefault();
        this.cancelDrag();
      }
    };
    document.addEventListener('keydown', this.onEscape);
    this.render();
  }

  restore(value) {
    this.cancelDrag?.();
    this.focused = null;
    this.tree = readLayout(value) || defaultLayout();
    this.render();
  }

  serialize() {
    return structuredClone(this.tree);
  }

  reset() {
    this.restore(defaultLayout());
    this.onChange(this.serialize());
  }

  focus(id) {
    this.cancelDrag?.();
    const focused = panelIds.has(id) ? id : null;
    if ((this.focused || null) === focused) return;
    this.focused = focused;
    if (this.focused) findStack(this.tree, this.focused).active = this.focused;
    this.render();
  }

  activate(id) {
    const group = findStack(this.tree, id);
    if (!group) return;
    const changed = group.active !== id;
    group.active = id;
    if (this.focused && this.focused !== id) {
      this.focused = null;
      this.render();
    } else {
      const tab = [...this.root.querySelectorAll('.dock-tab')].find(button => button.dataset.panel === id);
      if (tab) {
        const element = tab.closest('.dock-stack');
        for (const button of element.firstElementChild.children) {
          const active = button.dataset.panel === id;
          button.setAttribute('aria-selected', String(active));
          button.tabIndex = active ? 0 : -1;
        }
        for (const panel of element.lastElementChild.children) panel.hidden = panel.dataset.dockPanel !== id;
      }
    }
    if (changed) this.onChange(this.serialize());
    this.onActivate(id);
  }

  render() {
    // Retain the existing panel nodes, their controls, and all event listeners.
    for (const { element } of this.panels.values()) element.remove();
    this.root.replaceChildren(this.createNode(this.focused ? stack(this.focused) : this.tree));
    this.root.firstElementChild.classList.add('dock-root');
    requestAnimationFrame(() => {
      for (const { element } of this.panels.values()) {
        if (!element.hidden && element.isConnected) {
          element.dispatchEvent(new CustomEvent('dockactivate', { bubbles: true }));
        }
      }
    });
  }

  createNode(node) {
    if (node.type === 'stack') return this.createStack(node);
    const element = document.createElement('div');
    element.className = `dock-split dock-split-${node.axis}`;
    const divider = document.createElement('div');
    divider.className = 'dock-resizer';
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-label', '调整面板大小');
    divider.setAttribute('aria-orientation', node.axis === 'x' ? 'vertical' : 'horizontal');
    divider.setAttribute('aria-valuemin', '0');
    divider.setAttribute('aria-valuemax', '100');
    const update = () => {
      element.style.setProperty('--dock-first', node.ratio + 'fr');
      element.style.setProperty('--dock-second', (1 - node.ratio) + 'fr');
      divider.setAttribute('aria-valuenow', String(Math.round(node.ratio * 100)));
    };
    update();
    element.append(this.createNode(node.children[0]), divider, this.createNode(node.children[1]));
    divider.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      this.cancelDrag?.();
      event.preventDefault();
      event.stopPropagation();
      const bounds = element.getBoundingClientRect();
      const horizontal = node.axis === 'x';
      const available = (horizontal ? bounds.width : bounds.height) -
        (horizontal ? divider.offsetWidth : divider.offsetHeight);
      if (available <= 2) return;
      const start = horizontal ? event.clientX : event.clientY;
      const initial = node.ratio * available;
      const move = next => {
        if (next.pointerId !== event.pointerId) return;
        const position = horizontal ? next.clientX : next.clientY;
        node.ratio = Math.max(1, Math.min(available - 1, initial + position - start)) / available;
        update();
      };
      const finish = next => {
        if (next.pointerId !== event.pointerId) return;
        divider.classList.remove('resizing');
        divider.removeEventListener('pointermove', move);
        divider.removeEventListener('pointerup', finish);
        divider.removeEventListener('pointercancel', finish);
        divider.removeEventListener('lostpointercapture', finish);
        if (divider.hasPointerCapture(event.pointerId)) divider.releasePointerCapture(event.pointerId);
        this.onChange(this.serialize());
      };
      divider.classList.add('resizing');
      divider.setPointerCapture(event.pointerId);
      divider.addEventListener('pointermove', move);
      divider.addEventListener('pointerup', finish);
      divider.addEventListener('pointercancel', finish);
      divider.addEventListener('lostpointercapture', finish);
    });
    divider.addEventListener('keydown', event => {
      const negative = node.axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
      const positive = node.axis === 'x' ? 'ArrowRight' : 'ArrowDown';
      if (![negative, positive, 'Home', 'End'].includes(event.key)) return;
      const available = (node.axis === 'x' ? element.clientWidth - divider.offsetWidth : element.clientHeight - divider.offsetHeight);
      if (available <= 2) return;
      event.preventDefault();
      const proposed = event.key === 'Home' ? 1 : event.key === 'End' ? available - 1 :
        node.ratio * available + (event.key === negative ? -10 : 10);
      node.ratio = Math.max(1, Math.min(available - 1, proposed)) / available;
      update();
      this.onChange(this.serialize());
    });
    return element;
  }

  createStack(group) {
    const element = document.createElement('section');
    element.className = 'dock-stack';
    this.stackElements.set(element, group);
    const tabs = document.createElement('div');
    tabs.className = 'dock-tabs';
    tabs.setAttribute('role', 'tablist');
    const body = document.createElement('div');
    body.className = 'dock-body';
    for (const id of group.panels) {
      const { element: panel, label } = this.panels.get(id);
      const button = document.createElement('button');
      const active = id === group.active;
      button.type = 'button';
      button.className = 'dock-tab';
      button.textContent = label;
      button.dataset.panel = id;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(active));
      button.setAttribute('title', '长按名称拖动，中心合并，边缘拆分');
      button.tabIndex = active ? 0 : -1;
      if (!panel.id) panel.id = `dock-panel-${id}`;
      button.setAttribute('aria-controls', panel.id);
      panel.hidden = !active;
      body.append(panel);
      tabs.append(button);
    }
    element.append(tabs, body);
    return element;
  }

  tabKey(event) {
    const current = event.target.closest('.dock-tab');
    if (!current || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const siblings = [...current.parentElement.children];
    const index = siblings.indexOf(current);
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? siblings.length - 1 :
      (index + (event.key === 'ArrowLeft' ? -1 : 1) + siblings.length) % siblings.length;
    event.preventDefault();
    const id = siblings[target].dataset.panel;
    this.activate(id);
    this.root.querySelector(`.dock-tab[data-panel="${id}"]`).focus({ preventScroll: true });
  }

  startTabDrag(event) {
    const tab = event.target.closest('.dock-tab');
    if (event.button !== 0 || !tab || this.focused) return;
    this.cancelDrag?.();
    const id = tab.dataset.panel;
    const origin = [event.clientX, event.clientY];
    let armed = false;
    let drop = null;
    let timer;
    let ghost;
    let preview;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', cleanup);
      ghost?.remove();
      preview?.remove();
      document.body.classList.remove('dock-dragging');
      this.cancelDrag = null;
      if (armed) {
        this.suppressClick = true;
      }
    };
    const move = next => {
      if (next.pointerId !== event.pointerId) return;
      if (!armed) {
        if (Math.hypot(next.clientX - origin[0], next.clientY - origin[1]) > 6) cleanup();
        return;
      }
      next.preventDefault();
      ghost.style.transform = `translate(${next.clientX + 12}px, ${next.clientY + 12}px)`;
      drop = this.dropTarget(next.clientX, next.clientY, id);
      preview.hidden = !drop;
      if (!drop) return;
      const rect = drop.rect;
      Object.assign(preview.style, {
        left: `${rect.left}px`, top: `${rect.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`
      });
    };
    const finish = next => {
      if (next.pointerId !== event.pointerId) return;
      const destination = next.type === 'pointerup' ? drop : null;
      cleanup();
      if (armed && destination) this.movePanel(id, destination);
    };
    timer = setTimeout(() => {
      armed = true;
      ghost = document.createElement('div');
      ghost.className = 'dock-drag-label';
      ghost.textContent = tab.textContent;
      preview = document.createElement('div');
      preview.className = 'dock-drop-preview';
      preview.hidden = true;
      document.body.append(ghost, preview);
      document.body.classList.add('dock-dragging');
      move(event);
    }, 350);
    this.cancelDrag = cleanup;
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', cleanup);
  }

  dropTarget(x, y, source) {
    const hovered = document.elementFromPoint(x, y);
    const element = hovered?.closest('.dock-stack');
    const target = this.stackElements.get(element);
    if (!target || !this.root.contains(element)) return null;
    if (target.panels.length === 1 && target.panels[0] === source) return null;
    const bounds = element.getBoundingClientRect();
    const tabs = element.firstElementChild.getBoundingClientRect();
    const before = hovered.closest('.dock-tab')?.dataset.panel;
    let zone = 'center';
    if (y >= tabs.bottom) {
      const distances = [
        ['left', (x - bounds.left) / bounds.width],
        ['right', (bounds.right - x) / bounds.width],
        ['top', (y - bounds.top) / bounds.height],
        ['bottom', (bounds.bottom - y) / bounds.height]
      ].sort((a, b) => a[1] - b[1]);
      if (distances[0][1] < 0.23) zone = distances[0][0];
    }
    if (zone === 'center' && before === source) return null;
    const rect = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height };
    if (zone === 'left' || zone === 'right') {
      rect.width /= 2;
      if (zone === 'right') rect.left += rect.width;
    } else if (zone === 'top' || zone === 'bottom') {
      rect.height /= 2;
      if (zone === 'bottom') rect.top += rect.height;
    }
    return { target, zone, before, rect };
  }

  movePanel(id, { target, zone, before }) {
    if (!findStack(this.tree, id) || !panelIds.has(id)) return;
    this.tree = removePanel(this.tree, id);
    if (zone === 'center') {
      const index = before ? target.panels.indexOf(before) : target.panels.length;
      target.panels.splice(index < 0 ? target.panels.length : index, 0, id);
      target.active = id;
    } else {
      const first = zone === 'left' || zone === 'top';
      const axis = zone === 'left' || zone === 'right' ? 'x' : 'y';
      const replacement = split(axis, 0.5, first ? stack(id) : target, first ? target : stack(id));
      this.tree = replaceNode(this.tree, target, replacement);
    }
    this.render();
    this.onChange(this.serialize());
    this.onActivate(id);
  }
}
