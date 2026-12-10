// Both triangles of a cell share the same vertices and UVs. A single raster
// pass avoids the translucent clip edges of adjacent Canvas 2D draw calls.
const textures = new WeakMap();
let engine;

function start() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: true });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, `
      attribute vec4 point;
      varying vec2 uv;
      void main() { gl_Position = vec4(point.xy, 0.0, 1.0); uv = point.zw; }
    `],
    [gl.FRAGMENT_SHADER, `
      precision mediump float;
      uniform sampler2D paint;
      varying vec2 uv;
      void main() { gl_FragColor = texture2D(paint, uv); }
    `],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const point = gl.getAttribLocation(program, "point");
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 4, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  return { canvas, gl };
}

function textureFor(gl, source) {
  // The WebGL texture belongs to the source bitmap's lifetime.
  if (!textures.has(source)) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    textures.set(source, texture);
  } else gl.bindTexture(gl.TEXTURE_2D, textures.get(source));
}

// Inverse affine sampling fallback for software-only browser configurations.
// Adjacent triangles write into the same pixel buffer without alpha compositing.
const pixelsBySource = new WeakMap();
function software(ctx, source, vertices, width, height) {
  if (!pixelsBySource.has(source)) {
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const read = canvas.getContext("2d");
    read.drawImage(source, 0, 0);
    pixelsBySource.set(source, read.getImageData(0, 0, source.width, source.height).data);
  }
  const pixels = pixelsBySource.get(source);
  const out = ctx.createImageData(width, height);
  const sw = source.width, sh = source.height;
  for (let i = 0; i < vertices.length; i += 12) {
    const [ax, ay, au, av, bx, by, bu, bv, cx, cy, cu, cv] = vertices.subarray(i, i + 12);
    const ux = bx - ax, uy = by - ay, vx = cx - ax, vy = cy - ay;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) < .0001) continue;
    const top = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const bottom = Math.min(height, Math.ceil(Math.max(ay, by, cy)));
    const left = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const right = Math.min(width, Math.ceil(Math.max(ax, bx, cx)));
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const dx = x + .5 - ax, dy = y + .5 - ay;
        const s = (dx * vy - dy * vx) / det, t = (ux * dy - uy * dx) / det;
        if (s < -1e-5 || t < -1e-5 || s + t > 1.00001) continue;
        const fx = Math.max(0, Math.min(sw - 1, (au + s * (bu - au) + t * (cu - au)) * sw - .5));
        const fy = Math.max(0, Math.min(sh - 1, (av + s * (bv - av) + t * (cv - av)) * sh - .5));
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const rx = fx - ix, ry = fy - iy;
        const at = (iy * sw + ix) * 4, east = ix < sw - 1 ? 4 : 0, south = iy < sh - 1 ? sw * 4 : 0;
        const a = pixels[at + 3] * (1-rx) * (1-ry), b = pixels[at + east + 3] * rx * (1-ry);
        const c = pixels[at + south + 3] * (1-rx) * ry, d = pixels[at + east + south + 3] * rx * ry;
        const alpha = a + b + c + d, j = (y * width + x) * 4;
        if (!alpha) continue;
        for (let k = 0; k < 3; k++) out.data[j + k] =
          (a * pixels[at + k] + b * pixels[at + east + k] +
           c * pixels[at + south + k] + d * pixels[at + east + south + k]) / alpha;
        out.data[j + 3] = alpha;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
}

export function paintSurface(parent, part) {
  const layer = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
  layer.setAttribute("data-paint", part);
  if (part === "leg") layer.setAttribute("data-leg-skin", "");
  layer.setAttribute("pointer-events", "none");
  layer.setAttribute("display", "none");
  const canvas = document.createElement("canvas");
  layer.append(canvas);
  parent.append(layer);
  return { layer, canvas };
}

export function paintMesh(surface, texture, columns, rows, project) {
  const { layer, canvas } = surface;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const grid = rows.map((v) => columns.map((u) => {
    const [x, y] = project(u, v);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    return [x, y, u, v];
  }));
  const x = Math.floor(left) - 1, y = Math.floor(top) - 1;
  const width = Math.ceil(right) - x + 1, height = Math.ceil(bottom) - y + 1;
  const res = Math.min(2, 1024 / width, 1024 / height);
  const w = Math.ceil(width * res), h = Math.ceil(height * res);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  for (const [name, value] of Object.entries({ x, y, width, height })) layer.setAttribute(name, value);
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";

  if (engine === undefined) engine = start();
  const hardware = engine && !engine.gl.isContextLost();
  const vertices = new Float32Array((rows.length - 1) * (columns.length - 1) * 24);
  let at = 0;
  function vertex([vx, vy, u, v]) {
    const px = (vx - x) * w / width, py = (vy - y) * h / height;
    vertices[at++] = hardware ? 2 * px / w - 1 : px;
    vertices[at++] = hardware ? 1 - 2 * py / h : py;
    vertices[at++] = u;
    vertices[at++] = v;
  }
  for (let i = 1; i < rows.length; i++) {
    for (let j = 1; j < columns.length; j++) {
      const a = grid[i - 1][j - 1], b = grid[i - 1][j], c = grid[i][j - 1], d = grid[i][j];
      vertex(a); vertex(b); vertex(c);
      vertex(b); vertex(c); vertex(d);
    }
  }
  const ctx = canvas.getContext("2d");
  if (hardware) {
    const { gl } = engine;
    gl.viewport(0, 1024 - h, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 1024 - h, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    textureFor(gl, texture);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 4);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(engine.canvas, 0, 0, w, h, 0, 0, w, h);
  } else software(ctx, texture, vertices, w, h);
  layer.removeAttribute("display");
}

export function meshAxis(segments) {
  return Array.from({ length: segments + 1 }, (_, i) => i / segments);
}
