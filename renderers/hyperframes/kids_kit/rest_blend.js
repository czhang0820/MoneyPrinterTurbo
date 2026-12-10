// Rasterize the two registered plates into one opaque silhouette during a handoff.
// Signed distances move the contour. Painting from one plate at a time keeps
// separate sets of eyes, fingers and clothing marks out of the same frame.
const SVG = "http://www.w3.org/2000/svg";
const LIMIT = 24;
const hidden = '[display="none"], [visibility="hidden"], [opacity="0"]';
const attr = (node, key) => Number(node.getAttribute(key));

function rasterize(canvas, figure, reference, left, top, images, defs) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const node of figure.querySelectorAll("image, [data-knee-bridge], [data-paint]")) {
    const hiddenAncestor = node.closest(hidden);
    if (hiddenAncestor && figure.contains(hiddenAncestor)) continue;
    const m = reference.multiply(node.getCTM());
    ctx.save();
    for (let element = node; element !== figure; element = element.parentElement) {
      const id = element.getAttribute("clip-path")?.match(/^url\(#(.+)\)$/)?.[1];
      const clip = id && defs.querySelector(`#${id} > :first-child`);
      if (!clip) continue;
      const transform = reference.multiply(element.getCTM());
      ctx.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e - left, transform.f - top);
      const path = new Path2D(clip.getAttribute("d") ?? undefined);
      if (clip.tagName === "rect") path.rect(attr(clip, "x"), attr(clip, "y"), attr(clip, "width"), attr(clip, "height"));
      ctx.clip(path);
    }
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e - left, m.f - top);
    const source = images.get(node.getAttribute("href"));
    if (node.hasAttribute("data-paint")) {
      ctx.drawImage(node.firstElementChild, attr(node, "x"), attr(node, "y"), attr(node, "width"), attr(node, "height"));
    } else if (source?.naturalWidth) {
      ctx.drawImage(source, attr(node, "x"), attr(node, "y"), attr(node, "width"), attr(node, "height"));
    } else if (node.hasAttribute("data-knee-bridge")) {
      const gradientId = node.getAttribute("fill").slice(5, -1);
      const gradient = defs.querySelector(`#${gradientId}`);
      const fill = ctx.createLinearGradient(attr(gradient, "x1"), attr(gradient, "y1"),
        attr(gradient, "x2"), attr(gradient, "y2"));
      for (const stop of gradient.children) fill.addColorStop(attr(stop, "offset"), stop.getAttribute("stop-color"));
      ctx.fillStyle = fill;
      ctx.fill(new Path2D(node.getAttribute("d")));
    }
    ctx.restore();
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function contour({ data, width, height }) {
  const distance = new Float32Array(width * height);
  const paint = new Int32Array(distance.length);
  distance.fill(LIMIT);
  paint.fill(-1);
  const solid = (i) => data[i * 4 + 3] >= 128;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const inside = solid(i);
      if (inside) paint[i] = i;
      for (const other of [i - 1, i + 1, i - width, i + width]) {
        if (solid(other) === inside) continue;
        distance[i] = .5;
        if (!inside) paint[i] = other;
        break;
      }
    }
  }
  for (const dir of [1, -1]) {
    const first = dir > 0 ? 1 : height - 2, end = dir > 0 ? height - 1 : 0;
    const xFirst = dir > 0 ? 1 : width - 2, xEnd = dir > 0 ? width - 1 : 0;
    for (let y = first; y !== end; y += dir) {
      for (let x = xFirst; x !== xEnd; x += dir) {
        const i = y * width + x, above = i - dir * width, before = i - dir;
        const d0 = distance[before] + 1, d1 = distance[above] + 1;
        const d2 = distance[above - 1] + 1.414, d3 = distance[above + 1] + 1.414;
        const near = Math.min(d0, d1, d2, d3);
        if (near >= distance[i]) continue;
        distance[i] = near;
        if (paint[i] !== i) paint[i] = paint[near === d0 ? before : near === d1 ? above : near === d2 ? above - 1 : above + 1];
      }
    }
  }
  for (let i = 0; i < distance.length; i++) if (!solid(i)) distance[i] *= -1;
  return { distance, paint };
}

function register(input, joints, left, top, amount, source) {
  const { width, height, data } = input;
  const warped = new ImageData(width, height);
  const points = joints.map(([rig, art]) => {
    const x = rig.x + (art.x - rig.x) * amount, y = rig.y + (art.y - rig.y) * amount;
    const start = source === "rig" ? rig : art;
    return { x: x - left, y: y - top, dx: start.x - x, dy: start.y - y };
  });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let dx = 0, dy = 0, total = 0;
      for (const p of points) {
        const weight = 1 / ((x - p.x) ** 2 + (y - p.y) ** 2 + 32 ** 2) ** 2;
        dx += weight * p.dx;
        dy += weight * p.dy;
        total += weight;
      }
      const sx = x + dx / total, sy = y + dy / total;
      const col = Math.floor(sx), row = Math.floor(sy);
      if (row < 0 || row >= height - 1 || col < 0 || col >= width - 1) continue;
      const u = sx - col, v = sy - row;
      const a = (row * width + col) * 4, b = a + width * 4;
      const target = (y * width + x) * 4;
      const alphaA = data[a + 3] * (1 - u) * (1 - v), alphaB = data[a + 7] * u * (1 - v);
      const alphaC = data[b + 3] * (1 - u) * v, alphaD = data[b + 7] * u * v;
      const alpha = alphaA + alphaB + alphaC + alphaD;
      if (alpha < 1) continue;
      for (let c = 0; c < 3; c++) {
        warped.data[target + c] = (alphaA * data[a + c] + alphaB * data[a + 4 + c] +
          alphaC * data[b + c] + alphaD * data[b + 4 + c]) / alpha;
      }
      warped.data[target + 3] = alpha;
    }
  }
  return warped;
}

export function createRestBlend(root, images, defs) {
  const layer = document.createElementNS(SVG, "foreignObject");
  layer.setAttribute("display", "none");
  layer.setAttribute("data-rest-blend", "");
  const canvas = document.createElement("canvas");
  const rigCanvas = document.createElement("canvas"), artCanvas = document.createElement("canvas");
  layer.append(canvas);
  root.append(layer);
  // The canvas has no history. Rendering a previous time uses the same two inputs.
  return {
    hide() { layer.setAttribute("display", "none"); },
    draw(rig, art, amount, jointPairs) {
      const reference = root.getCTM().inverse();
      const joints = jointPairs.map(([a, b]) => [a.matrixTransform(reference), b.matrixTransform(reference)]);
      const corners = [rig, art].flatMap((figure) => {
        const box = figure.getBBox();
        const m = reference.multiply(figure.getCTM());
        return [box.x, box.x + box.width].flatMap((x) =>
          [box.y, box.y + box.height].map((y) => new DOMPoint(x, y).matrixTransform(m)));
      });
      const left = Math.floor(Math.min(...corners.map(({ x }) => x))) - 2;
      const top = Math.floor(Math.min(...corners.map(({ y }) => y))) - 2;
      const width = Math.ceil(Math.max(...corners.map(({ x }) => x))) - left + 2;
      const height = Math.ceil(Math.max(...corners.map(({ y }) => y))) - top + 2;
      if (width < 5 || height < 5) return false;
      for (const item of [canvas, rigCanvas, artCanvas]) {
        item.width = width;
        item.height = height;
      }
      for (const [key, value] of Object.entries({ x: left, y: top, width, height })) layer.setAttribute(key, value);
      const a = register(rasterize(rigCanvas, rig, reference, left, top, images, defs), joints, left, top, amount, "rig");
      const b = register(rasterize(artCanvas, art, reference, left, top, images, defs), joints, left, top, amount, "art");
      const ac = contour(a), bc = contour(b);
      const front = amount < .5 ? a : b, rear = amount < .5 ? b : a;
      const frontMap = amount < .5 ? ac.paint : bc.paint;
      const rearMap = amount < .5 ? bc.paint : ac.paint;
      const frontEdge = amount < .5 ? ac.distance : bc.distance;
      const ctx = canvas.getContext("2d");
      const frame = ctx.createImageData(width, height);
      for (let i = 0; i < ac.distance.length; i++) {
        const morph = ac.distance[i] * (1 - amount) + bc.distance[i] * amount;
        // A contour can move a few pixels around the registered source. Keep
        // unmatched features (a loose lock of hair, a thumb) on the same plate
        // instead of stretching its nearest paint across a far-away edge.
        const d = Math.max(frontEdge[i] - 2, Math.min(frontEdge[i] + 2, morph));
        if (d <= -.5) continue;
        const primary = frontMap[i] * 4, fallback = rearMap[i] * 4, target = i * 4;
        for (let c = 0; c < 3; c++) {
          frame.data[target + c] = primary >= 0 ? front.data[primary + c] : rear.data[fallback + c];
        }
        frame.data[target + 3] = Math.min(255, (d + .5) * 255);
      }
      ctx.putImageData(frame, 0, 0);
      layer.removeAttribute("display");
      return true;
    },
  };
}
