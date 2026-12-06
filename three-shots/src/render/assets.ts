// Загрузка внешних CC0-ассетов: персонажи (GLB с анимациями) и HDRI заката.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import adventurerUrl from '../assets/adventurer.glb?url';
import hoodedUrl from '../assets/hooded_adventurer.glb?url';
import sunsetUrl from '../assets/sunset.exr?url';

export interface LoadedAssets {
  male: GLTF;
  female: GLTF;
  hdr: THREE.DataTexture;
}

let assets: LoadedAssets | null = null;
let pending: Promise<LoadedAssets> | null = null;

export function loadAssets(onProgress?: (p: number) => void): Promise<LoadedAssets> {
  if (assets) return Promise.resolve(assets);
  if (pending) return pending;
  const gl = new GLTFLoader();
  gl.setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  const tick = <T>(p: Promise<T>) => p.then((v) => { done++; onProgress?.(done / 3); return v; });
  pending = Promise.all([
    tick(gl.loadAsync(adventurerUrl)),
    tick(gl.loadAsync(hoodedUrl)),
    tick(new EXRLoader().loadAsync(sunsetUrl)),
  ]).then(([male, female, hdr]) => {
    assets = { male, female, hdr };
    return assets;
  });
  return pending;
}

export function getAssets(): LoadedAssets {
  if (!assets) throw new Error('Ассеты ещё не загружены');
  return assets;
}
