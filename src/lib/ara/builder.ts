// The one place that talks to 3d-gen's code (copied into src/ara by `npm run setup:3d-gen`).
// Pipeline: params -> buildHuman() -> (face baked into the skin texture) -> runExport() -> GLB bytes in memory.
import { CLIPS } from "@/ara/core/anim/clips";
import { AssetLibrary, fetchSource } from "@/ara/core/assets";
import { autoSkin, buildHuman, type Character } from "@/ara/core/human";
import type { HumanParams } from "@/ara/core/params";
import { planExport, runExport, type ExportSettings } from "@/ara/export";
import { compositeFace, type Detected, type FaceAnchors } from "@/lib/face/bake";

let libPromise: Promise<AssetLibrary> | null = null;
/** Loads the catalog, base mesh and all morph targets once (they are cached by the browser after the first visit). */
export function getLib(): Promise<AssetLibrary> {
  return (libPromise ??= new AssetLibrary(fetchSource("/assets/")).init().catch((e) => {
    libPromise = null;
    throw e;
  }));
}

/**
 * Which of 3d-gen's animation clips go into a saved fighter. Matched against clip names, in this order.
 * The editor shows the names it found, so adjust these patterns to taste.
 */
export const FIGHT_CLIP_PATTERNS: RegExp[] = [
  /^idle$/i, /^walk$/i, /walk back/i, /^run$/i,
  /punch|jab|hook|cross|strike/i, /kick/i, /block|guard/i,
  /hit reaction|hit react|stagger/i, /death|die\b|knock/i, /get up|getting up/i,
];

export function fightClipIds(): string[] {
  const ids: string[] = [];
  for (const re of FIGHT_CLIP_PATTERNS) for (const c of CLIPS) if (re.test(c.name) && !ids.includes(c.id)) ids.push(c.id);
  return ids.slice(0, 30);
}
export const clipNames = (ids: string[]) => ids.map((id) => CLIPS.find((c) => c.id === id)?.name ?? id);
export const idleClipId = () => CLIPS.find((c) => /^idle$/i.test(c.name))?.id;

/** Builds the 3D character from the editor's settings. Takes a moment: the body is morphed, then clothes and hair are fitted. */
export async function buildCharacter(p: HumanParams, onStage?: (s: string) => void) {
  const lib = await getLib();
  // Fighters always get the game rig and no held props; everything else is up to the editor.
  const params: HumanParams = { ...p, rig: "game", animations: true, weapon: "none", carry: "none", vehicle: "none", imported: undefined };
  const ch = await buildHuman(lib, params, { onStage });
  return { lib, ch };
}

export interface FaceInput { photo: ImageBitmap; det: Detected; anchors: FaceAnchors }

const FACE_TEXTURE = "face_player.jpg";
const skinBase = new WeakMap<Character, string>();

/**
 * Paints the player's face onto the character's skin texture. The new texture is registered with the asset library
 * under a fixed name and the skin material is pointed at it, so the exporter embeds it. Safe to call again with new
 * anchors on the same character. Returns the baked texture, or null if the skin material was not found.
 */
export async function applyFace(lib: AssetLibrary, ch: Character, face: FaceInput): Promise<HTMLCanvasElement | null> {
  const mats = ch.mesh.materials as unknown as { map?: string }[];
  let base = skinBase.get(ch);
  if (!base) {
    const p = ch.params, skins = lib.catalog.skins;
    const item = p.skin === "auto" ? autoSkin(p, skins) : skins.find((s) => s.id === p.skin) ?? autoSkin(p, skins);
    const names = [item.material?.diffuse, item.material?.bare].filter((n): n is string => !!n);
    base = mats.map((m) => m.map).find((m): m is string => !!m && names.includes(m));
    if (!base) return null;
    skinBase.set(ch, base);
  }
  const bytes = await lib.texture(base);
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  const canvas = compositeFace(bmp, face.photo, face.det, face.anchors);
  bmp.close();
  const jpg = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode the face texture"))), "image/jpeg", 0.92));
  lib.registerTexture(FACE_TEXTURE, new Uint8Array(await jpg.arrayBuffer()));
  for (const m of mats) if (m.map === base || m.map === FACE_TEXTURE) m.map = FACE_TEXTURE;
  return canvas;
}

/** The character as one rigged GLB with the given animation clips baked in. */
export async function exportGlb(lib: AssetLibrary, ch: Character, clipIds: string[]): Promise<Blob> {
  const settings: ExportSettings = {
    mode: clipIds.length ? "animated" : "rigged", format: "glb", clips: clipIds,
    packaging: "embedded", clipMesh: false, rootMotion: false, loopSuffix: false,
    weaponFile: "held", vehicleFile: false, stageProps: false,
  };
  const file = await runExport(lib, ch, planExport(ch, settings));
  return new Blob([file.data as BlobPart], { type: file.mime });
}
