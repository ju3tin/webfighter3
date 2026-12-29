import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export async function loadGlb(src: Blob | string) {
  const url = typeof src === "string" ? src : URL.createObjectURL(src);
  try {
    return await new GLTFLoader().loadAsync(url);
  } finally {
    if (typeof src !== "string") URL.revokeObjectURL(url);
  }
}

export interface Skin {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

/** Finds the body skin material: prefers names like skin/body, then the biggest texture. */
export function findSkin(root: THREE.Object3D): Skin | null {
  let best = null as (Skin & { score: number }) | null;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
    for (const mat of mats) {
      const img = mat.map?.image as { width?: number; height?: number } | undefined;
      if (!img) continue;
      const label = `${mat.name} ${mesh.name}`;
      let score = ((img.width ?? 0) * (img.height ?? 0)) / 1e6;
      if (/skin|body|human/i.test(label)) score += 100;
      if (/hair|eye|lash|brow|cloth|shirt|pant|shoe|tattoo|detail|beard/i.test(label)) score -= 50;
      if (!best || score > best.score) best = { mesh, mat, score };
    }
  });
  return best ? { mesh: best.mesh, mat: best.mat } : null;
}

/** The skin's original texture image, captured once so re-baking always starts from the clean base. */
export function skinBase(skin: Skin): ImageBitmap | HTMLImageElement | HTMLCanvasElement {
  skin.mat.userData.baseImage ??= skin.mat.map!.image;
  return skin.mat.userData.baseImage as ImageBitmap | HTMLImageElement | HTMLCanvasElement;
}

export function setSkinMap(mat: THREE.MeshStandardMaterial, canvas: HTMLCanvasElement) {
  const old = mat.map!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = old.flipY;
  tex.colorSpace = old.colorSpace;
  tex.wrapS = old.wrapS;
  tex.wrapT = old.wrapT;
  tex.anisotropy = 8;
  tex.userData.baked = true;
  if (old.userData.baked) old.dispose();
  mat.map = tex;
  mat.needsUpdate = true;
}
