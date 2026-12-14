// Fenêtres holographiques murales : activité en direct, tâches, horloge, tableau blanc.
// Rendu dans un canvas 2D appliqué en texture (net, léger, compatible avec la coupe des murs).
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { agentColor, toolLabel, useOffice } from '../state/store';
import type { HoloSlot } from '../types';

const W = 1024;

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

function frame(ctx: CanvasRenderingContext2D, w: number, h: number, title: string) {
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(6, 30, 44, 0.78)');
  g.addColorStop(1, 'rgba(3, 14, 24, 0.62)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(120, 230, 255, 0.9)';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  // Coins accentués
  ctx.fillStyle = '#9ff0ff';
  for (const [x, y] of [[6, 6], [w - 30, 6], [6, h - 10], [w - 30, h - 10]]) ctx.fillRect(x, y, 24, 4);
  ctx.font = '600 34px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#bff6ff';
  ctx.fillText(title, 30, 52);
  ctx.fillStyle = 'rgba(160, 240, 255, 0.35)';
  ctx.fillRect(30, 66, w - 60, 2);
}

function scanlines(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  ctx.fillStyle = 'rgba(160, 240, 255, 0.05)';
  for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
  const sweep = ((t * 120) % (h + 80)) - 40;
  const g = ctx.createLinearGradient(0, sweep - 30, 0, sweep + 30);
  g.addColorStop(0, 'rgba(160,240,255,0)'); g.addColorStop(0.5, 'rgba(160,240,255,0.10)'); g.addColorStop(1, 'rgba(160,240,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, sweep - 30, w, 60);
}

const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function clip(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}

const drawActivity: Draw = (ctx, w, h) => {
  const s = useOffice.getState();
  frame(ctx, w, h, 'ACTIVITÉ EN DIRECT');
  ctx.font = '26px "Segoe UI", system-ui, sans-serif';
  const lines = s.activity.slice(0, 9);
  if (!lines.length) { ctx.fillStyle = '#7fb9c6'; ctx.fillText('En attente des premiers événements…', 30, 110); }
  lines.forEach((l, i) => {
    const y = 108 + i * 44;
    const a = s.agents.find((x) => x.id === l.agent);
    ctx.fillStyle = '#6fa8b6'; ctx.fillText(fmtTime(l.ts), 30, y);
    let x = 170;
    if (a) {
      ctx.fillStyle = agentColor(a, s.agents.indexOf(a));
      ctx.fillText(a.name, x, y);
      x += ctx.measureText(a.name).width + 14;
    }
    ctx.fillStyle = '#d9fbff';
    ctx.fillText(clip(ctx, l.text, w - x - 30), x, y);
  });
};

const drawTasks: Draw = (ctx, w, h) => {
  const s = useOffice.getState();
  frame(ctx, w, h, 'TÂCHES DE L’ÉQUIPE');
  const cols = ['EN COURS', 'EN ATTENTE', 'TERMINÉ'];
  const colW = (w - 60) / 3;
  ctx.font = '600 22px "Segoe UI", system-ui, sans-serif';
  cols.forEach((c, i) => { ctx.fillStyle = '#8fe3ff'; ctx.fillText(c, 30 + i * colW, 100); });
  ctx.font = '21px "Segoe UI", system-ui, sans-serif';
  const card = (col: number, row: number, color: string, title: string, sub: string) => {
    const x = 30 + col * colW, y = 118 + row * 78;
    if (y > h - 70) return;
    ctx.fillStyle = 'rgba(140, 230, 255, 0.10)'; ctx.fillRect(x, y, colW - 18, 66);
    ctx.fillStyle = color; ctx.fillRect(x, y, 6, 66);
    ctx.fillStyle = '#e6fdff'; ctx.fillText(clip(ctx, title, colW - 44), x + 16, y + 28);
    ctx.fillStyle = '#8ab9c4'; ctx.fillText(clip(ctx, sub, colW - 44), x + 16, y + 54);
  };
  let a = 0, b = 0;
  s.agents.forEach((ag, i) => {
    const rt = s.runtime[ag.id];
    if (!rt) return;
    if (rt.status === 'working' || rt.status === 'thinking' || rt.status === 'speaking') {
      card(0, a++, agentColor(ag, i), ag.name, rt.tool ? toolLabel(rt.tool) : rt.status === 'speaking' ? 'rédige sa réponse' : 'réfléchit');
    } else if (rt.status === 'waiting' || rt.status === 'error') {
      card(1, b++, '#ff5a4d', ag.name, rt.status === 'waiting' ? 'autorisation requise' : 'erreur à examiner');
    }
  });
  s.completed.slice(0, 5).forEach((c, i) => {
    const ag = s.agents.find((x) => x.id === c.agent);
    card(2, i, '#55d6a5', ag?.name ?? c.agent, c.text);
  });
};

const drawClock: Draw = (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(6, 30, 44, 0.7)';
  ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2 - 8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#8fe3ff'; ctx.lineWidth = 6; ctx.stroke();
  const d = new Date();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#dffbff';
  ctx.font = '700 190px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), w / 2, h / 2 + 40);
  ctx.font = '42px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#8fe3ff';
  ctx.fillText(d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), w / 2, h / 2 + 120);
  ctx.font = '34px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#6fa8b6';
  ctx.fillText('Prochain cron : —', w / 2, h / 2 + 190);
  ctx.textAlign = 'start';
};

const drawWhiteboard: Draw = (ctx, w, h) => {
  const s = useOffice.getState();
  frame(ctx, w, h, 'TABLEAU BLANC');
  ctx.font = '28px "Segoe UI", system-ui, sans-serif';
  if (s.meeting) {
    ctx.fillStyle = '#ffe08a'; ctx.fillText('Réunion en cours', 30, 116);
    ctx.fillStyle = '#d9fbff';
    s.agents.forEach((a, i) => { if (i < 7) ctx.fillText(`• ${a.name} — ${a.role}`, 30, 162 + i * 40); });
  } else {
    ctx.fillStyle = '#9cd2dc';
    ctx.fillText('Appuie sur ❗ pour réunir l’équipe.', 30, 116);
    ctx.fillText('Les schémas des agents s’afficheront ici.', 30, 160);
  }
};

const DRAWERS: Record<string, { draw: Draw; aspect: number; every: number }> = {
  activity: { draw: drawActivity, aspect: 0.53, every: 0.25 },
  kanban: { draw: drawTasks, aspect: 0.62, every: 0.3 },
  clock: { draw: drawClock, aspect: 1, every: 1 },
  whiteboard: { draw: drawWhiteboard, aspect: 0.66, every: 0.5 },
};

function HoloPanel({ slot }: { slot: HoloSlot }) {
  const spec = DRAWERS[slot.default] ?? DRAWERS.activity;
  const { canvas, ctx, texture, material } = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = Math.round(W * spec.aspect);
    const ctx = canvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({
      map: texture, transparent: true, toneMapped: false, side: THREE.DoubleSide, depthWrite: false,
    });
    return { canvas, ctx, texture, material };
  }, [spec]);
  const acc = useRef(99);
  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...slot.normal)), [slot.normal]);
  const pos = useMemo(() => new THREE.Vector3(...slot.pos).addScaledVector(new THREE.Vector3(...slot.normal), 0.06), [slot]);

  useFrame((state, dt) => {
    acc.current += dt;
    material.opacity = 0.9 + Math.sin(state.clock.elapsedTime * 3.1) * 0.04 + (Math.random() < 0.004 ? -0.3 : 0);
    if (acc.current < spec.every) return;
    acc.current = 0;
    spec.draw(ctx, canvas.width, canvas.height, state.clock.elapsedTime);
    if (slot.default !== 'clock') scanlines(ctx, canvas.width, canvas.height, state.clock.elapsedTime);
    texture.needsUpdate = true;
  });

  const [w] = slot.size; // la hauteur suit le format du contenu
  return (
    <mesh position={pos} quaternion={quat} material={material} renderOrder={5}>
      <planeGeometry args={[w, slot.default === 'clock' ? w : w * spec.aspect]} />
    </mesh>
  );
}

export function Holograms() {
  const slots = useOffice((s) => s.map?.holoSlots ?? []);
  return <>{slots.map((s) => <HoloPanel key={s.id} slot={s} />)}</>;
}
