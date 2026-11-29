const snapDistance = 18;
const junctionTolerance = 8;

function axisSize(rect, axis) {
  return axis === 'x' ? rect.width : rect.height;
}

function axisStart(rect, axis) {
  return axis === 'x' ? rect.left : rect.top;
}

function center(record) {
  const bounds = record.divider.getBoundingClientRect();
  return axisStart(bounds, record.node.axis) + axisSize(bounds, record.node.axis) / 2;
}

function depth(element) {
  let result = 0;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) result++;
  return result;
}

function containsNode(root, node) {
  if (root === node) return true;
  return root.type === 'split' && root.children.some(child => containsNode(child, node));
}

export class WorkspaceResize {
  constructor(dock) {
    this.dock = dock;
    this.records = [];
    this.junctions = [];
    this.observer = new ResizeObserver(() => this.scheduleJunctions());
    this.observer.observe(dock.root);
  }

  beginRender() {
    this.cancel?.();
    this.records = [];
    this.junctions = [];
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  finishRender() {
    this.rebuildJunctions();
    this.scheduleJunctions();
  }

  register(node, element, divider, update) {
    const record = { node, element, divider, update };
    this.records.push(record);
    divider.addEventListener('pointerdown', event => this.start(event, [record]));
    divider.addEventListener('keydown', event => {
      const negative = node.axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
      const positive = node.axis === 'x' ? 'ArrowRight' : 'ArrowDown';
      if (![negative, positive, 'Home', 'End'].includes(event.key)) return;
      const available = axisSize(element.getBoundingClientRect(), node.axis) -
        axisSize(divider.getBoundingClientRect(), node.axis);
      if (available <= 2) return;
      this.cancel?.();
      event.preventDefault();
      const proposed = event.key === 'Home' ? 1 : event.key === 'End' ? available - 1 :
        node.ratio * available + (event.key === negative ? -10 : 10);
      node.ratio = Math.max(1, Math.min(available - 1, proposed)) / available;
      update();
      this.rebuildJunctions();
      this.dock.onChange(this.dock.serialize());
    });
  }

  scheduleJunctions() {
    if (this.frame || this.cancel) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.cancel) this.rebuildJunctions();
    });
  }

  rebuildJunctions() {
    if (this.cancel) return;
    for (const { element } of this.junctions) element.remove();
    this.junctions = [];
    if (this.dock.focused || !this.dock.root.clientWidth || !this.dock.root.clientHeight) return;
    const candidates = [];
    const vertical = this.records.filter(record => record.node.axis === 'x');
    const horizontal = this.records.filter(record => record.node.axis === 'y');
    for (const xRecord of vertical) {
      const xRect = xRecord.divider.getBoundingClientRect();
      if (!xRect.height || !xRect.width) continue;
      const x = xRect.left + xRect.width / 2;
      for (const yRecord of horizontal) {
        const yRect = yRecord.divider.getBoundingClientRect();
        if (!yRect.height || !yRect.width) continue;
        const y = yRect.top + yRect.height / 2;
        if (x < yRect.left - junctionTolerance || x > yRect.right + junctionTolerance ||
            y < xRect.top - junctionTolerance || y > xRect.bottom + junctionTolerance) continue;
        let point = candidates.find(candidate => Math.abs(candidate.x - x) <= junctionTolerance &&
          Math.abs(candidate.y - y) <= junctionTolerance);
        if (!point) {
          point = { x, y, records: new Set() };
          candidates.push(point);
        }
        point.records.add(xRecord);
        point.records.add(yRecord);
      }
    }
    for (const candidate of candidates) {
      const element = document.createElement('div');
      element.className = 'dock-junction';
      element.tabIndex = 0;
      element.setAttribute('role', 'button');
      element.setAttribute('title', '拖动交点，同时调整两个方向');
      element.setAttribute('aria-label', '拖动交点，同时调整两个方向');
      const records = [...candidate.records];
      element.dataset.axes = 'xy';
      this.positionJunction(element, candidate.x, candidate.y);
      element.addEventListener('pointerdown', event => this.start(event, records, element));
      // Arrow keys give the same linked resize to keyboard users.
      element.addEventListener('keydown', event => {
        const axis = ['ArrowLeft', 'ArrowRight'].includes(event.key) ? 'x' :
          ['ArrowUp', 'ArrowDown'].includes(event.key) ? 'y' : null;
        if (!axis) return;
        event.preventDefault();
        const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
        const affected = records.filter(record => record.node.axis === axis).sort((a, b) => depth(a.element) - depth(b.element));
        const coordinate = affected.reduce((sum, record) => sum + center(record), 0) / affected.length + direction * 10;
        for (const record of affected) this.resizeTo(record, coordinate);
        this.repositionJunctions();
        this.dock.onChange(this.dock.serialize());
      });
      this.dock.root.append(element);
      this.junctions.push({ element, records });
    }
  }

  positionJunction(element, x, y) {
    const root = this.dock.root.getBoundingClientRect();
    element.style.left = (x - root.left - this.dock.root.clientLeft) + 'px';
    element.style.top = (y - root.top - this.dock.root.clientTop) + 'px';
  }

  repositionJunctions() {
    for (const { element, records } of this.junctions) {
      const coordinates = ['x', 'y'].map(axis => {
        const values = records.filter(record => record.node.axis === axis).map(center);
        return values.reduce((sum, value) => sum + value, 0) / values.length;
      });
      this.positionJunction(element, ...coordinates);
    }
  }

  resizeTo(record, coordinate) {
    const bounds = record.element.getBoundingClientRect();
    const gap = axisSize(record.divider.getBoundingClientRect(), record.node.axis);
    const available = axisSize(bounds, record.node.axis) - gap;
    if (available <= 2) return;
    const pixels = coordinate - axisStart(bounds, record.node.axis) - gap / 2;
    record.node.ratio = Math.max(1, Math.min(available - 1, pixels)) / available;
    record.update();
  }

  start(event, records, junction) {
    if (event.button !== 0) return;
    this.dock.cancelDrag?.();
    this.cancel?.();
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const ordered = [...records].sort((a, b) => depth(a.element) - depth(b.element));
    const original = ordered.map(record => [record, record.node.ratio]);
    const origin = { x: event.clientX, y: event.clientY };
    const coordinates = {};
    for (const axis of ['x', 'y']) {
      const aligned = records.filter(record => record.node.axis === axis);
      if (aligned.length) coordinates[axis] = aligned.reduce((sum, record) => sum + center(record), 0) / aligned.length;
    }
    let moved = false;
    let candidates = [];
    const previews = [];
    const draggingClass = junction ? 'dock-resizing-both' : 'dock-resizing-' + records[0].node.axis;
    const clearPreviews = () => {
      for (const preview of previews) preview.remove();
      previews.length = 0;
      for (const record of records) record.divider.classList.remove('snap-ready');
    };
    const showPreviews = () => {
      clearPreviews();
      candidates = [];
      if (!moved) return;
      for (const record of ordered) {
        const bounds = record.element.getBoundingClientRect();
        const available = axisSize(bounds, record.node.axis) - axisSize(record.divider.getBoundingClientRect(), record.node.axis);
        const first = available * record.node.ratio;
        const second = available - first;
        if (Math.min(first, second) > snapDistance) continue;
        const side = first <= second ? 0 : 1;
        candidates.push({ record, side });
        record.divider.classList.add('snap-ready');
        const preview = document.createElement('div');
        preview.className = 'dock-resize-preview';
        const pane = record.element.children[side === 0 ? 0 : 2].getBoundingClientRect();
        Object.assign(preview.style, {
          left: pane.left + 'px', top: pane.top + 'px',
          width: Math.max(1, pane.width) + 'px', height: Math.max(1, pane.height) + 'px'
        });
        document.body.append(preview);
        previews.push(preview);
      }
      junction?.classList.toggle('snap-ready', candidates.length > 0);
    };
    const move = next => {
      if (next.pointerId !== event.pointerId) return;
      const delta = { x: next.clientX - origin.x, y: next.clientY - origin.y };
      if (!moved && Math.hypot(delta.x, delta.y) < 3) return;
      moved = true;
      for (const record of ordered) this.resizeTo(record, coordinates[record.node.axis] + delta[record.node.axis]);
      this.repositionJunctions();
      showPreviews();
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', cancel);
      target.removeEventListener('lostpointercapture', cancel);
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      for (const record of records) record.divider.classList.remove('resizing');
      junction?.classList.remove('dragging', 'snap-ready');
      document.body.classList.remove(draggingClass);
      clearPreviews();
      this.cancel = null;
    };
    const cancel = () => {
      cleanup();
      for (const [record, ratio] of original) {
        record.node.ratio = ratio;
        record.update();
      }
      this.rebuildJunctions();
    };
    const finish = next => {
      if (next.pointerId !== event.pointerId) return;
      if (next.type !== 'pointerup') {
        cancel();
        return;
      }
      // Apply the final pointer coordinate too, even if no last move event was delivered.
      move(next);
      cleanup();
      if (!moved) {
        this.rebuildJunctions();
        return;
      }
      let merged = false;
      for (const { record, side } of candidates.reverse()) {
        if (!containsNode(this.dock.tree, record.node)) continue;
        this.dock.collapseSplit(record.node, side, { x: next.clientX, y: next.clientY });
        merged = true;
      }
      if (merged) this.dock.render();
      else this.rebuildJunctions();
      this.dock.onChange(this.dock.serialize());
    };
    this.cancel = cancel;
    for (const record of records) record.divider.classList.add('resizing');
    junction?.classList.add('dragging');
    document.body.classList.add(draggingClass);
    target.setPointerCapture(event.pointerId);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', cancel);
    target.addEventListener('lostpointercapture', cancel);
  }
}
