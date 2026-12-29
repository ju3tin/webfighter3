# Fighter

A Tekken-style fighting game scaffold in Next.js and three.js, with a full in-browser character editor
(built on [3d-gen](https://github.com/olatunde85/3d-gen)) where you put your own face on your fighter.

## Quick start

```bash
npm install
npm run setup:3d-gen     # one time: clones 3d-gen, downloads its assets (~420 MB), copies its code into src/ara
                         # and its assets into public/assets, and adds any dependencies it needs to package.json
npm install              # again, in case setup added dependencies
npm run dev              # http://localhost:3000
```

Needs Node 20+ and git. `/fight` works without the setup (fighters are coloured capsules); `/create` needs it.

## Pages

| Page | What it does |
| --- | --- |
| `/create` | The editor: presets, body, heritage, ~200 face-shape sliders, eyes, hair, beard, clothes, plus your selfie |
| `/fight` | The game. Uses the fighters saved as Player 1 and Player 2, or capsules |
| `/import` | Fallback: load a GLB exported from 3d-gen's own app, add a selfie, save |

## How the editor works

`src/lib/ara/builder.ts` is the only file that talks to 3d-gen's code:

1. `buildHuman()` builds the character from the sliders (a few seconds; edits are debounced).
2. If you added a selfie, `applyFace()` paints your face into the skin texture and points the skin material at it.
3. `runExport()` writes a rigged GLB in memory, which the preview loads. No download step.
4. **Save fighter** exports the GLB again with the fight animations baked in and stores it, with the settings, in IndexedDB.

Editing a saved fighter reloads its settings. The selfie is not stored (it is biometric data), so add it again
after changing anything that changes the skin texture.

## Calibrating the face (once)

The six placement sliders say where the eyes and mouth go on 3d-gen's skin texture. The defaults are guesses.
Add a selfie, drag the sliders until the face lines up on the 3D model (the model updates as you drag), and tick
Mirror or Flip if it is reversed. The values are saved in the browser and reused.

## Which animations are saved

`FIGHT_CLIP_PATTERNS` in `src/lib/ara/builder.ts` picks clips by name (idle, walk, punch, kick, block, hit reaction,
death, get up). After saving, the editor lists the clips it found. If a move is missing, add a pattern. The fight
engine's animation mapping is in `src/lib/fight/anim.ts`.

## Files

| Path | What it does |
| --- | --- |
| `src/components/Editor.tsx` | The `/create` editor UI and preview |
| `src/lib/ara/builder.ts` | Adapter to 3d-gen: build, face bake, GLB export, clip selection |
| `src/lib/face/bake.ts` | Face detection (MediaPipe) and compositing |
| `src/components/FightScene.tsx` | `/fight` scene, camera, HUD, input |
| `src/lib/fight/engine.ts` | Fight logic: fixed 60 Hz state machine, hits, rounds. No three.js |
| `src/lib/storage.ts` | IndexedDB save slots (p1, p2) |
| `src/ara/` | 3d-gen's source, copied in by the setup script (not committed) |

## Controls

P1: `A`/`D` move, hold back to block, `J` jab, `K` kick. P2: arrow keys, `,` `.`. `C` toggles the CPU opponent.

## Known limits and likely first-run problems

- **Not built or run yet.** This was written without network access. 3d-gen's code was read only partly
  (`params`, `human`, `assets`, `export`), so expect a fix or two on the first run.
- 3d-gen is a Vite app. If Next complains about `import.meta.env`, `?url` or `?raw` imports inside `src/ara`, replace
  those lines. Type errors in `src/ara` are ignored on purpose (`next.config.mjs`).
- The editor loads all morph targets up front (`lib.init()`), which is a large first download. It is cached after that.
  Switching to `initWeb()` plus `loadTargets()` would make it lighter.
- Building runs on the main thread, so the page pauses briefly on each change. A web worker would fix that.
- The age slider starts at 18. The face-placement defaults are guesses until you calibrate.
- The face is applied as a texture, so the head shape is still the sliders' shape. Fitting the face-shape sliders to
  your photo is a possible next step.
- Face photos are biometric data: get clear consent, keep processing on-device, and don't let people use another
  person's face.
- Canvas blur on the face edge is ignored by Safari, so the edge is harder there.
- Fighting: a jab, a kick and blocking on one axis. No jumps, throws or combos yet.
# webfighter3
