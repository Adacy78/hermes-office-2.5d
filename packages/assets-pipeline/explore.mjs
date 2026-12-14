// Exploration : vue de dessus (carte des hauteurs) + regroupement des meshes fusionnés.
// Usage : node explore.mjs <scene.glb> <dossier_sortie>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadScene, worldVertices, clusterXZ } from './lib/scene.mjs';
import { encodePNG } from './lib/png.mjs';

const [glb, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const doc = await loadScene(glb);
const nodes = worldVertices(doc); // « Cube » = murs + sol extérieur géant (±162), découpé par le cadrage

// Vue de dessus : x ∈ [-20, 21], z ∈ [-16, 17], 20 px par unité.
const X0 = -20, X1 = 21, Z0 = -16, Z1 = 17, S = 20;
const W = (X1 - X0) * S, H = (Z1 - Z0) * S;
const hmax = new Float32Array(W * H).fill(-1);
const owner = new Int16Array(W * H).fill(-1);
const plot = (x, z, y, ni) => {
  const px = Math.floor((x - X0) * S), pz = Math.floor((z - Z0) * S);
  if (px < 0 || pz < 0 || px >= W || pz >= H) return;
  const k = pz * W + px;
  if (y > hmax[k]) { hmax[k] = y; owner[k] = ni; }
};
nodes.forEach((n, ni) => {
  const p = n.positions, ix = n.indices;
  // Arêtes des triangles (les murs verticaux deviennent des lignes vues de dessus).
  for (let t = 0; t + 2 < ix.length; t += 3) {
    const tri = [ix[t], ix[t + 1], ix[t + 2]];
    const ymax = Math.max(...tri.map((v) => p[v * 3 + 1]));
    for (let e = 0; e < 3; e++) {
      const a = tri[e] * 3, b = tri[(e + 1) % 3] * 3;
      const len = Math.hypot(p[b] - p[a], p[b + 2] - p[a + 2]);
      const steps = Math.max(1, Math.ceil(len * S));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        plot(p[a] + (p[b] - p[a]) * f, p[a + 2] + (p[b + 2] - p[a + 2]) * f, ymax, ni);
      }
    }
  }
});
const highlight = new Set(['Executive office chair', 'seat', 'seat.back', 'head rest', 'cover', 'Leg', 'Apple iMac']);
const rgb = new Uint8Array(W * H * 3);
for (let k = 0; k < W * H; k++) {
  const h = hmax[k];
  if (h < 0) { rgb.set([20, 20, 28], k * 3); continue; }
  const g = Math.min(255, 60 + h * 25);
  const name = nodes[owner[k]]?.name;
  if (highlight.has(name)) rgb.set([255, 80, 60], k * 3);
  else if (h > 6) rgb.set([120, 220, 255], k * 3); // murs / cloisons pleine hauteur
  else if (h > 2.4 && h < 3.2) rgb.set([200, 170, 90], k * 3); // plans de travail / tables
  else rgb.set([g, g, g], k * 3);
}
// Grille tous les 2 unités (repères), axes en bleu.
for (let x = X0; x <= X1; x += 2) for (let z = 0; z < H; z++) {
  const px = (x - X0) * S; if (px < W) rgb.set(x === 0 ? [60, 120, 255] : [45, 45, 70], (z * W + px) * 3);
}
for (let z = Z0; z <= Z1; z += 2) for (let x = 0; x < W; x++) {
  const pz = (z - Z0) * S; if (pz < H) rgb.set(z === 0 ? [60, 120, 255] : [45, 45, 70], (pz * W + x) * 3);
}
writeFileSync(join(outDir, 'topdown.png'), encodePNG(W, H, rgb));

// Regroupements par nœud fusionné.
const report = {};
for (const n of nodes) {
  const clusters = clusterXZ(n.positions, { cell: 0.25, minVerts: 20 });
  report[n.name] = clusters.map((c) => ({
    n: c.count,
    c: c.center.map((v) => +v.toFixed(2)),
    size: [0, 1, 2].map((a) => +(c.max[a] - c.min[a]).toFixed(2)),
    top: c.top?.map((v) => +v.toFixed(2)),
  }));
}
writeFileSync(join(outDir, 'clusters.json'), JSON.stringify(report, null, 1));
console.log('OK', W, 'x', H, 'nodes', nodes.length);
for (const [name, cl] of Object.entries(report)) console.log(name.padEnd(40), cl.length, 'groupe(s)');
