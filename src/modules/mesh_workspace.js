import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { derivativeStencils, sampleSurfaceProperty } from './property_shading.js';

const ids = [
  'mesh-canvas', 'mesh-capture', 'mesh-frame', 'mesh-source', 'mesh-selection',
  'mesh-properties', 'mesh-position', 'mesh-curvature', 'mesh-marking', 'mesh-material',
  'mesh-mark-color', 'mesh-mark', 'mesh-unmark', 'mesh-base-color', 'mesh-roughness'
];

export class MeshWorkspace {
  constructor(viewport, captureFrame) {
    this.viewport = viewport;
    this.captureFrame = captureFrame;
    this.ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
    this.canvas = this.ui['mesh-canvas'];
    this.mode = 'vertex';
    this.selected = null;
    this.modes = [...document.querySelectorAll('[data-mesh-mode]')];
    this.fields = [...this.ui['mesh-position'].querySelectorAll('input')];
    this.modes.forEach(button => button.addEventListener('click', () => {
      this.mode = button.dataset.meshMode;
      if (this.verticesDisplay) this.verticesDisplay.visible = this.mode === 'vertex';
      for (const option of this.modes) {
        option.classList.toggle('active', option === button);
        option.setAttribute('aria-pressed', String(option === button));
      }
      this.select(null);
    }));
    this.ui['mesh-capture'].addEventListener('click', () => {
      if (this.data && !this.confirmReplace) {
        this.confirmReplace = true;
        this.status('再次点击以替换当前网格');
        return;
      }
      this.capture();
    });
    this.ui['mesh-frame'].addEventListener('click', () => this.frame());
    this.ui['mesh-position'].addEventListener('submit', event => {
      event.preventDefault();
      if (this.mode !== 'vertex' || this.selected === null) return;
      const point = this.fields.map(field => field.valueAsNumber);
      if (!point.every(value => Number.isFinite(Math.fround(value)))) return;
      this.data.positions.splice(this.selected * 3, 3, point[0], point[2], point[1]);
      this.confirmReplace = false;
      this.updateMesh();
      this.select(this.selected);
    });
    this.ui['mesh-mark'].addEventListener('click', () => this.mark(this.ui['mesh-mark-color'].value));
    this.ui['mesh-unmark'].addEventListener('click', () => this.mark(null));
    for (const id of ['mesh-base-color', 'mesh-roughness']) {
      this.ui[id].addEventListener('input', () => {
        this.data.color = this.ui['mesh-base-color'].value;
        this.data.roughness = this.ui['mesh-roughness'].valueAsNumber;
        this.confirmReplace = false;
        this.material.roughness = this.data.roughness;
        this.paintFaces();
        this.refresh();
      });
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    this.load();
  }

  initScene() {
    if (this.renderer) return;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.canvas.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x53627a, 2.2));
    const light = new THREE.DirectionalLight(0xffffff, 2.2);
    light.position.set(4, 8, 3);
    this.scene.add(light);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 10000);
    this.camera.position.set(8, 7, 10);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.refresh());
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
    });
    this.wireMaterial = new THREE.LineBasicMaterial({ color: 0x334157, transparent: true, opacity: 0.6 });
    this.ray = new THREE.Raycaster();
    const target = this.renderer.domElement;
    let down;
    target.addEventListener('pointerdown', event => {
      down = event.button === 0 ? [event.clientX, event.clientY] : null;
    });
    target.addEventListener('pointerup', event => {
      if (event.button === 0 && down && Math.hypot(event.clientX - down[0], event.clientY - down[1]) < 5) this.pick(event);
      down = null;
    });
    target.addEventListener('pointercancel', () => { down = null; });
  }

  show() {
    this.initScene();
    if (!this.data) this.capture();
    else if (!this.mesh) this.updateMesh(true);
    this.resize();
    if (this.mesh && !this.framed) this.frame();
  }

  capture() {
    this.confirmReplace = false;
    this.captureFrame();
    const geometry = this.viewport.plotMesh?.geometry;
    if (!geometry?.index) {
      this.status('当前函数没有可捕获的网格');
      return;
    }
    const surface = this.viewport.surfaceCache;
    this.load({
      positions: Array.from(geometry.attributes.position.array),
      indices: Array.from(geometry.index.array),
      grid: surface ? [surface.columns, surface.rows] : null,
      color: this.ui['mesh-base-color'].defaultValue,
      roughness: 0.65,
      marks: {}
    });
  }

  status(message) { this.ui['mesh-source'].textContent = message; }

  load(data) {
    this.confirmReplace = false;
    this.clearObjects();
    this.framed = false;
    this.data = null;
    const colorValid = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
    if (Array.isArray(data?.positions) && data.positions.length <= 61000 && data.positions.length >= 9 &&
        data.positions.length % 3 === 0 && data.positions.every(value => Number.isFinite(Math.fround(value))) &&
        Array.isArray(data.indices) && data.indices.length <= 118000 && data.indices.length >= 3 &&
        data.indices.length % 3 === 0 && data.indices.every(index =>
          Number.isInteger(index) && index >= 0 && index < data.positions.length / 3)) {
      const grid = Array.isArray(data.grid) && data.grid.length === 2 &&
        data.grid.every(value => Number.isInteger(value) && value >= 2) &&
        (data.grid[0] + 1) * (data.grid[1] + 1) * 3 === data.positions.length ? [...data.grid] : null;
      const marks = Object.fromEntries(Object.entries(data.marks || {}).filter(([key, value]) =>
        /^(vertex|edge|face):\d+(,\d+)?$/.test(key) && colorValid(value)));
      this.data = {
        positions: [...data.positions], indices: [...data.indices], grid, marks,
        color: colorValid(data.color) ? data.color : '#667d9d',
        roughness: Number.isFinite(data.roughness) ? THREE.MathUtils.clamp(data.roughness, 0, 1) : 0.65
      };
      this.ui['mesh-base-color'].value = this.data.color;
      this.ui['mesh-roughness'].value = this.data.roughness;
      this.status('当前帧的独立网格');
      if (this.renderer) this.updateMesh(true);
    } else {
      this.ui['mesh-base-color'].value = this.ui['mesh-base-color'].defaultValue;
      this.status('');
    }
    this.select(null);
  }

  serialize() { return this.data ? structuredClone(this.data) : null; }

  clearObjects() {
    for (const name of ['mesh', 'wire', 'faceHighlight', 'edgeHighlight', 'vertexHighlight', 'markedEdges', 'markedVertices', 'verticesDisplay']) {
      const object = this[name];
      if (!object) continue;
      object.removeFromParent();
      object.geometry.dispose();
      if (name !== 'mesh' && name !== 'wire') object.material.dispose();
      this[name] = null;
    }
  }

  updateMesh(frame = false) {
    this.clearObjects();
    const { positions, indices, roughness } = this.data;
    const indexed = new THREE.BufferGeometry();
    indexed.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    indexed.setIndex(indices);
    indexed.computeVertexNormals();
    const geometry = indexed.toNonIndexed();
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(indices.length * 3), 3));
    this.material.roughness = roughness;
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.wire = new THREE.LineSegments(new THREE.WireframeGeometry(indexed), this.wireMaterial);
    indexed.dispose();
    this.verticesDisplay = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)),
      new THREE.PointsMaterial({ color: 0xa4bad5, size: 2.7, sizeAttenuation: false })
    );
    this.verticesDisplay.visible = this.mode === 'vertex';
    this.scene.add(this.mesh, this.wire, this.verticesDisplay);
    this.curvatures = null;
    this.paintFaces();
    this.drawMarks();
    if (frame) this.frame();
    this.refresh();
  }

  paintFaces() {
    const { indices, marks, color } = this.data;
    const attr = this.mesh.geometry.getAttribute('color');
    const base = new THREE.Color(color), tint = new THREE.Color();
    for (let face = 0; face < indices.length / 3; face++) {
      const mark = marks[`face:${face}`];
      tint.copy(base);
      if (mark) tint.set(mark);
      for (let i = 0; i < 3; i++) attr.setXYZ(face * 3 + i, tint.r, tint.g, tint.b);
    }
    attr.needsUpdate = true;
  }

  vertices(type, value) {
    if (type === 'vertex') return [value];
    if (type === 'edge') return String(value).split(',').map(Number);
    return this.data.indices.slice(value * 3, value * 3 + 3);
  }

  point(index) { return new THREE.Vector3().fromArray(this.data.positions, index * 3); }

  drawMarks() {
    for (const name of ['markedEdges', 'markedVertices']) {
      const object = this[name];
      if (object) {
        object.removeFromParent();
        object.geometry.dispose();
        object.material.dispose();
      }
    }
    const buffers = { vertex: [[], []], edge: [[], []] };
    for (const [key, color] of Object.entries(this.data.marks)) {
      const [type, id] = key.split(':');
      if (type === 'face') continue;
      const vertices = this.vertices(type, type === 'vertex' ? Number(id) : id);
      if (vertices.length !== (type === 'edge' ? 2 : 1) ||
          !vertices.every(index => Number.isInteger(index) && index >= 0 && index * 3 < this.data.positions.length)) continue;
      const [coords, colors] = buffers[type];
      const tint = new THREE.Color(color);
      for (const index of vertices) {
        coords.push(...this.point(index));
        colors.push(tint.r, tint.g, tint.b);
      }
    }
    const geometry = ([positions, colors]) => {
      const result = new THREE.BufferGeometry();
      result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      result.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      return result;
    };
    this.markedEdges = new THREE.LineSegments(geometry(buffers.edge), new THREE.LineBasicMaterial({ vertexColors: true }));
    this.markedVertices = new THREE.Points(geometry(buffers.vertex), new THREE.PointsMaterial({
      vertexColors: true, size: 7, sizeAttenuation: false
    }));
    this.scene.add(this.markedEdges, this.markedVertices);
  }

  mark(color) {
    if (this.selected === null) return;
    this.confirmReplace = false;
    this.status('当前帧的独立网格');
    const key = `${this.mode}:${this.selected}`;
    if (color) this.data.marks[key] = color;
    else delete this.data.marks[key];
    this.paintFaces();
    this.drawMarks();
    this.refresh();
  }

  pick(event) {
    if (!this.mesh) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2
    ), this.camera);
    const [hit] = this.ray.intersectObject(this.mesh);
    if (!hit) {
      this.select(null);
      return;
    }
    const indices = this.vertices('face', hit.faceIndex);
    if (this.mode === 'face') {
      this.select(hit.faceIndex);
    } else if (this.mode === 'vertex') {
      this.select(indices.reduce((nearest, index) =>
        this.point(index).distanceToSquared(hit.point) < this.point(nearest).distanceToSquared(hit.point) ? index : nearest));
    } else {
      const sides = [[indices[0], indices[1]], [indices[1], indices[2]], [indices[2], indices[0]]];
      const distance = ([a, b]) => new THREE.Line3(this.point(a), this.point(b))
        .closestPointToPoint(hit.point, true, new THREE.Vector3()).distanceToSquared(hit.point);
      const closest = sides.reduce((a, b) => distance(a) <= distance(b) ? a : b);
      this.select(closest.sort((a, b) => a - b).join(','));
    }
  }

  select(value) {
    this.selected = value;
    this.confirmReplace = false;
    if (this.data) this.status('当前帧的独立网格');
    const active = value !== null;
    this.ui['mesh-properties'].hidden = !active;
    this.ui['mesh-position'].hidden = !active || this.mode !== 'vertex';
    this.ui['mesh-material'].disabled = !this.data;
    this.ui['mesh-marking'].disabled = !active;
    this.ui['mesh-frame'].disabled = !this.data;
    const label = this.ui['mesh-selection'];
    label.hidden = active;
    if (active) this.inspect();
    this.highlight();
    this.refresh();
  }

  inspect() {
    const vertices = this.vertices(this.mode, this.selected);
    const center = vertices.reduce((sum, index) => sum.add(this.point(index)), new THREE.Vector3())
      .divideScalar(vertices.length);
    const values = [center.x, center.z, center.y];
    values.forEach((value, index) => {
      document.getElementById(`mesh-${'xyz'[index]}`).textContent = value.toFixed(5);
      this.fields[index].value = Number(value.toPrecision(8));
    });
    if (this.data.grid && !this.curvatures) {
      const [columns, rows] = this.data.grid;
      const size = this.data.positions.length / 3;
      this.curvatures = new Float64Array(size);
      sampleSurfaceProperty({
        values: this.curvatures, samples: this.data.positions, valid: new Uint8Array(size).fill(1),
        columns, rows, uStencils: derivativeStencils(columns), vStencils: derivativeStencils(rows)
      }, 'gaussian');
    }
    const finite = this.curvatures ? vertices.map(index => this.curvatures[index]).filter(Number.isFinite) : [];
    this.ui['mesh-curvature'].textContent = finite.length
      ? (finite.reduce((sum, value) => sum + value, 0) / finite.length).toPrecision(5) : '—';
  }

  highlight() {
    for (const name of ['faceHighlight', 'edgeHighlight', 'vertexHighlight']) {
      const object = this[name];
      if (!object) continue;
      object.removeFromParent();
      object.geometry.dispose();
      object.material.dispose();
      this[name] = null;
    }
    if (this.selected === null) return;
    const points = this.vertices(this.mode, this.selected).map(index => this.point(index));
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const color = 0xff9e63;
    const name = `${this.mode}Highlight`;
    if (this.mode === 'vertex') {
      this[name] = new THREE.Points(geometry, new THREE.PointsMaterial({
        color, size: 10, sizeAttenuation: false, depthTest: false
      }));
    } else if (this.mode === 'edge') {
      this[name] = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, depthTest: false }));
    } else {
      this[name] = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color, side: THREE.DoubleSide, transparent: true, opacity: 0.58, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
      }));
    }
    this[name].renderOrder = 2;
    this.scene.add(this[name]);
  }

  frame() {
    if (!this.mesh || !this.canvas.clientHeight) return;
    this.framed = true;
    const geometry = this.mesh.geometry;
    geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere;
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const fit = Math.max(radius, 0.5) * 1.18 / Math.min(1, this.camera.aspect);
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction, fit / Math.sin(THREE.MathUtils.degToRad(21)));
    this.camera.far = Math.max(100, fit * 12);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  resize() {
    if (!this.renderer || !this.canvas.clientWidth || !this.canvas.clientHeight) return;
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.refresh();
  }

  refresh() {
    if (!this.renderer || !this.canvas.clientWidth) return;
    const light = document.documentElement.dataset.theme === 'light';
    this.scene.background ??= new THREE.Color();
    this.scene.background.setHex(light ? 0xf0f2f5 : 0x11161f);
    this.renderer.render(this.scene, this.camera);
  }
}
