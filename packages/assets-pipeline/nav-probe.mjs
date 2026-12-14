// Diagnostic : points les plus proches sur la navmesh et chemins entre lieux clés.
import { readFileSync } from 'node:fs';
import { init, importNavMesh, NavMeshQuery } from 'recast-navigation';
await init();
const { navMesh } = importNavMesh(new Uint8Array(readFileSync(process.argv[2])));
const q = new NavMeshQuery(navMesh);
const half = { x: 3, y: 0.5, z: 3 };
const P = (x, z) => q.findClosestPoint({ x, y: 0, z }, { halfExtents: half });
const pts = JSON.parse(process.argv[3]);
const fmt = (p) => `(${p.x.toFixed(1)}, ${p.y.toFixed(2)}, ${p.z.toFixed(1)})`;
for (const [name, x, z] of pts) { const r = P(x, z); console.log(name.padEnd(22), r.success ? fmt(r.point) : 'AUCUN'); }
const from = P(pts[0][1], pts[0][2]).point;
for (const [name, x, z] of pts.slice(1)) {
  const to = P(x, z).point;
  const r = q.computePath(from, to, { halfExtents: half });
  const last = r.path[r.path.length - 1];
  console.log(`chemin → ${name.padEnd(16)} ${r.success ? 'ok' : 'échec'} · ${r.path.length} pts · fin ${last ? fmt(last) : '-'} · atteint ${last && Math.hypot(last.x - to.x, last.z - to.z) < 0.5}`);
}
