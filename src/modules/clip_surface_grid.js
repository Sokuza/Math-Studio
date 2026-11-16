// Coordinates in samples are stored in Three.js X, height, Y order.
// Kept pure so the standalone Three.js export can use the same tessellator.
export function clipSurfaceGrid(samples, scores, columns, rows, scoreAt, heightAt) {
  const positions = [], triangles = [], sources = [];
  const crossings = new Map();
  const mapped = new Int32Array(scores.length).fill(-1);
  const inside = score => Number.isFinite(score) && score >= 0;
  const add = (x, height, y, a, b, t) => {
    if (!Number.isFinite(Math.fround(height))) return -1;
    const index = positions.length / 3;
    positions.push(x, height, y);
    sources.push(a, b, t);
    return index;
  };
  const use = index => {
    if (mapped[index] === -1) {
      const p = 3 * index;
      mapped[index] = add(samples[p], samples[p + 1], samples[p + 2], index, index, 0);
    }
    return mapped[index];
  };
  const intersect = (entry, exit) => {
    const edge = Math.min(entry, exit) * scores.length + Math.max(entry, exit);
    if (crossings.has(edge)) return crossings.get(edge);
    if (scores[entry] === 0) {
      const index = use(entry);
      crossings.set(edge, index);
      return index;
    }
    const a = 3 * entry, b = 3 * exit;
    const x1 = samples[a], y1 = samples[a + 2];
    const dx = samples[b] - x1, dy = samples[b + 2] - y1;
    let lo = 0, hi = 1;
    for (let n = 0; n < 12; n++) {
      const mid = (lo + hi) / 2;
      if (inside(scoreAt(x1 + dx * mid, y1 + dy * mid))) lo = mid;
      else hi = mid;
    }
    const x = x1 + dx * lo, y = y1 + dy * lo;
    const index = add(x, heightAt(x, y), y, entry, exit, lo);
    crossings.set(edge, index);
    return index;
  };

  const clipped = [];
  const emit = (a, b, c) => {
    if (a >= 0 && b >= 0 && c >= 0 && a !== b && b !== c && c !== a) triangles.push(a, b, c);
  };
  const clipTriangle = (a, b, c) => {
    const ia = inside(scores[a]), ib = inside(scores[b]), ic = inside(scores[c]);
    if (ia && ib && ic) {
      emit(use(a), use(b), use(c));
      return;
    }
    if (!ia && !ib && !ic) return;
    clipped.length = 0;
    if (ic !== ia) clipped.push(ic ? intersect(c, a) : intersect(a, c));
    if (ia) clipped.push(use(a));
    if (ia !== ib) clipped.push(ia ? intersect(a, b) : intersect(b, a));
    if (ib) clipped.push(use(b));
    if (ib !== ic) clipped.push(ib ? intersect(b, c) : intersect(c, b));
    if (ic) clipped.push(use(c));
    for (let i = 1; i + 1 < clipped.length; i++) emit(clipped[0], clipped[i], clipped[i + 1]);
  };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const a = row * (columns + 1) + col, b = a + 1;
      const c = a + columns + 1, d = c + 1;
      clipTriangle(a, c, b);
      clipTriangle(b, c, d);
    }
  }
  // Remove isolated samples on an exact boundary or a singular height.
  const remap = new Int32Array(positions.length / 3).fill(-1);
  const compact = [], references = [];
  for (let n = 0; n < triangles.length; n++) {
    const index = triangles[n];
    if (remap[index] === -1) {
      remap[index] = compact.length / 3;
      const p = index * 3;
      compact.push(positions[p], positions[p + 1], positions[p + 2]);
      references.push(sources[p], sources[p + 1], sources[p + 2]);
    }
    triangles[n] = remap[index];
  }
  return { positions: compact, indices: triangles, sources: references };
}
