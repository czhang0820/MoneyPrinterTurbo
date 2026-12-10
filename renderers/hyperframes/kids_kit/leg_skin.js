import { meshAxis, paintMesh, paintSurface } from "./paint_mesh.js";

const radians = Math.PI / 180;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (p) => { p = clamp(p, 0, 1); return p * p * (3 - 2 * p); };
const meshColumns = meshAxis(16);

function removeLegIslands(pixels, width, height) {
  const size = width * height;
  const seen = new Uint8Array(size), queue = new Int32Array(size);
  const maxIsland = Math.min(96, Math.max(8, Math.round(size * .003)));
  for (let seed = 0; seed < size; seed++) {
    if (seen[seed] || pixels[4 * seed + 3] < 24) continue;
    seen[seed] = 1;
    queue[0] = seed;
    let last = 1;
    for (let i = 0; i < last; i++) {
      const index = queue[i], x = index % width, y = Math.floor(index / width);
      for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
        for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
          const next = row * width + col;
          if (seen[next] || pixels[4 * next + 3] < 24) continue;
          seen[next] = 1;
          queue[last++] = next;
        }
      }
    }
    if (last <= maxIsland) {
      for (let i = 0; i < last; i++) pixels[4 * queue[i] + 3] = 0;
    }
  }
}

function plate(image, sprite, { cleanArm, cleanLeg }) {
  const canvas = document.createElement("canvas");
  const w = canvas.width = image.naturalWidth, h = canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const xUnit = w / sprite.width, yUnit = h / sprite.height;
  if (cleanLeg) removeLegIslands(pixels, w, h);
  if (cleanArm) {
    for (let y = 0; y < h; y++) {
      const spans = [];
      for (let x = 0; x < w; x++) {
        if (pixels[4 * (y * w + x) + 3] < 115) continue;
        const last = spans.at(-1);
        if (last && x - last[1] <= 4) last[1] = x;
        else spans.push([x, x]);
      }
      if (spans.length < 2) continue;
      const main = spans.reduce((a, b) => a[1] - a[0] >= b[1] - b[0] ? a : b);
      const mainWidth = main[1] - main[0];
      if (mainWidth < 8) continue;
      for (const [left, right] of spans) {
        if (left === main[0] || right - left > mainWidth * .57) continue;
        const start = right < main[0] ? 0 : Math.floor((left + main[1]) / 2);
        const stop = right < main[0] ? Math.ceil((right + main[0]) / 2) : w;
        for (let x = start; x < stop; x++) pixels[4 * (y * w + x) + 3] = 0;
      }
    }
  }
  const flat = new Float32Array(4);
  function sample(x, y) {
    const sx = (x - sprite.x) * xUnit - .5, sy = (y - sprite.y) * yUnit - .5;
    const ix = Math.floor(sx), iy = Math.floor(sy), dx = sx - ix, dy = sy - iy;
    flat.fill(0);
    for (let j = 0; j < 2; j++) {
      if (iy + j < 0 || iy + j >= h) continue;
      for (let i = 0; i < 2; i++) {
        if (ix + i < 0 || ix + i >= w) continue;
        const p = 4 * ((iy + j) * w + ix + i);
        const alpha = pixels[p + 3] * (i ? dx : 1 - dx) * (j ? dy : 1 - dy);
        for (let c = 0; c < 3; c++) flat[c] += pixels[p + c] * alpha;
        flat[3] += alpha;
      }
    }
    return flat;
  }
  function section(y) {
    const row = clamp(Math.floor((y - sprite.y) * yUnit), 0, h - 1);
    let start = -1, end = -6, left = 0, right = -1;
    for (let x = 0; x < w; x++) {
      if (pixels[(row * w + x) * 4 + 3] < 140) continue;
      if (x - end > 4) start = x;
      end = x;
      if (end - start > right - left) [left, right] = [start, end];
    }
    if (right - left < 3) return null;
    return [sprite.x + left / xUnit, sprite.x + (right + 1) / xUnit];
  }
  return { sample, section };
}

function sectionNear(source, y, step) {
  // Average nearby opaque sections, excluding rounded synthetic cut ends.
  const spans = [0, 1, 2, 3, 4].map((i) => source.section(y + i * step)).filter(Boolean);
  if (!spans.length) return [-5, 5];
  return [0, 1].map((i) => spans.reduce((sum, pair) => sum + pair[i], 0) / spans.length);
}

export function limbTexture(upperImage, upper, lowerImage, lower, length, ankle, options = {}) {
  const a = plate(upperImage, upper, options), b = plate(lowerImage, lower, options);
  const band = Math.min(options.band ?? 9, length * .21);
  const before = sectionNear(a, length - band, -1);
  const after = sectionNear(b, band, 1);
  const jointWidth = Math.max(before[1] - before[0], after[1] - after[0]) / 2;
  const top = Math.min(upper.y, length + lower.y) - 1;
  const bottom = Math.max(upper.y + upper.height, length + lower.y + lower.height) + 1;
  const left = Math.floor(Math.min(upper.x, lower.x)) - 2;
  const right = Math.ceil(Math.max(upper.x + upper.width, lower.x + lower.width)) + 2;
  const texture = document.createElement("canvas");
  const w = texture.width = Math.ceil((right - left) * 2), h = texture.height = Math.ceil((bottom - top) * 2);
  const ctx = texture.getContext("2d");
  const data = ctx.createImageData(w, h);
  for (let i = 0; i < h; i++) {
    const y = mix(top, bottom, (i + .5) / h), d = y - length;
    const weight = ease((d + band) / (2 * band));
    const blend = weight > 0 && weight < 1;
    const edgeL = mix(before[0], after[0], weight), edgeR = mix(before[1], after[1], weight);
    // Texture coordinates outside the joint band are exactly the registered
    // plate coordinates. Inside, a local cross-section morph joins the two
    // widths without rescaling a whole sleeve or trouser row.
    const ay = blend ? length - band + (d + band) * .27 : y;
    const by = blend ? band + (d - band) * .27 : d;
    for (let j = 0; j < w; j++) {
      const x = mix(left, right, (j + .5) / w);
      const u = (x - edgeL) / Math.max(3, edgeR - edgeL);
      const edgeGuard = blend ? 1.25 * Math.sin(Math.PI * weight) : 0;
      const ax = blend ? mix(before[0] + edgeGuard, before[1] - edgeGuard, u) : x;
      const bx = blend ? mix(after[0] + edgeGuard, after[1] - edgeGuard, u) : x;
      const inkA = weight < 1 ? a.sample(ax, ay) : null;
      const inkB = weight > 0 ? b.sample(bx, by) : null;
      const inkAlpha = (inkA?.[3] ?? 0) * (1 - weight) + (inkB?.[3] ?? 0) * weight;
      if (inkAlpha < 1) continue;
      const p = (i * w + j) * 4;
      for (let c = 0; c < 3; c++) data.data[p + c] =
        ((inkA?.[c] ?? 0) * (1 - weight) + (inkB?.[c] ?? 0) * weight) / inkAlpha;
      // At a join, interpolate pigment independently of coverage. The
      // width morph defines the silhouette even when one plate is narrower.
      const coverage = clamp(Math.min(x - edgeL, edgeR - x) * 2 + .5, 0, 1) * 255;
      const firmness = (options.cleanArm || options.guard) && blend ? Math.sin(Math.PI * weight) : 0;
      data.data[p + 3] = mix(inkAlpha, coverage, firmness);
    }
  }
  ctx.putImageData(data, 0, 0);
  return { texture, left, right, top, bottom, length, ankle, jointWidth, guard: options.guard,
    rows: meshAxis(Math.ceil((bottom - top) / 3)) };
}

export function legTexture(upperImage, upper, lowerImage, lower, length, ankle, options = {}) {
  return limbTexture(upperImage, upper, lowerImage, lower, length, ankle, { ...options, cleanLeg: true });
}
export const makeLegSkin = (parent) => paintSurface(parent, "leg");

export function drawLimbSkin(surface, skin, bend, upperScale, lowerScale, { tuck = false, shoulder = 0,
  shoulderSide = 0, twist = 0, cuffExtension = 0 } = {}) {
  const { layer } = surface;
  const { texture, top, bottom, left, right, length, ankle, jointWidth, rows, guard } = skin;
  const pose = [skin, bend, upperScale, lowerScale, tuck, shoulder, shoulderSide, twist, cuffExtension];
  if (surface.pose?.every((value, i) => value === pose[i])) {
    layer.removeAttribute("display");
    return;
  }
  surface.pose = pose;
  const beta = bend * radians + (ankle ? Math.atan2(-ankle[0], ankle[1] * lowerScale) : 0);
  const lowerStretch = ankle ? Math.hypot(ankle[0], ankle[1] * lowerScale) / ankle[1] : lowerScale;
  const knee = length * upperScale;
  const magnitude = Math.min(3.13, Math.abs(beta));
  const direction = Math.sign(beta);
  const rotation = direction * magnitude;
  const sine = Math.sin(rotation), cosine = Math.cos(rotation);
  const tangent = Math.tan(magnitude / 2);
  const tail = (bottom - length) * lowerStretch;
  const guardEase = guard ? 5 * ease((magnitude - .85) / .95) : 0;
  const offset = Math.min(knee * .64, tail * .64, 12 + magnitude * 12 + jointWidth * .28 + guardEase);
  const radius = tangent > .001 ? offset / tangent : 1e6;

  paintMesh(surface, texture, meshColumns, rows, (u, v) => {
    const y = mix(top, bottom, v), d = y - length;
    const cuff = ankle ? cuffExtension * ease((d - ankle[1] + 8) / 15) : 0;
    const dist = d * (d < 0 ? upperScale : lowerStretch) + cuff;
    let cy, cx, angle;
    if (magnitude < .002 || dist <= -offset) {
      cx = 0; cy = knee + dist; angle = 0;
    } else if (dist >= offset) {
      cx = -sine * dist; cy = knee + cosine * dist; angle = rotation;
    } else {
      angle = rotation * (dist + offset) / (2 * offset);
      cx = direction * radius * (Math.cos(angle) - 1);
      cy = knee - offset + direction * radius * Math.sin(angle);
    }
    const correction = ankle ? ankle[0] * clamp(d / ankle[1], 0, 1) : 0;
    let x = mix(left, right, u) - correction;
    if (ankle && cuffExtension > 0) {
      x *= 1 - Math.min(.26, cuffExtension * .064) * ease((d - ankle[1] + 3) / 11);
    }
    const inner = -x * direction;
    if (inner > 0 && magnitude >= .002) {
      const compression = 1 - ease((Math.abs(dist) - offset) / Math.max(8, jointWidth));
      const limit = radius * .82;
      // A monotone compression both prevents the inner mesh from folding
      // through the joint and lets fabric/skin continue around the bend.
      const narrowed = limit * Math.tanh(inner / limit);
      x = mix(x, -direction * narrowed, compression);
    }
    if (tuck && y < 9) x *= Math.sin(Math.PI / 2 * clamp((y - top) / Math.max(1, 9 - top), 0, 1));
    const socket = shoulder * (1 - ease((y + 5) / Math.min(29, length * .62)));
    if (shoulder) {
      x = x * (1 + .14 * socket) - 5 * shoulderSide * socket;
      cy -= 5 * socket;
    }
    x *= 1 - Math.abs(twist) * .16 * ease(d / Math.max(1, bottom - length));
    return [cx + Math.cos(angle) * x, cy + Math.sin(angle) * x];
  });
}

export function drawLegSkin(surface, skin, bend, upperScale, lowerScale, tuck, cuffExtension) {
  drawLimbSkin(surface, skin, bend, upperScale, lowerScale, { tuck, cuffExtension });
}
