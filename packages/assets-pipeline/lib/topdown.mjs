// Rendu « vue de dessus » d'une scène (arêtes des triangles, couleur selon la hauteur) pour le debug.
import { encodePNG } from './png.mjs';

export function createTopdown(nodes, { x0 = -20, x1 = 21, z0 = -16, z1 = 17, scale = 20 } = {}) {
  const W = (x1 - x0) * scale, H = (z1 - z0) * scale;
  const hmax = new Float32Array(W * H).fill(-1);
  const rgb = new Uint8Array(W * H * 3);
  const toPx = (x, z) => [Math.floor((x - x0) * scale), Math.floor((z - z0) * scale)];
  const plotH = (x, z, y) => {
    const [px, pz] = toPx(x, z);
    if (px < 0 || pz < 0 || px >= W || pz >= H) return;
    const k = pz * W + px;
    if (y > hmax[k]) hmax[k] = y;
  };
  for (const n of nodes) {
    const p = n.positions, ix = n.indices;
    for (let t = 0; t + 2 < ix.length; t += 3) {
      const tri = [ix[t], ix[t + 1], ix[t + 2]];
      const ymax = Math.max(...tri.map((v) => p[v * 3 + 1]));
      for (let e = 0; e < 3; e++) {
        const a = tri[e] * 3, b = tri[(e + 1) % 3] * 3;
        const steps = Math.max(1, Math.ceil(Math.hypot(p[b] - p[a], p[b + 2] - p[a + 2]) * scale));
        for (let s = 0; s <= steps; s++) {
          const f = s / steps;
          plotH(p[a] + (p[b] - p[a]) * f, p[a + 2] + (p[b + 2] - p[a + 2]) * f, ymax);
        }
      }
    }
  }
  for (let k = 0; k < W * H; k++) {
    const h = hmax[k];
    const c = h < 0 ? [20, 20, 28] : h > 6 ? [90, 150, 180] : [55 + h * 12, 55 + h * 12, 60 + h * 12];
    rgb.set(c.map((v) => Math.min(255, v)), k * 3);
  }
  const api = {
    dot(x, z, r, color) {
      const [cx, cz] = toPx(x, z);
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > r * r) continue;
        const px = cx + dx, pz = cz + dz;
        if (px >= 0 && pz >= 0 && px < W && pz < H) rgb.set(color, (pz * W + px) * 3);
      }
    },
    line(xa, za, xb, zb, color) {
      const steps = Math.ceil(Math.hypot(xb - xa, zb - za) * scale);
      for (let s = 0; s <= steps; s++) api.dot(xa + ((xb - xa) * s) / steps, za + ((zb - za) * s) / steps, 1, color);
    },
    rect(xa, za, xb, zb, color) {
      api.line(xa, za, xb, za, color); api.line(xb, za, xb, zb, color);
      api.line(xb, zb, xa, zb, color); api.line(xa, zb, xa, za, color);
    },
    png: () => encodePNG(W, H, rgb),
  };
  return api;
}
