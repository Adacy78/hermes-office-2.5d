// Navmesh (Recast/Detour) : calcul des chemins de marche des agents dans le bureau.
import * as THREE from 'three';
import { init, importNavMesh, NavMeshQuery } from 'recast-navigation';

export const nav = {
  ready: false,
  query: null as NavMeshQuery | null,
};

const HALF = { x: 3, y: 0.5, z: 3 };

export async function loadNavMesh(url: string) {
  await init();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`navmesh introuvable (${res.status})`);
  const { navMesh } = importNavMesh(new Uint8Array(await res.arrayBuffer()));
  nav.query = new NavMeshQuery(navMesh);
  nav.ready = true;
}

/** Chemin praticable entre deux points du sol, ou `null` si aucun chemin complet n'existe. */
export function findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] | null {
  const q = nav.query;
  if (!q) return null;
  const a = q.findClosestPoint({ x: from.x, y: 0, z: from.z }, { halfExtents: HALF });
  const b = q.findClosestPoint({ x: to.x, y: 0, z: to.z }, { halfExtents: HALF });
  if (!a.success || !b.success) return null;
  const r = q.computePath(a.point, b.point, { halfExtents: HALF });
  const last = r.path[r.path.length - 1];
  if (!r.success || !last || Math.hypot(last.x - b.point.x, last.z - b.point.z) > 0.6) return null;
  return r.path.map((p) => new THREE.Vector3(p.x, 0, p.z));
}
