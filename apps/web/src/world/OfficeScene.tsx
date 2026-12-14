// Contenu de la scène 3D : éclairage, environnement, carte, agents, hologrammes, caméras.
import { Suspense, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useOffice } from '../state/store';
import { OfficeModel } from './OfficeModel';
import { Agents } from './Agents';
import { Holograms } from './Holograms';
import { CameraRig } from './CameraRig';

export const MAP_URL = '/maps/studio-bureau/scene.glb';

function RoomLighting() {
  const { gl, scene } = useThree();
  useEffect(() => {
    // Environnement généré localement (aucun téléchargement d'HDRI) pour les reflets PBR.
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    return () => { scene.environment = null; env.dispose(); pmrem.dispose(); };
  }, [gl, scene]);
  return null;
}

/** Mesure les images par seconde et les affiche dans l'élément #fps (sans rendu React). */
function FpsProbe() {
  const acc = useRef({ frames: 0, time: 0 });
  useFrame((_, dt) => {
    const a = acc.current;
    a.frames++; a.time += dt;
    if (a.time >= 0.5) {
      const el = document.getElementById('fps');
      if (el) el.textContent = `${Math.round(a.frames / a.time)} i/s`;
      (window as unknown as { __fps: number }).__fps = a.frames / a.time;
      a.frames = 0; a.time = 0;
    }
  });
  return null;
}

export function OfficeScene() {
  const quality = useOffice((s) => s.settings.quality);
  const shadowSize = quality === 'high' ? 2048 : 1024;
  return (
    <>
      <color attach="background" args={['#0b0d12']} />
      <fog attach="fog" args={['#0b0d12', 140, 360]} />
      <RoomLighting />
      <hemisphereLight args={['#e6eeff', '#2c2e36', 0.6]} />
      <directionalLight
        position={[26, 48, 22]}
        intensity={2.1}
        castShadow={quality !== 'low'}
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-camera-left={-30}
        shadow-camera-right={30}
        shadow-camera-top={30}
        shadow-camera-bottom={-30}
        shadow-camera-near={1}
        shadow-camera-far={140}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />
      <Suspense fallback={null}>
        <OfficeModel url={MAP_URL} />
      </Suspense>
      <Agents />
      <Holograms />
      <CameraRig />
      <FpsProbe />
    </>
  );
}
