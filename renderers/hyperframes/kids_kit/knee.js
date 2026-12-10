const rad = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function readKneeStrip(image, sprite) {
  const canvas = document.createElement("canvas");
  const w = canvas.width = image.naturalWidth, h = canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const rows = new Map();
  function readRow(row) {
    if (rows.has(row)) return rows.get(row);
    let left = 0, right = -1, first = 0, last = -5;
    for (let x = 0; x < w; x++) {
      if (pixels[4 * (row * w + x) + 3] < 150) continue;
      if (x - last > 4) first = x;
      last = x;
      if (last - first > right - left) {
        left = first;
        right = last;
      }
    }
    if (right - left < 8) {
      rows.set(row, null);
      return null;
    }
    const colors = [0.02, 0.19, 0.43, 0.69, 0.86, 0.98].map((u) => {
      let x = Math.round(left + (right - left) * u);
      while (pixels[4 * (row * w + x) + 3] < 150) x--;
      const result = [0, 0, 0];
      let count = 0;
      for (let yy = Math.max(0, row - 2); yy <= Math.min(h - 1, row + 2); yy++) {
        const p = 4 * (yy * w + x);
        if (pixels[p + 3] < 145) continue;
        for (let c = 0; c < 3; c++) result[c] += pixels[p + c];
        count++;
      }
      return result.map((v) => v / count);
    });
    const x = (p) => sprite.x + p / w * sprite.width;
    const sample = { left: x(left), right: x(right + 1), colors };
    rows.set(row, sample);
    return sample;
  }
  return (y) => {
    const row = clamp((y - sprite.y) / sprite.height * h, 0, h - 1);
    const lower = Math.floor(row);
    const a = readRow(lower), b = readRow(Math.ceil(row));
    if (!a || !b || a === b) return a ?? b;
    const mix = (x, z) => x + (z - x) * (row - lower);
    return { left: mix(a.left, b.left), right: mix(a.right, b.right),
      colors: a.colors.map((color, i) => color.map((value, j) => mix(value, b.colors[i][j]))) };
  };
}

export function makeKnee(el, defs, id, thigh) {
  const gradient = el("linearGradient", { id, gradientUnits: "userSpaceOnUse" }, defs);
  const stops = [0, .12, .38, .66, .88, 1].map((offset) => el("stop", { offset }, gradient));
  const clip = (name) => {
    const clipId = id + name;
    const rect = el("rect", { x: -320, width: 640 }, el("clipPath", { id: clipId }, defs));
    return { rect, url: "url(#" + clipId + ")" };
  };
  const upperClip = clip("-upper"), lowerClip = clip("-lower");
  const patch = el("path", { display: "none", fill: "url(#" + id + ")", "data-knee-bridge": "" }, thigh);
  thigh.prepend(patch);
  const lowerGradient = el("linearGradient", { id: id + "-lower-color", gradientUnits: "userSpaceOnUse" }, defs);
  const lowerStops = stops.map((stop) => el("stop", { offset: stop.getAttribute("offset") }, lowerGradient));
  const fadeId = id + "-color-blend";
  const fade = el("linearGradient", { id: fadeId, gradientUnits: "userSpaceOnUse" }, defs);
  const blendStart = el("stop", { offset: 0, "stop-color": "black" }, fade);
  const blendEnd = el("stop", { offset: 1, "stop-color": "white" }, fade);
  const mask = el("mask", { id: id + "-color-mask", maskUnits: "userSpaceOnUse",
    x: -320, y: -320, width: 640, height: 640 }, defs);
  el("rect", { x: -320, y: -320, width: 640, height: 640, fill: `url(#${fadeId})` }, mask);
  const overlay = el("path", { display: "none", fill: `url(#${id}-lower-color)`, mask: `url(#${id}-color-mask)` }, thigh);
  patch.after(overlay);
  const outline = el("path", { display: "none", fill: "none", "stroke-width": 1.25,
    "stroke-linecap": "round", "stroke-linejoin": "round" }, thigh);
  return { patch, overlay, outline, gradient, stops, lowerGradient, lowerStops, fade, blendStart, blendEnd, upperClip, lowerClip };
}

export function drawKnee(node, upper, lower, upperStrip, lowerStrip, length, thighScale, shinScale, bend) {
  const { patch, overlay, outline, gradient, stops, lowerGradient, lowerStops, fade, blendStart, blendEnd, upperClip, lowerClip } = node;
  const amount = Math.abs(bend);
  const inset = 9 + clamp((amount - 36) / 78, 0, 1) * 14;
  const end = length * thighScale;
  let upperEnd = Math.max(end * .60, end - inset);
  let lowerStart = inset + clamp((amount - 24) / 49, 0, 1) * 7;
  let a = upperStrip?.(upperEnd / thighScale);
  let b = a && lowerStrip?.(lowerStart / shinScale);
  if (!b) {
    patch.setAttribute("display", "none");
    overlay.setAttribute("display", "none");
    outline.setAttribute("display", "none");
    return false;
  }
  const skin = ([r, g, b]) => r > 128 && r - b > 30 && r >= g + 12;
  const nearShin = lowerStrip(7);
  if (nearShin && skin(nearShin.colors[2]) && !skin(b.colors[2])) {
    // Stop on the same material when a tall sock starts just below the knee.
    let row = 7;
    b = nearShin;
    for (let sampleY = row + 2; sampleY < lowerStart / shinScale; sampleY += 2) {
      const sample = lowerStrip(sampleY);
      if (!sample || !skin(sample.colors[2])) break;
      row = sampleY;
      b = sample;
    }
    lowerStart = row * shinScale;
  }
  if (skin(b.colors[2]) && !skin(a.colors[2])) {
    // A shorts cuff sits above the knee in the source. Keep that transition
    // in the actual upper sprite instead of dragging cuff pigment over skin.
    const nearKnee = upperStrip(length - 4);
    if (nearKnee && skin(nearKnee.colors[2])) {
      upperEnd = (length - 4) * thighScale;
      a = nearKnee;
    }
  }

  const sin = Math.sin(bend * rad), cos = Math.cos(bend * rad);
  const shin = (x, y) => [cos * x - sin * y, end + sin * x + cos * y];
  const edge = (x, nextX) => {
    const from = [x, upperEnd - 2];
    const to = shin(nextX, lowerStart + 2);
    const outer = (x > (a.left + a.right) / 2) === (bend > 0);
    const chord = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const handle = Math.min(inset * (outer ? 1.12 : .40), chord * (outer ? .52 : .25));
    return { from, to, middle: [[x, upperEnd + handle], shin(nextX, lowerStart - handle)] };
  };
  const left = edge(a.left, b.left), right = edge(a.right, b.right);
  const curve = ({ middle, to }) => "C" + [...middle.flat(), ...to].join(" ");
  const reversed = { middle: [...right.middle].reverse(), to: right.from };
  const silhouette = "M" + left.from.join(" ") + curve(left) + "L" + right.to.join(" ") + curve(reversed) + "Z";
  patch.setAttribute("d", silhouette);
  overlay.setAttribute("d", silhouette);
  const outer = bend > 0 ? right : left;
  outline.setAttribute("d", "M" + outer.from.join(" ") + curve(outer));
  const rgb = (color) => "rgb(" + color.map(Math.round).join(",") + ")";
  const rim = bend > 0 ? 5 : 0;
  outline.setAttribute("stroke", rgb(a.colors[rim].map((v, c) => (v + b.colors[rim][c]) / 2)));
  for (let i = 0; i < stops.length; i++) {
    stops[i].setAttribute("stop-color", rgb(a.colors[i]));
    lowerStops[i].setAttribute("stop-color", rgb(b.colors[i]));
  }
  const setVector = (node, [x1, y1], [x2, y2]) => {
    for (const [name, value] of Object.entries({ x1, y1, x2, y2 })) node.setAttribute(name, value);
  };
  setVector(gradient, [a.left, upperEnd], [a.right, upperEnd]);
  setVector(lowerGradient, shin(b.left, lowerStart), shin(b.right, lowerStart));
  setVector(fade, [(a.left + a.right) / 2, upperEnd], shin((b.left + b.right) / 2, lowerStart));
  const materialChange = Math.hypot(...a.colors[2].map((value, channel) => value - b.colors[2][channel])) > 76;
  blendStart.setAttribute("offset", materialChange ? .06 : 0);
  blendEnd.setAttribute("offset", materialChange ? .31 : 1);
  upperClip.rect.setAttribute("y", -320);
  upperClip.rect.setAttribute("height", 320 + (upperEnd + 1) / thighScale);
  upper.setAttribute("clip-path", upperClip.url);
  lowerClip.rect.setAttribute("y", (lowerStart - 1) / shinScale);
  lowerClip.rect.setAttribute("height", 320);
  lower.setAttribute("clip-path", lowerClip.url);
  patch.removeAttribute("display");
  overlay.removeAttribute("display");
  outline.removeAttribute("display");
  return true;
}
