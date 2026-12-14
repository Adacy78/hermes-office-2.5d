import { useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { OfficeScene } from './world/OfficeScene';
import { Hud } from './hud/Hud';
import { useOffice } from './state/store';
import { useBridgeConnection } from './net/bridge';
import { voice } from './voice/speech';
import { labelPortal } from './world/labelPortal';
import { loadNavMesh } from './world/navigation';
import type { MapManifest } from './types';

voice.bindSettings(() => useOffice.getState().settings);

export default function App() {
  useBridgeConnection();
  const quality = useOffice((s) => s.settings.quality);

  useEffect(() => {
    fetch('/maps/studio-bureau/map.json')
      .then((r) => r.json() as Promise<MapManifest>)
      .then((m) => useOffice.getState().setMap(m))
      .catch(() => useOffice.getState().toast('Impossible de charger la carte (map.json).', 'error'));
    // Navmesh : sans elle, les agents se téléportent au lieu de marcher.
    loadNavMesh('/maps/studio-bureau/navmesh.bin')
      .catch((e: Error) => useOffice.getState().toast(`Navigation indisponible : ${e.message}`, 'warn'));
  }, []);

  const dpr: [number, number] = quality === 'high' ? [1, 2] : quality === 'medium' ? [1, 1.25] : [1, 1];
  return (
    <>
      <div className="stage">
        <div className="labels-layer" ref={(el) => { labelPortal.current = el; }} />
        <Canvas
          key={quality === 'low' ? 'noshadow' : 'shadow'}
          shadows={quality !== 'low' ? { type: THREE.PCFShadowMap } : false}
          dpr={dpr}
          camera={{ fov: 32, near: 0.3, far: 900, position: [30, 52, 54] }}
          gl={{ antialias: true, powerPreference: 'high-performance' }}
          onCreated={({ gl }) => { gl.localClippingEnabled = true; }}
          onPointerMissed={() => { if (useOffice.getState().panel === 'roster') useOffice.getState().openPanel('none'); }}
        >
          <OfficeScene />
        </Canvas>
      </div>
      <Hud />
    </>
  );
}
