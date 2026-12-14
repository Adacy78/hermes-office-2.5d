// Agents incarnés : placement aux postes, transitions, regard vers l'interlocuteur,
// étiquettes, bulles, gyrophare d'approbation et secrétaires (sous-agents).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { agentColor, currentSeatId, toolLabel, useOffice } from '../state/store';
import { live } from '../state/live';
import type { AgentInfo, AgentRuntime, MapManifest, Seat, Secretary } from '../types';
import { labelPortal } from './labelPortal';
import { findPath, nav } from './navigation';
import { type Activity, Body, type BodyDrive, type Pose, useBodyMaterials } from './Body';

// Agents présents au premier chargement : déjà à leur poste. Ceux qui apparaissent ensuite
// (recrues, figurants réactivés) entrent par la porte et marchent jusqu'à leur bureau.
const knownAgents = new Set<string>();
let firstRosterAt = 0;

export function Agents() {
  const map = useOffice((s) => s.map);
  const agents = useOffice((s) => s.agents);
  if (!map) return null;
  const now = Date.now();
  if (!firstRosterAt && agents.length) firstRosterAt = now;
  return (
    <>
      {agents.map((a, i) => {
        const arriving = !knownAgents.has(a.id) && now - firstRosterAt > 3000;
        knownAgents.add(a.id);
        return <AgentAvatar key={a.id} agent={a} index={i} map={map} arriving={arriving} />;
      })}
    </>
  );
}

function roomAt(map: MapManifest, x: number, z: number) {
  return map.zones.find(({ rect: [x0, z0, x1, z1] }) => x >= x0 && x <= x1 && z >= z0 && z <= z1)?.room;
}

interface Placement { key: string; pos: THREE.Vector3; yaw: number; pose: Pose; seatHeight: number; seat?: Seat }

function placementFor(map: MapManifest, seatId: string | undefined, index: number): Placement {
  const seat = seatId ? map.seats.find((s) => s.id === seatId) : undefined;
  if (seat) {
    return {
      key: seat.id, seat, pos: new THREE.Vector3(...seat.pos), yaw: seat.yaw,
      pose: seat.type === 'lounge' ? 'lounge' : 'sit', seatHeight: seat.seatHeight,
    };
  }
  // Sans poste : debout dans le hall, en attendant un bureau (rotation des postes).
  const [dx, , dz] = map.spawn.door;
  return { key: `hall-${index}`, pos: new THREE.Vector3(dx + 1.6 + (index % 3) * 1.8, 0, dz + 3 + Math.floor(index / 3) * 1.8), yaw: 0, pose: 'stand', seatHeight: 0 };
}

function activityOf(rt: AgentRuntime | undefined, waving: boolean): Activity {
  if (waving) return 'wave';
  switch (rt?.status) {
    case 'working': return 'typing';
    case 'thinking': return 'thinking';
    case 'speaking': return 'speaking';
    case 'waiting': return 'raise';
    case 'resting': return 'rest';
    case 'error': return 'error';
    default: return 'idle';
  }
}

const tmpV = new THREE.Vector3();
const tmpL = new THREE.Vector3();

/** Calcule (yaw, pitch) de la tête pour regarder `target`, dans le repère du buste. */
function aimHead(head: THREE.Group, target: THREE.Vector3, out: { yaw: number; pitch: number }) {
  const parent = head.parent;
  if (!parent) return;
  tmpL.copy(target);
  parent.worldToLocal(tmpL);
  tmpL.sub(head.position);
  tmpL.y -= 0.38;
  out.yaw = THREE.MathUtils.clamp(Math.atan2(tmpL.x, tmpL.z), -1.15, 1.15);
  out.pitch = THREE.MathUtils.clamp(-Math.atan2(tmpL.y, Math.hypot(tmpL.x, tmpL.z)), -0.5, 0.6);
}

const WALK_SPEED = 5.5; // unités/s (~1,7 m/s)

/** Interpolation d'angle par le plus court chemin. */
function dampAngle(a: number, b: number, lambda: number, dt: number) {
  const d = ((((b - a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  return a + d * (1 - Math.exp(-lambda * dt));
}

type MotionMode = 'seated' | 'pending' | 'standup' | 'walking' | 'arriving' | 'teleport-out' | 'teleport-in';
interface Motion {
  mode: MotionMode;
  pos: THREE.Vector3;
  yaw: number;
  path: THREE.Vector3[];
  i: number;
  t: number;
  from: THREE.Vector3;
  dest: Placement;
}

function AgentAvatar({ agent, index, map, arriving }: { agent: AgentInfo; index: number; map: MapManifest; arriving: boolean }) {
  const color = agentColor(agent, index);
  const seatId = useOffice((s) => currentSeatId(s, agent.id));
  const rt = useOffice((s) => s.runtime[agent.id]);
  const target = useMemo(() => placementFor(map, seatId, index), [map, seatId, index]);
  // Poste où l'agent est installé ; `null` pendant qu'il se déplace.
  const [seated, setSeated] = useState<Placement | null>(arriving ? null : target);
  const motion = useMemo<Motion>(() => {
    const door = new THREE.Vector3(map.spawn.door[0], 0, map.spawn.door[2]);
    return arriving
      ? { mode: 'pending', pos: door, yaw: 0, path: [], i: 0, t: 0, from: door.clone(), dest: target }
      : { mode: 'seated', pos: target.pos.clone(), yaw: target.yaw, path: [], i: 0, t: 0, from: target.pos.clone(), dest: target };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const outer = useRef<THREE.Group>(null!);
  const root = useRef<THREE.Group>(null!);
  const head = useRef<THREE.Group | null>(null);
  const flash = useRef<THREE.Mesh>(null!);
  const drive = useRef<BodyDrive>({ pose: arriving ? 'stand' : target.pose, activity: 'idle', lookYaw: 0, lookPitch: 0, mouth: 0 });
  const look = useRef({ yaw: 0, pitch: 0, next: 0, target: null as THREE.Vector3 | null });
  const mats = useBodyMaterials(agent.id, color);
  const { camera } = useThree();

  /** Lance le trajet vers `dest` : à pied si possible, sinon en se téléportant. */
  const begin = (dest: Placement) => {
    const m = motion;
    const wasSeated = m.mode === 'seated';
    m.dest = dest;
    const efficient = useOffice.getState().settings.efficientMode;
    const path = !efficient && nav.ready ? findPath(m.pos, dest.pos) : null;
    if (!path) { m.mode = 'teleport-out'; m.t = 0; return; }
    m.path = path; m.i = 0; m.t = 0;
    m.mode = wasSeated ? 'standup' : 'walking';
    setSeated(null);
  };

  useEffect(() => {
    if (target.key === motion.dest.key && motion.mode !== 'pending') return;
    if (motion.mode === 'pending') { motion.dest = target; return; }
    begin(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const m = motion;
    // --- Déplacement
    switch (m.mode) {
      case 'pending':
        m.t += dt;
        if (nav.ready) begin(m.dest);
        else if (m.t > 4) { m.mode = 'teleport-out'; m.t = 0; }
        break;
      case 'standup':
        m.t += dt;
        if (m.t > 0.4 + (index % 4) * 0.25) { m.mode = 'walking'; m.t = 0; }
        break;
      case 'walking': {
        const goal = m.path[m.i];
        const dx = goal.x - m.pos.x, dz = goal.z - m.pos.z;
        const dist = Math.hypot(dx, dz);
        // Évitement simple : si un marcheur prioritaire (indice plus petit) est juste devant, on ralentit.
        let yieldK = 1;
        const fx = dist > 1e-4 ? dx / dist : 0, fz = dist > 1e-4 ? dz / dist : 0;
        for (const [id, w] of Object.entries(live.walkers)) {
          if (id === agent.id || w.prio > index) continue;
          const ox = w.x - m.pos.x, oz = w.z - m.pos.z;
          const d = Math.hypot(ox, oz);
          if (d < 1.8 && d > 1e-4 && (ox * fx + oz * fz) / d > 0.35) yieldK = Math.min(yieldK, Math.max(0.15, (d - 0.9) / 0.9));
        }
        live.walkers[agent.id] = { x: m.pos.x, z: m.pos.z, dx: fx, dz: fz, prio: index };
        const step = WALK_SPEED * yieldK * dt;
        if (dist > 0.05) m.yaw = dampAngle(m.yaw, Math.atan2(dx, dz), 10, dt);
        if (dist <= step) {
          m.pos.set(goal.x, 0, goal.z);
          if (++m.i >= m.path.length) { m.mode = 'arriving'; m.t = 0; m.from.copy(m.pos); delete live.walkers[agent.id]; }
        } else {
          m.pos.x += (dx / dist) * step; m.pos.z += (dz / dist) * step;
        }
        break;
      }
      case 'arriving': {
        m.t = Math.min(1, m.t + dt / 0.6);
        const k = m.t * m.t * (3 - 2 * m.t);
        m.pos.lerpVectors(m.from, m.dest.pos, k);
        m.yaw = dampAngle(m.yaw, m.dest.yaw, 9, dt);
        if (m.t >= 1) { m.pos.copy(m.dest.pos); m.yaw = m.dest.yaw; m.mode = 'seated'; setSeated(m.dest); }
        break;
      }
      case 'teleport-out':
        delete live.walkers[agent.id];
        m.t = Math.min(1, m.t + dt * 4.5);
        if (m.t >= 1) {
          m.pos.copy(m.dest.pos); m.yaw = m.dest.yaw; m.mode = 'teleport-in'; m.t = 0;
          flash.current.userData.t = 0; setSeated(m.dest);
        }
        break;
      case 'teleport-in':
        m.t = Math.min(1, m.t + dt * 3.5);
        if (m.t >= 1) m.mode = 'seated';
        break;
    }
    outer.current.position.copy(m.pos);
    outer.current.rotation.y = m.yaw;
    const k = m.mode === 'teleport-out' ? 1 - m.t : m.mode === 'teleport-in' ? m.t : 1;
    root.current.scale.set(1, Math.max(0.001, k), 1);

    // Anneau lumineux de (dé)matérialisation.
    const f = flash.current;
    f.userData.t = (f.userData.t ?? 9) + dt;
    const ft = f.userData.t as number;
    f.visible = ft < 0.7;
    if (f.visible) { f.scale.setScalar(1 + ft * 3); (f.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - ft / 0.7); }

    const s = useOffice.getState();
    const runtime = s.runtime[agent.id];
    const now = performance.now();
    const d = drive.current;
    const moving = m.mode === 'walking' || m.mode === 'standup' || m.mode === 'pending';
    d.pose = m.mode === 'seated' || m.mode === 'teleport-in' ? m.dest.pose
      : m.mode === 'arriving' && m.t > 0.55 ? m.dest.pose : 'stand';
    d.activity = m.mode === 'walking' ? 'walk' : moving || m.mode === 'arriving' ? 'idle' : activityOf(runtime, (live.waveUntil[agent.id] ?? 0) > now);

    // Bouche : synthèse vocale (impulsions de mots) ou « murmure » léger pendant le streaming texte.
    const pulse = now - (live.speakPulse[agent.id] ?? -1e9);
    if (live.speaking[agent.id]) d.mouth = 0.35 + 0.65 * Math.abs(Math.sin(state.clock.elapsedTime * 21)) * Math.max(0.3, 1 - pulse / 450);
    else if (runtime?.status === 'speaking') d.mouth = 0.25 * Math.abs(Math.sin(state.clock.elapsedTime * 16));
    else d.mouth = 0;

    // Position de la tête (pour que les autres puissent la regarder).
    if (head.current) {
      const hp = (live.heads[agent.id] ??= new THREE.Vector3());
      head.current.getWorldPosition(hp);
      hp.y += 0.38;
    }

    // --- Choix de la cible du regard.
    const L = look.current;
    let tgt: THREE.Vector3 | null = null;
    const myPos = m.pos;
    const seat = m.mode === 'seated' ? m.dest.seat : undefined;
    if (s.view === 'pov' && live.userPos.distanceTo(myPos) < 16) tgt = live.userPos;
    else if (moving) tgt = null; // en marche : regard droit devant
    else if (s.panel === 'chat' && s.chatAgent === agent.id) tgt = tmpV.copy(camera.position).setY(Math.min(camera.position.y, myPos.y + 9));
    else if ((runtime?.status === 'working' || runtime?.status === 'thinking') && seat?.screen) tgt = tmpV.set(...seat.screen.pos).setY(3.9);
    else {
      // Réunion / conversation : regarder celui qui parle dans la même pièce.
      const room = roomAt(map, myPos.x, myPos.z);
      const speaker = s.agents.find((o) => o.id !== agent.id && (live.speaking[o.id] || s.runtime[o.id]?.status === 'speaking')
        && live.heads[o.id] && roomAt(map, live.heads[o.id].x, live.heads[o.id].z) === room && live.heads[o.id].distanceTo(myPos) < 22);
      if (speaker) tgt = live.heads[speaker.id];
      else if (runtime?.secretaries.some((x) => x.status === 'running') && Math.sin(state.clock.elapsedTime * 0.7 + index) > 0.4) {
        const sec = runtime.secretaries.find((x) => x.status === 'running');
        tgt = sec ? live.heads[`sec:${sec.id}`] ?? null : null;
      } else {
        // Regards spontanés : un collègue proche, l'écran, ou droit devant.
        if (now > L.next) {
          L.next = now + 2500 + Math.random() * 3500;
          const near = s.agents.filter((o) => o.id !== agent.id && live.heads[o.id] && live.heads[o.id].distanceTo(myPos) < 14
            && roomAt(map, live.heads[o.id].x, live.heads[o.id].z) === room);
          const r = Math.random();
          L.target = r < 0.45 && near.length ? live.heads[near[Math.floor(Math.random() * near.length)].id]
            : r < 0.75 && seat?.screen ? new THREE.Vector3(...seat.screen.pos).setY(3.9) : null;
        }
        tgt = L.target;
      }
    }
    const aim = { yaw: 0, pitch: 0.05 };
    if (tgt && head.current) aimHead(head.current, tgt, aim);
    d.lookYaw = aim.yaw; d.lookPitch = aim.pitch;
  });

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const s = useOffice.getState();
    if (e.nativeEvent.ctrlKey || e.nativeEvent.shiftKey || e.nativeEvent.metaKey) s.toggleSelect(agent.id);
    else s.select([agent.id]);
    s.setFocusIndex(s.agents.findIndex((a) => a.id === agent.id));
  };
  const onDouble = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    live.focusRequest = { agentId: agent.id, at: Date.now() };
    useOffice.getState().openPanel('chat', agent.id);
  };

  const standing = !seated || seated.pose === 'stand';
  const labelY = standing ? 7.0 : seated.seatHeight + 4.15;
  return (
    <group ref={outer} position={motion.pos} rotation={[0, motion.yaw, 0]}>
      <mesh ref={flash} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]} visible={false}>
        <ringGeometry args={[0.8, 1.1, 40]} />
        <meshBasicMaterial color={color} transparent opacity={0} depthWrite={false} toneMapped={false} />
      </mesh>
      <group ref={root} onClick={onClick} onDoubleClick={onDouble}>
        <Body drive={drive} mats={mats} seatHeight={seated?.seatHeight ?? 0} headRef={head} seed={agent.id} />
        {rt?.status === 'waiting' && <Beacon y={labelY - 0.4} />}
      </group>
      <AgentLabel agent={agent} color={color} y={labelY} />
      {seated?.seat && rt?.secretaries.map((sec, i) => (
        <SecretaryAvatar key={sec.id} sec={sec} index={i} seat={seated.seat!} agentId={agent.id} />
      ))}
    </group>
  );
}

function Beacon({ y }: { y: number }) {
  const light = useRef<THREE.PointLight>(null!);
  const bulb = useRef<THREE.Mesh>(null!);
  useFrame(({ clock }) => {
    const k = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 8);
    light.current.intensity = 6 + k * 14;
    (bulb.current.material as THREE.MeshBasicMaterial).color.setRGB(1, 0.15 + 0.2 * k, 0.1);
  });
  return (
    <group position={[0, y, 0]}>
      <mesh ref={bulb}><sphereGeometry args={[0.22, 16, 12]} /><meshBasicMaterial color="#ff3322" toneMapped={false} /></mesh>
      <pointLight ref={light} color="#ff3322" distance={9} decay={1.6} />
    </group>
  );
}

function useNow(ms: number) {
  const [, setT] = useState(0);
  useEffect(() => { const id = setInterval(() => setT((x) => x + 1), ms); return () => clearInterval(id); }, [ms]);
  return Date.now();
}

const STATUS_TEXT: Record<string, string> = {
  thinking: 'réfléchit…', speaking: 'parle', waiting: '⚠ attend ton accord', error: '⚠ erreur', resting: 'se repose',
};

function AgentLabel({ agent, color, y }: { agent: AgentInfo; color: string; y: number }) {
  const rt = useOffice((s) => s.runtime[agent.id]);
  const selected = useOffice((s) => s.selection.includes(agent.id));
  const view = useOffice((s) => s.view);
  const now = useNow(1000);
  const status = rt?.status ?? 'idle';
  const detail = status === 'working' ? `${toolLabel(rt?.tool)}${rt?.toolPreview ? ` · ${rt.toolPreview}` : ''}`
    : STATUS_TEXT[status] ?? agent.role;
  const showBubble = rt?.bubble && rt.bubbleAt && now - rt.bubbleAt < 8000;
  const secs = rt?.secretaries.length ?? 0;
  return (
    <Html portal={labelPortal as React.RefObject<HTMLElement>} position={[0, y, 0]} center distanceFactor={view === 'pov' ? 7 : 22} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
      <div className={`agent-tag ${selected ? 'is-selected' : ''} st-${status}`}>
        {showBubble && <div className="agent-bubble">{rt!.bubble!.length > 170 ? `…${rt!.bubble!.slice(-170)}` : rt!.bubble}</div>}
        <div className="agent-chip">
          <span className="agent-dot" style={{ background: color }} />
          <b>{agent.name}</b>
          {agent.kind === 'demo' && <span className="agent-demo">démo</span>}
          {secs > 0 && <span className="agent-secs">📝 {secs}</span>}
        </div>
        <div className="agent-detail">{detail}</div>
        {status === 'resting' && <div className="agent-zzz">z<span>z</span><span>Z</span></div>}
      </div>
    </Html>
  );
}

function SecretaryAvatar({ sec, index, seat, agentId }: { sec: Secretary; index: number; seat: Seat; agentId: string }) {
  const slots = seat.secretarySlots ?? [];
  // Position dans le repère local du poste (le groupe parent est déjà tourné selon le siège).
  const local = useMemo(() => {
    const slot = slots[index % Math.max(1, slots.length)];
    const extra = slots.length ? Math.floor(index / slots.length) : index;
    const base = slot ? new THREE.Vector3(slot.pos[0] - seat.pos[0], 0, slot.pos[2] - seat.pos[2]) : new THREE.Vector3(2.4, 0, -0.6);
    base.applyAxisAngle(new THREE.Vector3(0, 1, 0), -seat.yaw);
    // Secrétaires en surnombre : elles s'alignent plus loin sur le côté, légèrement en retrait.
    const side = Math.sign(base.x) || 1;
    base.x += side * 2.0 * extra;
    base.z -= extra * 0.9;
    return base;
  }, [slots, index, seat]);
  const root = useRef<THREE.Group>(null!);
  const head = useRef<THREE.Group | null>(null);
  const appear = useRef(0);
  const drive = useRef<BodyDrive>({ pose: 'stand', activity: 'writing', lookYaw: 0, lookPitch: 0, mouth: 0 });
  const mats = useBodyMaterials(`sec-${sec.id}`, '#8fe3ff', true);
  const view = useOffice((s) => s.view);
  const yaw = useMemo(() => Math.atan2(-local.x, -local.z), [local]); // tournée vers l'agent

  useFrame((state, dt) => {
    appear.current = Math.min(1, appear.current + dt * 2.2);
    const k = appear.current;
    root.current.scale.set(0.9, 0.9 * k, 0.9);
    const d = drive.current;
    d.activity = sec.status === 'running' ? 'writing' : 'handover';
    d.mouth = sec.status === 'running' && Math.sin(state.clock.elapsedTime * 0.9 + index) > 0.6 ? 0.3 * Math.abs(Math.sin(state.clock.elapsedTime * 14)) : 0;
    if (head.current) {
      const hp = (live.heads[`sec:${sec.id}`] ??= new THREE.Vector3());
      head.current.getWorldPosition(hp);
      const target = live.heads[agentId];
      if (target) {
        const out = { yaw: 0, pitch: 0 };
        aimHead(head.current, target, out);
        d.lookYaw = out.yaw; d.lookPitch = out.pitch;
      }
    }
  });
  return (
    <group position={local} rotation={[0, yaw, 0]}>
      <group ref={root}>
        <Body drive={drive} mats={mats} seatHeight={0} notepad headRef={head} seed={sec.id} />
      </group>
      <Html portal={labelPortal as React.RefObject<HTMLElement>} position={[0, 6.6, 0]} center distanceFactor={view === 'pov' ? 7 : 22} zIndexRange={[19, 0]} style={{ pointerEvents: 'none' }}>
        <div className={`sec-tag sec-${sec.status}`}>📝 {sec.goal.length > 46 ? `${sec.goal.slice(0, 45)}…` : sec.goal}
          {sec.status !== 'running' && <div className="sec-done">{sec.status === 'completed' ? '✓ compte rendu remis' : '✗ échec'}</div>}
        </div>
      </Html>
    </group>
  );
}
