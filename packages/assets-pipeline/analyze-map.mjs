// Génère map.json (postes, zones, emplacements) à partir d'une scène GLB et de sa config.
// Usage : node analyze-map.mjs <scene.glb> <map.json> [config.mjs] [debug.png]
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadScene, worldVertices, clusterXZ, statsOf, splitAlongAxis } from './lib/scene.mjs';
import { createTopdown } from './lib/topdown.mjs';

const [glbPath, outPath, cfgPath = './maps/studio-bureau.config.mjs', debugPng] = process.argv.slice(2);
const cfg = (await import(pathToFileURL(resolve(cfgPath)).href)).default;
const doc = await loadScene(glbPath);
const nodes = worldVertices(doc);
const byName = Object.fromEntries(nodes.map((n) => [n.name, n]));
const r2 = (v) => Math.round(v * 100) / 100;

const zoneAt = (x, z) => cfg.zones.find(({ rect: [x0, z0, x1, z1] }) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
const yawOf = (fx, fz) => Math.atan2(fx, fz); // three.js : yaw 0 = regard vers +Z

// 1) Chaises de bureau / réunion / accueil (mesh fusionné → groupes → découpe des groupes doubles).
const chairs = [];
{
  const src = byName[cfg.seatSources.chairs];
  for (const c of clusterXZ(src.positions, { cell: 0.25, minVerts: 200, keepVerts: true })) {
    const sx = c.max[0] - c.min[0], sz = c.max[2] - c.min[2];
    const long = Math.max(sx, sz);
    const parts = long > 3.6 ? splitAlongAxis(src.positions, c.verts, Math.round(long / 2.5), sx > sz ? 0 : 2) : [c.verts];
    for (const verts of parts) {
      const s = statsOf(src.positions, verts);
      let fx = s.center[0] - s.top[0], fz = s.center[2] - s.top[1];
      const len = Math.hypot(fx, fz) || 1;
      chairs.push({ x: s.center[0], z: s.center[2], fx: fx / len, fz: fz / len, seatY: s.min[1] + 1.8 });
    }
  }
}
// 2) Fauteuil de direction + chaises visiteurs (assise et dossier dans deux meshes séparés).
{
  const { seat, back } = cfg.seatSources.directorSeats;
  const seats = clusterXZ(byName[seat].positions, { cell: 0.25, minVerts: 200 });
  const backs = clusterXZ(byName[back].positions, { cell: 0.25, minVerts: 100 });
  for (const s of seats) {
    const b = backs.reduce((best, cur) =>
      Math.hypot(cur.center[0] - s.center[0], cur.center[2] - s.center[2]) <
      Math.hypot(best.center[0] - s.center[0], best.center[2] - s.center[2]) ? cur : best);
    let fx = s.center[0] - b.center[0], fz = s.center[2] - b.center[2];
    const len = Math.hypot(fx, fz) || 1;
    chairs.push({ x: s.center[0], z: s.center[2], fx: fx / len, fz: fz / len, seatY: s.max[1], director: true });
  }
}
// 3) Chaises longues (orientées vers l'extérieur, +X).
const lounges = clusterXZ(byName[cfg.seatSources.lounges].positions, { cell: 0.25, minVerts: 200 })
  .map((c) => ({ x: c.center[0], z: c.center[2], fx: 1, fz: 0, seatY: c.max[1], lounge: true }));

// Typage par zone + identifiants lisibles.
const prefix = { open_space: 'OS', accueil: 'ACC', reunion: 'REU', direction: 'DIR', terrasse: 'TER' };
const counters = {};
const seats = [...chairs, ...lounges]
  .map((c) => ({ ...c, zone: zoneAt(c.x, c.z)?.id ?? 'inconnue' }))
  .sort((a, b) => a.zone.localeCompare(b.zone) || a.z - b.z || a.x - b.x)
  .map((c) => {
    let type = 'desk';
    if (c.lounge) type = 'lounge';
    else if (c.zone === 'reunion') type = 'meeting';
    else if (c.zone === 'accueil') type = 'reception';
    else if (c.director) type = c.fx < 0 ? 'desk' : 'visitor'; // le fauteuil fait face aux visiteurs
    const p = type === 'visitor' ? 'VIS' : prefix[c.zone] ?? 'S';
    counters[p] = (counters[p] ?? 0) + 1;
    return {
      id: `${p}-${counters[p]}`,
      type,
      zone: c.zone,
      pos: [r2(c.x), 0, r2(c.z)],
      seatHeight: r2(c.seatY),
      yaw: r2(yawOf(c.fx, c.fz)),
      facing: [r2(c.fx), r2(c.fz)],
    };
  });

// Écran devant chaque poste de travail + emplacements des secrétaires (côtés libres).
const workSeats = seats.filter((s) => s.type === 'desk' || s.type === 'reception');
const taken = seats.map((s) => [s.pos[0], s.pos[2]]);
for (const s of workSeats) {
  const [fx, fz] = s.facing;
  s.screen = { pos: [r2(s.pos[0] + fx * 2.3), 3.7, r2(s.pos[2] + fz * 2.3)], yaw: r2(yawOf(-fx, -fz)) };
  const right = [-fz, fx];
  s.secretarySlots = [];
  for (const side of [1, -1]) {
    for (const d of [2.3, 3.0]) {
      const x = s.pos[0] + right[0] * side * d - fx * 0.4, z = s.pos[2] + right[1] * side * d - fz * 0.4;
      const zone = zoneAt(x, z);
      const free = taken.every(([tx, tz]) => Math.hypot(tx - x, tz - z) > 1.7);
      // Marge de 1,2 unité (~40 cm) avec les murs de la zone, pour ne pas traverser une cloison.
      const m = 1.2;
      const inside = zone && x > zone.rect[0] + m && x < zone.rect[2] - m && z > zone.rect[1] + m && z < zone.rect[3] - m;
      if (inside && free) {
        // La secrétaire regarde l'agent.
        s.secretarySlots.push({ pos: [r2(x), 0, r2(z)], yaw: r2(yawOf(s.pos[0] - x, s.pos[2] - z)) });
        taken.push([x, z]);
        break;
      }
    }
  }
}

const capacity = {
  desks: workSeats.length,
  meeting: seats.filter((s) => s.type === 'meeting').length,
  visitor: seats.filter((s) => s.type === 'visitor').length,
  lounge: seats.filter((s) => s.type === 'lounge').length,
};
const map = {
  id: cfg.id,
  name: cfg.name,
  version: 1,
  generatedAt: new Date().toISOString(),
  scene: 'scene.glb',
  unitsPerMeter: cfg.unitsPerMeter,
  tier: cfg.tier,
  capacity,
  features: ['meeting_room', 'kitchen', 'terrace', 'printer', 'reception'],
  bounds: cfg.bounds,
  cameraTarget: cfg.cameraTarget,
  zones: cfg.zones,
  seats,
  interactables: cfg.interactables,
  holoSlots: cfg.holoSlots,
  spawn: cfg.spawn,
  passages: cfg.passages ?? [],
};
writeFileSync(outPath, JSON.stringify(map, null, 2));
console.log(`map.json écrit : ${seats.length} sièges`, capacity);
for (const s of seats) console.log(' ', s.id.padEnd(6), s.type.padEnd(9), s.zone.padEnd(11), 'pos', s.pos[0], s.pos[2], 'yaw', s.yaw, 'secr.', s.secretarySlots?.length ?? '-');

if (debugPng) {
  const td = createTopdown(nodes);
  for (const z of cfg.zones) td.rect(...z.rect, [255, 200, 0]);
  for (const s of seats) {
    const col = { desk: [255, 70, 70], reception: [255, 140, 0], meeting: [80, 200, 255], visitor: [180, 120, 255], lounge: [90, 230, 120] }[s.type];
    td.dot(s.pos[0], s.pos[2], 6, col);
    td.line(s.pos[0], s.pos[2], s.pos[0] + s.facing[0] * 1.6, s.pos[2] + s.facing[1] * 1.6, [255, 255, 255]);
    if (s.screen) td.dot(s.screen.pos[0], s.screen.pos[2], 3, [0, 255, 255]);
    for (const sl of s.secretarySlots ?? []) td.dot(sl.pos[0], sl.pos[2], 4, [255, 120, 220]);
  }
  for (const it of cfg.interactables) { td.dot(it.pos[0], it.pos[2], 5, [0, 255, 0]); td.dot(it.stand[0], it.stand[1], 3, [0, 160, 0]); }
  for (const h of cfg.holoSlots) td.dot(h.pos[0], h.pos[2], 5, [0, 120, 255]);
  td.dot(cfg.spawn.user.pos[0], cfg.spawn.user.pos[2], 6, [255, 255, 255]);
  writeFileSync(debugPng, td.png());
}
