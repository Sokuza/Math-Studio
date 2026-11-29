const densityModes = new Set(['standard', 'compact']);

function makeButton(label, action, disabled = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'panel-settings-item';
  button.setAttribute('role', 'menuitem');
  button.textContent = label;
  button.dataset.panelAction = action;
  button.disabled = disabled;
  return button;
}

export class WorkspacePanelSettings {
  constructor(dock, { onChange = () => {} } = {}) {
    this.dock = dock;
    this.onChange = onChange;
    this.density = {};
    this.menu = document.createElement('div');
    this.menu.className = 'panel-settings-menu';
    this.menu.setAttribute('role', 'menu');
    this.menu.setAttribute('aria-label', '面板设置');
    this.menu.hidden = true;
    document.body.append(this.menu);

    dock.root.addEventListener('dockrender', () => {
      this.close();
      this.attach();
    });
    this.menu.addEventListener('click', event => {
      const item = event.target.closest('[data-panel-action]');
      if (item && !item.disabled) this.invoke(item.dataset.panelAction);
    });
    this.menu.addEventListener('keydown', event => this.menuKey(event));
    document.addEventListener('pointerdown', event => {
      if (this.menu.hidden || this.menu.contains(event.target) || this.trigger?.contains(event.target)) return;
      this.close();
    }, true);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || this.menu.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      this.close(true);
    });
    window.addEventListener('resize', () => this.position());
    window.addEventListener('blur', () => this.close());
    this.attach();
  }

  attach() {
    for (const stack of this.dock.root.querySelectorAll('.dock-stack')) {
      if (stack.querySelector(':scope > .dock-header-actions')) continue;
      const body = stack.querySelector(':scope > .dock-body');
      if (!body) continue;
      const actions = document.createElement('div');
      actions.className = 'dock-header-actions';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'panel-settings-button';
      button.textContent = '⚙';
      button.title = '面板设置';
      button.setAttribute('aria-label', '面板设置');
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      actions.append(button);
      // Keep the tablist first and the body last for the dock's keyboard handling.
      stack.insertBefore(actions, body);
      button.addEventListener('pointerdown', event => event.stopPropagation());
      button.addEventListener('click', () => {
        if (!this.menu.hidden && this.trigger === button) this.close(true);
        else this.open(stack, button);
      });
      button.addEventListener('keydown', event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        this.open(stack, button, event.key === 'ArrowUp');
      });
    }
    this.applyDensity();
  }

  context() {
    if (!this.stack?.isConnected || !this.dock.root.contains(this.stack)) return null;
    const group = this.dock.stackElements.get(this.stack);
    if (!group?.panels.includes(group.active)) return null;
    return { group, id: group.active };
  }

  open(stack, trigger, last = false) {
    this.close();
    this.stack = stack;
    this.trigger = trigger;
    const context = this.context();
    if (!context) return;
    const { group, id } = context;
    const index = group.panels.indexOf(id);
    const multiple = group.panels.length > 1 && !this.dock.focused;
    const density = this.density[id] || 'standard';
    const items = [
      makeButton(this.dock.focused ? '恢复面板布局' : '最大化面板', 'maximize'),
      makeButton('当前标签左移', 'left', !multiple || index === 0),
      makeButton('当前标签右移', 'right', !multiple || index === group.panels.length - 1),
      makeButton('拆分到右侧', 'split-right', !multiple),
      makeButton('拆分到下方', 'split-bottom', !multiple),
      makeButton('回到内容起始位置', 'scroll-start')
    ];
    for (const [mode, label] of [['standard', '标准密度'], ['compact', '紧凑密度']]) {
      const option = makeButton(label, `density-${mode}`);
      option.setAttribute('role', 'menuitemradio');
      option.setAttribute('aria-checked', String(density === mode));
      items.push(option);
    }
    items.push(makeButton('重置工作区布局', 'reset'));
    this.menu.replaceChildren(...items);
    this.menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    this.position();
    const available = items.filter(item => !item.disabled);
    (last ? available.at(-1) : available[0]).focus({ preventScroll: true });
  }

  close(focus = false) {
    const trigger = this.trigger;
    this.menu.hidden = true;
    trigger?.setAttribute('aria-expanded', 'false');
    this.stack = this.trigger = null;
    if (focus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  position() {
    if (this.menu.hidden) return;
    if (!this.trigger?.isConnected) {
      this.close();
      return;
    }
    const margin = 6;
    const trigger = this.trigger.getBoundingClientRect();
    const menu = this.menu.getBoundingClientRect();
    const x = Math.max(margin, Math.min(innerWidth - menu.width - margin, trigger.right - menu.width));
    let y = trigger.bottom + 4;
    if (y + menu.height + margin > innerHeight) y = trigger.top - menu.height - 4;
    y = Math.max(margin, Math.min(innerHeight - menu.height - margin, y));
    this.menu.style.left = `${x}px`;
    this.menu.style.top = `${y}px`;
  }

  menuKey(event) {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape', 'Tab'];
    if (!keys.includes(event.key)) return;
    event.stopPropagation();
    if (event.key === 'Tab') {
      this.close(true);
      return;
    }
    event.preventDefault();
    if (event.key === 'Escape') {
      this.close(true);
      return;
    }
    const buttons = [...this.menu.querySelectorAll('button:not(:disabled)')];
    const current = buttons.indexOf(document.activeElement);
    if (event.key === 'Enter' || event.key === ' ') {
      if (current >= 0) buttons[current].click();
      return;
    }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  }

  invoke(action) {
    const context = this.context();
    if (!context) {
      this.close();
      return;
    }
    const { group, id } = context;
    const index = group.panels.indexOf(id);
    const multiple = group.panels.length > 1 && !this.dock.focused;
    this.close(true);
    if (action === 'maximize') {
      document.body.classList.remove('focus-3d');
      this.dock.focus(this.dock.focused ? null : id);
      this.onChange();
    } else if ((action === 'left' || action === 'right') && multiple) {
      if (action === 'left' && index > 0) {
        this.dock.movePanel(id, { target: group, zone: 'center', before: group.panels[index - 1] });
      } else if (action === 'right' && index < group.panels.length - 1) {
        this.dock.movePanel(id, { target: group, zone: 'center', before: group.panels[index + 2] });
      }
    } else if ((action === 'split-right' || action === 'split-bottom') && multiple) {
      this.dock.movePanel(id, { target: group, zone: action === 'split-right' ? 'right' : 'bottom' });
    } else if (action === 'scroll-start') {
      const panel = this.dock.panels.get(id)?.element;
      if (panel) {
        for (const element of [panel, ...panel.querySelectorAll('*')]) {
          if (element.scrollTop) element.scrollTop = 0;
          if (element.scrollLeft) element.scrollLeft = 0;
        }
      }
    } else if (action.startsWith('density-')) {
      const mode = action.slice('density-'.length);
      if (densityModes.has(mode)) {
        if (mode === 'standard') delete this.density[id];
        else this.density[id] = mode;
        this.applyDensity();
        this.onChange();
      }
    } else if (action === 'reset') {
      document.body.classList.remove('focus-3d');
      this.restore(null);
      this.dock.reset();
    }
    // Layout changes create new header buttons but retain the existing panel content.
    const panel = this.dock.panels.get(id)?.element;
    panel?.closest('.dock-stack')?.querySelector('.panel-settings-button')?.focus({ preventScroll: true });
  }

  applyDensity() {
    for (const [id, { element }] of this.dock.panels) {
      if (this.density[id] === 'compact') element.dataset.panelDensity = 'compact';
      else element.removeAttribute('data-panel-density');
    }
  }

  serialize() {
    return { density: { ...this.density } };
  }

  restore(value) {
    this.close();
    this.density = {};
    for (const id of this.dock.panels.keys()) {
      if (value?.density?.[id] === 'compact') this.density[id] = 'compact';
    }
    this.applyDensity();
  }
}
