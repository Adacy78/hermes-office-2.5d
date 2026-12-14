// Caméras : vue 2.5D isométrique (orbite + panoramique) et vue POV 1re personne (joystick, clavier, souris).
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { CameraControls } from '@react-three/drei';
import * as THREE from 'three';
import { currentSeatId, useOffice } from '../state/store';
import { EYE_HEIGHT, live } from '../state/live';
import { collidables, cutPlane, ensureBVH } from './OfficeModel';

const keys = new Set<string>();
function isTyping() {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { if (!isTyping()) keys.add(e.code); });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
}

/** Axe de déplacement : clavier (codes physiques → ZQSD en AZERTY, WASD en QWERTY) + joystick. */
function moveInput() {
  const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + live.joy.y;
  const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + live.joy.x;
  const sprint = live.sprint || keys.has('ShiftLeft') || keys.has('ShiftRight');
  return { fwd: THREE.MathUtils.clamp(fwd, -1, 1), strafe: THREE.MathUtils.clamp(strafe, -1, 1), sprint };
}

export function CameraRig() {
  const view = useOffice((s) => s.view);
  const wallCut = useOffice((s) => s.settings.wallCut);
  const cutHeight = useOffice((s) => s.settings.cutHeight);
  useEffect(() => {
    cutPlane.constant = view === 'iso' && wallCut ? cutHeight : 1000;
  }, [view, wallCut, cutHeight]);
  return view === 'iso' ? <IsoControls /> : <PovControls />;
}

function IsoControls() {
  const ref = useRef<CameraControls>(null);
  const map = useOffice((s) => s.map);
  const { camera } = useThree();

  useEffect(() => {
    const c = ref.current;
    if (!c || !map) return;
    const [tx, , tz] = map.cameraTarget;
    (camera as THREE.PerspectiveCamera).fov = 32;
    camera.updateProjectionMatrix();
    c.setLookAt(tx + 30, 52, tz + 52, tx, 0, tz, false);
    c.setBoundary(new THREE.Box3(new THREE.Vector3(map.bounds.min[0], -1, map.bounds.min[2]), new THREE.Vector3(map.bounds.max[0], 1, map.bounds.max[2])));
  }, [map, camera]);

  const tmp = useRef({ fwd: new THREE.Vector3(), right: new THREE.Vector3(), target: new THREE.Vector3() }).current;
  useFrame((_, dt) => {
    const c = ref.current;
    if (!c) return;
    // Centrage demandé sur un agent (double-clic, carrousel…).
    const req = live.focusRequest;
    if (req) {
      live.focusRequest = null;
      const head = live.heads[req.agentId];
      if (head) { c.moveTo(head.x, 0, head.z, true); c.dollyTo(50, true); }
    }
    if (isTyping()) return;
    const { fwd, strafe, sprint } = moveInput();
    if (!fwd && !strafe) return;
    camera.getWorldDirection(tmp.fwd);
    tmp.fwd.y = 0; tmp.fwd.normalize();
    tmp.right.set(-tmp.fwd.z, 0, tmp.fwd.x);
    const speed = (sprint ? 40 : 22) * dt;
    c.getTarget(tmp.target);
    c.moveTo(tmp.target.x + (tmp.fwd.x * fwd + tmp.right.x * strafe) * speed, 0,
      tmp.target.z + (tmp.fwd.z * fwd + tmp.right.z * strafe) * speed, false);
  });

  return (
    <CameraControls
      ref={ref}
      makeDefault
      minDistance={14}
      maxDistance={95}
      minPolarAngle={0.08 * Math.PI}
      maxPolarAngle={0.44 * Math.PI}
      dollySpeed={0.6}
      smoothTime={0.18}
    />
  );
}

const RADIUS = 1.0;
const ray = new THREE.Raycaster();
(ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;

function blocked(x: number, z: number, dx: number, dz: number) {
  const len = Math.hypot(dx, dz);
  if (len < 1e-5) return false;
  const dir = new THREE.Vector3(dx / len, 0, dz / len);
  for (const h of [1.1, 3.4, 5.0]) {
    ray.set(new THREE.Vector3(x, h, z), dir);
    ray.far = len + RADIUS;
    if (ray.intersectObjects(collidables, false).length) return true;
  }
  return false;
}

const DOWN = new THREE.Vector3(0, -1, 0);
/** Un point est libre si, vu du dessus, on tombe sur le sol (pas sur un meuble) et qu'aucun mur n'est collé. */
function standable(x: number, z: number) {
  ray.set(new THREE.Vector3(x, 7.6, z), DOWN);
  ray.far = 10;
  const hit = ray.intersectObjects(collidables, false)[0];
  if (!hit || hit.point.y > 0.35) return false;
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2;
    if (blocked(x, z, Math.sin(ang) * 0.3, Math.cos(ang) * 0.3)) return false;
  }
  return true;
}

/** Emplacement libre autour d'un siège, de préférence face à l'agent, à distance de conversation. */
function standSpotNear(sx: number, sz: number, fx: number, fz: number) {
  const front = Math.atan2(fx, fz);
  // De côté d'abord (l'écran et la cloison masquent l'agent de face), dans l'angle que sa tête peut suivre.
  const order = [60, -60, 90, -90, 35, -35, 0, 120, -120, 150, -150, 180];
  for (const r of [3.8, 4.8, 6.2, 7.6]) {
    for (const deg of order) {
      const ang = front + (deg * Math.PI) / 180;
      const x = sx + Math.sin(ang) * r, z = sz + Math.cos(ang) * r;
      if (standable(x, z)) return { x, z, yaw: Math.atan2(x - sx, z - sz) }; // on regarde vers l'agent
    }
  }
  return null;
}

function PovControls() {
  const { camera, gl } = useThree();
  const map = useOffice((s) => s.map);
  const st = useRef({ x: 0, z: 0, yaw: 0, pitch: -0.08, bob: 0, ready: false });

  useEffect(() => {
    ensureBVH();
    const s = st.current;
    if (!map) return;
    (camera as THREE.PerspectiveCamera).fov = 70;
    camera.updateProjectionMatrix();
    // Départ : dans le hall d'entrée, ou devant l'agent sélectionné s'il y en a un.
    const state = useOffice.getState();
    const sel = state.selection[0];
    const seat = sel ? map.seats.find((x) => x.id === currentSeatId(state, sel)) : undefined;
    const spot = seat ? standSpotNear(seat.pos[0], seat.pos[2], seat.facing[0], seat.facing[1]) : null;
    if (spot) {
      s.x = spot.x; s.z = spot.z; s.yaw = spot.yaw;
    } else {
      s.x = map.spawn.user.pos[0]; s.z = map.spawn.user.pos[2]; s.yaw = Math.PI; // regarde vers +Z (l'intérieur)
    }
    s.pitch = -0.12;
    s.ready = true;
  }, [map, camera]);

  // Souris (pointeur verrouillé) et glisser tactile sur la moitié droite de l'écran.
  useEffect(() => {
    const el = gl.domElement;
    const s = st.current;
    const sens = () => 0.0022 * useOffice.getState().settings.lookSensitivity;
    const inv = () => (useOffice.getState().settings.invertY ? -1 : 1);
    const coarse = matchMedia('(pointer: coarse)').matches;
    const onClick = () => {
      if (coarse || document.pointerLockElement === el) return;
      // Certains contextes intégrés refusent le verrouillage : on reste alors en glisser-souris.
      Promise.resolve(el.requestPointerLock?.()).catch(() => undefined);
    };
    const onMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== el) return;
      s.yaw -= e.movementX * sens();
      s.pitch = THREE.MathUtils.clamp(s.pitch - e.movementY * sens() * inv(), -1.2, 1.2);
    };
    let touchId: number | null = null; let lx = 0; let ly = 0;
    const onDown = (e: PointerEvent) => {
      // Tactile : moitié droite de l'écran. Souris sans verrouillage possible : glisser n'importe où.
      if (e.pointerType === 'touch' && e.clientX < innerWidth / 2) return;
      if (e.pointerType === 'mouse' && document.pointerLockElement === el) return;
      touchId = e.pointerId; lx = e.clientX; ly = e.clientY;
    };
    const onTouchMove = (e: PointerEvent) => {
      if (e.pointerId !== touchId) return;
      s.yaw -= (e.clientX - lx) * sens() * 1.6;
      s.pitch = THREE.MathUtils.clamp(s.pitch - (e.clientY - ly) * sens() * 1.6 * inv(), -1.2, 1.2);
      lx = e.clientX; ly = e.clientY;
    };
    const onUp = (e: PointerEvent) => { if (e.pointerId === touchId) touchId = null; };
    el.addEventListener('click', onClick);
    document.addEventListener('mousemove', onMove);
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onTouchMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('click', onClick);
      document.removeEventListener('mousemove', onMove);
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onTouchMove);
      window.removeEventListener('pointerup', onUp);
      if (document.pointerLockElement === el) document.exitPointerLock();
    };
  }, [gl]);

  useFrame((_, dtRaw) => {
    const s = st.current;
    if (!s.ready) return;
    const dt = Math.min(dtRaw, 0.05);
    const { fwd, strafe, sprint } = isTyping() ? { fwd: 0, strafe: 0, sprint: false } : moveInput();
    const speed = (sprint ? 11 : 6) * dt;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const dx = (fx * fwd + rx * strafe) * speed;
    const dz = (fz * fwd + rz * strafe) * speed;
    // Glissement le long des murs : on teste chaque axe séparément.
    if (dx && !blocked(s.x, s.z, dx, 0)) s.x += dx;
    if (dz && !blocked(s.x, s.z, 0, dz)) s.z += dz;
    const moving = Math.abs(fwd) + Math.abs(strafe) > 0.05;
    s.bob += moving ? dt * (sprint ? 13 : 9) : 0;
    camera.position.set(s.x, EYE_HEIGHT + (moving ? Math.sin(s.bob) * 0.06 : 0), s.z);
    camera.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
    live.userPos.set(s.x, EYE_HEIGHT, s.z);
  });

  return null;
}
