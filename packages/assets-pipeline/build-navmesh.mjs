// Génère la navmesh (zones où l'on peut marcher) d'une carte, avec Recast/Detour.
// Usage : node build-navmesh.mjs <scene.glb> <map.json> <navmesh.bin> [debug.png]
import { readFileSync, writeFileSync } from 'node:fs';
import { init, exportNavMesh, getNavMeshPositionsAndIndices, NavMeshQuery } from 'recast-navigation';
import { generateSoloNavMesh } from 'recast-navigation/generators';
import { loadScene, worldVertices } from './lib/scene.mjs';
import { createTopdown } from './lib/topdown.mjs';

const [glbPath, mapPath, outPath, debugPng] = process.argv.slice(2);
const map = JSON.parse(readFileSync(mapPath, 'utf-8'));
await init();

// 1) Géométrie d'entrée : tous les triangles situés dans l'emprise du bureau.
const { min, max } = map.bounds;
const inside = (x, z) => x >= min[0] - 0.5 && x <= max[0] + 0.5 && z >= min[2] - 0.5 && z <= max[2] + 0.5;
// Les chaises sont mobiles (on les tire pour s'asseoir) : on les exclut, sinon leurs pieds
// forment des îlots qui bloquent l'accès aux sièges.
const MOVABLE = new Set(['Executive office chair', 'seat', 'seat.back', 'head rest', 'armrest', 'base.001',
  'lift mechanism', 'screw', 'screws', 'cover', 'Joint', 'Leg', 'Screw']);
const positions = [];
const indices = [];
for (const node of worldVertices(await loadScene(glbPath))) {
  if (MOVABLE.has(node.name)) continue;
  const p = node.positions, ix = node.indices;
  for (let t = 0; t + 2 < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    if (!inside((p[a] + p[b] + p[c]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3)) continue;
    for (const v of [a, b, c]) {
      indices.push(positions.length / 3);
      positions.push(p[v], p[v + 1], p[v + 2]);
    }
  }
}
console.log(`Géométrie : ${indices.length / 3} triangles`);

// 2) Paramètres Recast en unités de scène (3,2 u = 1 m). Valeurs « vx » = en voxels.
const cs = 0.12, ch = 0.1;
const upm = map.unitsPerMeter;
const config = {
  cs, ch,
  walkableSlopeAngle: 40,
  walkableHeight: Math.ceil((1.75 * upm) / ch), // ~1,75 m sous plafond/bureau
  walkableClimb: Math.floor((0.18 * upm) / ch), // marche de ~18 cm (seuils de porte)
  walkableRadius: Math.ceil((0.22 * upm) / cs), // demi-largeur d'épaules ~22 cm
  maxEdgeLen: 40, maxSimplificationError: 1.2, minRegionArea: 12, mergeRegionArea: 30,
  maxVertsPerPoly: 6, detailSampleDist: 6, detailSampleMaxError: 1,
};
// Liaisons hors navmesh pour les passages étroits déclarés dans la carte.
config.offMeshConnections = (map.passages ?? []).map((p) => ({
  startPosition: { x: p.from[0], y: p.from[1], z: p.from[2] },
  endPosition: { x: p.to[0], y: p.to[1], z: p.to[2] },
  radius: 1.0, bidirectional: true,
}));
const res = generateSoloNavMesh(positions, indices, config);
if (!res.success) { console.error('Échec de génération', res.error); process.exit(1); }
const { navMesh } = res;
writeFileSync(outPath, Buffer.from(exportNavMesh(navMesh)));

// 3) Vérification : chaque siège doit être accessible depuis l'entrée.
const query = new NavMeshQuery(navMesh);
const half = { x: 3, y: 0.5, z: 3 };
const spawn = map.spawn.user.pos;
const startPt = query.findClosestPoint({ x: spawn[0], y: 0, z: spawn[2] }, { halfExtents: half }).point;
let ok = 0;
const unreachable = [];
const pathsForDebug = [];
for (const s of map.seats) {
  const end = query.findClosestPoint({ x: s.pos[0], y: 0, z: s.pos[2] }, { halfExtents: half });
  const dist = end.success ? Math.hypot(end.point.x - s.pos[0], end.point.z - s.pos[2]) : Infinity;
  const path = end.success ? query.computePath(startPt, end.point, { halfExtents: half }) : { success: false, path: [] };
  const last = path.path[path.path.length - 1];
  const reached = path.success && last && Math.hypot(last.x - end.point.x, last.z - end.point.z) < 0.5;
  if (reached && dist < 3.5) { ok++; pathsForDebug.push(path.path); } else unreachable.push(`${s.id} (accès à ${dist.toFixed(1)} u)`);
}
console.log(`Sièges accessibles : ${ok}/${map.seats.length}${unreachable.length ? ` — à revoir : ${unreachable.join(', ')}` : ''}`);
for (const it of map.interactables) {
  const end = query.findClosestPoint({ x: it.stand[0], y: 0, z: it.stand[1] }, { halfExtents: half });
  const path = query.computePath(startPt, end.point, { halfExtents: half });
  console.log(`  ${it.label.padEnd(20)} ${path.success ? 'accessible' : 'INACCESSIBLE'}`);
}

// 4) Vue de debug : surfaces marchables (vert), chemins vers les sièges (orange).
if (debugPng) {
  const [np, ni] = getNavMeshPositionsAndIndices(navMesh);
  const td = createTopdown([]);
  for (let t = 0; t + 2 < ni.length; t += 3) {
    const tri = [ni[t] * 3, ni[t + 1] * 3, ni[t + 2] * 3];
    if (Math.max(np[tri[0] + 1], np[tri[1] + 1], np[tri[2] + 1]) > 1) continue; // ignore les plateaux de tables
    // Remplissage grossier du triangle par échantillonnage barycentrique.
    for (let u = 0; u <= 1; u += 0.05) for (let v = 0; v + u <= 1; v += 0.05) {
      const w = 1 - u - v;
      td.dot(np[tri[0]] * u + np[tri[1]] * v + np[tri[2]] * w, np[tri[0] + 2] * u + np[tri[1] + 2] * v + np[tri[2] + 2] * w, 1, [40, 150, 80]);
    }
  }
  for (const path of pathsForDebug) for (let i = 1; i < path.length; i++) td.line(path[i - 1].x, path[i - 1].z, path[i].x, path[i].z, [255, 160, 40]);
  for (const s of map.seats) td.dot(s.pos[0], s.pos[2], 4, [255, 70, 70]);
  writeFileSync(debugPng, td.png());
}
