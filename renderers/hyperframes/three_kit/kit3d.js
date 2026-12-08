// three.js 场景小工具包：确定性逐帧渲染（HyperFrames 按时间 seek）+ HTML 标签 + 布局自检。
// 场景脚本写法：export default function build(K) { ...建场景...; return (t) => { ...按时间 t 摆放... }; }
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ParametricGeometry } from "three/addons/geometries/ParametricGeometry.js";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";

window.THREE = THREE; // HyperFrames three 适配器靠它等待贴图加载

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const EASE = {
  linear: (x) => x,
  in: (x) => x * x * x,
  out: (x) => 1 - Math.pow(1 - x, 3),
  inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  back: (x) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2),
};

export function run(build, opt) {
  const stage = document.getElementById("stage");
  const canvas = document.getElementById("c3");
  const labelLayer = document.getElementById("labels");
  const W = opt.w, H = opt.h, D = opt.duration;
  const PAL = opt.palette;
  const issues = [];
  const note = (msg) => { if (!issues.includes(msg)) issues.push(msg); };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opt.fov || 40, W / H, 0.05, 500);
  camera.position.set(0, 2.2, 9);
  camera.lookAt(0, 0, 0);

  // 默认灯光：天光 + 主光（带柔和阴影）+ 轮廓光
  const hemi = new THREE.HemisphereLight(0xffffff, new THREE.Color(PAL.bg2 || PAL.bg), 1.4);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, 8, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 40 });
  sun.shadow.radius = 4;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xffffff, 0.8);
  rim.position.set(-6, 3, -5);
  scene.add(rim);

  const labels = [];
  const K = {
    THREE, scene, camera, renderer, W, H, D, PAL,
    lights: { hemi, sun, rim },
    RoundedBoxGeometry, ParametricGeometry, ConvexGeometry,
    v3: (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z),
    color: (c) => new THREE.Color(PAL[String(c).toLowerCase()] || c),
    // 时间窗 [a,b] 内 0→1 的进度（带缓动）；t<a 为 0，t>b 为 1
    at(t, a, b, ease = "inOut") { return (EASE[ease] || EASE.inOut)(clamp01((t - a) / Math.max(1e-6, b - a))); },
    lerp: (a, b, k) => a + (b - a) * k,
    mat(color, o = {}) {
      return new THREE.MeshStandardMaterial({
        color: K.color(color), roughness: o.rough ?? 0.45, metalness: o.metal ?? 0.05,
        transparent: o.opacity != null && o.opacity < 1, opacity: o.opacity ?? 1,
        emissive: o.emissive ? K.color(o.emissive) : 0x000000, emissiveIntensity: o.glow ?? 0.6,
        side: o.double ? THREE.DoubleSide : THREE.FrontSide, flatShading: !!o.flat,
      });
    },
    // 加一个网格到场景（默认投/收阴影）
    add(geometry, color, o = {}) {
      const m = new THREE.Mesh(geometry, color instanceof THREE.Material ? color : K.mat(color, o));
      m.castShadow = o.shadow !== false; m.receiveShadow = true;
      if (o.at) m.position.set(...o.at);
      (o.parent || scene).add(m);
      return m;
    },
    box: (w, h, d, color, o = {}) => K.add(new RoundedBoxGeometry(w, h, d, 4, o.radius ?? Math.min(w, h, d) * 0.08), color, o),
    sphere: (r, color, o = {}) => K.add(new THREE.SphereGeometry(r, 64, 32), color, o),
    cyl: (rt, rb, h, color, o = {}) => K.add(new THREE.CylinderGeometry(rt, rb, h, 64), color, o),
    // 粗线（管子）：points 为 [[x,y,z],...]
    tube(points, radius, color, o = {}) {
      const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), !!o.closed);
      return K.add(new THREE.TubeGeometry(curve, Math.max(32, points.length * 16), radius, 16, !!o.closed), color, o);
    },
    // 箭头：K.arrow(from, to, color) → 对象；K.setArrow(arrow, from, to) 每帧更新
    arrow(from, to, color, o = {}) {
      const r = o.radius ?? 0.05, g = new THREE.Group();
      const mat = K.mat(color, o);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 24), mat);
      const head = new THREE.Mesh(new THREE.ConeGeometry(r * 2.6, r * 7, 32), mat);
      shaft.castShadow = head.castShadow = true;
      g.add(shaft, head); g.userData = { shaft, head, r };
      (o.parent || scene).add(g);
      K.setArrow(g, from, to);
      return g;
    },
    setArrow(g, from, to) {
      const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
      const dir = b.clone().sub(a), len = dir.length(), hl = Math.min(g.userData.r * 7, len * 0.4);
      g.visible = len > 1e-4;
      if (!g.visible) return;
      g.position.copy(a);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      g.userData.shaft.scale.set(1, Math.max(1e-4, len - hl), 1);
      g.userData.shaft.position.y = (len - hl) / 2;
      g.userData.head.position.y = len - hl / 2;
    },
    // 地面：只接收阴影的圆盘（颜色默认随风格）
    ground(o = {}) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(o.size ?? 12, 96),
        o.shadowOnly ? new THREE.ShadowMaterial({ opacity: 0.18 }) : K.mat(o.color || PAL.card || PAL.bg2, { rough: 0.95 }));
      m.rotation.x = -Math.PI / 2; m.position.y = o.y ?? 0; m.receiveShadow = true;
      scene.add(m);
      return m;
    },
    // 相机绕 target 旋转：deg 为水平角（0 = 正前方 +z），height 为相机高度
    orbit(deg, o = {}) {
      const tg = new THREE.Vector3(...(o.target || [0, 0, 0])), r = o.radius ?? 9, a = THREE.MathUtils.degToRad(deg);
      camera.position.set(tg.x + r * Math.sin(a), o.height ?? tg.y + 2.2, tg.z + r * Math.cos(a));
      camera.lookAt(tg);
    },
    look(pos, target = [0, 0, 0]) { camera.position.set(...pos); camera.lookAt(...target); },
    // HTML 标签（中文清晰）：跟随 3D 点或物体；from/to 控制出现时间
    label(text, target, o = {}) {
      const el = document.createElement("div");
      el.className = "k3label" + (o.plain ? " plain" : "");
      el.textContent = text;
      el.style.fontSize = `${o.size ?? 40}px`;
      const c = o.color ? K.color(o.color).getStyle() : null;
      if (c) el.style.setProperty("--lc", c);
      labelLayer.appendChild(el);
      const lab = { el, text, target, off: o.offset || [0, 0, 0], from: o.from ?? 0, to: o.to ?? D + 1, opacity: 1 };
      labels.push(lab);
      return lab;
    },
  };

  const update = build(K) || (() => {});
  const v = new THREE.Vector3();

  function placeLabels(t) {
    for (const l of labels) {
      const tgt = l.target;
      if (Array.isArray(tgt)) v.set(...tgt); else tgt.getWorldPosition(v);
      v.add(new THREE.Vector3(...l.off));
      v.project(camera);
      const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
      const k = Math.min(K.at(t, l.from, l.from + 0.35, "out"), 1 - K.at(t, l.to - 0.25, l.to, "in"));
      const vis = (Array.isArray(tgt) || tgt.visible !== false) && v.z < 1;
      l.el.style.opacity = vis ? k * l.opacity : 0;
      l.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${0.9 + 0.1 * k})`;
      l.shown = vis && k * l.opacity > 0.5;
    }
  }

  // 布局自检：标签出界/互相重叠、画面太空或主体出画（只在抽样时刻）
  function check(t) {
    const shown = labels.filter((l) => l.shown).map((l) => ({ l, r: l.el.getBoundingClientRect() }));
    const s = stage.getBoundingClientRect();
    for (const { l, r } of shown) {
      if (r.left < s.left - 4 || r.right > s.right + 4 || r.top < s.top - 4 || r.bottom > s.bottom + 4)
        note(`t=${t.toFixed(1)}s 标签「${l.text}」超出画面`);
      if (r.height < 30) note(`标签「${l.text}」字太小（${Math.round(r.height)}px），size 至少 36`);
    }
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i].r, b = shown[j].r;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > -6 && oy > -6) note(`t=${t.toFixed(1)}s 标签「${shown[i].l.text}」和「${shown[j].l.text}」重叠或太挤`);
    }
    // 主体包围盒投影：太小（画面空）或出画
    const box = new THREE.Box3();
    scene.traverse((o) => { if (o.isMesh && o.visible && !(o.material && o.material.isShadowMaterial) && o.geometry.type !== "CircleGeometry") box.expandByObject(o); });
    if (!box.isEmpty()) {
      let x0 = 1, x1 = -1, y0 = 1, y1 = -1, behind = false;
      for (const cx of [box.min.x, box.max.x]) for (const cy of [box.min.y, box.max.y]) for (const cz of [box.min.z, box.max.z]) {
        v.set(cx, cy, cz).project(camera);
        if (v.z > 1) behind = true;
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
      const cover = Math.max(0, Math.min(x1, 1) - Math.max(x0, -1)) * Math.max(0, Math.min(y1, 1) - Math.max(y0, -1)) / 4;
      // 实际画出来的像素范围（画布透明，alpha>0 即有东西）
      const gl = renderer.getContext(), step = 4;
      const px = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let pl = W, pr = -1, pt = H, pb = -1;
      for (let yy = 0; yy < H; yy += step) for (let xx = 0; xx < W; xx += step) {
        if (px[(yy * W + xx) * 4 + 3] > 24) { pl = Math.min(pl, xx); pr = Math.max(pr, xx); pt = Math.min(pt, H - yy); pb = Math.max(pb, H - yy); }
      }
      if (pr >= 0 && t > D * 0.25) {
        const fw = (pr - pl) / W, fh = (pb - pt) / H;
        if (fh < 0.4) note(`t=${t.toFixed(1)}s 画出来的东西只占画布高度的 ${(fh * 100).toFixed(0)}%（上下太空）：竖屏要把相机抬高俯视、拉近，或把东西上下排布，让主体占高度 ≥ 45%`);
        if (fw < 0.5) note(`t=${t.toFixed(1)}s 画出来的东西只占画布宽度的 ${(fw * 100).toFixed(0)}%：相机拉近或把物体放大`);
        const cy = (pt + pb) / 2 / H;
        if (cy < 0.3 || cy > 0.7) note(`t=${t.toFixed(1)}s 主体偏${cy < 0.3 ? "上" : "下"}（中心在画布 ${(cy * 100).toFixed(0)}% 高度处），应放在中部`);
      } else if (pr < 0 && t > D * 0.1) note(`t=${t.toFixed(1)}s 画面是空的`);
      if (x0 < -1.35 || x1 > 1.35 || y0 < -1.35 || y1 > 1.35) note(`t=${t.toFixed(1)}s 物体明显出画（投影范围 x ${x0.toFixed(2)}~${x1.toFixed(2)}, y ${y0.toFixed(2)}~${y1.toFixed(2)}）`);
    }
  }

  function renderAt(t) {
    t = Math.max(0, Math.min(D, t));
    update(t);
    renderer.render(scene, camera);
    placeLabels(t);
  }

  window.__k3 = {
    renderAt,
    // 自检：在若干时刻渲染并检查，返回问题列表（预检脚本调用）
    selfCheck(times) {
      issues.length = 0;
      for (const t of times) { renderAt(t); check(t); }
      return issues.slice();
    },
  };

  const state = { t: 0 };
  const tl = window.__panelTl;
  if (tl) tl.to(state, { t: D, duration: D, ease: "none", onUpdate: () => renderAt(state.t) }, 0);
  window.addEventListener("hf-seek", (e) => { if (typeof e.detail?.time === "number") renderAt(e.detail.time); });
  renderAt(0);
  document.fonts.ready.then(() => renderAt(state.t));
}
