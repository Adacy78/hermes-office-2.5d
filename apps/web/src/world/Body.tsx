// Mannequin procédural (avatar provisoire de la phase 0), avec squelette simplifié animé en code :
// posture assise/debout/allongée, frappe au clavier, gestes, regard, clignements, bouche.
// Il sera remplacé par les avatars réalistes riggés (ARKit + visèmes) sans changer l'API `BodyDrive`.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

export type Pose = 'sit' | 'stand' | 'lounge';
export type Activity = 'idle' | 'typing' | 'thinking' | 'speaking' | 'raise' | 'wave' | 'rest' | 'writing' | 'handover' | 'error' | 'walk';

/** Commandes lues à chaque image par le corps (écrites par le composant parent). */
export interface BodyDrive {
  pose: Pose;
  activity: Activity;
  lookYaw: number;
  lookPitch: number;
  mouth: number; // 0…1
}

const G = {
  pelvis: new THREE.SphereGeometry(0.45, 14, 10),
  torso: new THREE.CapsuleGeometry(0.5, 0.85, 6, 14),
  neck: new THREE.CylinderGeometry(0.15, 0.17, 0.32, 10),
  head: new THREE.SphereGeometry(0.42, 24, 18),
  hair: new THREE.SphereGeometry(0.445, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
  eye: new THREE.SphereGeometry(0.065, 12, 8),
  pupil: new THREE.SphereGeometry(0.036, 8, 6),
  mouth: new THREE.BoxGeometry(0.2, 0.045, 0.03),
  upperArm: new THREE.CapsuleGeometry(0.15, 0.62, 4, 10),
  foreArm: new THREE.CapsuleGeometry(0.13, 0.58, 4, 10),
  hand: new THREE.SphereGeometry(0.15, 12, 8),
  thigh: new THREE.CapsuleGeometry(0.21, 1.0, 4, 10),
  shin: new THREE.CapsuleGeometry(0.17, 1.35, 4, 10),
  foot: new THREE.BoxGeometry(0.3, 0.16, 0.55),
  notepad: new THREE.BoxGeometry(0.55, 0.035, 0.72),
};

const SKIN = ['#f1c9a5', '#e0ac85', '#c68863', '#9c6644', '#7a4b2f', '#f5d6c0'];
const HAIR = ['#2b1d14', '#4a3020', '#a0703f', '#1c1c1c', '#d8b26e', '#6b3a2a', '#9aa0a6'];

export function hashOf(s: string) {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function useBodyMaterials(seed: string, color: string, holo = false) {
  return useMemo(() => {
    if (holo) {
      const m = new THREE.MeshStandardMaterial({
        color: '#9cf0ff', emissive: '#18b4d8', emissiveIntensity: 0.85, transparent: true, opacity: 0.72,
        roughness: 0.3, metalness: 0.05, depthWrite: false,
      });
      const paper = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#bdefff', emissiveIntensity: 0.5 });
      return { shirt: m, pants: m, skin: m, hair: m, shoes: m, eyeWhite: m, pupil: m, mouth: m, paper };
    }
    const h = hashOf(seed);
    return {
      shirt: new THREE.MeshStandardMaterial({ color, roughness: 0.72 }),
      pants: new THREE.MeshStandardMaterial({ color: '#2a2e38', roughness: 0.85 }),
      skin: new THREE.MeshStandardMaterial({ color: SKIN[h % SKIN.length], roughness: 0.62 }),
      hair: new THREE.MeshStandardMaterial({ color: HAIR[(h >> 3) % HAIR.length], roughness: 0.8 }),
      shoes: new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.5 }),
      eyeWhite: new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.25 }),
      pupil: new THREE.MeshStandardMaterial({ color: '#16120f', roughness: 0.2 }),
      mouth: new THREE.MeshStandardMaterial({ color: '#5b2b2b', roughness: 0.6 }),
      paper: new THREE.MeshStandardMaterial({ color: '#fbfbf7', roughness: 0.9 }),
    };
  }, [seed, color, holo]);
}

type Mats = ReturnType<typeof useBodyMaterials>;

const damp = THREE.MathUtils.damp;

export function Body({ drive, mats, seatHeight, notepad = false, headRef, seed }: {
  drive: React.MutableRefObject<BodyDrive>;
  mats: Mats;
  seatHeight: number;
  notepad?: boolean;
  headRef?: React.MutableRefObject<THREE.Group | null>;
  seed: string;
}) {
  const r = {
    body: useRef<THREE.Group>(null!), torso: useRef<THREE.Group>(null!), torsoMesh: useRef<THREE.Mesh>(null!),
    head: useRef<THREE.Group>(null!), eyes: useRef<THREE.Group>(null!), mouth: useRef<THREE.Mesh>(null!),
    shL: useRef<THREE.Group>(null!), elL: useRef<THREE.Group>(null!), shR: useRef<THREE.Group>(null!), elR: useRef<THREE.Group>(null!),
    hipL: useRef<THREE.Group>(null!), knL: useRef<THREE.Group>(null!), hipR: useRef<THREE.Group>(null!), knR: useRef<THREE.Group>(null!),
  };
  const phase = useMemo(() => (hashOf(seed) % 1000) / 160, [seed]);
  const blink = useRef({ next: 2 + Math.random() * 3, until: 0 });

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const t = state.clock.elapsedTime + phase;
    const d = drive.current;
    const k = 8; // raideur des transitions
    const set = (g: THREE.Object3D, x: number, y: number, z: number, speed = k) => {
      g.rotation.x = damp(g.rotation.x, x, speed, dt);
      g.rotation.y = damp(g.rotation.y, y, speed, dt);
      g.rotation.z = damp(g.rotation.z, z, speed, dt);
    };

    // --- Bassin et jambes selon la posture.
    const walking = d.activity === 'walk';
    const stride = Math.sin(t * 7.5); // cycle de pas (~1,2 pas/s par jambe)
    const pelvisY = d.pose === 'stand' ? 3.3 + (walking ? Math.abs(stride) * 0.07 - 0.03 : 0) : seatHeight + 0.22;
    r.body.current.position.y = damp(r.body.current.position.y, pelvisY, walking ? 30 : 10, dt);
    if (walking) {
      // Jambes en opposition, genou plié sur la jambe qui revient vers l'avant.
      set(r.hipL.current, -stride * 0.5, 0, 0.02, 18); set(r.hipR.current, stride * 0.5, 0, -0.02, 18);
      set(r.knL.current, Math.max(0, stride) * 0.75, 0, 0, 18); set(r.knR.current, Math.max(0, -stride) * 0.75, 0, 0, 18);
    } else if (d.pose === 'stand') {
      set(r.hipL.current, 0, 0, 0.02); set(r.hipR.current, 0, 0, -0.02);
      set(r.knL.current, 0, 0, 0); set(r.knR.current, 0, 0, 0);
    } else if (d.pose === 'lounge') {
      set(r.hipL.current, -Math.PI / 2 + 0.12, 0, 0.05); set(r.hipR.current, -Math.PI / 2 + 0.12, 0, -0.05);
      set(r.knL.current, 0.15, 0, 0); set(r.knR.current, 0.15, 0, 0);
    } else {
      set(r.hipL.current, -Math.PI / 2 + 0.05, 0, 0.06); set(r.hipR.current, -Math.PI / 2 + 0.05, 0, -0.06);
      set(r.knL.current, Math.PI / 2 - 0.08, 0, 0); set(r.knR.current, Math.PI / 2 - 0.08, 0, 0);
    }

    // --- Buste : inclinaison selon l'activité + respiration.
    const lean = d.pose === 'lounge' ? -0.95
      : ({ typing: 0.14, writing: 0.08, thinking: 0.05, rest: 0.38, speaking: 0.02, raise: 0, wave: 0, idle: 0.03, handover: 0.1, error: 0.05, walk: 0.06 } as const)[d.activity];
    set(r.torso.current, lean, 0, 0, 5);
    const breath = 1 + Math.sin(t * 1.7) * 0.018;
    r.torsoMesh.current.scale.set(breath, 1, 0.72 * breath);

    // --- Bras.
    const A = d.activity;
    let L: [number, number, number, number] = [-0.22, 0, -0.1, -1.05]; // épaule x, y, z, coude x
    let R: [number, number, number, number] = [-0.22, 0, 0.1, -1.05];
    if (A === 'typing') {
      L = [-0.45, 0.12, -0.05, -1.35 + Math.sin(t * 13) * 0.06];
      R = [-0.45, -0.12, 0.05, -1.35 + Math.sin(t * 13 + 2) * 0.06];
    } else if (A === 'thinking') {
      R = [-0.95, 0, 0.4, -2.45];
    } else if (A === 'speaking') {
      R = [-0.65 + Math.sin(t * 2.3) * 0.15, -0.1, 0.15, -1.55 + Math.sin(t * 3.1) * 0.25];
      L = [-0.45 + Math.sin(t * 1.9 + 1) * 0.1, 0.1, -0.12, -1.4];
    } else if (A === 'raise') {
      R = [-2.85, 0, 0.12, -0.25];
    } else if (A === 'wave') {
      R = [-2.55, 0, -0.35 + Math.sin(t * 10) * 0.35, -0.55];
    } else if (A === 'writing') {
      L = [-0.7, 0.2, -0.2, -1.3];
      R = [-0.62, -0.25, 0.3, -1.5 + Math.sin(t * 15) * 0.07];
    } else if (A === 'handover') {
      L = [-0.7, 0.1, -0.1, -0.9]; R = [-1.15, 0, 0.1, -0.35];
    } else if (A === 'walk') {
      L = [stride * 0.45, 0, -0.08, -0.35]; R = [-stride * 0.45, 0, 0.08, -0.35];
    } else if (A === 'rest') {
      L = [-0.1, 0, -0.05, -0.9]; R = [-0.1, 0, 0.05, -0.9];
    }
    if (d.pose === 'stand' && !walking && (A === 'idle' || A === 'error')) { L = [0.05, 0, -0.08, -0.15]; R = [0.05, 0, 0.08, -0.15]; }
    set(r.shL.current, L[0], L[1], L[2]); set(r.elL.current, L[3], 0, 0);
    set(r.shR.current, R[0], R[1], R[2]); set(r.elR.current, R[3], 0, 0);

    // --- Tête : regard (yaw/pitch fournis), hochements quand l'agent écoute/parle, secousse en cas d'erreur.
    let yaw = d.lookYaw, pitch = d.lookPitch;
    if (A === 'rest') { yaw = 0.15; pitch = 0.55; }
    if (A === 'writing') pitch += 0.25;
    if (A === 'error') yaw += Math.sin(t * 14) * 0.25;
    if (A === 'speaking') pitch += Math.sin(t * 4.2) * 0.04;
    set(r.head.current, pitch, yaw, 0, 6);

    // --- Bouche et clignements.
    r.mouth.current.scale.y = damp(r.mouth.current.scale.y, 1 + d.mouth * 5, 25, dt);
    const b = blink.current;
    if (t > b.next) { b.until = t + 0.12; b.next = t + 2.5 + Math.random() * 3.5; }
    r.eyes.current.scale.y = t < b.until ? 0.12 : 1;
  });

  const shadow = true;
  return (
    <group ref={r.body} position={[0, seatHeight + 0.22, 0]}>
      <mesh geometry={G.pelvis} material={mats.pants} scale={[1, 0.62, 0.85]} position={[0, 0, -0.1]} castShadow={shadow} />
      <group ref={r.torso} position={[0, 0.1, -0.12]}>
        <mesh ref={r.torsoMesh} geometry={G.torso} material={mats.shirt} position={[0, 0.9, 0]} castShadow={shadow} />
        <mesh geometry={G.neck} material={mats.skin} position={[0, 1.78, 0]} />
        <group ref={(g) => { r.head.current = g!; if (headRef) headRef.current = g; }} position={[0, 1.92, 0]}>
          <mesh geometry={G.head} material={mats.skin} position={[0, 0.38, 0]} scale={[0.92, 1, 0.95]} castShadow={shadow} />
          <mesh geometry={G.hair} material={mats.hair} position={[0, 0.45, -0.05]} rotation={[-0.28, 0, 0]} />
          <group ref={r.eyes} position={[0, 0.43, 0]}>
            {[0.14, -0.14].map((x) => (
              <group key={x} position={[x, 0, 0.345]}>
                <mesh geometry={G.eye} material={mats.eyeWhite} />
                <mesh geometry={G.pupil} material={mats.pupil} position={[0, 0, 0.045]} />
              </group>
            ))}
          </group>
          <mesh ref={r.mouth} geometry={G.mouth} material={mats.mouth} position={[0, 0.2, 0.39]} />
        </group>
        {/* Bras gauche (+X quand le personnage regarde +Z) */}
        <group ref={r.shL} position={[0.64, 1.55, 0]}>
          <mesh geometry={G.upperArm} material={mats.shirt} position={[0, -0.46, 0]} castShadow={shadow} />
          <group ref={r.elL} position={[0, -0.92, 0]}>
            <mesh geometry={G.foreArm} material={mats.shirt} position={[0, -0.42, 0]} castShadow={shadow} />
            <mesh geometry={G.hand} material={mats.skin} position={[0, -0.86, 0]} />
            {notepad && <mesh geometry={G.notepad} material={mats.paper} position={[-0.18, -0.95, 0.05]} rotation={[0.3, 0, 0.2]} />}
          </group>
        </group>
        <group ref={r.shR} position={[-0.64, 1.55, 0]}>
          <mesh geometry={G.upperArm} material={mats.shirt} position={[0, -0.46, 0]} castShadow={shadow} />
          <group ref={r.elR} position={[0, -0.92, 0]}>
            <mesh geometry={G.foreArm} material={mats.shirt} position={[0, -0.42, 0]} castShadow={shadow} />
            <mesh geometry={G.hand} material={mats.skin} position={[0, -0.86, 0]} />
          </group>
        </group>
      </group>
      {[{ ref: r.hipL, knee: r.knL, x: 0.26 }, { ref: r.hipR, knee: r.knR, x: -0.26 }].map((leg) => (
        <group key={leg.x} ref={leg.ref} position={[leg.x, -0.05, 0]}>
          <mesh geometry={G.thigh} material={mats.pants} position={[0, -0.71, 0]} castShadow={shadow} />
          <group ref={leg.knee} position={[0, -1.42, 0]}>
            <mesh geometry={G.shin} material={mats.pants} position={[0, -0.85, 0]} castShadow={shadow} />
            <mesh geometry={G.foot} material={mats.shoes} position={[0, -1.77, 0.12]} castShadow={shadow} />
          </group>
        </group>
      ))}
    </group>
  );
}
