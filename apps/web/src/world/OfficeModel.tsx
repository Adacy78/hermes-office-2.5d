// Chargement de la carte (GLB Draco + WebP), coupe des murs en vue 2.5D et maillages de collision.
import { useLayoutEffect } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import { useOffice } from '../state/store';

// BVH : raycasts rapides sur les ~240 000 triangles de la scène (collisions POV, clics).
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree as unknown as typeof THREE.BufferGeometry.prototype.computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/** Plan de coupe : garde ce qui est sous `constant` (y ≤ hauteur de coupe). */
export const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1000);
export const collidables: THREE.Mesh[] = [];

export const DRACO_PATH = '/vendor/draco/';

export function ensureBVH() {
  for (const m of collidables) if (!m.geometry.boundsTree) m.geometry.computeBoundsTree();
}

export function OfficeModel({ url }: { url: string }) {
  const gltf = useGLTF(url, DRACO_PATH);
  const quality = useOffice((s) => s.settings.quality);

  useLayoutEffect(() => {
    collidables.length = 0;
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = quality !== 'low';
      mesh.receiveShadow = quality !== 'low';
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        mat.clippingPlanes = [cutPlane];
        mat.clipShadows = true;
        // Verre (transmission / transparence) : pas d'ombres, sinon rayures (« shadow acne ») sur les vitres.
        const glass = mat.transparent || ((mat as THREE.MeshPhysicalMaterial).transmission ?? 0) > 0;
        if (glass) { mesh.castShadow = false; mesh.receiveShadow = false; }
      }
      collidables.push(mesh);
    });
  }, [gltf, quality]);

  return <primitive object={gltf.scene} />;
}
