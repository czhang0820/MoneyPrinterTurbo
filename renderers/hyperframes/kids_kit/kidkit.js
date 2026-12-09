// 儿歌动画工具箱（SVG 2D，可动的卡通角色 + 场景元素 + 跟节拍/歌声的辅助函数）。
// 场景脚本写法：export default function build(K) { ...建场景...; return (t) => { ...按时间 t 摆放... }; }
// t 是本段的本地秒数（0 ~ K.D）；返回的函数必须是 t 的纯函数（可以任意跳帧），不能用 Math.random / Date。
const NS = "http://www.w3.org/2000/svg";

export function run(build, opt) {
  // 属性值出现 NaN / undefined 时直接报错，并指出 scene.js 的行号（否则浏览器只说“Expected number”）
  if (!Element.prototype.__kkGuard) {
    const sa = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (k, v) {
      if (typeof v === "number" ? !Number.isFinite(v) : (v === undefined || /NaN|undefined|Infinity/.test(String(v)))) {
        const at = (new Error().stack || "").split("\n").find((l) => l.includes("scene.js")) || "";
        const m = at.match(/scene\.js:(\d+):(\d+)/);
        throw new Error(`<${this.tagName}> 的属性 ${k} = "${String(v).slice(0, 60)}"（有 NaN/undefined）` +
          (m ? `，出在 scene.js 第 ${m[1]} 行` : "，检查传给 kidkit 函数的参数是否都是数字"));
      }
      return sa.call(this, k, v);
    };
    Element.prototype.__kkGuard = true;
  }
  const svg = document.getElementById("stage");
  const W = opt.w, H = opt.h, D = opt.duration;
  const PAL = opt.palette || {};
  const SONG = opt.song || { beats: [], env: [], env_fps: 30, words: [], lines: [], tempo: 100 };
  const CAP_TOP = opt.capTop || H * 0.78;
  const issues = [];
  const note = (m) => { if (!issues.includes(m)) issues.push(m); };

  // ---------------- 基础 ----------------
  const el = (tag, attrs = {}, parent = null) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const defs = el("defs", {}, svg);
  const world = el("g", { id: "world" }, svg);
  const layers = { back: el("g", {}, world), mid: el("g", {}, world), front: el("g", {}, world) };
  const fx = el("g", { id: "fx" }, svg);   // 不随镜头移动的特效层（闪光、星星雨）
  const parallax = { back: 0.35, mid: 0.75, front: 1 };
  let gradN = 0;
  const grad = (stops, vertical = true) => {
    const id = "g" + (++gradN);
    const g = el("linearGradient", { id, x1: 0, y1: 0, x2: vertical ? 0 : 1, y2: vertical ? 1 : 0 }, defs);
    stops.forEach((c, i) => el("stop", { offset: (i / Math.max(1, stops.length - 1)), "stop-color": c }, g));
    return `url(#${id})`;
  };
  const lerp = (a, b, k) => a + (b - a) * k;
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const ease = {
    linear: (k) => k, inOut: (k) => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2,
    out: (k) => 1 - Math.pow(1 - k, 3), in: (k) => k * k * k,
    back: (k) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); },
    bounce: (k) => { const n = 7.5625, d = 2.75; if (k < 1 / d) return n * k * k; if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75;
      if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375; return n * (k -= 2.625 / d) * k + 0.984375; },
  };
  // 在 [t0, t1] 内从 0 走到 1（带缓动），之外夹住
  const span = (t, t0, t1, e = "inOut") => (ease[e] || ease.inOut)(clamp((t - t0) / Math.max(1e-6, t1 - t0)));
  // rand(seed) → 0~1 的固定伪随机数（同一个 seed 永远一样）；rng(seed) → 生成器，每次调用给下一个数
  const rand = (seed) => { const x = Math.sin((+seed || 0) * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
  const rng = (seed) => { let k = 0; return () => rand((+seed || 0) * 7.13 + (++k) * 1.37); };
  const shade = (hex, amt) => {  // amt<0 变暗，>0 变亮
    const n = parseInt(String(hex).replace("#", "").padEnd(6, "0").slice(0, 6), 16);
    let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = (c) => Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt);
    return "#" + [f(r), f(g), f(b)].map((c) => clamp(c, 0, 255).toString(16).padStart(2, "0")).join("");
  };
  const tf = (x, y, s = 1, rot = 0, flip = false) =>
    `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${rot.toFixed(2)}) scale(${(flip ? -s : s).toFixed(4)} ${s.toFixed(4)})`;
  const OUT = "#3b2a20", SW = 5;  // 统一的描边色与粗细（卡通感）
  const stroke = { stroke: OUT, "stroke-width": SW, "stroke-linejoin": "round", "stroke-linecap": "round" };

  // ---------------- 歌曲 / 节拍 ----------------
  const beats = (SONG.beats || []).slice().sort((a, b) => a - b);
  const period = SONG.tempo ? 60 / SONG.tempo : 0.6;
  const beatIndex = (t) => { let i = -1; for (let k = 0; k < beats.length; k++) { if (beats[k] <= t) i = k; else break; } return i; };
  const beatPhase = (t) => {  // 当前拍内的进度 0~1（没有节拍信息时按速度推算）
    const i = beatIndex(t);
    if (i < 0) return ((t / period) % 1 + 1) % 1;
    const a = beats[i], b = beats[i + 1] ?? a + period;
    return clamp((t - a) / Math.max(1e-3, b - a));
  };
  const beatPulse = (t, sharp = 6) => Math.exp(-sharp * beatPhase(t));  // 每拍开头一下脉冲 1→0
  const envAt = (t) => {  // 人声响度 0~1（用于嘴巴开合）
    const e = SONG.env || [], f = SONG.env_fps || 30;
    if (!e.length) return 0;
    const x = t * f, i = Math.floor(x), k = x - i;
    return clamp(lerp(e[clamp(i, 0, e.length - 1)] || 0, e[clamp(i + 1, 0, e.length - 1)] || 0, k));
  };
  const wordAt = (t) => (SONG.words || []).find((w) => w.start <= t && t < w.end) || null;
  const lineAt = (t) => (SONG.lines || []).find((l) => l.start <= t && t < l.end) || null;

  // ---------------- 镜头 ----------------
  const cam = { x: 0, y: 0, zoom: 1 };
  const applyCam = () => {
    for (const [k, g] of Object.entries(layers)) {
      const f = parallax[k];
      g.setAttribute("transform", `translate(${W / 2} ${H / 2}) scale(${cam.zoom}) translate(${-W / 2 - cam.x * f} ${-H / 2 - cam.y * f})`);
    }
  };

  // ---------------- 角色登记（自检用） ----------------
  const actors = [];

  // ---------------- 小朋友 ----------------
  // 原点在臀部中心；站立时脚底在 y≈+150，头顶在 y≈-300（scale=1）。
  const SKIN = { light: "#ffdcc2", fair: "#f6c9a4", tan: "#e0a878", brown: "#b97a4f", dark: "#7d4b2c" };
  function kid(spec = {}, layer = "mid") {
    const S = Object.assign({ skin: "fair", hair: "short", hairColor: "#4a2f1d", shirt: "#ff7a59", pants: "#3d6fd1",
      shoes: "#5a3a2a", dress: false, hat: "none", hatColor: "#ffd23f", cheeks: true, name: "" }, spec);
    const skin = SKIN[S.skin] || S.skin;
    const root = el("g", {}, layers[layer] || layer);
    const backHair = el("g", {}, root);
    const legL = el("g", {}, root), legR = el("g", {}, root);
    const leg = (g, dx) => {
      el("rect", { x: dx - 17, y: -4, width: 34, height: 118, rx: 16, fill: S.dress ? skin : S.pants, ...stroke }, g);
      el("ellipse", { cx: dx + 4, cy: 122, rx: 28, ry: 17, fill: S.shoes, ...stroke }, g);
    };
    leg(legL, -26); leg(legR, 26);
    const body = el("g", {}, root);
    if (S.dress) el("path", { d: "M-46 -118 Q0 -132 46 -118 L78 22 Q0 40 -78 22 Z", fill: S.shirt, ...stroke }, body);
    else el("path", { d: "M-50 -118 Q0 -132 50 -118 L56 10 Q0 22 -56 10 Z", fill: S.shirt, ...stroke }, body);
    el("path", { d: "M-22 -122 Q0 -104 22 -122", fill: "none", ...stroke, "stroke-width": 4 }, body);  // 领口
    const arm = (side) => {
      const g = el("g", {}, root);
      const sx = side * 50;
      el("rect", { x: sx - 14, y: -118, width: 28, height: 96, rx: 14, fill: S.shirt, ...stroke }, g);
      el("circle", { cx: sx, cy: -18, r: 17, fill: skin, ...stroke }, g);
      return { g, px: sx, py: -110 };
    };
    const armL = arm(-1), armR = arm(1);
    const head = el("g", {}, root);
    el("rect", { x: -14, y: -140, width: 28, height: 24, fill: skin, ...stroke }, head);  // 脖子
    // 后面的头发（长发 / 辫子）
    if (S.hair === "long") el("path", { d: "M-78 -230 Q-96 -120 -62 -96 L62 -96 Q96 -120 78 -230 Z", fill: S.hairColor, ...stroke }, backHair);
    if (S.hair === "pigtails") { el("circle", { cx: -88, cy: -200, r: 30, fill: S.hairColor, ...stroke }, head);
      el("circle", { cx: 88, cy: -200, r: 30, fill: S.hairColor, ...stroke }, head); }
    el("circle", { cx: -70, cy: -205, r: 15, fill: skin, ...stroke }, head);  // 耳朵
    el("circle", { cx: 70, cy: -205, r: 15, fill: skin, ...stroke }, head);
    el("circle", { cx: 0, cy: -210, r: 72, fill: skin, ...stroke }, head);
    const hairPath = {
      short: "M-74 -214 Q-80 -292 0 -290 Q80 -292 74 -214 Q52 -252 0 -250 Q-30 -250 -50 -236 Z",
      long: "M-76 -206 Q-84 -294 0 -292 Q84 -294 76 -206 Q60 -256 10 -258 Q-40 -256 -76 -206 Z",
      pigtails: "M-74 -210 Q-80 -294 0 -290 Q80 -294 74 -210 Q50 -258 0 -256 Q-50 -258 -74 -210 Z",
      bun: "M-74 -212 Q-80 -290 0 -288 Q80 -290 74 -212 Q40 -250 0 -248 Q-40 -250 -74 -212 Z",
      spiky: "M-74 -214 L-70 -268 L-44 -258 L-30 -300 L-8 -266 L14 -304 L30 -264 L56 -290 L58 -254 L76 -258 L74 -214 Q40 -246 0 -246 Q-40 -246 -74 -214 Z",
      curly: null, bald: null,
    }[S.hair];
    if (S.hair === "curly") for (let k = 0; k < 9; k++) {
      const a = Math.PI * (0.95 + k * 0.1375);
      el("circle", { cx: Math.cos(a) * 70, cy: -214 + Math.sin(a) * 72, r: 24, fill: S.hairColor, ...stroke }, head);
    }
    else if (hairPath) el("path", { d: hairPath, fill: S.hairColor, ...stroke }, head);
    if (S.hair === "bun") el("circle", { cx: 0, cy: -300, r: 28, fill: S.hairColor, ...stroke }, head);
    // 脸
    const eyes = el("g", {}, head);
    const eye = (dx) => { const g = el("g", { transform: `translate(${dx} -208)` }, eyes);
      el("ellipse", { cx: 0, cy: 0, rx: 10, ry: 13, fill: "#2a1d16" }, g);
      el("circle", { cx: 3, cy: -5, r: 4, fill: "#fff" }, g); return g; };
    const eL = eye(-26), eR = eye(26);
    if (S.cheeks) { el("ellipse", { cx: -44, cy: -180, rx: 13, ry: 8, fill: "#ff8f8f", opacity: 0.55 }, head);
      el("ellipse", { cx: 44, cy: -180, rx: 13, ry: 8, fill: "#ff8f8f", opacity: 0.55 }, head); }
    const smile = el("path", { d: "M-18 -172 Q0 -158 18 -172", fill: "none", ...stroke, "stroke-width": 4.5 }, head);
    const mouth = el("g", { transform: "translate(0 -166)" }, head);
    el("ellipse", { cx: 0, cy: 0, rx: 15, ry: 14, fill: "#8a2b2b", ...stroke, "stroke-width": 4 }, mouth);
    el("ellipse", { cx: 0, cy: 7, rx: 8, ry: 5, fill: "#ff7d8b" }, mouth);
    // 帽子
    const hc = S.hatColor;
    if (S.hat === "cap") { el("path", { d: "M-72 -240 Q-70 -300 0 -300 Q70 -300 72 -240 Z", fill: hc, ...stroke }, head);
      el("path", { d: "M10 -244 Q80 -252 112 -236 Q80 -226 10 -232 Z", fill: shade(hc, -0.15), ...stroke }, head); }
    if (S.hat === "sunhat") { el("ellipse", { cx: 0, cy: -248, rx: 118, ry: 26, fill: hc, ...stroke }, head);
      el("path", { d: "M-62 -250 Q-60 -316 0 -316 Q60 -316 62 -250 Z", fill: hc, ...stroke }, head);
      el("path", { d: "M-60 -262 Q0 -250 60 -262", fill: "none", stroke: shade(hc, -0.35), "stroke-width": 10 }, head); }
    if (S.hat === "bow") { el("path", { d: "M40 -270 L80 -296 L80 -244 Z M40 -270 L0 -296 L0 -244 Z", fill: hc, ...stroke }, head);
      el("circle", { cx: 40, cy: -270, r: 10, fill: shade(hc, -0.2), ...stroke }, head); }
    if (S.hat === "crown") el("path", { d: "M-46 -262 L-46 -316 L-22 -290 L0 -326 L22 -290 L46 -316 L46 -262 Z", fill: hc, ...stroke }, head);

    const st = { x: 0, y: 0, s: 1, rot: 0, flip: false, armL: 10, armR: -10, legL: 0, legR: 0, head: 0, lean: 0,
      mouth: 0, blink: 0, hop: 0, opacity: 1, sit: false };
    const a = {
      kind: "kid", name: S.name, root, headNode: head, spec: S,
      set(p = {}) { Object.assign(st, p); a.draw(); return a; },
      // 预设动作：name 见下；ph = 0~1 的循环相位（通常用 K.beatPhase(t) 或 (t*速度)%1）
      // mirror=true 左右镜像（比如左手拿桨的人划船）
      pose(name, ph = 0, amt = 1, mirror = false) {
        const w = Math.sin(ph * Math.PI * 2);
        const P = {
          idle: { armL: 8 + 3 * w, armR: -8 - 3 * w, head: 3 * w },
          sway: { armL: 12, armR: -12, lean: 6 * w * amt, head: -5 * w * amt },
          wave: { armL: 8, armR: -150 + 25 * w * amt, head: 5 },
          wave2: { armL: 150 - 25 * w * amt, armR: -150 + 25 * w * amt, head: 4 * w },
          clap: { armL: -55 - 25 * Math.abs(w) * amt, armR: 55 + 25 * Math.abs(w) * amt, head: 3 * w },
          cheer: { armL: 155 + 10 * w, armR: -155 - 10 * w, hop: 26 * Math.abs(w) * amt },
          jump: { armL: 140, armR: -140, hop: 70 * Math.abs(Math.sin(ph * Math.PI)) * amt },
          dance: { armL: 60 + 60 * w * amt, armR: -60 + 60 * w * amt, lean: 10 * w * amt, hop: 14 * Math.abs(w) * amt },
          point: { armL: 8, armR: -100, head: 8 },
          // 划船（正面坐着，右手拿桨 kid.hold(K.paddle(),"R",{rot:-25})）：相位 0→1 是一次完整的划桨
          row: { armL: -35 + 18 * w * amt, armR: -40 - 35 * w * amt, lean: 7 * w * amt, head: -4 * w },
          walk: { armL: 30 * w * amt, armR: 30 * w * amt, legL: 22 * w * amt, legR: -22 * w * amt, hop: 6 * Math.abs(w) },
          sleep: { armL: 20, armR: -20, head: 18, blink: 1 },
          think: { armL: 8, armR: -135, head: -8 },
        }[name];
        if (!P) throw new Error(`kid.pose 没有动作「${name}」（可用 idle sway wave wave2 clap cheer jump dance point row walk sleep think）`);
        const q = Object.assign({ armL: 10, armR: -10, legL: 0, legR: 0, head: 0, lean: 0, hop: 0, blink: st.blink }, P);
        if (mirror) Object.assign(q, { armL: -q.armR, armR: -q.armL, legL: -q.legR, legR: -q.legL, lean: -q.lean, head: -q.head });
        return a.set(q);
      },
      sing(t, gain = 1) { return a.set({ mouth: clamp(envAt(t) * 1.3 * gain) }); },
      // 手里拿东西（随手臂一起动）：item 是 K.paddle()/K.el 建的东西；rot 是相对手臂的角度
      hold(item, side = "R", p = {}) {
        const arm = side === "L" ? armL : armR;
        const g = el("g", { transform: tf(arm.px + (p.x || 0), -18 + (p.y || 0), p.s ?? 1, p.rot ?? 0) }, arm.g);
        g.appendChild(item.g || item.root || item);
        return a;
      },
      // 自然眨眼（每 3~4 秒一次，按名字错开）
      autoBlink(t) { const off = (S.name.length * 0.77) % 3; const ph = ((t + off) % 3.4); return a.set({ blink: ph < 0.14 ? 1 : 0 }); },
      draw() {
        root.setAttribute("transform", tf(st.x, st.y - st.hop * st.s, st.s, st.rot + st.lean * 0.3, st.flip));
        root.setAttribute("opacity", st.opacity);
        armL.g.setAttribute("transform", `rotate(${st.armL} ${armL.px} ${armL.py})`);
        armR.g.setAttribute("transform", `rotate(${st.armR} ${armR.px} ${armR.py})`);
        const lr = st.sit ? -80 : st.legL, rr = st.sit ? -80 : st.legR;
        legL.setAttribute("transform", `rotate(${lr} -26 0)`);
        legR.setAttribute("transform", `rotate(${rr} 26 0)`);
        body.setAttribute("transform", `rotate(${st.lean} 0 0)`);
        head.setAttribute("transform", `rotate(${st.lean * 0.6} 0 0) rotate(${st.head} 0 -130)`);
        const m = clamp(st.mouth);
        mouth.setAttribute("transform", `translate(0 -166) scale(${0.55 + 0.6 * m} ${Math.max(0.05, m)})`);
        mouth.setAttribute("opacity", m > 0.06 ? 1 : 0);
        smile.setAttribute("opacity", m > 0.06 ? 0 : 1);
        const b = 1 - clamp(st.blink) * 0.9;
        eL.setAttribute("transform", `translate(-26 -208) scale(1 ${b})`);
        eR.setAttribute("transform", `translate(26 -208) scale(1 ${b})`);
      },
      box() { return root.getBBox ? bboxOf(root) : null; },
    };
    a.draw();
    actors.push(a);
    return a;
  }

  // ---------------- 动物 ----------------
  // 原点在身体中心；scale=1 时大约 200px 宽。flap = 0~1（翅膀/鳍/耳朵），mouth = 0~1。
  function animal(kind, spec = {}, layer = "mid") {
    const C = Object.assign({ color: null, color2: null, name: kind }, spec);
    const root = el("g", {}, layers[layer] || layer);
    const parts = {};
    const eyeAt = (x, y, r = 9, g = root) => { el("circle", { cx: x, cy: y, r, fill: "#2a1d16" }, g); el("circle", { cx: x + r * 0.3, cy: y - r * 0.35, r: r * 0.35, fill: "#fff" }, g); };
    const col = (d) => C.color || d, col2 = (d) => C.color2 || d;
    if (kind === "duck") {
      el("ellipse", { cx: 0, cy: 10, rx: 95, ry: 62, fill: col("#ffd93b"), ...stroke }, root);
      el("path", { d: "M80 -10 Q120 -40 112 0 Q104 30 70 30 Z", fill: col("#ffd93b"), ...stroke }, root);  // 尾巴
      parts.wing = el("path", { d: "M-20 0 Q30 -10 50 20 Q10 50 -30 30 Z", fill: shade(col("#ffd93b"), -0.12), ...stroke }, root);
      el("circle", { cx: -70, cy: -60, r: 48, fill: col("#ffd93b"), ...stroke }, root);
      parts.beak = el("path", { d: "M-112 -60 Q-150 -58 -146 -44 Q-128 -36 -108 -44 Z", fill: col2("#ff8c1a"), ...stroke }, root);
      eyeAt(-80, -72);
    } else if (kind === "fish") {
      el("path", { d: "M70 0 L130 -50 L120 0 L130 50 Z", fill: col2("#ff9f43"), ...stroke }, root);
      el("ellipse", { cx: 0, cy: 0, rx: 92, ry: 56, fill: col("#ff6b6b"), ...stroke }, root);
      parts.wing = el("path", { d: "M0 10 Q20 40 40 14 Z", fill: col2("#ff9f43"), ...stroke }, root);
      el("path", { d: "M-20 -50 Q0 -90 30 -52", fill: col2("#ff9f43"), ...stroke }, root);
      eyeAt(-50, -12, 11);
      parts.beak = el("path", { d: "M-86 12 Q-74 20 -84 26", fill: "none", ...stroke }, root);
    } else if (kind === "frog") {
      el("ellipse", { cx: 0, cy: 20, rx: 95, ry: 70, fill: col("#5cc95c"), ...stroke }, root);
      for (const dx of [-45, 45]) { el("circle", { cx: dx, cy: -48, r: 32, fill: col("#5cc95c"), ...stroke }, root); eyeAt(dx, -50, 14); }
      el("ellipse", { cx: 0, cy: 40, rx: 60, ry: 36, fill: col2("#c9f2a7") }, root);
      parts.beak = el("path", { d: "M-40 0 Q0 30 40 0", fill: "none", ...stroke }, root);
      parts.wing = el("g", {}, root);
    } else if (kind === "bird") {
      el("ellipse", { cx: 0, cy: 0, rx: 70, ry: 55, fill: col("#4fb3ff"), ...stroke }, root);
      el("path", { d: "M60 -10 L110 -30 L100 10 Z", fill: col("#4fb3ff"), ...stroke }, root);
      parts.wing = el("path", { d: "M-10 -10 Q40 -70 60 -10 Q30 10 -10 -10 Z", fill: shade(col("#4fb3ff"), -0.15), ...stroke }, root);
      el("ellipse", { cx: -20, cy: 18, rx: 34, ry: 24, fill: col2("#fff3c4") }, root);
      parts.beak = el("path", { d: "M-66 -8 L-100 0 L-66 10 Z", fill: "#ffb020", ...stroke }, root);
      eyeAt(-40, -16);
    } else if (kind === "butterfly") {
      parts.wing = el("g", {}, root);
      for (const sx of [-1, 1]) {
        el("ellipse", { cx: sx * 55, cy: -30, rx: 55, ry: 45, fill: col("#ff7ad9"), ...stroke }, parts.wing);
        el("ellipse", { cx: sx * 45, cy: 35, rx: 38, ry: 30, fill: col2("#ffd23f"), ...stroke }, parts.wing);
      }
      el("ellipse", { cx: 0, cy: 0, rx: 12, ry: 60, fill: "#4a2f1d", ...stroke }, root);
      el("path", { d: "M-4 -56 Q-20 -96 -34 -98 M4 -56 Q20 -96 34 -98", fill: "none", ...stroke }, root);
      parts.beak = el("g", {}, root);
    } else if (kind === "bunny" || kind === "cat" || kind === "dog" || kind === "bear" || kind === "sheep" || kind === "pig") {
      const base = { bunny: "#f4f1ee", cat: "#ffb347", dog: "#c98b55", bear: "#9a6a43", sheep: "#fbfbf6", pig: "#ffb3c1" }[kind];
      parts.wing = el("g", {}, root);  // 耳朵
      if (kind === "bunny") for (const sx of [-1, 1]) el("ellipse", { cx: sx * 32, cy: -150, rx: 20, ry: 60, fill: col(base), ...stroke }, parts.wing);
      if (kind === "cat") for (const sx of [-1, 1]) el("path", { d: `M${sx * 30} -110 L${sx * 62} -160 L${sx * 70} -90 Z`, fill: col(base), ...stroke }, parts.wing);
      if (kind === "dog") for (const sx of [-1, 1]) el("ellipse", { cx: sx * 70, cy: -80, rx: 24, ry: 48, fill: shade(col(base), -0.25), ...stroke }, parts.wing);
      if (kind === "bear") for (const sx of [-1, 1]) el("circle", { cx: sx * 54, cy: -128, r: 24, fill: col(base), ...stroke }, parts.wing);
      if (kind === "pig") for (const sx of [-1, 1]) el("path", { d: `M${sx * 30} -118 L${sx * 66} -140 L${sx * 60} -98 Z`, fill: col(base), ...stroke }, parts.wing);
      el("ellipse", { cx: 0, cy: 40, rx: 78, ry: 70, fill: col(base), ...stroke }, root);
      if (kind === "sheep") for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2;
        el("circle", { cx: Math.cos(a) * 70, cy: -70 + Math.sin(a) * 60, r: 30, fill: col(base), ...stroke }, root); }
      el("circle", { cx: 0, cy: -70, r: 70, fill: kind === "sheep" ? "#5b4a42" : col(base), ...stroke }, root);
      eyeAt(-26, -80, 10); eyeAt(26, -80, 10);
      if (kind === "pig") el("ellipse", { cx: 0, cy: -52, rx: 24, ry: 16, fill: shade(col(base), -0.12), ...stroke }, root);
      else el("ellipse", { cx: 0, cy: -58, rx: 10, ry: 7, fill: "#3b2a20" }, root);
      parts.beak = el("path", { d: "M-16 -40 Q0 -28 16 -40", fill: "none", ...stroke, "stroke-width": 4 }, root);
    } else {
      throw new Error("K.animal 不支持的种类：" + kind + "（可用 duck fish frog bird butterfly bunny cat dog bear sheep pig；其他请用 K.el 自己画）");
    }
    const st = { x: 0, y: 0, s: 1, rot: 0, flip: false, flap: 0, mouth: 0, opacity: 1, hop: 0 };
    const a = {
      kind, name: C.name, root, parts,
      set(p = {}) { Object.assign(st, p); a.draw(); return a; },
      sing(t, gain = 1) { return a.set({ mouth: clamp(envAt(t) * 1.3 * gain) }); },
      draw() {
        root.setAttribute("transform", tf(st.x, st.y - st.hop * st.s, st.s, st.rot, st.flip));
        root.setAttribute("opacity", st.opacity);
        const f = clamp(st.flap);
        if (kind === "butterfly") parts.wing.setAttribute("transform", `scale(${1 - 0.75 * f} 1)`);
        else if (kind === "duck" || kind === "bird") parts.wing.setAttribute("transform", `rotate(${-35 * f} 40 0)`);
        else if (kind === "fish") parts.wing.setAttribute("transform", `rotate(${30 * f} 0 10)`);
        else parts.wing.setAttribute("transform", `rotate(${8 * (f - 0.5)} 0 -100)`);
        parts.beak.setAttribute("transform", `scale(1 ${1 + clamp(st.mouth) * 0.8})`);
      },
    };
    a.draw();
    actors.push(a);
    return a;
  }

  // ---------------- 场景元素 ----------------
  const L = (layer) => layers[layer] || layer;
  const scenery = {
    sky(top = "#8fd3ff", bottom = "#e6f7ff", layer = "back") {
      return el("rect", { x: -W, y: -H, width: W * 3, height: H * 3, fill: grad([top, bottom]) }, L(layer));
    },
    sun(x, y, r = 90, layer = "back") {
      const g = el("g", {}, L(layer));
      const rays = el("g", {}, g);
      for (let k = 0; k < 12; k++) el("rect", { x: -8, y: -r - 52, width: 16, height: 36, rx: 8, fill: "#ffcf33",
        transform: `rotate(${k * 30})` }, rays);
      el("circle", { cx: 0, cy: 0, r, fill: "#ffe14d", ...stroke }, g);
      el("path", { d: `M${-r * 0.35} ${r * 0.15} Q0 ${r * 0.45} ${r * 0.35} ${r * 0.15}`, fill: "none", ...stroke }, g);
      el("circle", { cx: -r * 0.3, cy: -r * 0.15, r: 7, fill: OUT }, g); el("circle", { cx: r * 0.3, cy: -r * 0.15, r: 7, fill: OUT }, g);
      const o = { g, set(p = {}) { g.setAttribute("transform", `translate(${p.x ?? x} ${p.y ?? y}) scale(${p.s ?? 1})`);
        rays.setAttribute("transform", `rotate(${p.spin ?? 0})`); return o; } };
      return o.set({});
    },
    moon(x, y, r = 70, layer = "back") {
      const g = el("g", { transform: `translate(${x} ${y})` }, L(layer));
      el("path", { d: `M0 ${-r} A${r} ${r} 0 1 0 ${r * 0.2} ${r} A${r * 0.8} ${r * 0.8} 0 1 1 0 ${-r} Z`, fill: "#fff3a6", ...stroke }, g);
      return { g, set(p = {}) { g.setAttribute("transform", `translate(${p.x ?? x} ${p.y ?? y}) scale(${p.s ?? 1})`); } };
    },
    cloud(x, y, s = 1, layer = "back", color = "#ffffff") {
      const g = el("g", {}, L(layer));
      el("path", { d: "M-120 30 Q-140 -20 -90 -30 Q-80 -80 -20 -70 Q20 -110 70 -70 Q130 -70 120 -10 Q150 20 110 40 Z", fill: color, ...stroke, "stroke-width": 4 }, g);
      const o = { g, set(p = {}) { g.setAttribute("transform", `translate(${p.x ?? x} ${p.y ?? y}) scale(${p.s ?? s})`); return o; } };
      return o.set({});
    },
    hills(y, colors = ["#8fdc7a", "#6cc95a"], layer = "back") {
      const g = el("g", {}, L(layer));
      colors.forEach((c, i) => {
        const yy = y + i * 70, amp = 70 - i * 15, ph = i * 1.7;
        let d = `M${-W} ${H * 2} L${-W} ${yy}`;
        for (let xx = -W; xx <= W * 2; xx += 40) d += ` L${xx} ${yy - amp * (0.5 + 0.5 * Math.sin(xx / 260 + ph))}`;
        el("path", { d: d + ` L${W * 2} ${H * 2} Z`, fill: c, ...stroke, "stroke-width": 4 }, g);
      });
      return g;
    },
    ground(y, color = "#7ed56f", layer = "mid") {
      return el("rect", { x: -W, y, width: W * 3, height: H * 2, fill: color, ...stroke, "stroke-width": 4 }, L(layer));
    },
    // 水面：返回 {set({t, speed, amp})}；水流方向用 speed（正 = 向右流）
    water(y, color = "#4fb8ff", layer = "mid") {
      const g = el("g", {}, L(layer));
      const back = el("path", { fill: shade(color, 0.25), ...stroke, "stroke-width": 4 }, g);
      const front = el("path", { fill: color, ...stroke, "stroke-width": 4 }, g);
      const glints = el("g", {}, g);
      const r = rng(7);
      const gl = Array.from({ length: 14 }, () => ({ x: r() * W * 1.6 - W * 0.3, y: y + 60 + r() * (H - y), w: 30 + r() * 50 }));
      const glEls = gl.map((q) => el("rect", { x: 0, y: 0, width: q.w, height: 8, rx: 4, fill: "#ffffff", opacity: 0.55 }, glints));
      const wave = (yy, amp, k, ph) => { let d = `M${-W} ${H * 2} L${-W} ${yy}`;
        for (let xx = -W; xx <= W * 2; xx += 30) d += ` L${xx} ${(yy + amp * Math.sin(xx * k + ph)).toFixed(1)}`;
        return d + ` L${W * 2} ${H * 2} Z`; };
      const o = {
        g, y,
        set({ t = 0, speed = 1, amp = 14 } = {}) {
          back.setAttribute("d", wave(y - 18, amp, 0.012, t * 1.7 * speed + 1));
          front.setAttribute("d", wave(y, amp, 0.009, -t * 2.2 * speed));
          gl.forEach((q, i) => { const xx = ((q.x + t * 60 * speed) % (W * 1.6) + W * 1.6) % (W * 1.6) - W * 0.3;
            glEls[i].setAttribute("transform", `translate(${xx.toFixed(1)} ${q.y.toFixed(1)})`); });
          return o;
        },
        // 某个 x 处水面的高度（让船、鸭子随波起伏）
        surface(x, t = 0, speed = 1, amp = 14) { return y + amp * Math.sin(x * 0.009 - t * 2.2 * speed); },
      };
      return o.set({});
    },
    tree(x, y, s = 1, layer = "back", leaf = "#4cbb5e") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      el("rect", { x: -18, y: -120, width: 36, height: 130, rx: 10, fill: "#9a6234", ...stroke }, g);
      for (const [cx, cy, r] of [[0, -200, 90], [-70, -150, 60], [70, -150, 60]]) el("circle", { cx, cy, r, fill: leaf, ...stroke }, g);
      return g;
    },
    flower(x, y, s = 1, color = "#ff6fa5", layer = "mid") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      el("path", { d: "M0 0 L0 -70", ...stroke, stroke: "#3c9b45", "stroke-width": 7 }, g);
      for (let k = 0; k < 6; k++) el("circle", { cx: Math.cos(k / 6 * 6.283) * 20, cy: -80 + Math.sin(k / 6 * 6.283) * 20, r: 15, fill: color, ...stroke, "stroke-width": 3 }, g);
      el("circle", { cx: 0, cy: -80, r: 12, fill: "#ffd23f", ...stroke, "stroke-width": 3 }, g);
      return g;
    },
    reeds(x, y, s = 1, layer = "front") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      for (let k = 0; k < 5; k++) { const dx = (k - 2) * 18;
        el("path", { d: `M${dx} 0 Q${dx + 10} -90 ${dx + (k - 2) * 8} -170`, fill: "none", stroke: "#3c9b45", "stroke-width": 9, "stroke-linecap": "round" }, g);
        if (k % 2 === 0) el("ellipse", { cx: dx + (k - 2) * 8, cy: -170, rx: 9, ry: 26, fill: "#8a5a32", ...stroke, "stroke-width": 3 }, g); }
      return g;
    },
    rainbow(cx, cy, r = 420, layer = "back") {
      const g = el("g", {}, L(layer));
      ["#ff595e", "#ff924c", "#ffca3a", "#8ac926", "#1982c4", "#6a4c93"].forEach((c, i) =>
        el("path", { d: `M${cx - r + i * 26} ${cy} A${r - i * 26} ${r - i * 26} 0 0 1 ${cx + r - i * 26} ${cy}`, fill: "none", stroke: c, "stroke-width": 28 }, g));
      return g;
    },
    star(x, y, r = 30, color = "#ffe14d", layer = "back") {
      const g = el("g", {}, L(layer));
      let d = ""; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r;
        d += (k ? "L" : "M") + (Math.cos(a) * rr).toFixed(1) + " " + (Math.sin(a) * rr).toFixed(1); }
      el("path", { d: d + "Z", fill: color, ...stroke, "stroke-width": 4 }, g);
      const o = { g, set(p = {}) { g.setAttribute("transform", tf(p.x ?? x, p.y ?? y, p.s ?? 1, p.rot ?? 0)); g.setAttribute("opacity", p.opacity ?? 1); return o; } };
      return o.set({});
    },
    house(x, y, s = 1, color = "#ffb4a2", layer = "back") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      el("rect", { x: -110, y: -170, width: 220, height: 170, fill: color, ...stroke }, g);
      el("path", { d: "M-140 -160 L0 -280 L140 -160 Z", fill: "#e5383b", ...stroke }, g);
      el("rect", { x: -30, y: -100, width: 60, height: 100, rx: 8, fill: "#8a5a32", ...stroke }, g);
      el("rect", { x: -90, y: -140, width: 46, height: 46, fill: "#bde0fe", ...stroke }, g);
      el("rect", { x: 44, y: -140, width: 46, height: 46, fill: "#bde0fe", ...stroke }, g);
      return g;
    },
    // 小船：原点在船身中间的吃水线；seats(n) 给出 n 个座位的位置（让小朋友坐进去）
    boat(x, y, w = 520, color = "#ff8c42", layer = "mid") {
      const root = el("g", {}, L(layer));
      const inside = el("g", {}, root);   // 坐在船里的角色放这里（会被船身前沿挡住下半身）
      const hull = el("g", {}, root);
      el("path", { d: `M${-w / 2 - 30} -70 L${w / 2 + 30} -70 Q${w / 2} 50 ${w * 0.3} 60 L${-w * 0.3} 60 Q${-w / 2} 50 ${-w / 2 - 30} -70 Z`, fill: color, ...stroke }, hull);
      el("path", { d: `M${-w / 2 - 10} -40 L${w / 2 + 10} -40`, stroke: shade(color, 0.35), "stroke-width": 14, "stroke-linecap": "round" }, hull);
      el("path", { d: `M${-w / 2 - 34} -76 L${w / 2 + 34} -76`, ...stroke, "stroke-width": 12, stroke: shade(color, -0.35) }, hull);
      const st = { x, y, rot: 0, s: 1 };
      const o = {
        root, inside, hull,
        set(p = {}) { Object.assign(st, p); root.setAttribute("transform", tf(st.x, st.y, st.s, st.rot)); return o; },
        seats(n) { return Array.from({ length: n }, (_, i) => ({ x: (n === 1 ? 0 : -w * 0.36 + (w * 0.72) * i / (n - 1)), y: -60 })); },
        // 让角色坐进船里（角色坐标改为船内坐标）
        seat(actor, i, n, s = 0.62) { const p = o.seats(n)[i]; o.inside.appendChild(actor.root); actor.set({ x: p.x, y: p.y, s, sit: true }); return actor; },
      };
      return o.set({});
    },
    // 船桨 / 木棍类道具：不放进任何层，交给角色 kid.hold(K.paddle(), "R", {rot}) 拿在手里；原点在握把处
    paddle(len = 260, color = "#a8703f") {
      const g = el("g", {});
      el("rect", { x: -8, y: -40, width: 16, height: len + 40, rx: 8, fill: color, ...stroke, "stroke-width": 4 }, g);
      el("ellipse", { cx: 0, cy: len + 30, rx: 28, ry: 58, fill: shade(color, 0.2), ...stroke, "stroke-width": 4 }, g);
      return { g };
    },
    // 任意道具：先建一个不在层里的组，自己往里画（K.el(tag, attrs, prop.g)），再 hold 或 place
    prop() { return { g: el("g", {}) }; },
  };

  // ---------------- 特效 ----------------
  const effects = {
    // 一圈星星/水花从 (x,y) 炸开：t0 开始，持续 dur 秒；返回 update(t)
    burst(x, y, { t0 = 0, dur = 1, n = 10, color = "#ffe14d", size = 26, radius = 220, layer = fx } = {}) {
      const items = Array.from({ length: n }, (_, i) => scenery.star(0, 0, size, color, layer));
      return (t) => { const k = clamp((t - t0) / dur);
        items.forEach((s, i) => { const a = i / n * Math.PI * 2; const r = ease.out(k) * radius;
          s.set({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, s: 1 - k * 0.6, rot: k * 180, opacity: k <= 0 || k >= 1 ? 0 : 1 - k }); }); };
    },
    // 飘浮的音符：沿上升路径循环
    notes(x, y, { n = 5, color = "#7a5cff", layer = fx } = {}) {
      const items = Array.from({ length: n }, () => { const g = el("g", {}, L(layer));
        el("path", { d: "M0 0 L0 -60 L30 -70 L30 -10", fill: "none", ...stroke, stroke: color, "stroke-width": 8 }, g);
        el("ellipse", { cx: -10, cy: 0, rx: 16, ry: 12, fill: color }, g); el("ellipse", { cx: 20, cy: -10, rx: 16, ry: 12, fill: color }, g); return g; });
      return (t) => items.forEach((g, i) => { const k = ((t * 0.35 + i / n) % 1);
        g.setAttribute("transform", `translate(${x + Math.sin(k * 6 + i) * 60} ${y - k * 420}) scale(${0.6 + k * 0.4})`); g.setAttribute("opacity", Math.sin(k * Math.PI)); });
    },
    bubbles(x, y, { n = 8, layer = fx } = {}) {
      const items = Array.from({ length: n }, () => el("circle", { r: 14, fill: "rgba(255,255,255,.35)", stroke: "#fff", "stroke-width": 4 }, L(layer)));
      return (t) => items.forEach((c, i) => { const k = ((t * 0.4 + i / n) % 1);
        c.setAttribute("cx", x + Math.sin(k * 8 + i * 2) * 50 + (i - n / 2) * 18); c.setAttribute("cy", y - k * 500); c.setAttribute("opacity", 1 - k); });
    },
    // 梦幻效果：全屏柔光 + 缓慢旋转的星星，amount 0~1
    dreamy(amount) {
      fxDream.setAttribute("opacity", clamp(amount));
    },
  };
  const fxDream = el("rect", { x: 0, y: 0, width: W, height: H, fill: "url(#dreamGrad)", opacity: 0 }, fx);
  const dg = el("radialGradient", { id: "dreamGrad", cx: 0.5, cy: 0.4, r: 0.8 }, defs);
  el("stop", { offset: 0, "stop-color": "#ffffff", "stop-opacity": 0 }, dg);
  el("stop", { offset: 1, "stop-color": "#d7b8ff", "stop-opacity": 0.65 }, dg);

  // ---------------- 自检 ----------------
  function bboxOf(node) {
    const r = node.getBoundingClientRect(), s = svg.getBoundingClientRect();
    const k = W / s.width;
    return { x: (r.left - s.left) * k, y: (r.top - s.top) * k, w: r.width * k, h: r.height * k };
  }
  function check(t) {
    const shown = actors.filter((a) => a.root.isConnected && +(a.root.getAttribute("opacity") ?? 1) > 0.2);
    if (!shown.length && t > D * 0.15) note(`t=${t.toFixed(1)}s 画面里没有任何角色`);
    for (const a of shown) {
      const b = bboxOf(a.root);
      const nm = `${a.kind}${a.name ? "「" + a.name + "」" : ""}`;
      if (b.w < 2) continue;
      const vis = Math.max(0, Math.min(b.x + b.w, W) - Math.max(b.x, 0)) * Math.max(0, Math.min(b.y + b.h, H) - Math.max(b.y, 0)) / (b.w * b.h);
      if (vis < 0.6 && vis > 0) note(`t=${t.toFixed(1)}s ${nm} 有 ${(100 - vis * 100).toFixed(0)}% 在画面外`);
      if (a.kind === "kid" && b.h < H * 0.1 && vis > 0.5) note(`t=${t.toFixed(1)}s ${nm} 太小（高 ${(b.h / H * 100).toFixed(0)}% 画面），主角至少占画面高度 12%`);
      if (a.kind === "kid" && b.y + b.h * 0.35 > CAP_TOP && vis > 0.5) note(`t=${t.toFixed(1)}s ${nm} 的脸进入了底部歌词区（y>${Math.round(CAP_TOP)}），请把角色往上放`);
    }
    // 小朋友的头互相遮挡
    const kids = shown.filter((a) => a.kind === "kid");
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const A = bboxOf(kids[i].headNode), B = bboxOf(kids[j].headNode);
      const ov = Math.max(0, Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x)) / Math.min(A.w, B.w);
      const ovy = Math.max(0, Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y)) / Math.min(A.h, B.h);
      if (ov > 0.3 && ovy > 0.3) note(`t=${t.toFixed(1)}s 小朋友「${kids[i].name}」和「${kids[j].name}」的头重叠太多，拉开距离`);
    }
  }

  const K = {
    W, H, D, PAL, svg, defs, layers, fx, el, grad, lerp, clamp, ease, span, rand, rng, shade, stroke, OUT,
    song: SONG, beats, tempo: SONG.tempo || 100, beatIndex, beatPhase, beatPulse, sing: envAt, wordAt, lineAt, capTop: CAP_TOP,
    camera(p = {}) { Object.assign(cam, p); applyCam(); },
    kid, animal, ...scenery, ...effects, cast: opt.cast || {},
    // 按导演定好的角色表建角色（保证各段外观一致）：K.actor("mia")
    actor(id, layer = "mid") {
      const c = (opt.cast || {})[id];
      if (!c) throw new Error(`角色表里没有 ${id}（可用：${Object.keys(opt.cast || {}).join("、")}）`);
      return c.type === "kid" ? kid({ ...c, name: id }, layer) : animal(c.type, { ...c, name: id }, layer);
    },
  };
  applyCam();
  const update = build(K);
  if (typeof update !== "function") throw new Error("build(K) 必须返回 (t) => {...}");

  function renderAt(t) { t = Math.max(0, Math.min(D, t)); update(t); applyCam(); }
  window.__kk = {
    renderAt,
    selfCheck(times) { issues.length = 0; for (const t of times) { renderAt(t); check(t); } return issues.slice(); },
  };
  const state = { t: 0 };
  const tl = window.__panelTl;
  if (tl) tl.to(state, { t: D, duration: D, ease: "none", onUpdate: () => renderAt(state.t) }, 0);
  window.addEventListener("hf-seek", (e) => { if (typeof e.detail?.time === "number") renderAt(e.detail.time); });
  renderAt(0);
}
