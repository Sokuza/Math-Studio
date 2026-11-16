import * as THREE from 'three';

const extent = 350;
const defaults = {
  enabled: true,
  floor: true,
  orthoGrid: true,
  axes: [true, true, false],
  cursor: true,
  cursorPosition: [0, 0, 0],
  spacing: 1,
  subdivisions: 5,
  opacity: 0.44,
  wireMode: 'off',
  wireOpacity: 0.55
};

// Intersect a ray for each viewport pixel with the active guide plane.
// An orthographic ray can extend behind the near plane without changing its projection.
const gridVertex = `
  uniform mat4 clipToWorld;
  varying vec3 rayNear;
  varying vec3 rayFar;

  void main() {
    vec4 nearPoint = clipToWorld * vec4(position.xy, -1.0, 1.0);
    vec4 farPoint = clipToWorld * vec4(position.xy, 1.0, 1.0);
    rayNear = nearPoint.xyz / nearPoint.w;
    rayFar = farPoint.xyz / farPoint.w;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const gridFragment = `
  varying vec3 rayNear;
  varying vec3 rayFar;
  uniform mat4 worldToClip;
  uniform vec3 guideNormal;
  uniform vec3 firstDirection;
  uniform vec3 secondDirection;
  uniform bool orthographic;
  uniform bool showGrid;
  uniform vec3 tint;
  uniform vec3 firstTint;
  uniform vec3 secondTint;
  uniform vec2 shownAxes;
  uniform float spacing;
  uniform float subdivisions;
  uniform float opacity;

  vec2 coverage(vec2 coordinate, vec2 width) {
    vec2 relative = abs(coordinate) / width;
    return 1.0 - smoothstep(vec2(0.15), vec2(1.0), relative);
  }

  float gridLine(vec2 point, vec2 pointWidth, float stepSize) {
    vec2 coordinate = point / stepSize;
    vec2 width = max(pointWidth / stepSize, vec2(0.00001));
    vec2 lines = coverage(fract(coordinate + 0.5) - 0.5, width)
      * (1.0 - smoothstep(vec2(0.13), vec2(0.5), width));
    return max(lines.x, lines.y);
  }

  void main() {
    vec3 ray = rayFar - rayNear;
    float denominator = dot(ray, guideNormal);
    float stableDenominator = (denominator >= 0.0 ? 1.0 : -1.0)
      * max(abs(denominator), 0.00001);
    float t = -dot(rayNear, guideNormal) / stableDenominator;
    vec3 worldPoint = rayNear + ray * clamp(t, -8.0, 8.0);
    vec2 point = vec2(dot(worldPoint, firstDirection), dot(worldPoint, secondDirection));
    vec2 pointWidth = max(fwidth(point), vec2(0.00001));

    if (abs(denominator) < 0.00001 || (!orthographic && (t <= 0.0 || t >= 1.0))) discard;

    float major = showGrid ? gridLine(point, pointWidth, spacing) : 0.0;
    float minor = showGrid && subdivisions > 1.0 ? gridLine(point, pointWidth, spacing / subdivisions) : 0.0;
    float gridAlpha = max(major, minor * 0.29) * opacity;
    vec2 axisAlpha = coverage(point.yx, pointWidth.yx) * shownAxes * 0.85;
    float fade = orthographic
      ? 1.0 - smoothstep(4.0, 8.0, abs(t))
      : (1.0 - smoothstep(0.65, 1.0, t)) * smoothstep(0.0, 0.0003, t);
    float axis = max(axisAlpha.x, axisAlpha.y);
    float alpha = axis + gridAlpha * (1.0 - axis);
    if (alpha * fade < 0.004) discard;

    vec3 axisTint = axisAlpha.x >= axisAlpha.y ? firstTint : secondTint;
    vec4 clip = worldToClip * vec4(worldPoint, 1.0);
    gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(mix(tint, axisTint, axis / alpha), alpha * fade);
    #include <colorspace_fragment>
  }
`;

const axisColors = [0xb84a62, 0x4d9e55, 0x5086cc];
const axisDirections = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 1, 0)
];
const floorAxes = [0, 1];
const frontAxes = [0, 2];
const sideAxes = [1, 2];

export class ViewportGuides {
  constructor(scene) {
    this.group = new THREE.Group();
    this.direction = new THREE.Vector3();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: gridVertex,
      fragmentShader: gridFragment,
      uniforms: {
        clipToWorld: { value: new THREE.Matrix4() },
        worldToClip: { value: new THREE.Matrix4() },
        guideNormal: { value: this.plane.normal },
        firstDirection: { value: axisDirections[0] },
        secondDirection: { value: axisDirections[1] },
        orthographic: { value: false },
        showGrid: { value: defaults.floor },
        tint: { value: new THREE.Color(0x787878) },
        firstTint: { value: new THREE.Color(axisColors[0]) },
        secondTint: { value: new THREE.Color(axisColors[1]) },
        shownAxes: { value: new THREE.Vector2() },
        spacing: { value: defaults.spacing },
        subdivisions: { value: defaults.subdivisions },
        opacity: { value: defaults.opacity }
      },
      transparent: true,
      depthWrite: false
    }));
    this.grid.renderOrder = 1;
    this.grid.frustumCulled = false;
    this.grid.onBeforeRender = (_renderer, _scene, camera) => {
      const uniforms = this.grid.material.uniforms;
      uniforms.clipToWorld.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      uniforms.worldToClip.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      uniforms.orthographic.value = camera.isOrthographicCamera === true;
    };
    this.group.add(this.grid);

    this.axes = axisDirections.map((axis, index) => {
      const geometry = new THREE.BufferGeometry().setFromPoints([
        axis.clone().multiplyScalar(-extent), axis.clone().multiplyScalar(extent)
      ]);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({
        color: axisColors[index], transparent: true, opacity: 0.85, depthWrite: false
      }));
      line.renderOrder = 2;
      this.group.add(line);
      return line;
    });

    this.cursor = new THREE.Sprite(new THREE.SpriteMaterial({
      map: createCursorTexture(),
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
      toneMapped: false
    }));
    this.cursor.renderOrder = 10;
    this.group.add(this.cursor);
    scene.add(this.group);
    this.configure();
  }

  configure(settings = {}) {
    const finite = (key, min, max) => Number.isFinite(settings[key])
      ? THREE.MathUtils.clamp(settings[key], min, max) : defaults[key];
    this.settings = {
      enabled: settings.enabled !== false,
      floor: settings.floor !== false,
      orthoGrid: settings.orthoGrid !== false,
      axes: defaults.axes.map((value, index) => typeof settings.axes?.[index] === 'boolean' ? settings.axes[index] : value),
      cursor: settings.cursor !== false,
      cursorPosition: Array.isArray(settings.cursorPosition) && settings.cursorPosition.length === 3 &&
        settings.cursorPosition.every(Number.isFinite) ? [...settings.cursorPosition] : [...defaults.cursorPosition],
      spacing: finite('spacing', 0.01, 100),
      subdivisions: Math.round(finite('subdivisions', 1, 10)),
      opacity: finite('opacity', 0, 1),
      wireMode: ['off', 'overlay', 'only'].includes(settings.wireMode) ? settings.wireMode : 'off',
      wireOpacity: finite('wireOpacity', 0, 1)
    };

    this.group.visible = this.settings.enabled;
    this.cursor.visible = this.settings.cursor;
    this.grid.material.uniforms.spacing.value = this.settings.spacing;
    this.grid.material.uniforms.subdivisions.value = this.settings.subdivisions;
    this.grid.material.uniforms.opacity.value = this.settings.opacity;
    this.setCursorPosition(this.settings.cursorPosition);
  }

  setCursorPosition([x, y, z]) {
    this.settings.cursorPosition = [x, y, z];
    this.cursor.position.set(x, z, y);
  }

  setLightTheme(light) {
    this.grid.material.uniforms.tint.value.setHex(light ? 0x808080 : 0x787878);
  }

  update(camera, height) {
    camera.getWorldDirection(this.direction);
    const normal = this.plane.normal.set(0, 1, 0);
    let planeAxes = floorAxes;
    const aligned = camera.isOrthographicCamera && (
      Math.abs(this.direction.x) > 0.99999 ||
      Math.abs(this.direction.y) > 0.99999 ||
      Math.abs(this.direction.z) > 0.99999
    );
    if (aligned && Math.abs(this.direction.z) > 0.99999) {
      planeAxes = frontAxes;
      normal.set(0, 0, 1);
    } else if (aligned && Math.abs(this.direction.x) > 0.99999) {
      planeAxes = sideAxes;
      normal.set(1, 0, 0);
    }
    const uniforms = this.grid.material.uniforms;
    const [first, second] = planeAxes;
    const axes = this.settings.axes;
    const showGrid = aligned ? this.settings.orthoGrid : this.settings.floor;
    uniforms.showGrid.value = showGrid;
    uniforms.shownAxes.value.set(Number(axes[first]), Number(axes[second]));
    if (this.planeAxes !== planeAxes) {
      uniforms.firstTint.value.setHex(axisColors[first]);
      uniforms.secondTint.value.setHex(axisColors[second]);
      uniforms.firstDirection.value = axisDirections[first];
      uniforms.secondDirection.value = axisDirections[second];
      this.planeAxes = planeAxes;
    }
    this.grid.visible = showGrid || axes[first] || axes[second];
    // Axes in the guide plane share its depth and continuous projection.
    this.axes.forEach((axis, index) => { axis.visible = axes[index] && index !== first && index !== second; });
    const size = 2 * 34 / (Math.max(1, height) * camera.projectionMatrix.elements[5]);
    this.cursor.scale.set(size, size, 1);
  }
}

function createCursorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64, 64);
  ctx.beginPath();
  ctx.moveTo(-53, 0);
  ctx.lineTo(53, 0);
  ctx.moveTo(0, -53);
  ctx.lineTo(0, 53);
  ctx.moveTo(39, 0);
  ctx.arc(0, 0, 39, 0, 2 * Math.PI);
  ctx.strokeStyle = '#181818';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = '#eee';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.lineWidth = 6;
  for (let index = 0; index < 8; index++) {
    ctx.beginPath();
    ctx.arc(0, 0, 39, index * Math.PI / 4, (index + 1) * Math.PI / 4);
    ctx.strokeStyle = index % 2 ? '#fcfcfc' : '#ed4b4e';
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
