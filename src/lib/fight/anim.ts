import * as THREE from "three";

/**
 * Extra animation files to merge into every fighter (for example Mixamo kicks converted to GLB).
 * Put the files in /public/animations and list them here, e.g. ["/animations/kick.glb"].
 * The clip is named after the file, so "kick.glb" becomes the clip "kick".
 */
export const EXTRA_CLIP_URLS: string[] = [];

// Which clip names (lowercase) to look for per game state. The first exact match wins, then a partial match.
const WANT: Record<string, string[]> = {
  idle: ["idle"],
  walk: ["walk"],
  block: ["block", "idle"],
  hitstun: ["hit reaction", "hit"],
  ko: ["death", "die", "knock"],
  attack_jab: ["punch", "jab"],
  attack_kick: ["kick", "punch"],
};

export class Anim {
  readonly mixer: THREE.AnimationMixer;
  private cur: THREE.AnimationAction | null = null;
  private key = "";

  constructor(root: THREE.Object3D, private clips: THREE.AnimationClip[]) {
    this.mixer = new THREE.AnimationMixer(root);
  }

  private find(names: string[]) {
    for (const n of names) { const c = this.clips.find((c) => c.name.toLowerCase() === n); if (c) return c; }
    for (const n of names) { const c = this.clips.find((c) => c.name.toLowerCase().includes(n)); if (c) return c; }
    return null;
  }

  /** Crossfades to the clip for `key`. `seconds` stretches the clip to fit a move's frame data. */
  play(key: string, once = false, seconds = 0) {
    if (this.key === key) return;
    this.key = key;
    const clip = this.find(WANT[key] ?? []);
    if (!clip) return;
    const next = this.mixer.clipAction(clip);
    next.reset();
    next.enabled = true;
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.timeScale = seconds ? clip.duration / seconds : 1;
    next.fadeIn(0.1).play();
    if (this.cur && this.cur !== next) this.cur.fadeOut(0.1);
    this.cur = next;
  }
}
