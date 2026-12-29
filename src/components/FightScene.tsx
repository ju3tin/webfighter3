"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { findSkin, loadGlb, setSkinMap } from "@/lib/character/glb";
import { Anim, EXTRA_CLIP_URLS } from "@/lib/fight/anim";
import { cpuInput, Fighter, Input, MAX_HP, newGame } from "@/lib/fight/engine";
import { step } from "@/lib/fight/engine";
import { get, Saved } from "@/lib/storage";

interface Visual {
  root: THREE.Group;
  pivot: THREE.Group; // rotated to face the opponent
  anim?: Anim;
  mat?: THREE.MeshStandardMaterial; // only for the placeholder capsule
  base: number;
}

// Uses the saved fighter for this slot, or a coloured capsule if none is saved yet.
async function makeVisual(slot: "p1" | "p2", color: number): Promise<Visual> {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  root.add(pivot);
  const saved = await get<Saved>(slot);
  if (saved) {
    const gltf = await loadGlb(saved.glb);
    const clips = [...gltf.animations];
    for (const url of EXTRA_CLIP_URLS) {
      try {
        const g = await loadGlb(url);
        const name = url.split("/").pop()!.replace(/\.\w+$/, "");
        g.animations.forEach((c, i) => { c.name = i ? `${name}${i}` : name; clips.push(c); });
      } catch { /* a missing extra clip should not stop the fight */ }
    }
    gltf.scene.traverse((o) => { o.frustumCulled = false; });
    if (saved.face) {
      const skin = findSkin(gltf.scene);
      if (skin) {
        const bmp = await createImageBitmap(saved.face);
        const c = document.createElement("canvas");
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext("2d")!.drawImage(bmp, 0, 0);
        setSkinMap(skin.mat, c);
      }
    }
    pivot.add(gltf.scene);
    return { root, pivot, anim: new Anim(gltf.scene, clips), base: color };
  }
  const mat = new THREE.MeshStandardMaterial({ color });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 6, 12), mat);
  body.position.y = 0.85;
  const fist = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.35), mat);
  fist.position.set(0, 1.2, 0.4);
  pivot.add(body, fist);
  return { root, pivot, mat, base: color };
}

function present(v: Visual, f: Fighter) {
  if (v.mat) {
    v.mat.color.setHex(
      f.state === "attack" ? 0xf59e0b : f.state === "hitstun" ? 0xffffff :
      f.state === "block" ? 0x22c55e : f.state === "ko" ? 0x444444 : v.base,
    );
  }
  const a = v.anim;
  if (!a) return;
  if (f.state === "attack" && f.move) a.play(`attack_${f.move.name}`, true, (f.move.startup + f.move.active + f.move.recovery) / 60);
  else if (f.state === "hitstun") a.play("hitstun", true);
  else if (f.state === "ko") a.play("ko", true);
  else if (f.state === "block") a.play("block");
  else if (f.state === "walk") a.play("walk");
  else a.play("idle");
}

const initialHud = { hp: [MAX_HP, MAX_HP], timer: 60, wins: [0, 0], phase: "fight", winner: -1 };

export default function FightScene() {
  const mount = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState(initialHud);

  useEffect(() => {
    const el = mount.current!;
    let alive = true;
    let raf = 0;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1d24);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(2, 5, 4);
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 12), new THREE.MeshStandardMaterial({ color: 0x2a2f3a }));
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const resize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener("resize", resize);

    const game = newGame();
    let cpu = true;
    const keys = new Set<string>();
    const down = (e: KeyboardEvent) => {
      if (e.code.startsWith("Arrow")) e.preventDefault();
      keys.add(e.code);
      if (e.code === "KeyC") cpu = !cpu;
      if (e.code === "Enter" && game.phase === "matchOver") Object.assign(game, newGame());
    };
    const up = (e: KeyboardEvent) => { keys.delete(e.code); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    const read = (l: string, r: string, j: string, k: string): Input =>
      ({ left: keys.has(l), right: keys.has(r), jab: keys.has(j), kick: keys.has(k) });

    let visuals: Visual[] = [];
    Promise.all([makeVisual("p1", 0x3b82f6), makeVisual("p2", 0xef4444)]).then((v) => {
      if (!alive) return;
      visuals = v;
      v.forEach((x) => scene.add(x.root));
    });

    // Fixed 60 Hz simulation, rendered at whatever the display runs at.
    let acc = 0, last = performance.now(), frame = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      acc += dt;
      while (acc >= 1 / 60) {
        step(game, [read("KeyA", "KeyD", "KeyJ", "KeyK"), cpu ? cpuInput(game, 1) : read("ArrowLeft", "ArrowRight", "Comma", "Period")]);
        acc -= 1 / 60;
      }
      visuals.forEach((v, i) => {
        const f = game.f[i];
        v.root.position.x = f.x;
        v.pivot.rotation.y = f.facing === 1 ? Math.PI / 2 : -Math.PI / 2; // models face +Z, the fight runs along X
        present(v, f);
        v.anim?.mixer.update(dt);
      });
      const [a, b] = game.f;
      const mid = (a.x + b.x) / 2;
      camera.position.set(mid, 1.6, Math.max(5, 3 + Math.abs(a.x - b.x) * 0.9));
      camera.lookAt(mid, 1, 0);
      renderer.render(scene, camera);
      if (++frame % 6 === 0) {
        setHud({ hp: [a.hp, b.hp], timer: game.timer, wins: [a.wins, b.wins], phase: game.phase, winner: game.winner });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  const banner =
    hud.phase === "roundOver" ? (hud.winner >= 0 ? `P${hud.winner + 1} takes the round` : "Draw") :
    hud.phase === "matchOver" ? `P${hud.winner + 1} wins the match. Press Enter to rematch.` : "";

  return (
    <div className="stage">
      <div className="canvas" ref={mount} />
      <div className="hud">
        <div className="bar"><i style={{ width: `${hud.hp[0]}%` }} /></div>
        <div className="timer">{Math.max(0, Math.ceil(hud.timer))}</div>
        <div className="bar flip"><i style={{ width: `${hud.hp[1]}%` }} /></div>
      </div>
      <div className="banner">{banner}</div>
      <p className="help">
        P1: A/D move, hold back to block, J jab, K kick. P2: arrow keys, comma, period. C toggles the CPU opponent.
      </p>
    </div>
  );
}
