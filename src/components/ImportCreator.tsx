"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { findSkin, loadGlb, setSkinMap, skinBase } from "@/lib/character/glb";
import { compositeFace, DEFAULT_ANCHORS, detectFace, Detected, FaceAnchors, loadPhoto, Pt } from "@/lib/face/bake";
import { del, put } from "@/lib/storage";

const KEY = "faceAnchors";
const SLIDERS: [string, "eyeL" | "eyeR" | "mouth", 0 | 1][] = [
  ["Left eye X", "eyeL", 0], ["Left eye Y", "eyeL", 1],
  ["Right eye X", "eyeR", 0], ["Right eye Y", "eyeR", 1],
  ["Mouth X", "mouth", 0], ["Mouth Y", "mouth", 1],
];

export default function ImportCreator() {
  const mount = useRef<HTMLDivElement>(null);
  const three = useRef<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls } | null>(null);
  const model = useRef<THREE.Object3D | null>(null);
  const glb = useRef<Blob | null>(null);
  const photo = useRef<ImageBitmap | null>(null);
  const det = useRef<Detected | null>(null);
  const baked = useRef<HTMLCanvasElement | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const [anchors, setAnchors] = useState<FaceAnchors>(DEFAULT_ANCHORS);
  const [msg, setMsg] = useState("Choose a rigged GLB exported from 3d-gen.");
  const [slot, setSlot] = useState<"p1" | "p2">("p1");

  useEffect(() => {
    try {
      const s = localStorage.getItem(KEY);
      if (s) setAnchors({ ...DEFAULT_ANCHORS, ...JSON.parse(s) });
    } catch { /* ignore a corrupt saved value */ }
  }, []);

  useEffect(() => {
    const el = mount.current!;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x15171c);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
    camera.position.set(0, 1.4, 4);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(2, 3, 4);
    scene.add(sun);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    const resize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener("resize", resize);
    let raf = 0;
    const loop = () => { controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    loop();
    three.current = { scene, camera, controls };
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, []);

  function rebake(a: FaceAnchors) {
    const m = model.current, p = photo.current, d = det.current;
    if (!m || !p || !d) return;
    const skin = findSkin(m);
    if (!skin) return setMsg("Could not find a skin texture in this GLB.");
    const c = compositeFace(skinBase(skin), p, d, a);
    setSkinMap(skin.mat, c);
    baked.current = c;
    const pv = preview.current!;
    pv.width = 256;
    pv.height = 256;
    pv.getContext("2d")!.drawImage(c, 0, 0, 256, 256);
  }

  async function onGlb(f: File) {
    setMsg("Loading model…");
    const gltf = await loadGlb(f);
    if (model.current) three.current!.scene.remove(model.current);
    gltf.scene.traverse((o) => { o.frustumCulled = false; });
    model.current = gltf.scene;
    glb.current = f;
    three.current!.scene.add(gltf.scene);
    setMsg(findSkin(gltf.scene) ? "Model loaded. Now choose a selfie." : "Model loaded, but no skin texture was found.");
    if (photo.current) rebake(anchors);
  }

  async function onPhoto(f: File) {
    setMsg("Finding your face…");
    const bmp = await loadPhoto(f);
    const d = await detectFace(bmp);
    if (!d) return setMsg("No face found. Use a well-lit photo that looks straight at the camera.");
    photo.current = bmp;
    det.current = d;
    rebake(anchors);
    setMsg("Face applied. If it sits in the wrong place, adjust the sliders below.");
  }

  function update(next: FaceAnchors) {
    setAnchors(next);
    localStorage.setItem(KEY, JSON.stringify(next));
    rebake(next);
  }

  function setPoint(k: "eyeL" | "eyeR" | "mouth", i: 0 | 1, v: number) {
    const p = [...anchors[k]] as Pt;
    p[i] = v;
    update({ ...anchors, [k]: p });
  }

  function focusFace() {
    const t = three.current;
    if (!t) return;
    t.camera.position.set(0, 1.62, 0.9);
    t.controls.target.set(0, 1.6, 0);
  }

  async function save() {
    if (!glb.current) return setMsg("Choose a GLB first.");
    const face = baked.current ? await new Promise<Blob | null>((r) => baked.current!.toBlob(r, "image/png")) : null;
    await put(slot, { glb: glb.current, face });
    setMsg(`Saved as ${slot.toUpperCase()}. Open the fight page to use it.`);
  }

  const fail = (e: unknown) => setMsg(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`);

  return (
    <div className="split">
      <div className="viewport" ref={mount} />
      <aside className="panel">
        <h1>Create a fighter</h1>
        <label>
          1. Rigged GLB from 3d-gen
          <input type="file" accept=".glb" onChange={(e) => e.target.files?.[0] && onGlb(e.target.files[0]).catch(fail)} />
        </label>
        <label>
          2. Selfie (processed on this device)
          <input type="file" accept="image/*" capture="user" onChange={(e) => e.target.files?.[0] && onPhoto(e.target.files[0]).catch(fail)} />
        </label>
        <p className="msg">{msg}</p>
        <div className="actions"><button onClick={focusFace}>Zoom to head</button></div>

        <h2>Face placement</h2>
        <canvas ref={preview} className="preview" width={256} height={256} />
        {SLIDERS.map(([label, k, i]) => (
          <div className="row" key={label}>
            {label}
            <input type="range" min={0} max={1} step={0.005} value={anchors[k][i]} onChange={(e) => setPoint(k, i, +e.target.value)} />
          </div>
        ))}
        <label className="check">
          <input type="checkbox" checked={anchors.mirror} onChange={(e) => update({ ...anchors, mirror: e.target.checked })} />
          Mirror face left/right
        </label>
        <label className="check">
          <input type="checkbox" checked={anchors.flipV} onChange={(e) => update({ ...anchors, flipV: e.target.checked })} />
          Flip face vertically
        </label>

        <h2>Save</h2>
        <div className="actions">
          <select value={slot} onChange={(e) => setSlot(e.target.value as "p1" | "p2")}>
            <option value="p1">Player 1</option>
            <option value="p2">Player 2</option>
          </select>
          <button onClick={() => save().catch(fail)}>Save fighter</button>
          <button onClick={() => del(slot).then(() => setMsg(`Deleted ${slot.toUpperCase()}.`)).catch(fail)}>Delete saved</button>
        </div>
        <Link href="/fight">Go to the fight</Link>
      </aside>
    </div>
  );
}
