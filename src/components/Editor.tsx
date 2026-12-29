"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Catalog } from "@/ara/core/assets";
import { EARRINGS, FACIAL_HAIR } from "@/ara/core/looks";
import { ageToYears, DEFAULT_PARAMS, newFace, PRESETS, randomParams, sanitizeParams, yearsToAge, type HumanParams } from "@/ara/core/params";
import { applyFace, buildCharacter, clipNames, exportGlb, fightClipIds, getLib, idleClipId } from "@/lib/ara/builder";
import { DEFAULT_ANCHORS, detectFace, loadPhoto, type Detected, type FaceAnchors, type Pt } from "@/lib/face/bake";
import { del, get, put, type Saved } from "@/lib/storage";

const KEY = "faceAnchors";
const START: HumanParams = { ...DEFAULT_PARAMS, name: "Player" };
const PROCEDURAL_HAIR = [{ id: "buzz", name: "Buzz cut" }, { id: "mohawk", name: "Mohawk" }, { id: "cornrows", name: "Cornrows" }, { id: "box_braids", name: "Box braids" }];
const ANCHOR_SLIDERS: [string, "eyeL" | "eyeR" | "mouth", 0 | 1][] = [
  ["Left eye X", "eyeL", 0], ["Left eye Y", "eyeL", 1], ["Right eye X", "eyeR", 0], ["Right eye Y", "eyeR", 1], ["Mouth X", "mouth", 0], ["Mouth Y", "mouth", 1],
];
type Opt = { id: string; name: string };
const opts = (items: { id: string; name: string }[], none?: string): Opt[] => (none ? [{ id: "none", name: none }, ...items] : items);

function Row(p: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void }) {
  return (
    <div className="row">
      {p.label}
      <input type="range" min={p.min ?? 0} max={p.max ?? 1} step={p.step ?? 0.01} value={p.value} onChange={(e) => p.onChange(+e.target.value)} />
    </div>
  );
}
function Pick(p: { label: string; value: string; options: Opt[]; onChange: (v: string) => void }) {
  return (
    <div className="row">
      {p.label}
      <select value={p.value} onChange={(e) => p.onChange(e.target.value)}>
        {p.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  );
}
function Tint(p: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="row">
      {p.label}
      <input type="color" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </div>
  );
}
function Section(p: { title: string; open?: boolean; children: React.ReactNode }) {
  return <details open={p.open}><summary>{p.title}</summary>{p.children}</details>;
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}

export default function Editor() {
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; model: THREE.Object3D | null; mixer: THREE.AnimationMixer | null } | null>(null);
  const [p, setP] = useState<HumanParams>(START);
  const [cat, setCat] = useState<Catalog | null>(null);
  const [anchors, setAnchors] = useState<FaceAnchors>(DEFAULT_ANCHORS);
  const [busy, setBusy] = useState("Loading assets…");
  const [msg, setMsg] = useState("");
  const [slot, setSlot] = useState<"p1" | "p2">("p1");
  const built = useRef<Awaited<ReturnType<typeof buildCharacter>> | null>(null);
  const face = useRef<{ photo: ImageBitmap; det: Detected } | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ p, anchors });
  latest.current = { p, anchors };
  const todo = useRef({ build: false, reface: false });
  const running = useRef(false);
  const playIdle = useRef(false);
  const [idleOn, setIdleOn] = useState(false);

  const set = <K extends keyof HumanParams>(k: K, v: HumanParams[K]) => setP((q) => ({ ...q, [k]: v }));

  useEffect(() => {
    try {
      const s = localStorage.getItem(KEY);
      if (s) setAnchors({ ...DEFAULT_ANCHORS, ...JSON.parse(s) });
    } catch { /* ignore a corrupt saved value */ }
    getLib().then((l) => setCat(l.catalog)).catch((e) => setMsg(`Could not load the character assets: ${e instanceof Error ? e.message : e}. Did you run "npm run setup:3d-gen"?`));
  }, []);

  useEffect(() => {
    const el = mount.current!;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x15171c);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
    camera.position.set(0, 1.2, 3.8);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(2, 3, 4);
    scene.add(sun);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.95, 0);
    const resize = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize); // follows the container, not just the window
    ro.observe(el);
    const v = { scene, camera, controls, model: null as THREE.Object3D | null, mixer: null as THREE.AnimationMixer | null };
    view.current = v;
    const clock = new THREE.Clock();
    let raf = 0;
    const loop = () => {
      v.mixer?.update(clock.getDelta());
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      view.current = null;
    };
  }, []);

  async function show(blob: Blob) {
    const v = view.current;
    if (!v) return;
    const gltf = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), "");
    if (v.model) { v.scene.remove(v.model); disposeTree(v.model); }
    v.mixer?.stopAllAction();
    v.mixer = null;
    gltf.scene.traverse((o) => { o.frustumCulled = false; });
    const holder = new THREE.Group();
    holder.add(gltf.scene);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = box.getSize(new THREE.Vector3());
    console.log("[editor] model size", size.toArray(), "clips", gltf.animations.map((a) => a.name));
    if (!isFinite(size.y) || size.y <= 0) throw new Error("The built model has no size. See the console.");
    // Normalise: some exports are in other units. Scale to about 1.75 m tall, feet on the floor, centred.
    const k = 1.75 / size.y;
    holder.scale.setScalar(k);
    holder.position.set(-((box.min.x + box.max.x) / 2) * k, -box.min.y * k, -((box.min.z + box.max.z) / 2) * k);
    v.scene.add(holder);
    v.model = holder;
    if (playIdle.current && gltf.animations[0]) {
      v.mixer = new THREE.AnimationMixer(gltf.scene);
      v.mixer.clipAction(gltf.animations[0]).play();
    }
  }

  // One worker loop: whatever changed since the last pass decides how much has to be redone.
  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (todo.current.build || todo.current.reface) {
        const { build } = todo.current;
        todo.current = { build: false, reface: false };
        const { p, anchors } = latest.current;
        setBusy(build ? "Building character…" : "Updating face…");
        if (build || !built.current) built.current = await buildCharacter(p, setBusy);
        const { lib, ch } = built.current;
        if (face.current) {
          setBusy("Placing face…");
          const c = await applyFace(lib, ch, { ...face.current, anchors });
          if (!c) setMsg("Could not find the skin texture, so the face was not applied.");
          const pv = preview.current;
          if (c && pv) { pv.width = 256; pv.height = 256; pv.getContext("2d")!.drawImage(c, 0, 0, 256, 256); }
        }
        const idle = playIdle.current ? idleClipId() : undefined;
        setBusy("Preparing preview…");
        await show(await exportGlb(lib, ch, idle ? [idle] : []));
      }
      setBusy("");
    } catch (e) {
      console.error(e);
      setBusy("");
      setMsg(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    todo.current.build = true;
    const t = setTimeout(pump, 350);
    return () => clearTimeout(t);
  }, [p, pump]);

  useEffect(() => {
    if (!face.current) return;
    todo.current.reface = true;
    const t = setTimeout(pump, 250);
    return () => clearTimeout(t);
  }, [anchors, pump]);

  async function onPhoto(f: File) {
    setMsg("Finding your face…");
    const photo = await loadPhoto(f);
    const det = await detectFace(photo);
    if (!det) return setMsg("No face found. Use a well-lit photo that looks straight at the camera.");
    face.current = { photo, det };
    setMsg("Face found. Adjust the placement sliders if it sits in the wrong spot.");
    todo.current.reface = true;
    pump();
  }

  function updateAnchors(next: FaceAnchors) {
    setAnchors(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  }
  function setPoint(k: "eyeL" | "eyeR" | "mouth", i: 0 | 1, v: number) {
    const pt = [...anchors[k]] as Pt;
    pt[i] = v;
    updateAnchors({ ...anchors, [k]: pt });
  }
  function removeFace() {
    face.current = null;
    setMsg("Face removed.");
    todo.current.build = true;
    pump();
  }

  async function save() {
    if (running.current || !built.current) return setMsg("Wait for the preview to finish, then save.");
    running.current = true;
    try {
      setBusy("Saving fighter…");
      const { lib, ch } = built.current;
      const ids = fightClipIds();
      const glb = await exportGlb(lib, ch, ids);
      await put(slot, { glb, face: null, params: p } satisfies Saved);
      setMsg(`Saved as ${slot.toUpperCase()} with ${ids.length} animations: ${clipNames(ids).join(", ")}.`);
    } catch (e) {
      setMsg(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running.current = false;
      setBusy("");
    }
  }

  async function loadSaved() {
    const s = await get<Saved>(slot);
    if (!s?.params) return setMsg(`Nothing saved in ${slot.toUpperCase()} to edit.`);
    setP(sanitizeParams(s.params));
    setMsg("Loaded. The face is not stored with the fighter, so add your selfie again if you change the body.");
  }

  const setMix = (k: "african" | "asian" | "caucasian", v: number) => {
    const o = (["african", "asian", "caucasian"] as const).filter((x) => x !== k);
    const s = p[o[0]] + p[o[1]], rest = 1 - v;
    setP({ ...p, [k]: v, [o[0]]: s > 0 ? (rest * p[o[0]]) / s : rest / 2, [o[1]]: s > 0 ? (rest * p[o[1]]) / s : rest / 2 });
  };
  const categories = cat ? [...new Set(cat.sliders.map((g) => g.category))] : [];

  return (
    <div className="split">
      <div className="viewport">
        <div className="gl" ref={mount} />
        {busy && <div className="status">{busy}</div>}
      </div>
      <aside className="panel">
        <h1>Character editor</h1>
        <div className="actions">
          <select value="" onChange={(e) => e.target.value && setP(sanitizeParams({ ...DEFAULT_PARAMS, ...PRESETS[e.target.value], name: p.name }))}>
            <option value="">Start from a preset…</option>
            {Object.keys(PRESETS).map((n) => <option key={n}>{n}</option>)}
          </select>
          <button disabled={!cat} onClick={() => setP(randomParams(Math.floor(Math.random() * 1e9), cat!, p))}>Randomise</button>
          <button disabled={!cat} onClick={() => setP(newFace(p, Math.floor(Math.random() * 1e9), cat!))}>New face</button>
        </div>
        <p className="msg">{msg}</p>

        <Section title="Your face" open>
          <label>
            Selfie (stays on this device)
            <input type="file" accept="image/*" capture="user" onChange={(e) => e.target.files?.[0] && onPhoto(e.target.files[0]).catch((x) => setMsg(String(x)))} />
          </label>
          <div className="actions"><button onClick={removeFace}>Remove face</button></div>
          <canvas ref={preview} className="preview" width={256} height={256} />
          {ANCHOR_SLIDERS.map(([label, k, i]) => (
            <Row key={label} label={label} value={anchors[k][i]} step={0.005} onChange={(v) => setPoint(k, i, v)} />
          ))}
          <label className="check"><input type="checkbox" checked={anchors.mirror} onChange={(e) => updateAnchors({ ...anchors, mirror: e.target.checked })} />Mirror face left/right</label>
          <label className="check"><input type="checkbox" checked={anchors.flipV} onChange={(e) => updateAnchors({ ...anchors, flipV: e.target.checked })} />Flip face vertically</label>
        </Section>

        <Section title="Body">
          <div className="row">Name<input type="text" value={p.name} onChange={(e) => set("name", e.target.value)} /></div>
          <Row label="Male / female" value={p.gender} onChange={(v) => set("gender", v)} />
          <Row label={`Age: ${Math.round(ageToYears(p.age))}`} value={ageToYears(p.age)} min={18} max={90} step={1} onChange={(v) => set("age", yearsToAge(v))} />
          <Row label="Height" value={p.height} onChange={(v) => set("height", v)} />
          <Row label="Weight" value={p.weight} onChange={(v) => set("weight", v)} />
          <Row label="Muscle" value={p.muscle} onChange={(v) => set("muscle", v)} />
          <Row label="Proportions" value={p.proportions} onChange={(v) => set("proportions", v)} />
          <h3>Heritage</h3>
          <Row label="African" value={p.african} onChange={(v) => setMix("african", v)} />
          <Row label="Asian" value={p.asian} onChange={(v) => setMix("asian", v)} />
          <Row label="Caucasian" value={p.caucasian} onChange={(v) => setMix("caucasian", v)} />
          {cat && <Pick label="Skin" value={p.skin} options={[{ id: "auto", name: "Match heritage" }, ...opts(cat.skins)]} onChange={(v) => set("skin", v)} />}
          <Tint label="Skin tint" value={p.skinTint} onChange={(v) => set("skinTint", v)} />
        </Section>

        {cat && (
          <Section title="Face shape">
            {categories.map((c) => (
              <Section key={c} title={c}>
                {cat.sliders.filter((g) => g.category === c).map((g) => (
                  <div key={g.group}>
                    <h3>{g.group}</h3>
                    {g.sliders.map((s) => (
                      <Row key={s.id} label={s.label} value={p.modifiers[s.id] ?? 0} min={s.bipolar ? -1 : 0} max={1}
                        onChange={(v) => setP((q) => ({ ...q, modifiers: { ...q.modifiers, [s.id]: v } }))} />
                    ))}
                  </div>
                ))}
              </Section>
            ))}
          </Section>
        )}

        {cat && (
          <Section title="Eyes, hair and beard">
            <Pick label="Eyes" value={p.eyes} options={opts(cat.eyes)} onChange={(v) => set("eyes", v)} />
            <Pick label="Eyebrows" value={p.eyebrows} options={opts(cat.eyebrows, "None")} onChange={(v) => set("eyebrows", v)} />
            <Pick label="Eyelashes" value={p.eyelashes} options={opts(cat.eyelashes, "None")} onChange={(v) => set("eyelashes", v)} />
            <Pick label="Hair" value={p.hair} options={[{ id: "none", name: "Bald" }, ...PROCEDURAL_HAIR, ...opts(cat.hair)]} onChange={(v) => set("hair", v)} />
            <Tint label="Hair colour" value={p.hairColor} onChange={(v) => { set("hairColor", v); set("hairTint", v); }} />
            <Pick label="Beard" value={p.facialHair} options={FACIAL_HAIR.map((id: string) => ({ id, name: id.replace(/_/g, " ") }))} onChange={(v) => set("facialHair", v as HumanParams["facialHair"])} />
            <Tint label="Beard colour" value={p.beardColor} onChange={(v) => set("beardColor", v)} />
            <Pick label="Earrings" value={p.earrings} options={EARRINGS.map((id: string) => ({ id, name: id.replace(/_/g, " ") }))} onChange={(v) => set("earrings", v as HumanParams["earrings"])} />
          </Section>
        )}

        {cat && (
          <Section title="Clothes">
            <Pick label="Outfit" value={p.outfit} options={opts(cat.outfits, "Presets only")} onChange={(v) => set("outfit", v)} />
            <Tint label="Outfit tint" value={p.outfitTint} onChange={(v) => set("outfitTint", v)} />
            <Pick label="Shoes" value={p.shoes} options={opts(cat.shoes, "Barefoot")} onChange={(v) => set("shoes", v)} />
            <Pick label="Hat" value={p.hat} options={opts(cat.hats, "None")} onChange={(v) => set("hat", v)} />
            <p className="msg" style={{ minHeight: 0 }}>For separate tops and trousers, pick a preset at the top: it sets them for you.</p>
          </Section>
        )}

        <Section title="Preview">
          <label className="check">
            <input type="checkbox" checked={idleOn} onChange={(e) => {
              playIdle.current = e.target.checked;
              setIdleOn(e.target.checked);
              todo.current.reface = true;
              pump();
            }} />
            Play idle animation (experimental)
          </label>
        </Section>

        <Section title="Quality">
          <Pick label="Detail" value={p.detail} options={[{ id: "low", name: "Low (fast)" }, { id: "medium", name: "Medium" }, { id: "high", name: "High (slow)" }]} onChange={(v) => set("detail", v as HumanParams["detail"])} />
        </Section>

        <h2>Save fighter</h2>
        <div className="actions">
          <select value={slot} onChange={(e) => setSlot(e.target.value as "p1" | "p2")}>
            <option value="p1">Player 1</option>
            <option value="p2">Player 2</option>
          </select>
          <button onClick={save}>Save fighter</button>
          <button onClick={() => loadSaved().catch((e) => setMsg(String(e)))}>Edit saved</button>
          <button onClick={() => del(slot).then(() => setMsg(`Deleted ${slot.toUpperCase()}.`))}>Delete saved</button>
        </div>
        <Link href="/fight">Go to the fight</Link>
      </aside>
    </div>
  );
}
