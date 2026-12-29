// Face baking: find the face in a selfie, then paint it into the character's skin texture.
// Everything runs in the browser. The photo never leaves the device.
import type { FaceLandmarker } from "@mediapipe/tasks-vision";

export type Pt = [number, number];

/** Where the face lands on the skin texture, as fractions (0-1) of its width/height, measured from the top-left. */
export interface FaceAnchors {
  eyeL: Pt; // the eye that sits on the LEFT in the texture
  eyeR: Pt; // the eye that sits on the RIGHT in the texture
  mouth: Pt; // centre of the mouth
  mirror: boolean; // swap left/right if the face comes out mirrored
  flipV: boolean; // turn on if the face appears upside-down on the 3D model
}

// Placeholder values. Every character UV layout is different, so calibrate these once on /create.
export const DEFAULT_ANCHORS: FaceAnchors = {
  eyeL: [0.4, 0.22],
  eyeR: [0.6, 0.22],
  mouth: [0.5, 0.34],
  mirror: false,
  flipV: false,
};

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

// MediaPipe landmark indices for the face silhouette.
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

let landmarker: Promise<FaceLandmarker> | null = null;
function getLandmarker(): Promise<FaceLandmarker> {
  if (!landmarker) {
    landmarker = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks(WASM);
      return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
        runningMode: "IMAGE",
        numFaces: 1,
      });
    })().catch((e) => {
      landmarker = null; // allow a retry after a failed load
      throw e;
    });
  }
  return landmarker;
}

export interface Detected {
  pts: Pt[]; // landmarks in photo pixels
  w: number;
  h: number;
}

export async function loadPhoto(file: File): Promise<ImageBitmap> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const s = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  if (s === 1) return bmp;
  const c = canvas(Math.round(bmp.width * s), Math.round(bmp.height * s));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return createImageBitmap(c);
}

export async function detectFace(img: ImageBitmap): Promise<Detected | null> {
  const lm = await getLandmarker();
  // Pass a canvas instead of an ImageBitmap: it is the most widely supported input.
  const c = canvas(img.width, img.height);
  c.getContext("2d")!.drawImage(img, 0, 0);
  const res = lm.detect(c);
  const f = res.faceLandmarks[0];
  if (!f) return null;
  return { pts: f.map((p) => [p.x * c.width, p.y * c.height] as Pt), w: c.width, h: c.height };
}

type Affine = [number, number, number, number, number, number];

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function det3(m: number[][]) {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}
function solve3(m: number[][], v: number[]) {
  const d = det3(m);
  return [0, 1, 2].map((c) => det3(m.map((row, r) => row.map((x, k) => (k === c ? v[r] : x)))) / d);
}
/** Affine transform mapping three source points onto three destination points (canvas setTransform order). */
function affine(src: Pt[], dst: Pt[]): Affine {
  const m = src.map((p) => [p[0], p[1], 1]);
  const [a, c, e] = solve3(m, dst.map((p) => p[0]));
  const [b, d, f] = solve3(m, dst.map((p) => p[1]));
  return [a, b, c, d, e, f];
}

function meanRGB(c: HTMLCanvasElement, cx: number, cy: number, r: number): [number, number, number] {
  const x = Math.max(0, Math.round(cx - r));
  const y = Math.max(0, Math.round(cy - r));
  const w = Math.max(1, Math.min(Math.round(r * 2), c.width - x));
  const h = Math.max(1, Math.min(Math.round(r * 2), c.height - y));
  const d = c.getContext("2d")!.getImageData(x, y, w, h).data;
  let R = 0, G = 0, B = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 200) continue;
    R += d[i]; G += d[i + 1]; B += d[i + 2]; n++;
  }
  return n ? [R / n, G / n, B / n] : [128, 128, 128];
}

/** Paints the detected face onto a copy of the base skin texture and returns the new canvas. */
export function compositeFace(
  base: ImageBitmap | HTMLImageElement | HTMLCanvasElement,
  photo: ImageBitmap,
  det: Detected,
  A: FaceAnchors,
  maxSize = 2048,
): HTMLCanvasElement {
  const s = Math.min(1, maxSize / base.width);
  const W = Math.round(base.width * s);
  const H = Math.round(base.height * s);
  const out = canvas(W, H);
  const ctx = out.getContext("2d")!;
  ctx.drawImage(base, 0, 0, W, H);

  // Landmarks (flipped vertically if requested, to match the flipped copy of the photo below).
  const P = det.pts.map(([x, y]) => [x, A.flipV ? det.h - y : y] as Pt);
  const srcPts: Pt[] = [mid(P[33], P[133]), mid(P[362], P[263]), mid(P[61], P[291])]; // image-left eye, image-right eye, mouth
  const eyeDist = Math.hypot(srcPts[0][0] - srcPts[1][0], srcPts[0][1] - srcPts[1][1]);

  const tinted = canvas(det.w, det.h);
  const tc = tinted.getContext("2d")!;
  if (A.flipV) { tc.translate(0, det.h); tc.scale(1, -1); }
  tc.drawImage(photo, 0, 0);
  tc.setTransform(1, 0, 0, 1, 0, 0);

  // Match the photo's skin tone to the texture's skin tone.
  const dstPts: Pt[] = (A.mirror ? [A.eyeR, A.eyeL, A.mouth] : [A.eyeL, A.eyeR, A.mouth]).map(
    ([u, v]) => [u * W, v * H] as Pt,
  );
  const sc: Pt = [(srcPts[0][0] + srcPts[1][0] + srcPts[2][0]) / 3, (srcPts[0][1] + srcPts[1][1] + srcPts[2][1]) / 3];
  const dc: Pt = [(dstPts[0][0] + dstPts[1][0] + dstPts[2][0]) / 3, (dstPts[0][1] + dstPts[1][1] + dstPts[2][1]) / 3];
  const srcRGB = meanRGB(tinted, sc[0], sc[1], eyeDist * 0.15);
  const dstRGB = meanRGB(out, dc[0], dc[1], W * 0.03);
  const gain = [0, 1, 2].map((i) => Math.min(1.6, Math.max(0.6, dstRGB[i] / Math.max(1, srcRGB[i]))));
  const img = tc.getImageData(0, 0, det.w, det.h);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] *= gain[0]; img.data[i + 1] *= gain[1]; img.data[i + 2] *= gain[2];
  }
  tc.putImageData(img, 0, 0);

  // Warp the photo so its eyes and mouth land on the anchors.
  const T = affine(srcPts, dstPts);
  const layer = canvas(W, H);
  const lc = layer.getContext("2d")!;
  lc.setTransform(...T);
  lc.drawImage(tinted, 0, 0);

  // Soft oval mask from the face silhouette, slightly inset, so hair and background don't leak in.
  const oval = OVAL.map((i) => P[i]);
  const cx = oval.reduce((t, p) => t + p[0], 0) / oval.length;
  const cy = oval.reduce((t, p) => t + p[1], 0) / oval.length;
  const mask = canvas(W, H);
  const mc = mask.getContext("2d")!;
  mc.filter = `blur(${Math.max(2, W * 0.008)}px)`; // Safari ignores canvas filters: the edge is just harder there
  mc.setTransform(...T);
  mc.beginPath();
  oval.forEach(([x, y], k) => {
    const px = cx + (x - cx) * 0.92, py = cy + (y - cy) * 0.92;
    if (k) mc.lineTo(px, py); else mc.moveTo(px, py);
  });
  mc.closePath();
  mc.fillStyle = "#fff";
  mc.fill();

  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = "destination-in";
  lc.drawImage(mask, 0, 0);
  ctx.drawImage(layer, 0, 0);
  return out;
}
