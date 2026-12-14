// Chargement d'un GLB (Draco + WebP) et extraction des sommets en coordonnées monde.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';

export async function loadScene(glbPath) {
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
  return io.read(glbPath);
}

/** Retourne [{ name, positions: Float32Array (x,y,z monde) }] pour chaque nœud portant un mesh. */
export function worldVertices(doc) {
  const out = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    const chunks = [];
    const indexChunks = [];
    let base = 0;
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const n = pos.getCount();
      const ind = prim.getIndices();
      const idxArr = ind ? Array.from(ind.getArray(), (v) => v + base) : Array.from({ length: n }, (_, i) => i + base);
      indexChunks.push(idxArr);
      base += n;
      const arr = new Float32Array(n * 3);
      const v = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        pos.getElement(i, v);
        arr[i * 3] = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12];
        arr[i * 3 + 1] = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13];
        arr[i * 3 + 2] = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
      }
      chunks.push(arr);
    }
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const positions = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { positions.set(c, o); o += c.length; }
    out.push({ name: node.getName(), positions, indices: Uint32Array.from(indexChunks.flat()) });
  }
  return out;
}

/**
 * Regroupe des sommets en objets distincts par occupation d'une grille XZ
 * (union-find sur les cellules voisines). Sert à « dé-fusionner » des meshes
 * joints par matériau (ex. toutes les chaises en un seul mesh).
 */
export function clusterXZ(positions, { cell = 0.3, minVerts = 30, yMin = -Infinity, yMax = Infinity, keepVerts = false } = {}) {
  const cells = new Map();
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y < yMin || y > yMax) continue;
    const key = `${Math.floor(positions[i] / cell)},${Math.floor(positions[i + 2] / cell)}`;
    let c = cells.get(key);
    if (!c) { c = []; cells.set(key, c); }
    c.push(i);
  }
  const keys = [...cells.keys()];
  const idx = new Map(keys.map((k, i) => [k, i]));
  const parent = keys.map((_, i) => i);
  const find = (a) => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  for (const k of keys) {
    const [cx, cz] = k.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const j = idx.get(`${cx + dx},${cz + dz}`);
      if (j !== undefined) parent[find(idx.get(k))] = find(j);
    }
  }
  const groups = new Map();
  keys.forEach((k, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(...cells.get(k));
  });
  const clusters = [];
  for (const verts of groups.values()) {
    if (verts.length < minVerts) continue;
    let sx = 0, sy = 0, sz = 0;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const i of verts) {
      for (let a = 0; a < 3; a++) {
        const v = positions[i + a];
        if (v < min[a]) min[a] = v;
        if (v > max[a]) max[a] = v;
      }
      sx += positions[i]; sy += positions[i + 1]; sz += positions[i + 2];
    }
    const n = verts.length;
    // Centre des sommets « hauts » (dossier d'une chaise) → donne l'orientation.
    const yCut = min[1] + 0.8 * (max[1] - min[1]);
    let tx = 0, tz = 0, tn = 0;
    for (const i of verts) if (positions[i + 1] >= yCut) { tx += positions[i]; tz += positions[i + 2]; tn++; }
    clusters.push({
      count: n,
      center: [sx / n, sy / n, sz / n],
      min, max,
      top: tn ? [tx / tn, tz / tn] : null,
      ...(keepVerts ? { verts } : {}),
    });
  }
  return clusters.sort((a, b) => b.count - a.count);
}

/** Statistiques (centre, bornes, centre du haut) d'un sous-ensemble de sommets. */
export function statsOf(positions, verts) {
  let sx = 0, sy = 0, sz = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const i of verts) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
    sx += positions[i]; sy += positions[i + 1]; sz += positions[i + 2];
  }
  const n = verts.length;
  const yCut = min[1] + 0.8 * (max[1] - min[1]);
  let tx = 0, tz = 0, tn = 0;
  for (const i of verts) if (positions[i + 1] >= yCut) { tx += positions[i]; tz += positions[i + 2]; tn++; }
  return { count: n, center: [sx / n, sy / n, sz / n], min, max, top: tn ? [tx / tn, tz / tn] : null };
}

/** Coupe un groupe trop large en k sous-groupes le long de son axe principal (k-moyennes 1D). */
export function splitAlongAxis(positions, verts, k, axis) {
  const vals = verts.map((i) => positions[i + axis]);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  let centers = Array.from({ length: k }, (_, j) => lo + ((j + 0.5) * (hi - lo)) / k);
  let groups = [];
  for (let iter = 0; iter < 20; iter++) {
    groups = centers.map(() => []);
    verts.forEach((i, n) => {
      let best = 0;
      for (let j = 1; j < k; j++) if (Math.abs(vals[n] - centers[j]) < Math.abs(vals[n] - centers[best])) best = j;
      groups[best].push(i);
    });
    centers = groups.map((g, j) => (g.length ? g.reduce((s, i) => s + positions[i + axis], 0) / g.length : centers[j]));
  }
  return groups.filter((g) => g.length);
}
