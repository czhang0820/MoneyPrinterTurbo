// 儿歌动画工具箱（SVG 2D，可动的卡通角色 + 场景元素 + 跟节拍/歌声的辅助函数）。
// 场景脚本写法：export default function build(K) { ...建场景...; return (t) => { ...按时间 t 摆放... }; }
// t 是本段的本地秒数（0 ~ K.D）；返回的函数必须是 t 的纯函数（可以任意跳帧），不能用 Math.random / Date。
// 扩展角色（各自一个文件，export function install(kit, registry)，往 registry 里登记 工厂函数(spec, layer) → 角色对象）
// K.kid(spec, layer)：臀部为原点。默认 age="kid"，头顶约 -300、脚底约 +150；
// toddler 更矮、头身比更大，big 更高（约 1:2.5）。装扮均可选：glasses 圆框眼镜、
// （可选 glassesColor）、hairclip/hairclipColor 发夹、backpack/backpackColor 双肩包。
// outfit 可选 raincoat 雨衣雨靴、pajamas 睡衣（可配 pose("sleep")）、swimsuit 泳装
// （dress=true 为连体裙式）、winter 棉服围巾毛线帽、apron 围裙、costume_bunny 兔耳连帽装。
// 套装可用 shirt/pants/shoes 改色；winter 的帽子和围巾用 hatColor，围裙用 apronColor。
import { install as installPeople } from "./people.js";
import { install as installAnimals } from "./animals_more.js";
import { install as installFriends } from "./friends.js";
import { install as installRigKids, loadRigs } from "./rigkid.js";
import { direct } from "./directing.js";
import { checkStrokes, physicsIssues } from "./physics.js";
const NS = "http://www.w3.org/2000/svg";

export function run(build, opt) {
  const ready = loadRigs().then((rigData) => start(build, opt, rigData));
  const hf = window.__hf ??= {};
  (hf.buildReady ??= {}).kidkit = ready;
  return ready;
}

async function start(build, opt, rigData) {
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
  const OUT = "#6b4a3a", SW = 3;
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
  const boatInteriors = new WeakSet();

  // ---------------- 小朋友 ----------------
  // 臀部为原点。脸从 y≈-300 到 -126，鞋底在 y≈+147。
  const SKIN = {
    ivory: "#fde3cf", peach: "#f8d2b6", warm: "#eebd98", honey: "#dba57a",
    light: "#ffdcc2", fair: "#f6c9a4", tan: "#e0a878", brown: "#b97a4f", dark: "#7d4b2c",
  };
  const hex = (c) => /^#[\da-f]{3}$/i.test(c) ? "#" + [...c.slice(1)].map((ch) => ch + ch).join("") : c;
  const patch = (g, d, fill) => el("path", { d, fill }, g);
  const line = (g, d, color = OUT, width = SW) =>
    el("path", { d, fill: "none", ...stroke, stroke: color, "stroke-width": width }, g);
  const oval = (g, cx, cy, rx, ry, fill, outline = false) =>
    el("ellipse", { cx, cy, rx, ry, fill, ...(outline ? stroke : {}) }, g);
  const dot = (g, cx, cy, r, fill) => el("circle", { cx, cy, r, fill }, g);
  const mix = (a, b, amount) => {
    const from = hex(a), to = hex(b);
    if (!/^#[\da-f]{6}$/i.test(from) || !/^#[\da-f]{6}$/i.test(to)) {
      return `color-mix(in srgb, ${a} ${100 * (1 - amount)}%, ${b})`;
    }
    return "#" + [1, 3, 5].map((i) => {
      const value = lerp(parseInt(from.slice(i, i + 2), 16), parseInt(to.slice(i, i + 2), 16), amount);
      return Math.round(value).toString(16).padStart(2, "0");
    }).join("");
  };
  const ink = (c) => mix(c, "#583322", 0.76);
  const paint = (tag, attrs, stops) => {
    const id = `g${++gradN}`;
    const g = el(tag, { id, ...attrs }, defs);
    for (const [offset, color, opacity = 1] of stops) {
      el("stop", { offset, "stop-color": color, "stop-opacity": opacity }, g);
    }
    return `url(#${id})`;
  };
  const radial = (stops, attrs = {}) =>
    paint("radialGradient", { cx: 0.47, cy: 0.41, r: 0.65, fx: 0.35, fy: 0.26, ...attrs }, stops);
  const wash = (c, top = 0.30, bottom = 0.26) => paint("linearGradient", { x1: 0, y1: 0, x2: 0.85, y2: 1 }, [
    [0, shade(c, top)], [0.48, c], [1, mix(c, "#855045", bottom)],
  ]);
  const contour = (g, d, fill, color, width = 2.3) =>
    el("path", { d, fill, ...stroke, stroke: color, "stroke-width": width }, g);

  function fabricPattern(type, c, stripeColor) {
    if (!["stripes", "dots", "flowers"].includes(type)) return null;
    const id = `kk-fabric-${++gradN}`;
    const stripe = type === "stripes", flowers = type === "flowers";
    const size = flowers ? 32 : 23;
    const tile = el("pattern", { id, patternUnits: "userSpaceOnUse", width: size, height: stripe ? 17 : size }, defs);
    const milk = mix(c, "#fff6e4", 0.82);
    if (stripe) {
      el("rect", { width: size, height: 5.4, y: 3, fill: stripeColor || milk, opacity: 0.64 }, tile);
      el("rect", { width: size, height: 0.8, y: 10, fill: stripeColor || milk, opacity: 0.45 }, tile);
    } else if (flowers) {
      for (const [x, y, s] of [[8, 8, 1], [24, 24, 0.83]]) {
        const flower = el("g", { transform: tf(x, y, s, x) }, tile);
        for (let i = 0; i < 5; i++) {
          el("ellipse", { cx: 0, cy: -2.7, rx: 2, ry: 3.1, fill: milk, opacity: 0.92, transform: `rotate(${i * 72})` }, flower);
        }
        dot(flower, 0, 0, 1.5, "#dca16e");
        patch(flower, "M2 5 Q6 1 9 3 Q7 7 2 5 Z", "#8eac83");
      }
    } else {
      dot(tile, 6, 5, 2.4, milk).setAttribute("opacity", 0.77);
      dot(tile, 17, 16, 1.9, milk).setAttribute("opacity", 0.63);
    }
    return `url(#${id})`;
  }
  function glossEye(g, x, y, s = 1, iris = "#674030", side = 0) {
    const eye = el("g", { transform: tf(x, y, s) }, g);
    const rim = oval(eye, 0, 0, 19, 22, "#fff7e9", true);
    rim.setAttribute("stroke-width", 1.6);
    oval(eye, side, 1, 15, 20, paint("linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
      [0, "#24191c"], [0.55, mix(iris, "#332127", 0.62)], [1, shade(iris, 0.27)],
    ]));
    oval(eye, side - 1, -2, 11, 14, "#2c1c21");
    line(eye, "M-18 -2 C-17 -14 -10 -22 -1 -22 Q13 -23 18 -8", "#513227", 2.5);
    dot(eye, side - 5, -8, 5.1, "#fffaf3");
    dot(eye, side + 5, 8, 2, "#fff5df");
    return eye;
  }


  function kidHair(g, type, c, band, back) {
    const edge = ink(c), dark = mix(c, "#211619", 0.42), glow = mix(c, "#d89970", 0.50);
    const locks = (parent, d, accents) => {
      contour(parent, d, radial([[0, shade(c, 0.26)], [0.53, c], [1, dark]]), edge, 1.9);
      for (const [curve, width, opacity] of accents) {
        line(parent, curve, width > 1.5 ? glow : dark, width).setAttribute("opacity", opacity);
      }
    };
    if (back) {
      if (type === "long") {
        locks(g, "M-79 -249 C-115 -215 -120 -151 -91 -112 Q-95 -128 -90 -139 Q-66 -107 -47 -109 C-62 -135 -32 -138 -4 -129 Q35 -137 41 -109 Q68 -114 82 -134 Q89 -123 86 -112 C118 -134 107 -208 86 -249 Z", [
          ["M-97 -214 C-110 -181 -105 -148 -95 -134 M90 -216 Q118 -150 85 -123", 3, 0.38],
          ["M-83 -205 Q-106 -152 -62 -122 M77 -215 Q106 -164 57 -122", 1.2, 0.8],
        ]);
      }
      if (type === "pigtails" || type === "ponytail") {
        const sides = type === "ponytail" ? [1] : [-1, 1];
        for (const side of sides) {
          const pony = type === "ponytail";
          const tuft = el("g", { transform: pony ? "translate(0 -20) rotate(-4 89 -236)" : `scale(${side} 1)` }, g);
          if (pony) {
            locks(tuft, "M79 -232 C117 -255 144 -225 141 -191 C144 -160 134 -124 100 -117 Q123 -130 123 -157 C116 -131 102 -120 83 -120 Q103 -133 104 -155 Q97 -137 81 -137 C99 -153 98 -178 89 -187 Q71 -197 79 -232 Z", [
              ["M96 -233 C128 -234 141 -195 133 -168 M92 -227 C118 -217 126 -179 117 -155", 2.8, 0.58],
              ["M100 -232 C130 -219 130 -151 106 -131 M103 -239 C139 -235 153 -202 145 -178", 1.15, 0.76],
              ["M135 -181 C142 -156 132 -132 119 -122 M98 -204 Q112 -180 108 -154", 1.4, 0.49],
            ]);
          } else {
            locks(tuft, "M78 -232 C107 -248 132 -229 137 -203 C143 -178 130 -150 107 -143 Q119 -155 117 -171 Q105 -147 86 -153 Q105 -165 97 -185 C78 -185 70 -208 78 -232 Z", [
              ["M97 -233 C123 -228 137 -198 125 -177 M93 -229 C116 -218 126 -190 116 -172", 2.8, 0.53],
              ["M98 -228 C127 -211 129 -175 109 -155 M99 -236 Q147 -219 139 -186", 1.3, 0.85],
            ]);
          }
          contour(tuft, "M82 -233 Q96 -235 101 -229 L100 -218 Q91 -217 83 -222 Z", wash(band), ink(band), 1.5);
        }
      }
      if (type === "bun") {
        locks(g, "M21 -280 C10 -300 31 -323 50 -325 C76 -329 99 -308 89 -280 Q81 -258 61 -263 Z", [
          ["M28 -303 C43 -323 70 -321 82 -301 M33 -296 Q61 -316 84 -294", 2.6, 0.52],
          ["M37 -303 Q65 -316 83 -296 M40 -291 Q68 -301 86 -286", 1.2, 0.8],
        ]);
      }
      return;
    }

    const sweep = "M-102 -201 C-122 -267 -82 -310 -23 -318 C0 -321 19 -316 30 -308 C83 -322 113 -272 108 -224 Q105 -200 94 -184 Q96 -214 80 -238 C65 -268 44 -286 26 -291 C11 -269 -19 -250 -51 -245 Q-87 -238 -98 -195 Z";
    const caps = {
      short: "M-102 -204 C-122 -266 -81 -310 -24 -318 Q2 -322 20 -317 C81 -328 112 -278 109 -232 Q109 -214 101 -197 Q101 -225 84 -242 L88 -224 Q74 -230 67 -253 Q67 -238 56 -230 Q56 -248 52 -254 Q42 -234 26 -229 Q30 -244 32 -252 Q16 -238 -5 -236 Q8 -246 9 -256 Q-7 -240 -27 -236 Q-18 -247 -18 -252 Q-31 -237 -56 -232 L-47 -245 Q-83 -234 -102 -204 Z",
      long: sweep, pigtails: sweep, bun: sweep, ponytail: sweep,
      spiky: "M-101 -204 Q-117 -232 -104 -264 Q-118 -268 -116 -284 Q-103 -278 -88 -284 Q-89 -302 -71 -310 Q-67 -302 -55 -301 Q-47 -322 -32 -324 Q-34 -313 -25 -310 Q-4 -329 10 -324 Q4 -313 17 -312 Q39 -325 57 -315 Q47 -307 59 -303 Q81 -307 93 -295 Q86 -289 97 -281 Q119 -258 102 -203 Q94 -229 78 -238 L78 -221 Q60 -238 60 -254 Q51 -240 34 -232 Q39 -247 38 -255 Q23 -236 2 -230 L12 -250 Q-6 -233 -25 -232 L-16 -247 Q-36 -234 -59 -231 Q-88 -229 -101 -204 Z",
      curly: "M-101 -193 C-119 -197 -121 -217 -110 -231 C-127 -246 -113 -271 -99 -272 C-99 -294 -78 -310 -60 -305 C-52 -324 -29 -328 -11 -317 C3 -330 25 -330 43 -315 C66 -323 88 -306 92 -286 C112 -281 119 -260 110 -244 C125 -227 115 -204 101 -197 C86 -191 76 -207 81 -223 C66 -220 55 -229 52 -245 C31 -235 16 -239 5 -255 C-9 -238 -32 -234 -45 -245 Q-57 -225 -79 -228 C-69 -210 -80 -187 -101 -193 Z",
      baby: "M-103 -222 C-110 -274 -73 -306 -29 -317 Q-18 -321 -9 -328 Q-10 -321 -17 -317 Q2 -323 11 -328 Q9 -320 2 -316 Q21 -321 30 -325 L25 -317 C73 -323 106 -284 108 -244 Q108 -225 102 -214 C102 -230 98 -248 87 -262 Q90 -251 89 -245 Q78 -257 70 -270 Q70 -261 67 -257 Q60 -269 51 -275 L48 -260 Q43 -273 35 -278 Q29 -268 21 -264 Q23 -271 19 -279 Q12 -267 0 -262 Q6 -273 2 -278 Q-7 -270 -17 -267 Q-10 -275 -17 -279 Q-29 -269 -43 -264 L-35 -276 Q-59 -267 -75 -249 L-71 -260 Q-92 -248 -103 -222 Z",
    };
    if (type === "bald") {
      patch(g, "M-14 -302 Q-25 -310 -14 -313 Q-8 -314 -8 -311 Q-17 -310 -14 -302 Z M0 -305 Q-3 -315 6 -316 Q8 -314 4 -312 Z", shade(c, 0.34));
      return;
    }
    const cap = Object.hasOwn(caps, type) ? caps[type] : caps.short;
    const id = `kk-hair-${++gradN}`;
    el("path", { d: cap }, el("clipPath", { id }, defs));
    contour(g, cap, radial([[0, mix(c, "#c08968", 0.59)], [0.45, shade(c, 0.14)], [0.77, c], [1, dark]], {
      cx: 0.42, cy: 0.14, r: 0.86, fx: 0.26, fy: 0.34,
    }), edge, 1.8);
    const strands = el("g", { "clip-path": `url(#${id})` }, g);
    if (type === "curly") {
      for (const [x, y, s, tilt] of [[-94, -229, .65, -23], [-95, -252, .69, -20], [-73, -277, .88, -19], [-48, -298, .82, -15],
        [-25, -281, 1.1, -16], [0, -305, 1, 9], [22, -286, .96, 13], [47, -307, .81, 18],
        [66, -278, 1, 24], [88, -255, .82, 31], [95, -225, .7, 31], [-45, -257, .67, 4], [14, -257, .66, 13]]) {
        const curl = el("g", { transform: tf(x, y, s, tilt) }, strands);
        patch(curl, "M-17 12 C-28 -2 -14 -21 1 -18 C16 -18 24 -5 16 5 C10 11 -1 8 -1 1 Q11 7 12 -4 Q10 -14 -2 -12 Q-20 -9 -17 12 Z", glow).setAttribute("opacity", 0.43);
        line(curl, "M-17 12 C-12 28 20 20 22 3 M-7 -2 Q1 -9 8 -5", dark, 1.6).setAttribute("opacity", 0.82);
      }
      return;
    }
    const part = type === "baby" ? 17 : ["short", "spiky"].includes(type) ? 19 : 27;
    for (const side of [-1, 1]) {
      const count = side < 0 ? 25 : 21;
      for (let i = 0; i < count; i++) {
        const k = i / (count - 1), end = part + side * (14 + k * (side < 0 ? 121 : 77));
        const y = (type === "baby" ? -264 : -247) + k * k * 42;
        const x = part + side * (k * 53 - 17), start = -321 + 10 * k;
        const cx = x + side * (18 + k * 29), cy = y - 38 - 20 * k;
        const width = 0.75 + (i % 5) * 0.56;
        patch(strands, `M${x} ${start} C${cx} ${start - 1} ${cx} ${cy} ${end} ${y}
          C${cx - side * width} ${cy + 1} ${cx - side * width} ${start + 7} ${x} ${start} Z`,
        i % 4 === 0 ? dark : glow).setAttribute("opacity", i % 4 === 0 ? 0.44 : 0.16 + (i % 3) * 0.07);
      }
    }
    const sheen = radial([[0, "#eeb08a", 0.33], [0.5, "#eeb08a", 0.16], [1, "#eeb08a", 0]], {
      cx: 0.5, cy: 0.5, fx: 0.5, fy: 0.5, r: 0.5,
    });
    el("ellipse", { cx: -53, cy: -286, rx: 45, ry: 20, fill: sheen, transform: "rotate(-28 -53 -286)" }, strands);
    for (const [d, w] of [["M-87 -279 Q-83 -287 -74 -292", 1.25], ["M-80 -282 Q-75 -289 -65 -294", 1.8],
      ["M-69 -283 Q-66 -286 -60 -289", 1.15], ["M-55 -287 Q-51 -290 -47 -292", 0.95]]) {
      line(strands, d, "#f4c09b", w).setAttribute("opacity", 0.43);
    }
    for (const [d, width] of [
      [`M${part} -314 Q${part - 15} -333 ${part - 39} -326`, 1.6],
      [`M${part + 3} -314 Q${part + 2} -327 ${part + 17} -329`, 1.4],
      ["M-86 -288 Q-102 -290 -115 -273 M72 -296 Q98 -296 112 -267", 1.15],
    ]) line(g, d, edge, width).setAttribute("opacity", 0.77);
    if (type === "baby") {
      for (const d of ["M-18 -283 Q-25 -262 -38 -253 Q-31 -262 -26 -279 Z",
        "M4 -281 Q-4 -261 -13 -249 Q-9 -263 -10 -274 Z", "M31 -285 Q37 -263 30 -252 Q31 -266 25 -277 Z"]) {
        patch(g, d, c).setAttribute("opacity", 0.82);
      }
    } else if (cap === sweep) {
      patch(g, "M-88 -249 C-104 -224 -107 -182 -90 -155 Q-96 -185 -82 -219 L-78 -233 Z M80 -245 C99 -224 105 -189 88 -160 Q97 -197 72 -224 Z", wash(c, 0.07, 0.34));
      line(g, "M-89 -235 Q-102 -197 -94 -174 M87 -228 Q102 -194 95 -177", glow, 1.8).setAttribute("opacity", 0.57);
      line(g, "M27 -291 C8 -278 4 -260 5 -250 M30 -291 Q22 -275 25 -262 M58 -265 Q75 -251 78 -239", edge, 1.1).setAttribute("opacity", 0.60);
    }
  }

  function kidHat(g, type, c) {
    if (!["cap", "sunhat", "bow", "crown"].includes(type)) return;
    const fill = wash(c, 0.31, 0.22), edge = ink(c);
    const shadow = mix(c, "#855949", 0.22), light = shade(c, 0.56);
    if (type === "cap") {
      contour(g, "M-91 -246 C-90 -284 -65 -308 -21 -310 C24 -315 67 -293 76 -258 Q-2 -236 -91 -246 Z", fill, edge);
      patch(g, "M30 -300 Q62 -287 73 -260 Q42 -253 15 -252 Q28 -273 30 -300 Z", shadow);
      line(g, "M-66 -263 Q-55 -289 -25 -297 M12 -301 Q31 -291 36 -276", light, 2.3);
      contour(g, "M-12 -249 Q39 -268 77 -258 Q101 -255 113 -242 C93 -224 48 -225 -12 -238 Q-22 -241 -12 -249 Z", fill, edge);
      patch(g, "M-14 -242 Q57 -234 105 -243 Q86 -228 44 -232 Q1 -235 -14 -242 Z", shadow);
    }
    if (type === "sunhat") {
      oval(g, 0, -255, 113, 24, fill, true);
      patch(g, "M-109 -253 Q-43 -227 97 -250 Q87 -234 -1 -233 Q-84 -234 -109 -253 Z", shadow);
      contour(g, "M-71 -256 C-68 -293 -51 -314 -13 -316 Q54 -323 70 -260 Q17 -242 -71 -256 Z", fill, edge);
      patch(g, "M-67 -265 Q1 -253 66 -271 L69 -259 Q4 -245 -69 -256 Z", shadow);
      line(g, "M-54 -279 Q-44 -301 -21 -304 M-99 -254 Q-87 -258 -79 -258", light, 2.4);
      oval(g, -48, -261, 8, 8, "#ff927c", true);
    }
    if (type === "bow") {
      const bow = el("g", { transform: "translate(64 -268) rotate(17)" }, g);
      contour(bow, "M-5 -4 Q-38 -32 -51 -18 Q-59 -7 -52 18 Q-44 35 -4 10 Q32 30 43 18 Q52 5 45 -17 Q36 -33 -5 -4 Z", fill, edge);
      patch(bow, "M-49 15 Q-35 18 -6 3 Q17 14 43 12 Q37 32 -3 11 Q-31 30 -49 15 Z", shadow);
      line(bow, "M-37 -12 Q-22 -9 -12 -4 M12 -5 Q26 -11 34 -10", light, 2.5);
      oval(bow, 0, 3, 12, 13, fill, true);
    }
    if (type === "crown") {
      const crown = el("g", { transform: "translate(10 -266) rotate(7)" }, g);
      contour(crown, "M-48 6 L-57 -37 Q-57 -44 -50 -41 L-26 -25 L-5 -52 Q0 -57 5 -51 L24 -25 L50 -40 Q57 -43 57 -36 L46 6 Q0 18 -48 6 Z", fill, edge);
      patch(crown, "M-49 -4 Q-4 6 49 -4 L46 6 Q0 18 -48 6 Z", shadow);
      line(crown, "M-44 -29 L-38 -13 M-20 -19 L-7 -37", light, 2.3);
      oval(crown, 0, -15, 9, 11, "#ed727a", true);
      dot(crown, -3, -19, 2.5, "#fff9ec");
    }
  }


  const kidFaces = {
    happy: { eye: [1, 1], lid: 0, brow: "M-22 4 Q-3 -8 17 -2", smile: "M-15 -3 Q-5 5 2 6 Q10 5 15 -3", open: "M-18 -6 Q-12 -4 -8 -8 Q-1 -12 5 -8 Q11 -4 18 -6 C15 7 8 15 0 15 C-8 15 -13 9 -18 -6 Z", rest: 0, cheeks: 1 },
    surprised: { eye: [1.02, 1.14], lid: 0, brow: "M-20 -7 Q-6 -20 15 -12", smile: "M-8 4 Q0 -3 8 4", open: "M0 -12 C17 -12 18 17 0 18 C-18 17 -17 -12 0 -12 Z", rest: 0.57, cheeks: 0.85 },
    sleepy: { eye: [1, 0.44], lid: 0.55, brow: "M-19 4 Q0 -2 15 2", smile: "M-11 1 Q0 10 13 1", open: "M-13 -7 Q0 -13 13 -7 Q15 16 0 17 Q-15 16 -13 -7 Z", rest: 0, cheeks: 0.79 },
    sad: { eye: [0.96, 1.02], lid: 0, brow: "M-18 6 Q0 5 16 -9", smile: "M-13 9 Q0 -4 13 9", open: "M-16 6 Q-10 -8 0 -8 Q12 -8 16 6 Q12 16 0 14 Q-12 16 -16 6 Z", rest: 0, cheeks: 0.74 },
    excited: { eye: [1.04, 1.13], lid: 0, brow: "M-23 -4 Q-6 -18 17 -10", smile: "M-19 -3 Q0 18 19 -3", open: "M-22 -8 Q0 2 22 -8 C20 9 12 19 0 19 C-12 19 -20 10 -22 -8 Z", rest: 0.74, cheeks: 1 },
  };

  const kidHands = {
    mitten: "M-11 -8 Q-15 -4 -13 3 Q-23 3 -22 10 Q-21 15 -14 15 Q-15 25 -8 26 Q-4 27 -2 24 Q3 29 7 25 Q13 27 14 22 Q20 23 20 16 Q22 2 14 -6 Q3 -12 -11 -8 Z",
    point: "M-11 -8 Q-17 -4 -14 5 Q-21 10 -16 16 Q-14 22 -8 21 Q-5 25 1 22 L1 36 Q2 44 8 43 Q13 42 13 35 L14 17 Q23 8 14 -6 Q3 -13 -11 -8 Z",
    wave: "M-12 -8 Q-16 -4 -15 5 L-24 10 Q-32 16 -27 21 Q-24 25 -19 22 L-12 17 L-13 33 Q-13 40 -8 40 Q-3 40 -3 35 L-2 24 L0 41 Q1 47 6 46 Q10 45 10 40 L10 24 L13 37 Q15 43 19 41 Q23 40 22 35 L19 21 L24 29 Q27 35 31 32 Q34 29 30 24 L24 10 Q21 -4 12 -9 Q0 -13 -12 -8 Z",
    clap: "M-9 -8 Q-14 -4 -12 4 Q-18 7 -15 13 L-9 20 Q-8 30 -3 32 Q1 36 5 32 Q11 34 13 29 Q15 23 15 7 Q15 -3 8 -8 Q0 -12 -9 -8 Z",
  };
  const handCreases = {
    mitten: "M-15 12 Q-12 7 -7 7 M-8 19 Q-7 24 -3 24 M2 19 L4 24 M10 17 L12 22",
    point: "M-15 11 Q-10 9 -7 12 M-9 18 L-7 20 M-2 17 L0 21",
    wave: "M-13 14 Q-6 21 7 17 M-5 10 Q2 7 11 10",
    clap: "M-11 6 Q-5 7 -4 15 L-4 23 M2 20 L3 29 M8 18 L8 28",
  };

  function kidEyes(g, hair, mature) {
    const irisPaint = paint("linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, [
      [0, "#211515"], [0.47, "#2e1d1c"], [0.72, "#563831"], [1, "#986c56"],
    ]);
    const white = radial([[0, "#fffcf5"], [0.74, "#fffaf4"], [1, "#e4c5b6"]]);
    const eyeLine = "#40271f", browColor = mix(hair, "#a16851", 0.61);
    const eyeD = "M-31 4 C-29 -12 -19 -26 -1 -27 C14 -28 27 -15 30 2 C27 14 16 26 1 28 C-15 29 -27 19 -31 4 Z";
    const sleepyD = "M-28 2 Q0 11 28 1 C25 12 13 20 1 20 Q-18 21 -28 2 Z";
    const eyeClip = (d) => {
      const id = `kk-eye-${++gradN}`;
      el("path", { d }, el("clipPath", { id }, defs));
      return `url(#${id})`;
    };
    const normalClip = eyeClip(eyeD), droopClip = eyeClip(sleepyD);
    return [-1, 1].map((side) => {
      const socket = el("g", { transform: mature
        ? `translate(${side * 39} -184) scale(${-side * 0.86} 0.79)`
        : `translate(${side * 41} -186) scale(${-side} 1)` }, g);
      const open = el("g", {}, socket);
      contour(open, eyeD, white, "#a36e53", 1.4);
      const iris = el("g", { "clip-path": normalClip }, open);
      const irisX = 2;
      oval(iris, irisX, 1, 23.1, 26.6, irisPaint);
      oval(iris, irisX, -3, 15.9, 19.7, "#221616");
      patch(iris, "M-13 17 Q1 29 18 13 Q15 25 5 27 Q-5 28 -13 17 Z", "#ba8870").setAttribute("opacity", 0.26);
      oval(iris, side < 0 ? 10 : -6, -11, 6.9, 6.3, "#fffaf5");
      dot(iris, side < 0 ? -5 : 11, 12, 2.25, "#ffeadb");
      patch(open, "M-33 5 C-31 -12 -20 -28 -2 -29 C15 -31 29 -17 31 3 C26 -12 13 -24 -2 -24 C-17 -24 -26 -9 -30 7 Z", eyeLine);
      line(open, "M-29 -4 Q-35 -7 -36 -12 M-26 -10 Q-33 -14 -34 -18 M-22 -16 Q-27 -19 -28 -23", eyeLine, 1.65);
      line(open, "M-21 19 Q-12 27 -3 27", "#c38d74", 1.25);
      const droop = el("g", {}, socket);
      contour(droop, sleepyD, white, "#a36e53", 1.15);
      const drowsyIris = el("g", { "clip-path": droopClip }, droop);
      oval(drowsyIris, 1, 6, 18, 14.5, irisPaint);
      oval(drowsyIris, 1, 4, 12, 9, "#2a1a19");
      dot(drowsyIris, side * 5, 9, 3.2, "#fff8eb");
      dot(drowsyIris, side * -6, 15, 1.2, "#f8dbcb");
      patch(droop, "M-30 0 Q-1 10 30 -1 Q25 5 18 8 Q-3 14 -25 6 Z", eyeLine);
      line(droop, "M-27 2 Q-31 1 -34 -3 M-23 5 Q-29 4 -31 0", eyeLine, 1.4);
      const shut = el("g", {}, socket);
      line(shut, "M-26 3 C-15 16 12 20 25 3", eyeLine, 3.1);
      line(shut, "M-24 6 Q-29 7 -32 3 M-19 10 Q-24 13 -28 9", eyeLine, 1.45);
      const brow = line(el("g", { transform: "translate(0 -43)" }, socket), kidFaces.happy.brow, browColor, 3.5);
      brow.setAttribute("opacity", 0.9);
      return { open, droop, shut, brow };
    });
  }

  function waveArm(w, c) {
    const upper = -140 + 3 * c;
    const fore = -152 + 21 * w;
    return { upper, bend: fore - upper, wrist: 5 * w };
  }

  // 肩部角度沿用原接口。肘角以伸直为零，两侧的正向都朝身体内侧。
  const kidPoses = {
    idle: (w) => ({ armL: 9 + 3 * w, armR: -9 - 3 * w, head: 3 * w }),
    sway: (w) => ({ armL: 14 - 6 * w, armR: -14 - 6 * w, lean: 7 * w, head: -6 * w }),
    wave: (w, c) => {
      const { upper, bend, wrist } = waveArm(w, c);
      return { armL: 11, armR: upper, elbowR: bend, wristR: wrist, handR: "wave", head: 5 - 3 * c };
    },
    wave2: (w, c) => {
      const left = waveArm(-w, -c), right = waveArm(w, c);
      return { armL: -left.upper, armR: right.upper, elbowL: left.bend, elbowR: right.bend,
        wristL: -left.wrist, wristR: right.wrist, handL: "wave", handR: "wave", head: 4 * w };
    },
    clap: (w, c) => {
      const open = (1 - c) / 2;
      const upper = 8.5 + 26 * open, fore = 112 + 6 * open;
      return { armL: upper, armR: -upper, elbowL: upper + fore, elbowR: upper + fore,
        wristL: fore - 180, wristR: 180 - fore, handL: "clap", handR: "clap", head: 3 * w };
    },
    cheer: (w) => ({ armL: 151 + 5 * w, armR: -151 + 5 * w, elbowL: -11, elbowR: -11,
      handL: "wave", handR: "wave", head: 4 * w, hop: 24 * Math.abs(w) }),
    jump: (w, c, ph) => {
      const lift = Math.abs(Math.sin(ph * Math.PI));
      return { armL: 135 + 17 * lift, armR: -135 - 17 * lift, elbowL: -18, elbowR: -18, legL: 9 * lift, legR: -15 * lift, kneeL: 20 * lift, kneeR: 28 * lift, head: -5 * w, hop: 70 * lift };
    },
    dance: (w, c) => ({ armL: 57 + 46 * w, armR: -57 + 46 * w, elbowL: 34 + 19 * c, elbowR: 34 - 19 * c, lean: 10 * w, head: -7 * w, legL: 8 * w, legR: 8 * w, hop: 14 * Math.abs(w) }),
    point: (w) => ({ armL: 10, armR: -92, elbowR: 9, wristR: -8, handR: "point", head: 8 + 2 * w }),
    row: (w, c) => {
      // 持桨手沿同侧画一圈，空手留在同侧膝上。mirror 把整套动作换到另一侧。
      const upper = -67 - 13 * c, fore = -34 - 26 * c - 16 * w;
      const paddle = -8 - 18 * c + 9 * w;
      return { armL: 13, elbowL: 25, armR: upper, elbowR: fore - upper,
        wristR: paddle - fore, lean: 7 * w, head: -5 * w };
    },
    walk: (w, c) => ({ armL: 29 * w, armR: 29 * w, elbowL: 30 - 12 * w, elbowR: 30 + 12 * w, legL: 22 * w, legR: -22 * w, kneeL: 22 * Math.max(0, c), kneeR: -22 * Math.max(0, -c), head: 3 * w, hop: 6 * Math.abs(w) }),
    sleep: (w) => ({ armL: 13, armR: -13, elbowL: 35, elbowR: 35, lean: 4, head: 19 + 2 * w }),
    think: (w) => ({ armL: 13, armR: -14, elbowL: 28, elbowR: 166, head: -11 + 2 * w }),
  };

  const babyCrawlPose = (w) => ({ armL: 12 * w, armR: -12 * w, legL: -11 * w, legR: 11 * w,
    kneeL: -12 * w, kneeR: 12 * w, head: 3 * w, hop: 2 * Math.abs(w) });


  const kidOutfits = {
    raincoat: { shirt: "#edb64d", pants: "#748b9d", shoes: "#dfaa46", top: "coat", dress: false },
    pajamas: { shirt: "#a1a9d6", pants: "#929bc6", shoes: "#8e96ba", top: "pajamas", pattern: "dots", dress: false },
    swimsuit: { shirt: "#64aca7", pants: "#4c87a8", shoes: "#e8a272", top: "swim", pattern: "stripes", socks: "none" },
    winter: { shirt: "#789fc6", pants: "#6e809e", shoes: "#766581", hatColor: "#d58a91", top: "coat", dress: false },
    apron: { shirt: "#d9a283", pants: "#758780", shoes: "#81635b", top: "tee" },
    costume_bunny: { shirt: "#ba9fc8", pants: "#ba9fc8", shoes: "#aa8bb8", top: "costume", dress: false },
  };
  const kidAges = {
    toddler: { headX: 1.02, headY: 0.94, bodyX: 0.95, bodyY: 0.75, armX: 0.91, armY: 0.80, legX: 0.92, thighY: 0.69, shinY: 0.69, footY: 0.88 },
    kid: {},
    big: { headX: 1.01, headY: 1, bodyX: 1.04, bodyY: 1.28, armX: 1.01, armY: 1.20, legX: 1.02, thighY: 1.32, shinY: 1.32, footY: 1.02 },
  };

  function kidGlasses(g, color, mature) {
    const x = mature ? 39 : 41, y = mature ? -184 : -186, radius = mature ? 31 : 34;
    line(g, `M${-x + radius - 1} ${y} Q0 ${y - 9} ${x - radius + 1} ${y}
      M${-x - radius} ${y - 5} l-19 -8 M${x + radius} ${y - 5} l19 -8`, ink(color), 3.4);
    for (const side of [-1, 1]) {
      const lens = el("g", { transform: `translate(${side * x} ${y})` }, g);
      el("circle", { r: radius, fill: "none", stroke: ink(color), "stroke-width": 4.8 }, lens);
      el("circle", { r: radius, fill: "none", stroke: color, "stroke-width": 2.1 }, lens);
      line(lens, `M${-radius + 6} -9 q1 -12 13 -17`, "#fff7e6", 1.6).setAttribute("opacity", 0.7);
    }
  }

  function kidBackpack(back, body, color) {
    const fill = wash(color), edge = ink(color), light = shade(color, 0.42);
    contour(back, "M35 -93 Q47 -120 72 -108 C96 -104 104 -66 102 -27 Q100 5 76 10 L43 7 Z", fill, edge);
    contour(back, "M72 -62 Q94 -66 103 -50 L104 -23 Q96 -7 75 -8 Z", wash(shade(color, 0.14)), edge, 1.9);
    line(back, "M85 -103 Q100 -80 97 -62 M84 -55 Q93 -58 101 -51", light, 2.2);
    line(back, "M99 -51 L97 -40", edge, 2.4);
    for (const side of [-1, 1]) {
      const strap = el("g", { transform: `scale(${side} 1)` }, body);
      contour(strap, "M43 -107 Q58 -111 63 -101 Q42 -87 39 -61 Q37 -39 49 -24 L39 -19 Q26 -35 27 -59 Q28 -89 43 -107 Z", fill, edge, 1.75);
      line(strap, "M45 -101 Q35 -89 33 -68", light, 1.6);
      contour(strap, "M29 -48 l12 -2 3 9 -13 3 Z", "#edcc9d", edge, 1.35);
    }
  }

  function kidOutfitBody(g, S, shirt, hem) {
    const edge = ink(shirt), light = shade(shirt, 0.43);
    switch (S.outfit) {
      case "raincoat":
        line(g, `M0 -96 Q-4 -44 0 ${hem + 8}`, edge, 2.5);
        contour(g, "M-38 -108 Q-16 -108 0 -94 Q16 -109 36 -109 L39 -98 Q19 -100 0 -84 Q-18 -99 -40 -96 Z", wash(shade(shirt, 0.21)), edge, 1.6);
        for (const y of [-78, -53, -28, -3, 20]) oval(g, 8, y, 3.6, 3.6, "#fff1be", true).setAttribute("stroke-width", 1.2);
        for (const side of [-1, 1]) {
          const pocket = el("g", { transform: `scale(${side} 1)` }, g);
          contour(pocket, "M26 -5 Q40 -6 55 -13 L56 8 Q47 16 27 16 Z", wash(shade(shirt, 0.14)), edge, 1.7);
          line(pocket, "M28 0 L53 -7", light, 2);
        }
        break;
      case "pajamas": {
        contour(g, "M-32 -109 L-4 -92 L-22 -76 L-47 -99 Z M32 -109 L4 -92 L22 -76 L47 -99 Z", wash(light), edge, 1.8);
        line(g, `M0 -92 L0 ${hem + 7} M-58 ${hem - 7} Q0 ${hem + 8} 56 ${hem - 7}`, light, 3);
        for (const y of [-69, -46, -23, 0]) dot(g, 8, y, 3.6, edge);
        contour(g, "M36 -66 Q22 -63 27 -51 Q32 -42 42 -48 Q26 -48 36 -66 Z", "#fff3ca", edge, 1.2);
        break;
      }
      case "winter": {
        for (const y of [-59, -30, -1, 25]) {
          line(g, `M-61 ${y} Q-2 ${y + 16} 61 ${y}`, edge, 1.8).setAttribute("opacity", 0.68);
          line(g, `M-56 ${y + 5} Q0 ${y + 17} 55 ${y + 5}`, light, 2).setAttribute("opacity", 0.69);
        }
        line(g, "M0 -99 L0 38", light, 4);
        const scarf = mix(S.hatColor, "#fae2d2", 0.23), seam = ink(scarf);
        contour(g, "M16 -100 Q28 -110 41 -96 Q41 -67 51 -46 L42 -40 L37 -44 L29 -39 Q18 -61 16 -100 Z", wash(scarf), seam, 2);
        contour(g, "M-37 -113 Q1 -106 39 -115 Q47 -111 46 -98 Q11 -80 -39 -96 Q-46 -102 -37 -113 Z", wash(scarf), seam, 2);
        line(g, "M-34 -107 Q5 -95 39 -108 M-29 -100 Q4 -92 33 -101 M28 -51 L44 -55", shade(scarf, 0.46), 2);
        break;
      }
      case "apron": {
        const cloth = S.apronColor, seam = ink(cloth), trim = shade(cloth, 0.40);
        contour(g, "M-33 -102 l11 -1 6 31 -11 5 Z M30 -104 l11 1 -8 37 -11 -4 Z", wash(cloth), seam, 1.75);
        contour(g, "M-32 -79 Q0 -72 33 -80 Q33 -41 57 -32 L67 27 Q19 52 -67 32 L-57 -30 Q-35 -39 -32 -79 Z", wash(cloth), seam);
        line(g, "M-49 -26 Q0 -14 51 -27 M-60 26 Q6 45 60 24", trim, 2.2);
        contour(g, "M-24 -8 Q0 -4 27 -9 L25 14 Q15 25 -20 20 Q-26 13 -24 -8 Z", wash(shade(cloth, 0.17)), seam, 1.65);
        line(g, "M-19 -2 Q3 3 22 -3", trim, 1.8);
        for (const [x, y, c] of [[-12, 7, "#e49b88"], [10, 11, "#f3d382"], [2, 16, "#92beb0"]]) oval(g, x, y, 3.6, 2.8, c);
        break;
      }
      case "costume_bunny":
        oval(g, 0, -26, 42, 51, wash(shade(shirt, 0.63)), true).setAttribute("stroke-width", 1.6);
        line(g, "M0 -73 Q-3 -27 0 22", light, 2.8);
        contour(g, "M1 -66 l7 1 -1 11 -6 1 Z", "#f6ddc2", edge, 1.25);
        contour(g, "M-7 -97 Q-28 -113 -35 -99 Q-42 -80 -9 -87 Z M7 -97 Q28 -113 35 -99 Q42 -80 9 -87 Z", wash("#e5a2b0"), ink("#e5a2b0"), 2);
        oval(g, 0, -94, 10, 7, wash("#eab6c1"), true).setAttribute("stroke-width", 1.7);
        break;
    }
  }

  function kidOutfitHead(g, S, shirt, hat) {
    if (S.outfit === "winter") {
      const edge = ink(hat), light = shade(hat, 0.46);
      oval(g, 11, -332, 23, 22, wash(light), true).setAttribute("stroke-width", 2.2);
      contour(g, "M-106 -245 C-108 -286 -77 -326 -21 -331 C39 -343 95 -310 107 -262 L103 -239 Q16 -250 -106 -245 Z", wash(hat), edge);
      line(g, "M-80 -266 Q-69 -305 -33 -313 M-43 -265 Q-38 -309 -9 -324 M0 -268 Q9 -300 16 -325 M42 -264 Q47 -302 36 -320 M77 -264 Q76 -292 59 -309", light, 2.2);
      contour(g, "M-109 -259 Q-12 -276 105 -255 L109 -233 Q23 -248 -108 -233 Q-114 -246 -109 -259 Z", wash(shade(hat, 0.12)), edge);
      for (let x = -96; x <= 97; x += 12) {
        const y = -253 - 8 * (1 - (x / 100) ** 2);
        line(g, `M${x} ${y + Math.max(0, x / 32)} l2 14`, light, 1.8);
      }
      line(g, "M1 -337 q10 -9 19 -4 M-2 -329 q6 -5 13 -4", "#fff1e0", 1.9);
      return;
    }
    const bunny = S.outfit === "costume_bunny";
    if (!bunny && S.outfit !== "raincoat") return;
    const edge = ink(shirt), light = shade(shirt, 0.48);
    const hood = "M-119 -205 C-134 -277 -97 -322 -52 -335 Q-13 -350 26 -340 C80 -338 116 -296 120 -241 Q125 -186 101 -153 Q107 -177 101 -196 C101 -253 68 -302 14 -310 C-51 -319 -100 -268 -102 -210 Q-103 -183 -94 -159 Q-112 -174 -119 -205 Z";
    if (bunny) {
      for (const side of [-1, 1]) {
        const ear = el("g", { transform: `scale(${side} 1)` }, g);
        contour(ear, "M25 -319 C18 -343 22 -411 42 -424 C66 -437 82 -413 77 -385 Q75 -353 58 -321 Z", wash(shirt), edge);
        contour(ear, "M38 -336 C32 -361 38 -406 49 -412 Q67 -417 64 -386 Q63 -361 50 -335 Z", wash("#e9a6bb"), edge, 1.65);
        line(ear, "M28 -375 Q30 -400 40 -412", light, 2.2);
      }
    }
    contour(g, hood, wash(shirt), edge, 2.6);
    line(g, "M-111 -233 Q-105 -310 -39 -328 Q10 -344 60 -317 M72 -305 Q105 -283 114 -233", light, 3);
    if (!bunny) {
      line(g, "M-103 -181 Q-106 -164 -98 -144 M101 -180 Q100 -160 94 -145", edge, 2.2);
      dot(g, -98, -144, 3.4, light);
      dot(g, 94, -145, 3.4, light);
    }
  }

  function kid(spec = {}, layer = "mid", rig = {}) {
    const outfit = spec.outfit ?? "none", age = spec.age ?? "kid";
    if (outfit !== "none" && !Object.hasOwn(kidOutfits, outfit)) {
      throw new Error(`kid.outfit 没有「${outfit}」（可用 none ${Object.keys(kidOutfits).join(" ")}）`);
    }
    if (!Object.hasOwn(kidAges, age)) throw new Error(`kid.age 没有「${age}」（可用 ${Object.keys(kidAges).join(" ")}）`);
    const S = { skin: "peach", hair: "short", hairColor: "#4a2f1d", shirt: "#ff7a59", pants: "#3d6fd1",
      shoes: "#5a3a2a", dress: false, hat: "none", hatColor: "#ffd23f", cheeks: true, name: "",
      top: "tee", pattern: "none", socks: "none", bib: false, glasses: false, glassesColor: "#8b6053",
      hairclip: false, hairclipColor: "#e98ca0", backpack: false, backpackColor: "#84a6ae", apronColor: "#8cae9e",
      ...kidOutfits[outfit], ...Object.fromEntries(Object.entries(spec).filter(([, value]) => value != null)), outfit, age };
    const { headX = 1, headY = 1, bodyX = 1, bodyY = 1, armX = 1, armY = 1, legX = 1,
      thighY = 1, shinY = 1, footY = 1 } = rig.proportions || kidAges[age];
    const baby = rig.baby, mature = rig.kind === "person" && !baby;
    const headPivot = -114 * bodyY;
    const skin = hex(SKIN[S.skin] || S.skin), hair = hex(S.hairColor), shirt = hex(S.shirt);
    const pants = hex(S.pants), shoe = hex(S.shoes), hat = hex(S.hatColor);
    const longSleeves = ["hoodie", "jacket", "coat", "pajamas", "costume"].includes(S.top);
    const swim = S.outfit === "swimsuit", boots = rig.boots || ["raincoat", "winter"].includes(S.outfit);
    const slippers = ["pajamas", "costume_bunny"].includes(S.outfit);
    const bareLegs = S.dress || swim;
    const faceFill = radial([
      [0, shade(skin, 0.33)], [0.44, shade(skin, 0.12)], [0.76, skin], [1, mix(skin, "#9a5746", 0.43)],
    ], { cx: 0.49, cy: 0.49, r: 0.66, fx: 0.42, fy: 0.23 });
    const skinFill = wash(skin, 0.26, 0.38), skinInk = mix(skin, "#854835", 0.74);
    const swimSkin = swim ? wash(skin, 0.19, 0.14) : null;
    const skinCrease = mix(skin, "#9e5740", 0.61);
    const shirtFill = wash(shirt), shirtInk = ink(shirt), shirtLight = mix(shirt, "#ffefd8", 0.55);
    const pantsFill = wash(pants), pantsInk = ink(pants), shoeFill = wash(shoe), shoeInk = ink(shoe);
    const skirtColor = mix(shirt, "#74535b", 0.29);
    const print = fabricPattern(S.pattern, S.dress ? skirtColor : shirt);
    const topPrint = ((!S.dress || swim) && print) || (S.top === "striped" ? fabricPattern("stripes", shirt) : null);
    const pajamaPrint = S.outfit === "pajamas" ? fabricPattern(S.pattern, pants) : null;
    const sockColor = "#f5e8d3", sockInk = mix(shoe, "#98745c", 0.78);
    const sockFill = !swim && (S.socks === "striped" || S.dress) ? wash(sockColor) : null;
    const sockPrint = S.socks === "striped" ? fabricPattern("stripes", sockColor, mix(shirt, "#8c5645", 0.27)) : null;
    const root = el("g", {}, layers[layer] || layer);
    const legs = el("g", {}, root);
    const torso = el("g", {}, root);
    const backpack = S.backpack && el("g", { transform: `scale(${bodyX} ${bodyY})` }, torso);
    const body = el("g", {}, torso);
    if (bodyX !== 1 || bodyY !== 1) body.setAttribute("transform", `scale(${bodyX} ${bodyY})`);
    const headNode = el("g", {}, torso);
    const head = headX === 1 && headY === 1 && bodyY === 1 ? headNode : el("g", {
      transform: `translate(0 ${headPivot + 114 * headY}) scale(${headX} ${headY})`,
    }, headNode);
    const paintFabric = (g, d, fill, edge, pattern) => {
      patch(g, d, fill);
      if (pattern) patch(g, d, pattern);
      line(g, d, edge, 2.3);
    };

    function makeLeg(side) {
      const upper = el("g", {}, legs), fill = swimSkin || (bareLegs ? skinFill : pantsFill), edge = bareLegs ? skinInk : pantsInk;
      const shin = el("g", {}, upper);
      const calf = shinY === 1 ? shin : el("g", { transform: `scale(1 ${shinY})` }, shin);
      const calfSeam = "M-20 -6 Q-3 -13 20 -6 C20 9 18 30 16 44 Q12 55 -6 54 Q-18 54 -20 41 C-21 30 -23 9 -20 -6 Z";
      if (swim) {
        patch(calf, calfSeam, swimSkin);
        line(calf, "M20 -6 C20 9 18 30 16 44 M-20 41 C-21 30 -23 9 -20 -6", skinInk, 2.1);
      } else if (pajamaPrint) paintFabric(calf, calfSeam, fill, edge, pajamaPrint);
      else contour(calf, calfSeam, fill, edge);
      if (!bareLegs) {
        line(calf, "M-16 28 Q-7 35 4 33 M-11 41 Q-1 44 6 41", edge, 1.3).setAttribute("opacity", 0.49);
      }
      if (sockFill) {
        const sockY = S.socks === "striped" ? (S.dress ? 6 : 25) : 36;
        paintFabric(calf, `M-20 ${sockY} Q-1 ${sockY + 5} 19 ${sockY - 1} L16 46 Q13 56 -4 55 Q-19 56 -20 44 Z`,
          sockFill, sockInk, sockPrint);
        line(calf, `M-18 ${sockY + 4} Q-1 ${sockY + 8} 17 ${sockY + 3}`, sockInk, 1.15).setAttribute("opacity", 0.62);
      }
      if (boots) {
        contour(calf, "M-23 9 Q-1 14 22 8 L19 52 Q2 63 -21 52 Z", shoeFill, shoeInk);
        contour(calf, "M-23 9 Q0 15 22 8 L22 18 Q-2 23 -22 18 Z", wash(shade(shoe, 0.25)), shoeInk, 1.55);
        line(calf, "M-16 23 L-15 45", shade(shoe, 0.53), 2.1).setAttribute("opacity", 0.72);
      }
      const foot = el("g", { transform: `translate(${side * 1.5} ${48 * shinY}) scale(${side} ${footY}) rotate(-5) scale(0.94 1)` }, shin);
      if (swim) {
        const bareFoot = "M16 -6 L19 7 Q32 15 25 26 Q10 36 -16 29 Q-27 27 -26 20 Q-26 12 -19 9 L-19 -7";
        patch(foot, `${bareFoot} Q-2 -10 16 -6 Z`, swimSkin);
        line(foot, bareFoot, skinInk, 2.1);
        line(foot, "M-4 24 q-2 -6 -7 -7 M5 24 q-2 -6 -6 -7 M13 21 q-1 -4 -4 -6", skinCrease, 1.6);
      } else {
        const footTop = boots ? "M-19 -10 Q-1 -5 19 -11 L21 1" : "M-12 -6 Q0 -12 13 -7 C23 -4 25 7 26 18";
        const footToe = boots ? " Q25 10 26 18" : "";
        contour(foot, `${footTop}${footToe} Q29 29 15 32 Q-2 36 -19 33 Q-29 31 -28 22 Q-28 13 -19 6 Z`, shoeFill, shoeInk);
        contour(foot, "M-27 23 Q-19 29 9 26 Q20 25 26 21 L26 26 Q22 34 -5 35 Q-26 36 -28 28 Z", boots ? mix(shoe, "#705245", 0.29) : "#f4e4cd", shoeInk, 1.65);
        patch(foot, "M-23 18 Q-15 11 0 14 Q7 16 10 23 Q-10 28 -23 23 Z", shade(shoe, 0.39));
        if (slippers) {
          contour(foot, "M-18 8 Q0 0 20 6 L22 14 Q5 7 -22 17 Z", wash(shade(shoe, 0.33)), shoeInk, 1.5);
          line(foot, "M-18 23 q7 -8 17 -6", shade(shoe, 0.70), 2);
        } else if (!boots) line(foot, "M-11 0 Q0 2 10 -1 M-15 6 Q-5 8 7 5", "#f7dec3", 2.4);
      }
      const thigh = el("g", {}, upper);
      const sideSeams = "M-21 59 C-26 37 -26 8 -24 -10 Q-3 -20 22 -10 Q27 6 23 31 L20 59";
      const thighShape = sideSeams + " Q7 64 -4 61 Q-14 59 -21 59 Z";
      patch(thigh, thighShape, fill);
      if (pajamaPrint) patch(thigh, thighShape, pajamaPrint);
      line(thigh, sideSeams, edge, 2.1);
      if (swim && !S.dress) {
        contour(thigh, "M-24 -10 Q-3 -20 22 -10 Q26 10 22 37 Q0 45 -24 37 Z", pantsFill, pantsInk);
        line(thigh, "M-21 33 Q-2 39 20 33 M-18 12 L-17 30", shade(pants, 0.54), 2.2);
      } else if (!bareLegs) {
        patch(thigh, "M-20 23 Q-12 30 8 28 Q-6 36 -20 30 Z M-17 47 Q-9 53 6 51 Q-3 57 -17 53 Z", pantsInk).setAttribute("opacity", 0.21);
        line(thigh, "M-16 32 Q-9 35 -2 34 M-11 55 Q-4 57 5 55", shade(pants, 0.56), 1.55).setAttribute("opacity", 0.47);
      }
      return { upper, thigh, shin };
    }
    const legL = makeLeg(-1), legR = makeLeg(1);
    if (S.dress) {
      const skirtInk = ink(skirtColor);
      const skirt = el("g", rig.skirtTransform ? { transform: rig.skirtTransform } : {}, body);
      paintFabric(skirt, "M-55 -32 Q-7 -46 55 -33 C58 -16 71 3 79 29 Q76 38 65 40 Q52 43 43 41 Q35 47 19 46 Q3 45 -5 44 Q-18 49 -31 44 Q-55 46 -58 41 Q-73 42 -79 31 Q-67 2 -55 -32 Z", wash(skirtColor), skirtInk, print);
      line(skirt, "M-51 -23 Q-50 4 -63 33 M-28 -18 Q-36 8 -35 37 M9 -16 Q6 12 10 39 M39 -20 Q42 4 52 35", skirtInk, 1.55).setAttribute("opacity", 0.51);
      line(skirt, "M-72 31 Q-45 44 -12 40 Q31 46 70 32", shade(skirtColor, 0.54), 1.7).setAttribute("opacity", 0.63);
      rig.decorateSkirt?.(skirt, S);
    }
    const hem = S.dress ? -23 : swim ? 6 : rig.topHem ?? (S.top === "coat" ? 31 : 21);
    const top = swim
      ? `M-52 -103 L-32 -109 Q0 -83 32 -109 L53 -103 Q28 -81 53 -66 L55 ${hem} Q0 ${hem + 15} -55 ${hem} L-53 -66 Q-29 -82 -52 -103 Z`
      : `M-61 -99 Q-44 -113 -23 -108 Q0 -92 23 -108 Q46 -113 61 -99 C72 -68 61 -43 68 ${hem - 14}
        Q71 ${hem - 1} 60 ${hem} Q0 ${hem + 19} -60 ${hem} Q-72 ${hem - 4} -67 ${hem - 18} C-59 -53 -70 -80 -61 -99 Z`;
    paintFabric(body, top, S.top === "jacket" ? wash(shirtLight) : shirtFill, shirtInk, topPrint);
    const fabricShadow = radial([[0, shirtInk, 0.24], [0.60, shirtInk, 0.08], [1, shirtInk, 0]], { r: 0.5 });
    oval(body, swim ? 31 : 43, hem - 44, swim ? 15 : 21, 36, fabricShadow);
    oval(body, swim ? -31 : -41, hem - 43, swim ? 15 : 23, 33, fabricShadow);
    if (S.top !== "jacket" && !swim) {
      patch(body, `M-63 ${hem - 38} Q-51 ${hem - 25} -32 ${hem - 24} Q-48 ${hem - 21} -63 ${hem - 30} Z
        M64 ${hem - 22} Q52 ${hem - 11} 36 ${hem - 12} Q47 ${hem - 7} 63 ${hem - 16} Z`, shirtInk).setAttribute("opacity", 0.22);
      line(body, `M-60 ${hem - 26} Q-49 ${hem - 20} -43 ${hem - 21} M56 ${hem - 12} Q53 ${hem - 9} 44 ${hem - 8}`,
        shirtLight, 1.35).setAttribute("opacity", 0.82);
    }
    contour(body, "M-26 -125 Q0 -118 26 -125 L26 -105 Q0 -89 -26 -105 Z", skinFill, skinInk, 1.75);
    if (S.top === "jacket") {
      for (const side of [-1, 1]) {
        const panel = el("g", { transform: `scale(${side} 1)` }, body);
        contour(panel, `M24 -108 Q48 -113 63 -98 C72 -66 61 -45 67 ${hem - 15} Q72 ${hem - 2} 58 ${hem}
          Q38 ${hem + 5} 17 ${hem + 6} C16 -15 18 -82 24 -108 Z`, shirtFill, shirtInk);
        paintFabric(panel, "M23 -110 Q38 -116 51 -106 L34 -84 L22 -89 Z", wash(shade(shirt, 0.21)), shirtInk, null);
        line(panel, `M23 -90 Q17 -44 20 ${hem + 1}`, shirtLight, 2.4);
        line(panel, `M26 -82 Q21 -43 23 ${hem - 3}`, shirtInk, 1.1).setAttribute("stroke-dasharray", "1 3");
        line(panel, `M39 ${hem - 25} Q44 ${hem - 32} 53 ${hem - 34}`, shirtInk, 2);
        patch(panel, `M63 ${hem - 23} Q54 ${hem - 11} 32 ${hem - 9} Q51 ${hem - 5} 64 ${hem - 16} Z`, shirtInk).setAttribute("opacity", 0.26);
        line(panel, `M36 ${hem - 6} Q49 ${hem - 5} 59 ${hem - 11}`, shirtLight, 1.5).setAttribute("opacity", 0.77);
      }
      contour(body, "M21 -81 l8 1 -1 8 -6 -1 Z", "#f2d7ac", shirtInk, 1.15);
    } else if (S.top === "hoodie") {
      contour(body, "M-44 -98 Q-50 -124 -29 -125 Q0 -124 30 -125 Q49 -121 43 -98 Q27 -88 11 -90 L0 -81 L-12 -91 Q-32 -88 -44 -98 Z", wash(shade(shirt, 0.14)), shirtInk, 2);
      patch(body, "M-29 -119 Q1 -108 31 -120 Q24 -106 0 -100 Q-22 -105 -29 -119 Z", shirtInk).setAttribute("opacity", 0.65);
      line(body, "M-14 -94 Q-12 -82 -17 -71 M14 -94 Q12 -81 18 -67", shirtLight, 2.1);
      contour(body, `M-24 ${hem - 35} Q0 ${hem - 31} 25 ${hem - 35} Q25 ${hem - 24} 35 ${hem - 18} L35 ${hem - 6} Q0 ${hem} -35 ${hem - 6} L-35 ${hem - 18} Q-25 ${hem - 23} -24 ${hem - 35} Z`, wash(shade(shirt, 0.09)), shirtInk, 1.7);
    } else if (S.top !== "coat" && S.top !== "pajamas" && S.top !== "costume") {
      contour(body, "M-29 -110 Q0 -92 29 -110 L32 -104 Q0 -83 -32 -104 Z", wash(shirtLight), shirtInk, 1.6);
      line(body, `M${swim ? -49 : -56} ${hem - 3} Q-18 ${hem + 11} ${swim ? 49 : 54} ${hem - 2}`, shirtLight, 1.5).setAttribute("opacity", 0.84);
      if (!topPrint && !rig.decorateBody && !swim) {
        const pocket = "M19 -75 Q29 -78 42 -74 L41 -56 Q31 -47 20 -56 Z";
        contour(body, pocket, wash(shade(shirt, 0.14)), shirtInk, 1.5);
        line(body, "M22 -70 Q30 -72 39 -69", shirtLight, 1.25);
      }
    }
    if (S.bib) {
      contour(body, "M-30 -111 Q-23 -115 -17 -110 Q1 -98 18 -112 Q27 -115 33 -108 Q31 -80 6 -64 Q0 -60 -6 -64 Q-25 -76 -30 -111 Z",
        wash("#ffecd1"), "#ad775e", 1.85);
      line(body, "M-24 -103 Q-20 -82 0 -69 Q19 -80 26 -103", "#d4a285", 1.3).setAttribute("stroke-dasharray", "2 3");
      patch(body, "M-8 -86 Q-12 -94 -5 -94 Q0 -95 2 -90 Q7 -96 12 -92 Q17 -88 10 -82 L2 -76 Z", "#d58a77");
    }
    kidOutfitBody(body, S, shirt, hem);
    rig.decorateBody?.(body, S);
    if (backpack) kidBackpack(backpack, body, S.backpackColor);

    function makeArm(side) {
      const g = el("g", {}, torso);
      const upper = el("g", {}, g);
      const armFill = longSleeves ? shirtFill : skinFill, armInk = longSleeves ? shirtInk : skinInk;
      const upperSeam = "M-18 48 Q-22 27 -19 5 Q-22 -16 -4 -20 Q18 -22 21 -5 C23 13 18 32 16 49";
      patch(upper, upperSeam + " Q1 55 -18 48 Z", armFill);
      if (longSleeves && topPrint) patch(upper, upperSeam + " Q1 55 -18 48 Z", topPrint);
      line(upper, upperSeam, armInk, 2.2);
      if (!longSleeves && !swim) {
        const cap = armY === 1 ? g : upper;
        if (rig.decorateCap) rig.decorateCap(cap, S);
        else {
          paintFabric(cap, "M-25 4 Q-25 -17 -5 -20 Q19 -22 24 -4 Q27 9 22 24 Q1 34 -23 25 Z", shirtFill, shirtInk, topPrint);
          line(cap, "M-20 22 Q-1 29 19 22", shirtLight, 1.55);
        }
      }
      const fore = el("g", {}, g);
      const lower = el("g", {}, fore);
      const foreSeam = "M16 -1 C20 10 16 35 13 44 Q8 51 -5 49 Q-15 48 -17 41 Q-21 21 -16 0";
      patch(lower, foreSeam + " Q-10 -10 1 -10 Q13 -11 16 -1 Z", armFill);
      if (longSleeves && topPrint) patch(lower, foreSeam + " Q-10 -10 1 -10 Q13 -11 16 -1 Z", topPrint);
      line(lower, foreSeam, armInk, 2.05);
      if (longSleeves) {
        patch(lower, "M-17 8 Q-11 16 5 17 Q-9 20 -18 15 Z M-17 22 Q-6 28 4 26 Q-2 31 -17 29 Z", shirtInk).setAttribute("opacity", 0.24);
        line(lower, "M-15 18 Q-10 21 -4 21 M-12 31 Q-6 33 4 30", shirtLight, 1.2).setAttribute("opacity", 0.72);
        contour(lower, "M-17 37 Q-3 41 15 38 L13 47 Q8 51 -6 50 Q-14 50 -17 46 Z", wash(shade(shirt, 0.18)), shirtInk, 1.55);
      }
      if (S.outfit === "winter") {
        line(upper, "M-19 7 Q2 14 20 7 M-19 27 Q1 34 18 27", shirtInk, 1.45).setAttribute("opacity", 0.57);
        line(lower, "M-17 11 Q-2 17 17 11 M-17 27 Q-4 33 15 27", shirtInk, 1.45).setAttribute("opacity", 0.57);
      }
      rig.decorateSleeve?.(upper, lower, side, S);
      const wrist = el("g", {}, fore);
      const palm = el("g", { transform: `scale(${side} 1)` }, wrist);
      const fingers = contour(palm, kidHands.mitten, skinFill, skinInk, 1.9);
      const crease = line(palm, handCreases.mitten, skinCrease, 1.45);
      const prop = el("g", {}, wrist);
      const grip = el("g", { transform: `scale(${side} 1)`, display: "none" }, wrist);
      contour(grip, "M-15 -4 Q-9 -12 1 -8 Q10 -12 16 -7 Q21 -3 17 4 Q22 10 16 13 Q17 20 9 21 Q6 25 -1 22 Q-13 22 -16 14 Q-23 8 -15 -4 Z", skinFill, skinInk, 2);
      line(grip, "M-11 0 Q-4 -5 2 -2 M0 5 Q8 2 15 5 M0 11 Q8 9 15 11 M0 17 Q7 15 11 17", skinCrease, 1.4);
      return { g, upper, fore, lower, wrist, palm, fingers, crease, grip, prop, hand: "mitten" };
    }
    const armL = makeArm(-1), armR = makeArm(1);
    if (baby) torso.insertBefore(armL.g, headNode);
    kidHair(head, S.hair, hair, shirtLight, true);
    const earFill = radial([[0, mix(skin, "#d27d69", 0.44)], [0.68, skin], [1, mix(skin, "#ae6553", 0.4)]]);
    for (const side of [-1, 1]) {
      const ear = el("g", { transform: `scale(${side} 1)` }, head);
      contour(ear, "M92 -210 C106 -226 121 -213 121 -198 C122 -182 106 -168 96 -170 Q88 -180 92 -210 Z", earFill, skinInk, 2);
      line(ear, "M101 -200 C111 -207 115 -202 112 -193 Q110 -187 105 -186", skinCrease, 2);
      line(ear, "M108 -214 Q115 -211 116 -207", shade(skin, 0.44), 1.5);
    }
    const faceProfile = mature
      ? `M-103 -220 C-105 -280 -70 -315 -11 -317 C54 -320 103 -283 104 -222
        C105 -192 98 -167 86 -147 C65 -120 43 -108 10 -104 C-22 -103 -51 -115 -74 -137 C-93 -155 -104 -187 -103 -220 Z`
      : `M-105 -218 C-106 -279 -70 -315 -11 -317 C54 -320 104 -283 106 -222
      C108 -200 103 -174 93 -157 C74 -124 45 -109 9 -106 C-30 -105 -70 -119 -88 -145
      C-101 -163 -108 -185 -105 -218 Z`;
    contour(head, faceProfile, faceFill, skinInk, 2.35);
    const cheeks = el("g", {}, head);
    if (S.cheeks) {
      const blush = radial([[0, "#e5787c", 0.73], [0.38, "#ec8d89", 0.55], [0.77, "#ef938e", 0.20], [1, "#ef938e", 0]], {
        cx: 0.5, cy: 0.5, fx: 0.48, fy: 0.48, r: 0.5,
      });
      for (const side of [-1, 1]) {
        const cheek = el("g", { transform: `translate(${side * 68} -153) rotate(${side * -15})` }, cheeks);
        oval(cheek, 0, 0, 31, 24, blush);
        line(cheek, "M-11 4 l3 -5 m2 6 l3 -6 m2 6 l3 -6 m2 6 l3 -6 m2 5 l2 -4", "#bf695f", 1).setAttribute("opacity", 0.28);
      }
    }
    const eyes = kidEyes(head, hair, mature);
    line(head, "M-4 -152 Q0 -148 5 -152", skinCrease, 1.65);
    oval(head, -1, -157, 3.6, 2, shade(skin, 0.59));
    const smile = line(el("g", { transform: "translate(0 -135)" }, head), kidFaces.happy.smile, "#884b42", 2.6);
    const mouth = el("g", {}, head);
    const clipId = `kk-kid-mouth-${++gradN}`;
    const mouthClip = el("path", {}, el("clipPath", { id: clipId }, defs));
    const mouthShape = contour(mouth, kidFaces.happy.open, wash("#682e36", 0.11, 0.18), "#753b36", 2.15);
    const inside = el("g", { "clip-path": `url(#${clipId})` }, mouth);
    oval(inside, 1, 13, 13, 8, wash("#e9868b", 0.39, 0.2));
    line(inside, "M-4 11 Q-1 9 2 10", "#ffd1bf", 1.35);
    const teeth = patch(inside, "M-21 -14 Q0 -8 22 -14 L22 -6 Q2 2 -20 -6 Z", "#fff2dd");
    kidHair(head, S.hair, hair, shirtLight, false);
    kidOutfitHead(head, S, shirt, hat);
    if (!["raincoat", "winter", "costume_bunny"].includes(S.outfit)) kidHat(head, S.hat, hat);
    if (S.hairclip) {
      const color = S.hairclipColor, clip = el("g", { transform: "translate(-74 -259) rotate(-27)" }, head);
      contour(clip, "M-17 0 Q-18 -6 -10 -7 L15 -7 Q22 -7 21 0 Q21 6 14 7 L-12 7 Q-18 5 -17 0 Z", wash(color), ink(color), 1.7);
      line(clip, "M-11 -3 L14 -3", shade(color, 0.51), 1.7);
      for (let a = 0; a < 360; a += 72) {
        el("ellipse", { cx: 13, cy: -6, rx: 3.3, ry: 5.4, fill: "#fff0d9", transform: `rotate(${a} 13 0)` }, clip);
      }
      dot(clip, 13, 0, 2.9, shade(color, 0.13));
    }
    if (S.glasses) kidGlasses(head, S.glassesColor, mature);
    rig.decorateHead?.(head, S);

    const restPose = { armL: 10, armR: -10, legL: 0, legR: 0, head: 0, lean: 0, hop: 0, wristL: 0, wristR: 0, kneeL: 0, kneeR: 0 };
    const st = { ...restPose, x: 0, y: 0, s: 1, rot: 0, flip: false,
      mouth: 0, blink: 0, opacity: 1, sit: baby && S.posture !== "crawl", expr: S.expr, elbowL: null, elbowR: null };
    const kind = rig.kind || "kid";
    const poseKeys = Object.keys(restPose);
    const blinkOffset = [...String(S.name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) / 997 * 3.4;
    const num = (value, fallback) => Number.isFinite(value) ? value : fallback;
    let poseExpr, poseSit, handL, handR, poseAmount, breath = 0, bendL, bendR;
    let prevFace, prevBlink, prevMouth, prevSeated;
    function drawArm(arm, side, angle, elbow, wrist, automatic, hand = "mitten", crawl = 0) {
      // 挥手时上臂保持抬高，让前臂绕肘摆动。
      const reach = hand === "wave" && -side * angle > 110 ? clamp(poseAmount ?? 0)
        : ease.inOut(clamp((-side * angle - 111) / 40)) * (1 - clamp((Math.abs(elbow) - 24) / 65));
      const extension = rig.reach ?? 1;
      const upper = (48 + 31 * reach * extension) * armY, lower = (48 + 36 * reach * extension) * armY;
      const bend = automatic && hand !== "wave" ? lerp(elbow, -10, reach) : elbow;
      const far = crawl && side < 0;
      const x = side * (55 + 8 * reach) * bodyX + (far ? 60 : 0);
      const y = (-95 - 13 * reach) * bodyY + (far ? 15 : 0);
      arm.g.setAttribute("transform", `translate(${x} ${y}) rotate(${angle - crawl})`);
      arm.upper.setAttribute("transform", `scale(${armX} ${upper / 48})`);
      arm.fore.setAttribute("transform", `translate(0 ${upper}) rotate(${side * bend})`);
      arm.lower.setAttribute("transform", `scale(${armX} ${lower / 48})`);
      arm.wrist.setAttribute("transform", armX === 1 ? `translate(0 ${lower}) rotate(${wrist})`
        : `translate(0 ${lower}) rotate(${wrist}) scale(${armX})`);
      if (hand !== arm.hand) {
        arm.fingers.setAttribute("d", kidHands[hand]);
        arm.crease.setAttribute("d", handCreases[hand]);
        arm.hand = hand;
      }
    }
    function drawLeg(leg, side, angle, knee, seated) {
      const thigh = seated ? -side * (baby ? 79 : 32) + angle * 0.25 : baby ? angle - 40 : angle;
      const bend = seated ? -thigh + knee * 0.3 + (baby ? -side * 45 : 0) : baby ? knee + 109 : knee;
      leg.upper.setAttribute("transform", `translate(${side * 27 * legX} 4) rotate(${thigh + side * 2})`);
      leg.thigh.setAttribute("transform", `scale(${legX} ${thighY * (seated ? 0.73 : 1)})`);
      leg.shin.setAttribute("transform", `translate(0 ${(seated ? 44 : 60) * thighY}) rotate(${bend}) scale(${legX} 1)`);
    }
    const a = {
      kind, name: S.name, root, headNode, bodyNode: body, spec: S,
      set(p = {}) {
        for (const k of Object.keys(p)) {
          if (!Object.hasOwn(st, k)) continue;
          if (k === "sit") { st.sit = p.sit; poseSit = undefined; }
          else if (k === "expr" || k === "flip") st[k] = p[k];
          else if (p[k] === null && (k === "elbowL" || k === "elbowR")) st[k] = null;
          else st[k] = num(p[k], st[k]);
        }
        return a.draw();
      },
      pose(name, ph = 0, amt = 1, mirror = false) {
        const extraPose = baby && (name === "sit" || name === "crawl");
        if (!extraPose && !Object.hasOwn(kidPoses, name)) {
          throw new Error(`${kind}.pose 没有动作「${name}」（可用 ${Object.keys(kidPoses).join(" ")}${baby ? " sit crawl" : ""}）`);
        }
        ph = num(ph, 0); amt = num(amt, 1);
        poseSit = baby && (name === "sit" || name === "sleep") ? true
          : baby && (name === "crawl" || name === "walk") ? false : undefined;
        const crawling = baby && !(poseSit ?? st.sit);
        const pose = crawling ? babyCrawlPose : extraPose ? kidPoses.idle : kidPoses[name];
        const angle = ph * Math.PI * 2, w = Math.sin(angle), c = Math.cos(angle);
        const { elbowL, elbowR, handL: left, handR: right, ...action } = pose(w, c, ph);
        const q = { ...restPose, ...action };
        if (mirror) Object.assign(q, { armL: -q.armR, armR: -q.armL, legL: -q.legR, legR: -q.legL,
          wristL: -q.wristR, wristR: -q.wristL, kneeL: -q.kneeR, kneeR: -q.kneeL, lean: -q.lean, head: -q.head });
        const naturalBend = 19 + 4 * w;
        bendL = lerp(19, (mirror ? elbowR : elbowL) ?? naturalBend, amt);
        bendR = lerp(19, (mirror ? elbowL : elbowR) ?? naturalBend, amt);
        for (const k of poseKeys) q[k] = lerp(restPose[k], q[k], amt);
        breath = (name === "sleep" ? 4 : 2.6) * c * amt;
        poseExpr = name === "sleep" ? "sleepy" : undefined;
        handL = amt > 0 ? (mirror ? right : left) : undefined;
        handR = amt > 0 ? (mirror ? left : right) : undefined;
        poseAmount = amt;
        return a.set(q);
      },
      sing(t, gain = 1) { return a.set({ mouth: clamp(envAt(num(t, 0)) * 1.3 * num(gain, 1)) }); },
      hold(item, side = "R", p = {}) {
        const arm = side === "L" ? armL : armR;
        const g = el("g", { transform: tf(num(p.x, 0), num(p.y, 0), num(p.s, 1), num(p.rot, 0)) }, arm.prop);
        g.appendChild(item.g || item.root || item);
        arm.palm.setAttribute("display", "none");
        arm.grip.removeAttribute("display");
        return a;
      },
      autoBlink(t) {
        const ph = ((num(t, 0) + blinkOffset) % 3.4 + 3.4) % 3.4;
        return a.set({ blink: ph < 0.18 ? Math.sin(Math.PI * ph / 0.18) ** 0.75 : 0 });
      },
      draw() {
        const seated = poseSit ?? st.sit, crawl = baby && !seated ? 62 : 0;
        root.setAttribute("transform", tf(st.x, st.y - st.hop * st.s, st.s, st.rot + st.lean * 0.3, st.flip));
        root.setAttribute("opacity", st.opacity);
        torso.setAttribute("transform", `translate(0 ${breath}) rotate(${st.lean + crawl})`);
        const key = st.expr ?? poseExpr ?? "happy";
        const restingHand = key === "surprised" ? "wave" : "mitten";
        drawArm(armL, -1, st.armL, st.elbowL ?? bendL ?? 19, st.wristL, st.elbowL == null, handL ?? restingHand, crawl);
        drawArm(armR, 1, st.armR, st.elbowR ?? bendR ?? 19, st.wristR, st.elbowR == null, handR ?? restingHand, crawl);
        const seatedInBoat = seated && boatInteriors.has(root.parentNode);
        if (seatedInBoat !== prevSeated) legs.setAttribute("opacity", seatedInBoat ? 0 : 1);
        prevSeated = seatedInBoat;
        drawLeg(legL, -1, st.legL, st.kneeL, seated);
        drawLeg(legR, 1, st.legR, st.kneeR, seated);
        headNode.setAttribute("transform", `rotate(${st.head - st.lean * 0.25 - crawl * 0.90} 0 ${headPivot})`);
        const face = Object.hasOwn(kidFaces, key) ? kidFaces[key] : kidFaces.happy;
        const b = Math.max(clamp(st.blink), !st.expr && poseExpr ? 1 : 0, face.lid);
        if (face !== prevFace) {
          for (const eye of eyes) eye.brow.setAttribute("d", face.brow);
          smile.setAttribute("d", face.smile);
          mouthShape.setAttribute("d", face.open);
          mouthClip.setAttribute("d", face.open);
          cheeks.setAttribute("opacity", face.cheeks);
        }
        if (b !== prevBlink || face !== prevFace) {
          const open = b < 0.84, sleepy = face === kidFaces.sleepy;
          for (const eye of eyes) {
            eye.open.setAttribute("transform", `scale(${face.eye[0]} ${face.eye[1] * (1 - b * 0.7)})`);
            eye.open.setAttribute("opacity", open && !sleepy ? 1 : 0);
            eye.droop.setAttribute("transform", `scale(1 ${1.33 - b * 0.6})`);
            eye.droop.setAttribute("opacity", open && sleepy ? 1 : 0);
            eye.shut.setAttribute("opacity", open ? 0 : 1);
          }
        }
        const m = Math.max(face.rest, clamp(st.mouth));
        if (m !== prevMouth || face !== prevFace) {
          mouth.setAttribute("transform", `translate(0 -135) scale(${0.76 + 0.24 * m} ${0.26 + 0.74 * m})`);
          mouth.setAttribute("opacity", m > 0.06 ? 1 : 0);
          smile.setAttribute("opacity", m > 0.06 ? 0 : 1);
          teeth.setAttribute("opacity", m >= (face === kidFaces.excited ? 0.62 : 0.81) ? 1 : 0);
        }
        prevFace = face; prevBlink = b; prevMouth = m;
        return a;
      },
      box() { return root.getBBox ? bboxOf(root) : null; },
    };
    a.draw();
    actors.push(a);
    return a;
  }

  // ---------------- 动物 ----------------
  // 坐标围绕躯干中心，侧身动物朝左。图形只在建角时创建。
  const animalColors = {
    duck: ["#ffd667", "#ff9b48"], fish: ["#fa777f", "#ffc461"], frog: ["#78cb65", "#d5ef91"],
    bird: ["#67baf0", "#fff2cd"], butterfly: ["#cf86ee", "#ffa992"], bunny: ["#eee6fa", "#ffc1d3"],
    cat: ["#f8ab5b", "#fff0d2"], dog: ["#cb956b", "#fff0da"], bear: ["#ad7b58", "#efc697"],
    sheep: ["#fff5e1", "#625268"], pig: ["#ffadbf", "#f57c9d"], cow: ["#fff2de", "#6a5351"],
    horse: ["#bd794d", "#664137"], chick: ["#ffe076", "#f6a14b"], owl: ["#ad7dcc", "#f8dcd2"],
    monkey: ["#b67b54", "#f7c49c"], elephant: ["#9daee0", "#f7aec9"], lion: ["#f6bc66", "#c56c48"],
    spider: ["#8273be", "#dba2e1"], whale: ["#70bfe5", "#d6f3fc"],
  };

  function fourLegged(kind, r) {
    const { root, c, accent, dark, light, part, turn, cheek, smile, shape, patch, oval, line } = r;
    const profiles = {
      bunny: "M-67 7 Q-65 -40 -16 -45 C42 -58 84 -33 85 12 Q86 45 42 51 Q-14 51 -51 39 Z",
      cat: "M-75 4 C-65 -36 -14 -34 27 -33 Q65 -41 81 -18 Q103 14 73 38 Q27 56 -30 39 Q-65 37 -75 4 Z",
      dog: "M-66 -21 Q-43 -42 3 -31 Q32 -25 55 -34 Q82 -38 88 -9 Q94 24 64 38 Q19 56 -44 37 Q-66 24 -66 -21 Z",
      bear: "M-77 -11 C-71 -48 -26 -54 10 -40 C49 -52 86 -32 89 5 Q100 42 57 51 Q9 62 -40 47 Q-72 43 -77 -11 Z",
      sheep: "M-79 7 C-91 -8 -81 -26 -66 -29 C-71 -48 -51 -62 -31 -56 C-20 -73 9 -74 22 -59 C42 -69 66 -60 69 -43 C92 -47 108 -27 101 -11 C118 0 103 22 94 25 Q102 46 77 52 Q61 61 45 51 Q31 68 12 55 Q-4 66 -23 54 C-48 65 -59 49 -61 43 Q-93 39 -79 7 Z",
      pig: "M-75 -9 C-65 -47 -5 -51 41 -42 C77 -36 91 -11 87 18 C83 55 33 58 -16 49 Q-69 47 -75 -9 Z",
      cow: "M-75 -37 Q-61 -49 -41 -38 Q5 -42 34 -44 C74 -47 86 -23 83 7 Q83 45 55 49 L-24 49 Q-63 44 -74 16 Z",
      horse: "M-71 -36 C-55 -45 -33 -23 6 -31 Q46 -47 70 -31 Q96 -18 87 15 Q84 38 58 37 Q35 40 9 29 Q-24 40 -54 31 Q-71 24 -71 -36 Z",
      elephant: "M-83 -22 C-70 -62 -13 -63 38 -49 C78 -42 95 -16 86 24 Q82 53 43 54 L-21 51 Q-76 47 -83 -22 Z",
      lion: "M-71 -18 Q-59 -45 -28 -36 Q8 -27 32 -39 C64 -50 89 -24 86 6 Q90 41 58 44 Q20 55 -13 37 Q-58 51 -71 -18 Z",
    };
    const tail = part("tail");
    const tailAnchor = kind === "horse" ? [70, -26] : [75, -10];
    if (kind === "bunny") {
      shape(tail, "M69 0 C69 -13 79 -15 85 -13 C90 -27 110 -22 112 -10 C126 -9 127 11 113 14 Q112 27 97 25 Q76 27 69 0 Z", shade(c, 0.34));
    } else if (kind === "cat") {
      shape(tail, "M69 -1 Q96 2 96 -21 C95 -43 110 -57 122 -50 Q128 -44 119 -35 Q112 -31 115 -16 Q115 16 77 18 Z", c);
      patch(tail, "M100 -39 Q108 -54 121 -49 Q126 -45 118 -36 Q115 -34 113 -30 Z", dark);
      line(tail, "M99 -13 L113 -10 M91 2 L103 6", dark, 5);
    } else if (kind === "pig") {
      line(tail, "M76 -13 C94 -5 101 -35 115 -33 C133 -30 116 -12 109 -20 Q104 -29 121 -37", OUT, 10);
      line(tail, "M76 -13 C94 -5 101 -35 115 -33 C133 -30 116 -12 109 -20 Q104 -29 121 -37", accent, 5);
    } else if (kind === "horse") {
      shape(tail, "M65 -29 C110 -51 107 -1 119 10 Q124 18 134 19 Q124 39 102 35 Q86 32 82 8 Q80 -11 68 -9 Z", accent);
      line(tail, "M86 -27 Q99 -28 102 -4 Q106 21 119 25", shade(accent, 0.25), 4);
    } else if (kind === "cow" || kind === "lion" || kind === "elephant") {
      const d = kind === "lion" ? "M74 -11 Q104 3 113 -11 Q120 -20 113 -29" : "M74 -15 Q103 -5 100 14 L99 25";
      line(tail, d, OUT, 11);
      line(tail, d, c, 6);
      if (kind === "lion") shape(tail, "M108 -25 Q96 -37 112 -46 Q128 -45 127 -30 Q125 -18 114 -20 Z", accent);
      else shape(tail, "M99 19 Q114 27 102 40 Q94 45 91 35 Q89 27 99 19 Z", kind === "cow" ? accent : dark);
    } else {
      shape(tail, "M68 -10 Q94 -12 105 -30 Q115 -39 119 -27 Q121 -8 105 6 Q90 20 72 12 Z", kind === "bear" ? dark : c);
      patch(tail, "M98 -22 Q108 -36 116 -30 Q121 -22 111 -13 Z", kind === "dog" ? accent : light);
      if (kind === "bear") tail.setAttribute("transform", "scale(0.87 0.75)");
    }
    if (kind !== "bear") turn(tail, ...tailAnchor, 18, 8);

    const hoofed = ["sheep", "pig", "cow", "horse"].includes(kind);
    const long = kind === "horse" || kind === "cow";
    const legColor = kind === "sheep" ? accent : c;
    function limb(x, y, near, hind) {
      const leg = el("g", { transform: `translate(${x} ${y})` }, root);
      const joint = el("g", {}, leg);
      const fill = near ? legColor : shade(legColor, -0.23);
      if (hoofed) {
        const h = long ? 58 : 39;
        shape(joint, `M-15 -7 Q0 -13 14 -4 Q12 14 13 ${h - 15} Q18 ${h - 4} 9 ${h} L-14 ${h} Q-22 ${h - 2} -19 ${h - 12} Q-14 ${h - 22} -15 -7 Z`, fill);
        patch(joint, `M-17 ${h - 13} Q0 ${h - 10} 13 ${h - 15} Q17 ${h - 4} 8 ${h - 2} L-14 ${h - 2} Q-20 ${h - 3} -17 ${h - 13} Z`, kind === "pig" ? shade(accent, -0.18) : shade(accent, -0.23));
        if (kind !== "horse") line(joint, `M-5 ${h - 8} L-6 ${h - 2}`, OUT, 3);
      } else if (kind === "elephant") {
        shape(joint, "M-19 -7 Q0 -13 18 -5 L18 40 Q20 50 7 52 L-14 52 Q-24 50 -23 42 Z", fill);
        patch(joint, "M6 -5 L16 -3 L16 41 Q19 48 8 50 L1 50 Z", shade(fill, -0.15));
        oval(joint, -13, 45, 5, 5, light); oval(joint, -2, 46, 4, 4, light);
      } else {
        shape(joint, hind
          ? "M-19 -9 C6 -27 26 -2 19 19 Q12 30 13 38 Q9 49 -18 47 Q-32 46 -26 36 Q-23 31 -9 29 Q-18 18 -19 -9 Z"
          : "M-15 -7 Q0 -15 15 -4 Q15 16 10 31 Q23 48 4 49 L-16 49 Q-29 47 -25 38 Q-23 30 -15 29 Z", fill);
        patch(joint, "M-23 41 Q-11 45 10 41 Q10 47 3 47 L-16 47 Q-22 46 -23 41 Z", shade(fill, -0.18));
        line(joint, "M-15 39 Q-18 43 -16 46 M-7 40 Q-9 43 -8 46", shade(fill, -0.43), 3);
      }
      turn(joint, 0, 0, (near === hind ? 1 : -1) * 8, (hind ? 1 : -1) * 20);
    }
    limb(-29, 19, false, false);
    limb(66, 18, false, true);
    shape(root, profiles[kind], c);
    if (kind === "sheep") {
      patch(root, "M-57 35 Q-38 45 -22 36 Q-4 51 19 39 Q37 49 58 36 Q75 48 94 31 Q89 55 72 52 Q56 59 44 49 Q28 63 12 52 Q-6 64 -24 51 Q-48 61 -57 35 Z", dark);
      line(root, "M-39 -34 Q-26 -43 -19 -33 Q-15 -25 -24 -21 M9 -40 Q25 -51 32 -39 M38 7 Q51 -3 60 8 M-9 13 Q5 2 16 14", shade(c, -0.18), 4);
    } else {
      patch(root, "M-62 7 Q-8 38 48 20 Q70 14 82 -3 Q92 15 75 32 Q54 56 1 44 Q-34 53 -61 31 Z", dark);
      line(root, "M-6 -26 Q23 -34 44 -28", light, 5);
    }
    if (kind === "cow") {
      patch(root, "M-25 -38 C-6 -44 24 -39 32 -43 Q49 -36 32 -20 Q29 -3 12 0 C-5 -6 -38 0 -36 -18 Z M44 3 Q53 -8 69 -7 Q83 -8 81 12 Q81 31 60 36 Q39 27 44 3 Z", accent);
      oval(root, 19, 46, 21, 10, "#eca7a9", true);
      line(root, "M11 49 v9 M26 49 v8", "#bf737b", 5);
    }
    if (kind === "cat") line(root, "M26 -30 Q24 -18 15 -13 M47 -31 Q53 -20 40 -10 M66 -25 Q70 -14 60 -8", dark, 6);
    if (kind === "dog") patch(root, "M10 -28 Q42 -37 58 -27 Q67 -21 57 -11 Q49 -2 29 -4 Q10 -5 10 -28 Z", accent);
    if (kind === "pig") line(root, "M21 -28 Q42 -29 53 -21", light, 5);
    limb(49, 27, true, true);
    limb(-48, 26, true, false);

    const head = el("g", { transform: `translate(${kind === "horse" ? -53 : -57} ${kind === "horse" ? -46 : -35})` }, root);
    const ears = part("wing", head);
    if (kind === "bunny") {
      shape(ears, "M-39 -30 C-66 -56 -68 -106 -50 -111 Q-29 -120 -16 -37 Z M-4 -33 C-16 -63 -3 -117 16 -118 C38 -122 42 -91 18 -35 Z", c);
      patch(ears, "M-40 -46 Q-61 -86 -49 -100 Q-38 -105 -27 -42 Z M4 -40 Q-1 -83 16 -105 Q29 -107 19 -76 L11 -43 Z", accent);
    } else if (kind === "cat") {
      shape(ears, "M-47 -18 Q-63 -65 -51 -74 Q-42 -80 -15 -50 Q9 -53 12 -51 Q34 -74 48 -68 Q57 -60 44 -15 Z", c);
      patch(ears, "M-45 -38 Q-49 -54 -48 -62 L-30 -45 Z M18 -43 L43 -58 L37 -31 Z", "#f78592");
    } else if (kind === "bear") {
      oval(ears, -43, -40, 21, 21, c, true); oval(ears, 29, -46, 22, 22, c, true);
      oval(ears, -45, -42, 11, 12, accent); oval(ears, 31, -47, 12, 12, accent);
    } else if (kind === "pig") {
      shape(ears, "M-41 -22 Q-68 -57 -49 -64 Q-29 -67 -13 -42 M10 -41 Q37 -75 59 -64 Q60 -54 42 -18 Z", c);
      patch(ears, "M21 -43 Q43 -62 52 -60 Q51 -53 40 -34 Z M-51 -54 Q-33 -55 -25 -39 L-39 -31 Z", accent);
    } else if (kind === "sheep" || kind === "cow") {
      const ear = kind === "sheep" ? accent : c;
      shape(ears, "M-28 -35 Q-64 -60 -74 -40 Q-79 -23 -52 -18 L-26 -22 Z M23 -39 Q62 -63 70 -44 Q75 -22 43 -17 L23 -23 Z", ear);
      patch(ears, "M-68 -39 Q-60 -44 -42 -32 Q-48 -23 -63 -31 Z M39 -38 Q60 -52 65 -43 Q68 -34 45 -29 Z", kind === "sheep" ? shade(accent, 0.3) : "#e8a4a6");
      if (kind === "cow") shape(ears, "M-40 -40 Q-59 -60 -47 -78 Q-40 -65 -26 -59 L-20 -43 Z M20 -45 L27 -60 Q39 -64 44 -79 Q56 -64 40 -42 Z", "#f5d097");
    } else if (kind === "horse") {
      shape(ears, "M-22 -37 Q-42 -74 -26 -77 Q-11 -74 -4 -45 M5 -39 Q10 -73 27 -77 Q39 -66 24 -37 Z", c);
      line(ears, "M-23 -66 L-13 -49 M23 -64 L15 -47", "#e8ac8a", 5);
    } else if (kind === "lion") {
      oval(ears, -46, -43, 19, 19, c, true); oval(ears, 37, -48, 19, 19, c, true);
      oval(ears, -46, -43, 10, 10, "#e48e73"); oval(ears, 39, -47, 10, 10, "#e48e73");
    }
    if (kind !== "dog" && kind !== "elephant") turn(ears, 0, -36, 10, 6);
    const faces = {
      bunny: "M-55 -4 Q-58 -49 -15 -53 C24 -63 52 -41 51 -10 Q56 26 26 39 C-12 52 -62 30 -55 -4 Z",
      cat: "M-62 -4 Q-62 -42 -22 -50 Q18 -59 44 -38 Q55 -26 55 -4 L64 7 Q54 13 59 20 Q43 25 39 34 C17 48 -43 37 -59 22 Q-65 13 -62 -4 Z",
      dog: "M-53 -4 Q-55 -43 -22 -51 C19 -64 53 -46 54 -11 Q59 22 31 35 C-3 50 -52 28 -53 -4 Z",
      bear: "M-61 -5 C-67 -40 -33 -57 2 -55 C33 -55 54 -37 54 -10 Q62 17 38 35 Q-5 55 -45 36 Q-69 25 -61 -5 Z",
      sheep: "M-53 -19 C-48 -48 -4 -56 27 -38 Q55 -20 43 11 Q41 31 23 42 C-5 55 -54 39 -57 14 Z",
      pig: "M-62 -7 Q-57 -43 -26 -49 C14 -59 51 -39 51 -6 C61 29 24 46 -5 45 Q-49 43 -62 16 Z",
      cow: "M-55 -16 Q-50 -47 -14 -53 C26 -61 54 -42 47 -4 Q50 31 22 42 Q-6 52 -42 27 Q-59 17 -55 -16 Z",
      horse: "M-58 25 Q-58 7 -40 -1 Q-27 -13 -30 -33 Q-27 -53 4 -57 C44 -61 55 -25 42 6 C31 36 1 41 -23 49 Q-53 52 -58 25 Z",
      elephant: "M-72 -10 Q-70 -52 -25 -55 C16 -63 47 -34 48 2 Q49 43 12 53 Q-25 63 -45 34 Q-73 26 -72 -10 Z",
      lion: "M-58 -8 Q-59 -41 -26 -51 Q9 -62 38 -44 Q58 -31 54 -4 Q62 30 25 43 C-8 53 -56 34 -58 -8 Z",
    };
    if (kind === "horse") {
      shape(head, "M-5 -50 C12 -72 40 -59 49 -43 Q64 -35 62 -17 Q76 -7 66 11 Q73 24 61 37 Q43 27 43 12 Q31 8 38 -7 Q22 -16 25 -31 Q11 -27 -5 -50 Z", accent);
    }
    if (kind === "lion") {
      shape(head, "M-63 -26 Q-70 -44 -52 -51 Q-43 -74 -18 -66 Q0 -78 18 -66 Q39 -73 50 -53 Q70 -55 71 -34 Q86 -20 76 -3 Q89 17 72 26 Q76 44 56 49 Q53 67 33 62 Q20 77 1 65 Q-20 73 -30 56 Q-54 57 -57 38 Q-77 33 -70 13 Q-83 -8 -63 -26 Z", accent);
      line(head, "M-49 -43 Q-46 -52 -34 -55 M51 -37 Q61 -31 61 -23 M62 21 Q58 33 50 35 M14 59 Q23 62 33 55", shade(accent, 0.29), 5);
    }
    const face = kind === "sheep" ? accent : c, faceDark = shade(face, -0.17);
    shape(head, faces[kind], face);
    if (kind === "elephant") {
      shape(ears, "M-5 -29 Q22 -63 60 -46 Q91 -25 69 11 Q51 48 16 36 Q-3 33 -5 12 Z", c);
      patch(ears, "M9 -23 Q39 -50 59 -37 Q78 -24 61 4 Q43 33 19 28 Q8 24 9 -23 Z", accent);
      line(ears, "M20 -20 Q41 -36 53 -29", shade(accent, 0.35), 5);
      head.appendChild(ears);
      turn(ears, 3, 0, 12, 8);
    } else if (kind === "dog") {
      shape(ears, "M18 -40 C41 -61 61 -42 62 -23 Q63 -4 74 12 Q77 28 64 35 Q41 47 29 22 Q17 0 18 -40 Z", dark);
      patch(ears, "M31 -41 Q51 -48 55 -27 Q53 -10 63 11 Q69 22 60 28 Q50 34 43 24 Q47 14 42 1 Z", shade(c, 0.06));
      head.appendChild(ears);
      turn(ears, 28, -42, 13, 8);
    }
    if (kind === "sheep") {
      shape(head, "M-53 -26 Q-67 -42 -51 -52 Q-48 -66 -29 -62 Q-20 -75 0 -64 Q19 -71 29 -57 Q46 -59 48 -41 Q50 -28 35 -26 Q28 -12 9 -24 Q-4 -14 -16 -27 Q-32 -16 -40 -27 Z", c);
      line(head, "M-38 -48 Q-30 -57 -22 -49 M-3 -53 Q8 -57 14 -49", dark, 4);
    } else if (kind === "horse") {
      shape(head, "M-30 -47 Q-19 -67 5 -63 Q30 -63 36 -42 Q22 -47 16 -35 Q11 -25 -2 -24 Q2 -34 -1 -39 Q-11 -29 -27 -30 Z", accent);
      line(head, "M-18 -48 Q-8 -56 9 -54", shade(accent, 0.32), 4);
    } else if (kind === "cow") patch(head, "M-13 -48 Q19 -59 35 -38 Q27 -29 17 -31 Q6 -24 -11 -27 Q-26 -34 -13 -48 Z", accent);
    else if (kind === "cat") line(head, "M-18 -47 L-13 -35 M-6 -48 L-1 -36 M6 -47 L10 -38", dark, 5);

    const eyeY = kind === "horse" ? -13 : -11;
    const eye = kind === "horse" ? -6 : -23;
    glossEye(head, eye, eyeY, 0.77, "#70493e", -2);
    if (kind !== "elephant" && kind !== "dog" && kind !== "horse") {
      glossEye(head, 15, -15, 0.62, "#70493e", -2);
    }
    cheek(head, kind === "elephant" ? -4 : 4, 11, 11, 6);
    if (kind === "elephant") {
      const trunk = part("trunk", head);
      shape(trunk, "M-59 -5 Q-45 -8 -44 11 Q-46 33 -60 45 C-79 59 -107 45 -109 28 Q-111 18 -103 15 Q-94 12 -90 24 Q-82 35 -72 22 Q-63 9 -65 2 Z", c);
      patch(trunk, "M-46 5 Q-47 38 -66 46 Q-91 53 -105 31 Q-84 44 -72 32 Q-57 22 -57 6 Z", faceDark);
      oval(trunk, -101, 21, 5, 4, "#726699");
      line(trunk, "M-70 23 l8 5 M-76 31 l6 5", faceDark, 3);
      turn(trunk, -57, 1, -12, -10);
      smile(head, -30, 30, 0.7);
    } else if (kind === "pig" || kind === "cow" || kind === "horse") {
      const muzzle = kind === "cow" ? "#eda3ad" : kind === "horse" ? shade(c, 0.38) : accent;
      const mx = kind === "horse" ? -37 : -29, my = kind === "horse" ? 23 : 15;
      oval(head, mx, my, kind === "cow" ? 33 : 25, kind === "horse" ? 21 : 20, muzzle, true);
      oval(head, mx - 8, my - 3, 4, 6, shade(muzzle, -0.42));
      oval(head, mx + 8, my - 4, 4, 5, shade(muzzle, -0.42));
      smile(head, mx + 3, my + 12, 0.69);
    } else {
      const muzzle = kind === "sheep" ? shade(face, 0.23) : kind === "bunny" ? shade(c, 0.55) : accent;
      patch(head, "M-59 10 Q-51 -3 -36 4 Q-25 4 -19 12 Q-7 10 0 16 Q7 32 -16 37 Q-44 39 -59 20 Q-63 16 -59 10 Z", muzzle);
      smile(head, -33, 22, 0.85);
      patch(head, "M-53 6 Q-46 0 -37 5 Q-32 12 -43 17 Q-49 17 -53 6 Z", kind === "bunny" || kind === "cat" ? "#a85166" : OUT);
      dot(head, -46, 7, 2.5, "#fff4e8");
      if (kind === "cat") line(head, "M-53 16 l-16 -4 M-52 22 l-16 4 M-19 17 l16 -4 M-18 23 l15 4", shade(c, -0.54), 3);
      if (kind === "bunny") patch(head, "M-46 22 H-35 V29 Q-42 33 -46 28 Z", "#fffaf0");
      if (kind === "lion") {
        dot(head, -21, 17, 2.2, dark); dot(head, -16, 21, 2, dark); dot(head, -24, 23, 2, dark);
      }
    }
  }

  function feathered(kind, r) {
    const { root, c, accent, dark, light, part, turn, cheek, bill, shape, patch, oval, line } = r;
    const duck = kind === "duck", chick = kind === "chick";
    const beakColor = duck || chick ? accent : "#f7ad4e";
    for (const [x, y] of [[21, 42], [-16, 48]]) {
      const foot = el("g", { transform: `translate(${x} ${y})` }, root);
      const toes = el("g", {}, foot);
      shape(toes, duck
        ? "M-8 -5 L9 -5 L8 19 Q9 27 -2 27 Q-18 29 -24 24 Q-30 22 -26 16 L-16 12 L-21 7 L-8 7 Z"
        : "M-5 -3 L6 -3 L5 15 Q19 19 12 24 Q7 27 0 22 Q-8 30 -14 24 Q-17 22 -11 17 L-19 19 Q-24 13 -16 10 L-6 10 Z", beakColor);
      turn(toes, 0, 0, 8, x < 0 ? -27 : 24);
    }
    const tail = part("tail");
    shape(tail, duck
      ? "M48 -10 Q78 -15 96 -36 Q106 -39 105 -24 Q102 -11 94 -7 Q110 -10 106 0 Q94 24 58 22 Z"
      : "M49 -12 Q79 -16 99 -46 Q117 -53 109 -35 Q126 -37 119 -25 Q113 -13 98 -7 Q111 -8 108 2 Q86 24 54 19 Z", dark);
    turn(tail, 55, 1, 14, 9);
    if (duck) {
      shape(root, "M-85 -5 C-93 -24 -89 -55 -76 -71 C-58 -96 -19 -91 -9 -66 Q1 -50 -4 -31 Q47 -32 83 -12 Q105 3 84 27 C60 58 8 64 -42 44 Q-77 32 -85 -5 Z", c);
      patch(root, "M-82 -10 Q-42 33 15 37 Q63 38 88 13 Q83 46 34 52 Q-16 61 -56 33 Q-74 21 -82 -10 Z", dark);
      line(root, "M-75 -63 Q-64 -78 -48 -77", light, 5);
    } else if (chick) {
      shape(root, "M-85 0 C-92 -31 -70 -61 -37 -69 Q-50 -79 -42 -84 Q-31 -88 -16 -72 Q-15 -91 -6 -87 Q3 -86 4 -69 C36 -67 59 -49 73 -26 Q96 -4 80 29 Q64 55 18 58 C-32 64 -75 40 -85 0 Z", c);
      patch(root, "M-78 12 Q-44 43 0 42 Q51 45 83 13 Q76 48 31 55 Q-43 67 -78 12 Z", dark);
      line(root, "M-67 -26 Q-55 -49 -35 -51", light, 6);
    } else {
      shape(root, "M-82 2 C-101 -32 -75 -72 -38 -76 Q-39 -89 -25 -82 L-10 -74 C21 -73 58 -52 76 -28 Q98 4 70 35 C47 59 1 60 -39 47 Q-71 34 -82 2 Z", c);
      patch(root, "M-80 4 Q-55 4 -34 19 Q-4 42 27 40 Q61 38 70 31 C50 54 9 60 -33 46 Q-65 35 -80 4 Z", accent);
      patch(root, "M14 -60 Q74 -38 80 -8 Q89 17 67 32 Q13 47 -4 28 Q58 28 58 -10 Q50 -39 14 -60 Z", dark);
      line(root, "M-73 -31 Q-63 -55 -42 -57", light, 5);
    }
    const wing = part("wing");
    if (duck) shape(wing, "M-3 -12 Q33 -30 67 -6 Q63 8 52 10 Q68 10 62 19 Q50 38 18 34 Q-25 27 -3 -12 Z", shade(c, -0.08));
    else shape(wing, "M-8 -20 C16 -43 64 -31 73 -10 Q68 0 60 0 L68 6 Q58 25 32 23 Q1 28 -12 8 Q-21 -4 -8 -20 Z", shade(c, -0.10));
    line(wing, duck ? "M13 2 Q26 12 44 6 M20 17 Q33 24 45 19" : "M9 -6 Q26 5 47 -3 M18 9 Q31 16 44 11", dark, 4);
    turn(wing, 4, -7, -45, -16);
    const ex = duck ? -53 : -50, ey = duck ? -54 : -40;
    glossEye(root, ex, ey, duck ? 0.76 : 0.92, "#765344", -2);
    cheek(root, ex + 8, ey + 26, 11, 6);
    bill(root, -76, duck ? -33 : -18, beakColor, duck);
  }

  function fish(r) {
    const { root, c, accent, dark, light, part, turn, cheek, smile, shape, patch, oval, line } = r;
    const tail = part("tail");
    shape(tail, "M56 -8 C80 -15 86 -43 109 -48 Q119 -48 117 -34 L107 -3 L118 27 Q124 43 111 42 Q89 38 56 12 Z", accent);
    line(tail, "M83 -7 Q97 -13 105 -32 M83 7 Q102 16 108 29", shade(accent, -0.2), 4);
    turn(tail, 60, 0, 19, 8);
    shape(root, "M-38 -35 Q-18 -76 9 -70 Q42 -67 50 -38 Z", accent);
    line(root, "M-9 -57 Q10 -56 22 -43 M10 -62 Q28 -56 33 -47", shade(accent, -0.2), 4);
    shape(root, "M-20 40 Q7 76 41 51 L50 29 Z", accent);
    shape(root, "M-97 4 C-106 -28 -64 -56 -22 -57 C22 -60 66 -37 83 -4 Q88 2 80 13 C53 46 16 57 -26 54 Q-85 53 -97 4 Z", c);
    patch(root, "M-96 13 Q-59 42 5 35 Q57 31 82 2 Q80 18 61 30 Q18 66 -35 50 Q-82 49 -96 13 Z", dark);
    line(root, "M-75 -30 Q-55 -43 -34 -44", light, 5);
    line(root, "M-22 -36 Q-8 -24 -21 -14 M-9 -18 Q4 -4 -10 6 M-23 0 Q-10 13 -22 24 M14 -28 Q30 -15 15 -4 M29 -12 Q44 1 30 13 M47 -15 Q62 -3 50 9", light, 4);
    const fin = part("wing");
    shape(fin, "M-6 10 Q17 4 38 30 Q16 46 3 34 Q-9 26 -6 10 Z", accent);
    line(fin, "M4 17 Q16 20 24 29", shade(accent, -0.22), 4);
    turn(fin, -3, 13, 37, 7);
    glossEye(root, -64, -13, 0.86, "#794046", -2);
    cheek(root, -53, 12, 11, 6);
    smile(root, -86, 17, 0.72);
  }

  function frog(r) {
    const { root, c, accent, dark, light, part, turn, cheek, smile, shape, patch, oval, line } = r;
    for (const side of [-1, 1]) {
      const leg = part(side === -1 ? "wing" : "otherLeg");
      leg.setAttribute("transform", `scale(${side} 1)`);
      const foot = el("g", {}, leg);
      shape(foot, "M41 16 C49 -24 87 -24 97 10 Q107 37 87 55 Q76 64 61 49 L55 42 Z", dark);
      line(foot, "M67 6 Q84 8 84 28", light, 5);
      shape(foot, "M76 43 Q91 44 97 55 Q112 54 110 63 Q109 69 94 67 Q101 77 89 78 Q82 77 76 68 Q73 80 65 76 Q58 72 62 63 Z", c);
      turn(foot, 52, 20, -15, 22);
    }
    shape(root, "M-65 21 Q-76 -4 -55 -17 Q1 -44 55 -16 Q74 0 65 26 Q59 64 13 68 Q-47 77 -65 21 Z", c);
    patch(root, "M-45 28 Q-32 7 0 7 Q31 6 49 31 Q49 58 12 65 Q-29 72 -45 47 Z", accent);
    shape(root, "M-87 5 Q-102 -16 -78 -39 C-84 -67 -65 -86 -43 -81 Q-20 -81 -13 -57 Q0 -60 15 -57 C21 -82 49 -89 66 -74 Q85 -62 78 -39 Q102 -22 90 1 C74 35 22 40 0 39 Q-60 42 -87 5 Z", c);
    patch(root, "M-87 0 Q-47 26 0 22 Q54 24 90 -5 Q83 28 21 35 Q-57 43 -87 0 Z", dark);
    for (const x of [-47, 47]) {
      glossEye(root, x, -48, 1.04, "#678b49");
      cheek(root, x * 1.44, -6, 13, 7);
    }
    smile(root, 0, 3, 2.15);
    for (const side of [-1, 1]) {
      shape(root, `M${side * 22} 50 q${side * 7} -6 ${side * 14} 0 q${side * 3} 9 ${side * 10} 13 q${side * 7} 9 ${side * -5} 10 h${side * -26} q${side * -12} -2 ${side * -7} -8 Z`, c);
    }
  }

  function butterfly(r) {
    const { root, c, accent, dark, light, part, cheek, smile, motion, shape, patch, oval, line } = r;
    const wings = part("wing");
    for (const side of [-1, 1]) {
      const mirror = el("g", { transform: `scale(${side} 1)` }, wings);
      const wing = el("g", {}, mirror);
      shape(wing, "M12 7 C36 -12 76 -8 91 13 C111 37 95 62 76 64 Q64 80 46 67 C20 73 6 46 12 7 Z", accent);
      patch(wing, "M16 30 Q39 33 57 46 Q79 59 93 37 Q92 57 74 61 Q62 77 45 64 Q18 67 16 30 Z", shade(accent, -0.17));
      shape(wing, "M11 -3 C8 -34 44 -69 76 -82 C108 -96 126 -76 119 -49 Q117 -31 103 -23 Q105 -8 88 2 Q61 18 11 -3 Z", c);
      patch(wing, "M16 -13 Q86 7 115 -48 Q112 -32 100 -23 Q104 -9 86 -1 Q55 14 16 -3 Z", dark);
      patch(wing, "M30 -16 C43 -46 77 -70 96 -66 C111 -62 91 -33 79 -25 Q57 -13 30 -16 Z", light);
      oval(wing, 79, -46, 14, 13, accent);
      oval(wing, 79, -46, 6, 6, "#fff1db");
      oval(wing, 52, 35, 19, 15, shade(accent, 0.47));
      dot(wing, 70, 35, 5, "#fff1db");
      dot(wing, 94, -26, 5, "#fff1db");
      motion.push((f) => wing.setAttribute("transform", `rotate(${-12 * f} 12 0) scale(${1 - 0.19 * f} ${1 + 0.04 * f})`));
    }
    shape(root, "M-16 -12 Q0 -22 16 -12 Q28 12 15 53 Q12 67 0 66 Q-12 67 -15 53 Q-28 12 -16 -12 Z", dark);
    line(root, "M-12 27 Q0 32 12 27 M-10 44 Q0 49 10 44", light, 4);
    line(root, "M-10 -49 Q-16 -74 -32 -83 M10 -49 Q16 -74 32 -83");
    oval(root, -33, -83, 7, 7, accent, true); oval(root, 33, -83, 7, 7, accent, true);
    shape(root, "M-37 -32 C-34 -61 29 -62 36 -34 Q48 -5 21 10 Q0 22 -24 9 Q-48 -6 -37 -32 Z", c);
    for (const x of [-15, 15]) {
      glossEye(root, x, -25, 0.66, "#725086");
      cheek(root, x * 1.54, -9, 9, 5.5);
    }
    smile(root, 0, -6, 0.8);
  }

  function owl(r) {
    const { root, c, accent, dark, light, part, turn, cheek, bill, shape, patch, oval, line } = r;
    for (const x of [-25, 24]) {
      line(root, `M${x} 54 v14 l-8 8 m8 -8 l8 8`, OUT, 10);
      line(root, `M${x} 54 v14 l-8 8 m8 -8 l8 8`, "#f5aa65", 5);
    }
    shape(root, "M-80 11 Q-93 -21 -72 -51 Q-86 -74 -73 -82 Q-60 -84 -41 -70 Q0 -88 42 -69 Q59 -85 74 -81 Q87 -73 70 -49 C97 -14 87 28 70 47 Q44 79 0 70 Q-48 79 -72 47 Q-88 29 -80 11 Z", c);
    patch(root, "M-80 14 Q-57 45 -1 47 Q59 47 80 12 Q79 73 0 68 Q-67 72 -80 14 Z", dark);
    const wings = part("wing");
    for (const side of [-1, 1]) {
      const mirror = el("g", { transform: `scale(${side} 1)` }, wings);
      const wing = el("g", {}, mirror);
      shape(wing, "M65 -7 C86 -14 105 7 105 35 Q103 56 88 54 C69 56 54 15 65 -7 Z", dark);
      line(wing, "M79 17 Q88 22 93 37 M72 24 Q78 34 81 40", light, 4);
      turn(wing, 69, 0, -36, -10);
    }
    patch(root, "M-65 -31 C-68 -57 -42 -67 -25 -57 Q-7 -52 0 -38 Q17 -64 41 -57 Q68 -52 68 -30 C68 -3 47 16 26 23 C6 30 -13 30 -35 20 Q-66 8 -65 -31 Z", accent);
    for (const x of [-32, 32]) {
      glossEye(root, x, -24, 1.18, "#7b4e83");
      cheek(root, x * 1.47, 5, 11, 6);
    }
    line(root, "M-34 40 q7 8 14 0 M-7 39 q7 8 14 0 M20 40 q7 8 14 0 M-20 52 q7 8 14 0 M7 52 q7 8 14 0", shade(c, 0.48), 4);
    bill(root, 0, 4, "#f4a853");
  }

  function monkey(r) {
    const { root, c, accent, dark, light, part, turn, cheek, smile, shape, patch, oval, line } = r;
    const tail = part("tail");
    const curl = "M37 29 C72 54 112 29 110 3 C109 -17 85 -28 77 -12 Q70 4 86 6";
    line(tail, curl, OUT, 20); line(tail, curl, c, 14);
    turn(tail, 37, 29, 19, -12);
    const arms = part("wing");
    for (const side of [-1, 1]) {
      const mirror = el("g", { transform: `scale(${side} 1)` }, arms);
      const arm = el("g", {}, mirror);
      shape(arm, "M31 -6 Q46 -22 60 -4 Q76 15 83 33 C89 51 70 63 57 50 Q41 30 30 20 Q20 5 31 -6 Z", c);
      oval(arm, 70, 43, 14, 13, accent, true);
      line(arm, "M65 41 Q70 39 74 44", shade(accent, -0.25), 3);
      turn(arm, 38, 2, 34, 23);
    }
    shape(root, "M-46 12 C-55 -10 -37 -35 -5 -35 Q26 -39 43 -17 Q60 8 54 43 C54 64 34 74 3 75 Q-42 75 -53 48 Q-59 36 -46 12 Z", c);
    oval(root, 0, 36, 31, 28, accent);
    for (const side of [-1, 1]) {
      const foot = part(side === -1 ? "footL" : "footR");
      foot.setAttribute("transform", `scale(${side} 1)`);
      const toes = el("g", {}, foot);
      shape(toes, "M15 51 Q20 31 40 34 Q63 32 63 54 Q63 63 74 67 Q84 76 68 81 Q34 89 18 77 Q10 68 15 51 Z", dark);
      oval(toes, 56, 70, 14, 7, accent);
      line(toes, "M58 65 l-2 8 M64 66 l-2 7", shade(accent, -0.23), 3);
      turn(toes, 30, 53, 8, -17);
    }
    for (const x of [-59, 59]) {
      oval(root, x, -42, 24, 23, c, true);
      oval(root, x, -41, 13, 12, accent);
    }
    shape(root, "M-59 -29 C-71 -60 -41 -90 -14 -86 Q-24 -100 -13 -103 Q-3 -104 6 -91 Q15 -109 23 -102 Q28 -99 19 -86 Q57 -82 61 -48 Q71 -16 45 -1 Q13 23 -28 7 Q-50 -2 -59 -29 Z", c);
    patch(root, "M-52 -32 C-57 -55 -34 -75 -18 -69 Q-4 -66 0 -55 Q16 -75 36 -62 C54 -54 51 -34 47 -27 Q56 -8 35 2 Q1 22 -36 3 Q-58 -7 -52 -32 Z", accent);
    line(root, "M-39 -69 Q-28 -79 -18 -77", light, 5);
    for (const x of [-21, 21]) {
      glossEye(root, x, -40, 0.87, "#855644");
      cheek(root, x * 1.65, -12, 10, 6);
    }
    oval(root, 0, -22, 8, 5, shade(accent, -0.30));
    smile(root, 0, -8, 1.19);
  }

  function spider(r) {
    const { root, c, accent, dark, light, part, turn, cheek, smile, shape, patch, oval, line } = r;
    const legs = part("wing");
    for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
      const mirror = el("g", { transform: `scale(${side} 1)` }, legs);
      const leg = el("g", {}, mirror);
      const x = 40 + i * 4, y = -18 + 12 * i, reach = [93, 116, 116, 97][i];
      const top = [-65, -41, -12, 17][i], foot = [-37, -4, 31, 56][i];
      const d = `M${x} ${y} Q${reach - 24} ${top} ${reach - 8} ${top} Q${reach + 2} ${top} ${reach} ${foot}`;
      line(leg, d, OUT, 15);
      line(leg, d, i % 2 ? c : dark, 8);
      dot(leg, reach, foot, 4, light);
      turn(leg, x, y, 11 * (i % 2 ? 1 : -1), -18 * (i % 2 ? 1 : -1));
    }
    shape(root, "M-67 -9 C-70 -39 -42 -61 -5 -61 Q36 -66 58 -39 Q81 -20 69 13 Q65 37 38 45 Q-11 61 -49 35 Q-67 23 -67 -9 Z", c);
    patch(root, "M-66 3 Q-35 37 3 34 Q46 38 68 7 Q63 39 35 44 Q-9 57 -47 32 Q-61 22 -66 3 Z", dark);
    line(root, "M-43 -35 Q-28 -49 -12 -49", light, 6);
    oval(root, -49, 9, 13, 8, accent); oval(root, 49, 9, 13, 8, accent);
    for (const x of [-25, 25]) {
      glossEye(root, x, -7, 1.08, "#7d5b9c", x < 0 ? 1 : -1);
      cheek(root, x * 1.8, 16, 11, 6);
    }
    smile(root, 0, 24, 1.03);
  }

  function whale(r) {
    const { root, c, accent, dark, light, part, turn, cheek, smile, shape, patch, oval, line } = r;
    const tail = part("tail");
    shape(tail, "M56 5 Q78 -4 89 -29 Q77 -39 73 -56 Q72 -64 83 -62 Q100 -59 109 -45 Q122 -60 143 -56 Q152 -54 146 -44 Q133 -23 111 -23 Q105 13 71 27 Z", c);
    patch(tail, "M91 -31 Q100 -36 109 -33 Q132 -35 145 -48 Q138 -29 112 -25 Q105 10 72 24 L78 15 Q93 0 91 -31 Z", dark);
    turn(tail, 61, 13, -24, 10);
    shape(root, "M-115 -7 C-119 -48 -79 -64 -42 -61 C17 -64 38 -21 78 -12 Q103 1 77 26 Q40 62 -36 56 Q-90 58 -108 29 Q-116 16 -115 -7 Z", c);
    patch(root, "M-113 10 Q-77 35 -36 31 Q31 39 82 7 Q90 17 76 25 Q45 57 -31 54 Q-87 58 -107 29 Z", accent);
    line(root, "M-102 22 Q-84 36 -67 37 M-96 32 Q-85 43 -71 45", shade(accent, -0.2), 3.5);
    line(root, "M-98 -28 Q-80 -47 -56 -46", light, 6);
    const fin = part("wing");
    shape(fin, "M-9 19 Q15 9 38 28 C25 53 6 64 -10 59 Q-16 53 -11 45 Q-1 29 -9 19 Z", shade(c, -0.08));
    patch(fin, "M29 24 L35 29 Q18 57 -9 57 Q-13 54 -11 48 Q5 52 29 24 Z", dark);
    turn(fin, -4, 20, 28, 10);
    glossEye(root, -75, -7, 0.91, "#4c6988", -2);
    cheek(root, -56, 16, 14, 7);
    smile(root, -92, 16, 0.95);
    const spout = part("spout");
    patch(spout, "M-54 -67 Q-60 -99 -75 -95 Q-85 -94 -82 -105 Q-75 -121 -58 -107 Q-50 -102 -48 -86 Q-40 -108 -31 -100 Q-25 -94 -33 -88 Q-40 -84 -44 -67 Z", "#a4ddf4");
    oval(spout, -35, -114, 5.5, 8, "#a4ddf4");
    oval(root, -49, -58, 9, 4, dark);
    r.motion.push((f) => {
      spout.setAttribute("transform", `translate(0 ${-8 * f})`);
      spout.setAttribute("opacity", 0.45 + 0.55 * f);
    });
  }

  function animal(kind, spec = {}, layer = "mid") {
    if (Object.hasOwn(EXTRA_ANIMALS, kind)) return EXTRA_ANIMALS[kind](spec, layer);
    if (!Object.hasOwn(animalColors, kind)) {
      throw new Error(`K.animal 不支持的种类：${kind}（可用 ${[...Object.keys(animalColors), ...Object.keys(EXTRA_ANIMALS)].join(" ")}）`);
    }
    const [base, secondary] = animalColors[kind];
    const C = { name: kind, ...spec };
    const c = hex(C.color || base), accent = hex(C.color2 || secondary);
    const root = el("g", {}, layers[layer] || layer);
    const parts = {}, motion = [];
    const fills = new Map();
    const blush = radial([[0, "#df8389", 0.78], [0.63, "#e68e91", 0.34], [1, "#e68e91", 0]], {
      cx: 0.5, cy: 0.5, fx: 0.5, fy: 0.5, r: 0.5,
    });
    const coat = (color) => {
      if (!/^#[\da-f]{6}$/i.test(color)) return color;
      if (!fills.has(color)) fills.set(color, radial([
        [0, mix(color, "#fff0da", 0.34)], [0.64, mix(color, "#f8dcc4", 0.11)], [1, mix(color, "#9a6254", 0.24)],
      ]));
      return fills.get(color);
    };
    const edge = (color) => /^#[\da-f]{6}$/i.test(color) ? ink(color) : OUT;
    const brush = {
      shape: (g, d, color) => contour(g, d, coat(color), edge(color), 2.45),
      patch: (g, d, color) => patch(g, d, coat(color)),
      oval: (g, x, y, rx, ry, color, outline) => el("ellipse", {
        cx: x, cy: y, rx, ry, fill: coat(color),
        ...(outline ? { ...stroke, stroke: edge(color), "stroke-width": 2.35 } : {}),
      }, g),
      line: (g, d, color = OUT, width = 3) =>
        line(g, d, color, width >= 8 ? width - (color === OUT ? 2 : 0.75) : Math.min(3.2, width * 0.70)),
    };
    let speech;
    const part = (name, parent = root) => (parts[name] = el("g", {}, parent));
    const turn = (node, x, y, flap, hop) => motion.push((f, h) =>
      node.setAttribute("transform", `rotate(${f * flap + h * hop} ${x} ${y})`));
    const cheek = (g, x, y, rx, ry) => oval(g, x, y, rx * 1.23, ry * 1.35, blush);
    function smile(g, x, y, s) {
      const anchor = el("g", { transform: tf(x, y, s) }, g);
      const closed = line(anchor, "M-13 -1 Q-1 12 14 -3");
      const open = part("beak", anchor);
      brush.shape(open, "M-13 -1 Q0 2 14 -3 Q13 15 0 16 Q-12 15 -13 -1 Z", "#492c39");
      brush.oval(open, 1, 10, 7, 4, "#f18c9a");
      speech = (m) => {
        const singing = m > 0.06;
        open.setAttribute("transform", `scale(1 ${0.4 + 0.6 * m})`);
        open.setAttribute("opacity", singing ? 1 : 0);
        closed.setAttribute("opacity", singing ? 0 : 1);
      };
    }
    function bill(g, x, y, color, duck = false) {
      const isOwl = kind === "owl";
      const anchor = el("g", { transform: tf(x, y) }, g);
      const lower = part("beak", anchor);
      brush.shape(lower, duck ? "M2 -1 Q-14 4 -38 -2 Q-39 9 -25 13 Q-11 17 2 8 Z"
        : isOwl ? "M-10 1 L10 1 Q7 15 0 17 Q-7 14 -10 1 Z" : "M3 -1 L-23 -1 Q-17 11 3 12 Z", shade(color, -0.23));
      const gap = brush.shape(anchor, duck ? "M0 -2 Q-11 13 -35 9 L-38 -2 Z"
        : isOwl ? "M-9 1 H9 Q5 16 0 15 Q-5 15 -9 1 Z" : "M2 -1 L-22 0 Q-13 15 1 12 Z", "#492c39");
      brush.shape(anchor, duck ? "M4 -2 Q-5 -14 -19 -10 Q-41 -12 -44 -3 Q-47 5 -32 7 Q-11 9 4 -2 Z"
        : isOwl ? "M-13 0 Q0 -11 13 0 Q8 9 0 13 Q-8 9 -13 0 Z" : "M5 -10 Q-3 -13 -9 -9 L-26 -1 Q-27 2 -20 5 L3 6 Q8 3 5 -10 Z", color);
      if (duck) oval(anchor, -10, -4, 4, 2.5, shade(color, -0.32));
      else line(anchor, isOwl ? "M-6 -1 Q-2 -4 2 -3" : "M-2 -7 L-11 -3", shade(color, 0.42), 3);
      speech = (m) => {
        lower.setAttribute("transform", isOwl ? `translate(0 ${9 * m})` : `rotate(${-24 * m} 0 0)`);
        gap.setAttribute("transform", `scale(1 ${0.4 + m})`);
        gap.setAttribute("opacity", m > 0.06 ? 1 : 0);
      };
    }
    const rig = { root, c, accent, dark: mix(c, "#795048", 0.25), light: mix(c, "#fff1dd", 0.45), part, motion, turn, cheek, smile, bill, ...brush };
    switch (kind) {
      case "bird": case "chick": case "duck": feathered(kind, rig); break;
      case "fish": fish(rig); break;
      case "frog": frog(rig); break;
      case "butterfly": butterfly(rig); break;
      case "owl": owl(rig); break;
      case "monkey": monkey(rig); break;
      case "spider": spider(rig); break;
      case "whale": whale(rig); break;
      default: fourLegged(kind, rig);
    }
    const st = { x: 0, y: 0, s: 1, rot: 0, flip: false, flap: 0, mouth: 0, opacity: 1, hop: 0 };
    let prevFlap, prevHop, prevMouth;
    const a = {
      kind, name: C.name, root, parts,
      set(p = {}) { Object.assign(st, p); return a.draw(); },
      sing(t, gain = 1) { return a.set({ mouth: clamp(envAt(t) * 1.3 * gain) }); },
      draw() {
        root.setAttribute("transform", tf(st.x, st.y - st.hop * st.s, st.s, st.rot, st.flip));
        root.setAttribute("opacity", st.opacity);
        const f = clamp(st.flap), h = clamp(st.hop / 44), m = clamp(st.mouth);
        if (f !== prevFlap || h !== prevHop) for (const move of motion) move(f, h);
        if (m !== prevMouth) speech(m);
        prevFlap = f; prevHop = h; prevMouth = m;
        return a;
      },
    };
    a.draw();
    actors.push(a);
    return a;
  }

  // ---------------- 场景元素 ----------------
  const L = (layer) => layers[layer] || layer;
  const director = direct({ layers, el, W, H });
  const framing = { minHeight: 0.1, ignore: () => false, allowExit: () => false };
  let boatClipId = 0;
  const scenery = {
    sky(top = "#8fd3ff", bottom = "#e6f7ff", layer = "back") {
      const air = paint("linearGradient", { gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: 0, y2: H }, [
        [0, top], [0.57, mix(top, bottom, 0.66)], [1, bottom],
      ]);
      return el("rect", { x: -W, y: -H, width: W * 3, height: H * 3, fill: air }, L(layer));
    },
    sun(x, y, r = 90, layer = "back") {
      const g = el("g", {}, L(layer));
      const rays = el("g", {}, g);
      for (let k = 0; k < 12; k++) el("rect", { x: -8, y: -r - 52, width: 16, height: 36, rx: 8, fill: "#ffcf33",
        transform: `rotate(${k * 30})` }, rays);
      el("circle", { cx: 0, cy: 0, r, fill: radial([[0, "#fff1a6"], [0.6, "#ffe477"], [1, "#eeb756"]]), ...stroke }, g);
      el("path", { d: `M${-r * 0.35} ${r * 0.15} Q0 ${r * 0.45} ${r * 0.35} ${r * 0.15}`, fill: "none", ...stroke }, g);
      el("circle", { cx: -r * 0.3, cy: -r * 0.15, r: 7, fill: OUT }, g); el("circle", { cx: r * 0.3, cy: -r * 0.15, r: 7, fill: OUT }, g);
      const o = { g, set(p = {}) { g.setAttribute("transform", `translate(${p.x ?? x} ${p.y ?? y}) scale(${p.s ?? 1})`);
        rays.setAttribute("transform", `rotate(${p.spin ?? 0})`); return o; } };
      return o.set({});
    },
    moon(x, y, r = 70, layer = "back") {
      const g = el("g", { transform: `translate(${x} ${y})` }, L(layer));
      el("path", { d: `M0 ${-r} A${r} ${r} 0 1 0 ${r * 0.2} ${r} A${r * 0.8} ${r * 0.8} 0 1 1 0 ${-r} Z`, fill: wash("#fff3a6"), ...stroke }, g);
      return { g, set(p = {}) { g.setAttribute("transform", `translate(${p.x ?? x} ${p.y ?? y}) scale(${p.s ?? 1})`); } };
    },
    cloud(x, y, s = 1, layer = "back", color = "#ffffff") {
      const g = el("g", {}, L(layer));
      const mist = radial([[0, shade(color, 0.16)], [0.58, color], [1, mix(color, "#baaebc", 0.35)]]);
      contour(g, "M-121 27 C-138 20 -133 -24 -92 -27 C-90 -55 -57 -78 -28 -66 C-7 -91 37 -97 66 -70 C102 -75 133 -55 126 -15 C148 -2 140 28 119 34 C80 45 31 37 2 39 C-44 41 -89 43 -121 27 Z",
        mist, mix("#af9085", OUT, 0.40), 2.65);
      line(g, "M-93 22 Q-68 31 -37 27 M76 26 Q92 27 106 23", "#bfaaa6", 1.55).setAttribute("opacity", 0.54);
      const o = { g, set(p = {}) { g.setAttribute("transform", `translate(${p.x ?? x} ${p.y ?? y}) scale(${p.s ?? s})`); return o; } };
      return o.set({});
    },
    hills(y, colors = ["#8fdc7a", "#6cc95a"], layer = "back") {
      const g = el("g", {}, L(layer));
      colors.forEach((c, i) => {
        const yy = y + i * 70, amp = 70 - i * 15, ph = i * 1.7;
        let d = `M${-W} ${H * 2} L${-W} ${yy}`;
        for (let xx = -W; xx <= W * 2; xx += 40) d += ` L${xx} ${yy - amp * (0.5 + 0.5 * Math.sin(xx / 260 + ph))}`;
        const meadow = paint("linearGradient", { gradientUnits: "userSpaceOnUse", x1: 0, y1: yy - amp, x2: 0, y2: yy + 220 }, [
          [0, shade(c, 0.19)], [0.6, c], [1, mix(c, "#9c8763", 0.26)],
        ]);
        contour(g, d + ` L${W * 2} ${H * 2} Z`, meadow, mix("#998960", OUT, 0.44), 2.7);
      });
      return g;
    },
    ground(y, color = "#7ed56f", layer = "mid") {
      director.api.setGround(() => y);
      return el("rect", { x: -W, y, width: W * 3, height: H * 2, fill: wash(color, 0.14, 0.19), ...stroke }, L(layer));
    },
    chair(x, y, s = 1, color = "#b78458", layer = "mid", face = "right") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      const slot = g.parentNode.querySelector(":scope > [data-actor-anchor]");
      if (slot) slot.before(g);
      const left = face === "left" || face === "three_quarter_left";
      const profile = face === "right" || face === "left";
      const art = el("g", { transform: left ? "scale(-1 1)" : "" }, g);
      const rear = profile ? -43 : -31, front = profile ? 49 : 44;
      contour(art, `M${rear - 4} 1 l-4 -79 q16 -17 46 -11 l5 82 z`, wash(color), ink(color), 2.7);
      contour(art, `M${rear + 3} -2 l-6 70 h9 l9 -67 M${front - 18} 2 l-3 68 h8 l9 -67`,
        wash(shade(color, .19)), ink(color), 2.3);
      contour(art, `M${rear - 5} 3 l-3 74 h9 l9 -71 M${front - 6} 4 l-3 73 h9 l9 -71`, wash(color), ink(color), 2.4);
      contour(art, `M${rear - 3} -10 H${front - 10} l14 14 v9 H${rear - 9} V4z`,
        wash(shade(color, .11)), ink(color), 2.7);
      line(art, `M${rear - 9} 4 H${front + 4} M${rear + 1} -65 q14 -6 29 -5`, shade(color, .35), 2);
      const hip = (profile ? -12 : -8) * s * (left ? -1 : 1);
      return { g, seatPoint: { x: x + hip, y, aligned: true },
        floorPoint: { x, y: y + 77 * s }, face };
    },
    seats(n, { x = W / 2, y = director.groundAt(x), spacing = 160, s = 1,
      color = "#b78458", layer = "mid", face = "three_quarter" } = {}) {
      if (!Number.isInteger(n) || n < 1 || !(s > 0)) throw new Error("seats expects a positive count and scale");
      const gap = Math.max(spacing, 146 * s);
      return Array.from({ length: n }, (_, i) =>
        scenery.chair(x + (i - (n - 1) / 2) * gap, y - 77 * s, s, color, layer, face));
    },
    vehicle(x, y, { s = 1, dir = 1, color = "#d88362", layer = "mid" } = {}) {
      const root = el("g", {}, L(layer)), inside = el("g", {}, root);
      const body = el("g", {}, root);
      contour(body, "M-165 -22 Q-169 -43 -136 -55 L-116 -81 H-92 L-81 -57 H80 L103 -103 H112 L97 -56 L147 -44 Q173 -38 176 -9 L167 23 H-156Z",
        wash(color), ink(color), 3);
      for (const cx of [-104, 106]) {
        el("circle", { cx, cy: 17, r: 32, fill: "#53464b", stroke: OUT, "stroke-width": 3 }, body);
        el("circle", { cx, cy: 17, r: 16, fill: "#ddc2a5", stroke: OUT, "stroke-width": 2 }, body);
      }
      el("circle", { cx: 151, cy: -29, r: 9, fill: "#fff1a8", stroke: OUT, "stroke-width": 2 }, body);
      const st = { x, y, s };
      const seats = (count) => Array.from({ length: count }, (_, i) => ({
        x: count > 1 ? dir * lerp(-75, 62, i / (count - 1)) : 0, y: -45,
      }));
      const vehicle = { root, inside, bow: dir, seats,
        set(p = {}) {
          Object.assign(st, p);
          root.setAttribute("transform", tf(st.x, st.y, st.s));
          body.setAttribute("transform", `scale(${dir} 1)`);
          return vehicle;
        },
        worldPoint: (x, y) => [st.x + x * st.s, st.y + y * st.s],
        localPoint: (x, y) => [(x - st.x) / st.s, (y - st.y) / st.s],
        seat(actor, i, { at = 0, count = Math.max(2, i + 1), scale, duration = 0.64 } = {}) {
          return actor.sitOn(vehicle, at, { index: i, count, scale, duration, face: dir > 0 ? "right" : "left" });
        },
      };
      return vehicle.set();
    },
    // 水面：返回 {set({t, speed, amp})}；水流方向用 speed（正 = 向右流）
    water(y, color = "#4fb8ff", layer = "mid") {
      const g = el("g", {}, L(layer));
      const depth = paint("linearGradient", { gradientUnits: "userSpaceOnUse", x1: 0, y1: y - 20, x2: 0, y2: H }, [
        [0, shade(color, 0.36)], [0.24, mix(color, "#cae3df", 0.28)], [1, mix(color, "#4a7b91", 0.50)],
      ]);
      const back = el("path", { fill: shade(color, 0.47), ...stroke, stroke: mix("#8ba8a4", OUT, 0.42), "stroke-width": 2.6 }, g);
      const front = el("path", { fill: depth, ...stroke, stroke: mix("#7a9b9e", OUT, 0.48), "stroke-width": 2.9 }, g);
      const glints = el("g", {}, g);
      const r = rng(7);
      const gl = Array.from({ length: 14 }, () => ({ x: r() * W * 1.6 - W * 0.3, y: y + 60 + r() * (H - y), w: 30 + r() * 50 }));
      const glEls = gl.map((q) => el("path", { d: `M0 0 Q${q.w * 0.46} -4 ${q.w} 0 M${q.w * 0.28} 7 q${q.w * 0.2} -2 ${q.w * 0.46} 0`,
        fill: "none", stroke: "#ffffef", "stroke-width": 2.5, "stroke-linecap": "round", opacity: 0.62 }, glints));
      const waveEdge = (surface, step = 30) => {
        let d = `M${-W} ${surface(-W)}`;
        for (let xx = -W + step; xx < W * 2; xx += step) d += `L${xx} ${surface(xx).toFixed(2)}`;
        return d + `L${W * 2} ${surface(W * 2)}`;
      };
      const submerged = (edge) => edge + `V${H * 2}H${-W}Z`;
      const o = {
        g, y,
        set({ t = 0, speed = 1, amp = 14 } = {}) {
          back.setAttribute("d", submerged(waveEdge((x) => y - 18 + amp * Math.sin(x * 0.012 + t * 1.7 * speed + 1))));
          front.setAttribute("d", submerged(waveEdge((x) => o.surface(x, t, speed, amp))));
          gl.forEach((q, i) => { const xx = ((q.x + t * 60 * speed) % (W * 1.6) + W * 1.6) % (W * 1.6) - W * 0.3;
            glEls[i].setAttribute("transform", `translate(${xx.toFixed(1)} ${q.y.toFixed(1)})`); });
          return o;
        },
        // 某个 x 处水面的高度（让船、鸭子随波起伏）
        surface(x, t = 0, speed = 1, amp = 14) { return y + amp * Math.sin(x * 0.009 - t * 2.2 * speed); },
        // 在船之后创建。与河面使用同一渐变，遮住近侧水线以下的船壳和桨叶。
        foreground(level, frontLayer = layer, fill = depth) {
          const group = el("g", {}, L(frontLayer));
          const veil = el("path", { fill, "data-foreground-water": "" }, group);
          const edge = el("path", { fill: "none", stroke: "#e5f7ee", "stroke-width": 1.8, opacity: 0.28 }, group);
          const effects = el("g", {}, group);
          let clock = { t: 0, speed: 1, amp: 4 };
          const near = {
            g: group, effects, veil,
            surface(x) { return level + o.surface(x, clock.t, clock.speed, clock.amp) - y; },
            set(p = {}) {
              Object.assign(clock, p);
              const path = waveEdge(near.surface, 12);
              veil.setAttribute("d", submerged(path));
              edge.setAttribute("d", path);
              return near;
            },
          };
          return near.set();
        },
      };
      return o.set({});
    },
    tree(x, y, s = 1, layer = "back", leaf = "#4cbb5e") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      const bark = wash("#a67752"), foliage = radial([[0, shade(leaf, 0.42)], [0.57, mix(leaf, "#e5dc94", 0.17)], [1, mix(leaf, "#6b7460", 0.46)]]);
      contour(g, "M-25 8 Q-12 -26 -16 -68 L-31 -158 L-10 -161 L5 -107 L27 -149 L43 -140 Q19 -104 18 -77 C15 -35 21 -8 25 5 Q4 16 -25 8 Z", bark, OUT, 2.9);
      line(g, "M-3 -67 Q-2 -23 -12 -5 M10 -40 Q6 -14 11 3", "#835942", 1.6);
      contour(g, `M-122 -98 C-151 -138 -122 -191 -88 -199 C-92 -240 -60 -282 -18 -283 C4 -296 43 -286 60 -263
        C93 -248 99 -220 94 -203 C123 -198 143 -170 139 -140 C142 -106 110 -78 84 -81
        C63 -70 38 -78 28 -89 C7 -73 -35 -74 -57 -87 C-81 -76 -107 -83 -122 -98 Z`,
        foliage, mix(leaf, "#5e5c43", 0.76), 2.7);
      const twig = mix(leaf, "#696b50", 0.6);
      line(g, "M-118 -133 Q-116 -166 -90 -177 M-74 -203 Q-52 -226 -31 -214 M27 -263 Q48 -258 61 -240 M73 -169 Q100 -179 114 -153 M46 -107 Q72 -95 95 -106", twig, 1.7);
      return g;
    },
    flower(x, y, s = 1, color = "#ff6fa5", layer = "mid") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      line(g, "M0 0 Q3 -38 0 -70", "#66855b", 3.2);
      const petal = wash(color);
      for (let k = 0; k < 6; k++) el("circle", { cx: Math.cos(k / 6 * 6.283) * 20, cy: -80 + Math.sin(k / 6 * 6.283) * 20, r: 15, fill: petal, ...stroke, stroke: ink(color), "stroke-width": 2.3 }, g);
      el("circle", { cx: 0, cy: -80, r: 12, fill: wash("#ffd23f"), ...stroke, "stroke-width": 2.4 }, g);
      return g;
    },
    reeds(x, y, s = 1, layer = "front") {
      const g = el("g", { transform: tf(x, y, s) }, L(layer));
      const reed = wash("#66945a"), cattail = wash("#a27755");
      for (let k = 0; k < 5; k++) { const dx = (k - 2) * 18, tip = dx + (k - 2) * 8;
        contour(g, `M${dx - 3} 0 Q${dx + 7} -90 ${tip} -170 Q${dx + 15} -102 ${dx + 3} 0 Z`, reed, "#6e7750", 1.8);
        if (k % 2 === 0) el("ellipse", { cx: tip, cy: -170, rx: 9, ry: 26, fill: cattail, ...stroke, "stroke-width": 2.5 }, g); }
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
      el("path", { d: d + "Z", fill: wash(color), ...stroke }, g);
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
      const deck = el("g", {});
      const inside = el("g", {}, root);   // 坐在船里的角色放这里（会被船身前沿挡住下半身）
      boatInteriors.add(inside);
      const hull = el("g", {}, root);
      const rimX = w / 2 + 30, footX = w * 0.3;
      const clipId = "boat-interior-" + ++boatClipId;
      const clip = el("clipPath", { id: clipId }, defs);
      el("path", { d: `M${-rimX - W} ${-2 * H} H${rimX + W} V-72 H${rimX}
        Q${w / 2} 51 ${footX} 60 Q0 66 ${-footX} 60 Q${-w / 2} 52 ${-rimX} -72 H${-rimX - W}Z` }, clip);
      contour(hull, `M${-rimX} -72 Q0 -66 ${rimX} -72 Q${w / 2} 51 ${footX} 60
        Q0 66 ${-footX} 60 Q${-w / 2} 52 ${-rimX} -72 Z`, wash(color, 0.35, 0.40), ink(color), 3);
      line(hull, `M${-rimX + 12} -47 Q0 -35 ${rimX - 12} -49 M${-footX} 34 Q0 51 ${footX} 35`,
        mix(color, "#f9e5bf", 0.57), 2.6).setAttribute("opacity", 0.75);
      line(hull, `M${-rimX + 34} -13 Q${-w * 0.16} 7 0 4 Q${w * 0.31} 5 ${rimX - 38} -13`, ink(color), 1.4).setAttribute("opacity", 0.35);
      contour(hull, `M${-rimX} -81 Q0 -76 ${rimX} -82 Q${rimX + 8} -80 ${rimX + 5} -72
        Q0 -62 ${-rimX - 4} -72 Q${-rimX - 8} -78 ${-rimX} -81 Z`, wash(mix(color, "#936246", 0.61)), ink(color), 2.3);
      contour(deck, `M${-rimX} -77 Q${-w * 0.38} -121 0 -122 Q${w * 0.40} -123 ${rimX} -77
        Q0 -64 ${-rimX} -77Z`, wash(shade(color, -0.27)), ink(color), 3.2);
      line(deck, `M${-rimX} -78 Q${-w * 0.38} -121 0 -122 Q${w * 0.40} -123 ${rimX} -78`, shade(color, 0.35), 4.2);
      for (const seat of [-0.33, 0.33]) {
        const at = w * seat;
        contour(deck, `M${at - 36} -114 h37 l40 34 h-47Z`, wash(shade(color, 0.02)), ink(color), 2);
      }
      const rowing = el("g", {}, root);
      const st = { x, y, rot: 0, s: 1 };
      let foreground, waterOffset, flow, auditHull = false, highSeats = false;
      const programs = [], seatLayers = new Map();
      let baseX = x, bow = 1;
      const o = {
        root, inside, hull, rowing,
        get bow() { return bow; },
        actorLayer(actor) { return seatLayers.get(actor)?.body ?? inside; },
        paddleLayer(actor) { return seatLayers.get(actor)?.oar ?? rowing; },
        registerSeat(actor, paddleSide) {
          const parent = paddleSide === "far" ? root : rowing;
          if (!seatLayers.has(actor)) seatLayers.set(actor, {
            body: el("g", { "clip-path": `url(#${clipId})` }, inside), oar: el("g", {}, parent), paddleSide,
          });
          if (parent === root) root.insertBefore(seatLayers.get(actor).oar, hull);
        },
        get foreground() { return foreground; },
        get waterOffset() { return waterOffset; },
        rotation: () => st.rot,
        scale: () => st.s,
        worldPoint(x, y) {
          const rad = st.rot * Math.PI / 180, sn = Math.sin(rad), cs = Math.cos(rad);
          return [st.x + st.s * (x * cs - y * sn), st.y + st.s * (x * sn + y * cs)];
        },
        localPoint(x, y) {
          const rad = st.rot * Math.PI / 180, sn = Math.sin(rad), cs = Math.cos(rad);
          const dx = (x - st.x) / st.s, dy = (y - st.y) / st.s;
          return [dx * cs + dy * sn, dy * cs - dx * sn];
        },
        floatOn(surface, draft = 1 / 3, animation) {
          foreground = surface;
          waterOffset = 62 - 140 * clamp(draft);
          flow = animation;
          return o.set();
        },
        draftAt() {
          if (!foreground ||
              !(hull.compareDocumentPosition(foreground.veil) & Node.DOCUMENT_POSITION_FOLLOWING)) return 0;
          const [x, top] = o.worldPoint(0, -80), [, bottom] = o.worldPoint(0, 63);
          return (bottom - foreground.surface(x)) / (bottom - top);
        },
        paddleOutside(actor, node) {
          const side = seatLayers.get(actor)?.paddleSide;
          const beforeHull = !!(node.compareDocumentPosition(hull) & Node.DOCUMENT_POSITION_FOLLOWING);
          return (side === "far") === beforeHull && root.contains(node) && !inside.contains(node) && !hull.contains(node);
        },
        set(p = {}) {
          Object.assign(st, p);
          if (foreground && p.y == null) st.y = foreground.surface(st.x) - waterOffset * st.s;
          root.setAttribute("transform", tf(st.x, st.y, st.s, st.rot));
          return o;
        },
        seats(n) {
          const half = w * (highSeats ? 0.33 : 0.36);
          return Array.from({ length: n }, (_, i) => ({
            x: n === 1 ? 0 : -half + 2 * half * i / (n - 1), y: highSeats ? -83 : -60,
          }));
        },
        // 让角色坐进船里（角色坐标改为船内坐标）
        seat(actor, i, n, s = 0.62) {
          if (typeof n === "number") {
            const p = o.seats(n)[i];
            o.inside.appendChild(actor.root);
            actor.mountBoat?.(o);
            return actor.set({ x: p.x, y: p.y, s, sit: true });
          }
          const { at = 0, count = Math.max(2, i + 1), scale, duration = 0.64, stepDown, paddleSide, raise } = n ?? {};
          if (stepDown) highSeats = true;
          return actor.sitOn(o, at, { index: i, count, scale, duration, stepDown, paddleSide, raise,
            face: bow > 0 ? "right" : "left" });
        },
        row(t0, t1, options = {}) {
          if (!(Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0)) throw new Error("boat.row expects t0 < t1");
          if (!programs.length) baseX = st.x;
          const { period = 1.38, speed = 83, dir = bow, sync = true, offset = 0.16, canoe = false } = options;
          if (!(period > 0 && speed > 0 && [1, -1].includes(dir))) throw new Error("Invalid boat.row period, speed or direction");
          bow = dir;
          auditHull ||= canoe;
          if (canoe) root.insertBefore(deck, inside);
          programs.push({ t0, t1, period, speed, dir, sync, offset, canoe });
          return o;
        },
        strokeAt(t, i) {
          const row = programs.find(({ t0, t1 }) => t >= t0 && t < t1);
          if (!row) return null;
          const phaseOffset = Array.isArray(row.offset) ? row.offset[i] ?? 0 : row.sync ? 0 : row.offset * i;
          return { phase: (t - row.t0) / row.period + phaseOffset, dir: row.dir, canoe: row.canoe };
        },
      };
      director.boat({
        evaluate(t) {
          if (flow) foreground.set({ ...flow, t });
          if (!programs.length) return;
          let position = baseX, rock = 0;
          for (const { t0, t1, period, speed, dir, canoe } of programs) {
            const dt = Math.min(t1 - t0, Math.max(0, t - t0));
            const w = 2 * Math.PI / period;
            const pulse = canoe ? 0.53 * (Math.sin(w * 0.4) - Math.sin(w * (0.4 - dt))) / w : 0.44 * Math.sin(w * dt) / w;
            position += dir * speed * (dt - pulse);
            if (t > t0 && t < t1) rock = 0.75 * Math.sin(w * dt) * Math.min(1, dt * 4, (t1 - t) * 4);
          }
          o.set({ x: position, rot: rock });
        },
        after() {
          if (foreground && (programs.length || seatLayers.size)) o.set({});
        },
        programs, boat: o, get auditHull() { return auditHull; },
      });
      return o.set({});
    },
    // 船桨 / 木棍类道具：不放进任何层，交给角色 kid.hold(K.paddle(), "R", {rot}) 拿在手里；原点在握把处
    paddle(len = 260, color = "#a8703f", topGrip = false) {
      const g = el("g", {});
      const top = topGrip ? -7 : -40;
      const shaft = el("rect", { x: -8, y: top, width: 16, height: len - top, rx: 8, fill: wash(color), ...stroke, stroke: ink(color), "stroke-width": 2.8 }, g);
      const handle = topGrip ? el("rect", { x: -17, y: -9, width: 34, height: 10, rx: 5, fill: wash(color),
        ...stroke, stroke: ink(color), "stroke-width": 2.4 }, g) : null;
      const blade = el("g", {}, g);
      contour(blade, `M-12 ${len - 18} C-32 ${len - 2} -37 ${len + 55} -21 ${len + 74}
        C-11 ${len + 92} 12 ${len + 90} 22 ${len + 73} C39 ${len + 48} 29 ${len - 5} 13 ${len - 17} Q0 ${len - 30} -12 ${len - 18} Z`,
        wash(shade(color, 0.28)), ink(color), 2.7);
      line(blade, `M-11 ${len + 2} Q-22 ${len + 27} -15 ${len + 59} M4 ${len + 20} Q12 ${len + 43} 5 ${len + 70}`,
        shade(color, 0.5), 1.5);
      return { g, shaft, handle, blade, kind: "paddle", len, color };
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
  function kidBounds(a) {
    const head = bboxOf(a.headNode), body = bboxOf(a.bodyNode);
    const x = Math.min(head.x, body.x), y = Math.min(head.y, body.y);
    return { x, y, w: Math.max(head.x + head.w, body.x + body.w) - x,
      h: Math.max(head.y + head.h, body.y + body.h) - y };
  }
  function check(t) {
    const isPerson = (a) => a.kind === "kid" || a.kind === "person";
    const shown = actors.filter((a) => a.root.isConnected && +(a.root.getAttribute("opacity") ?? 1) > 0.2);
    if (!shown.length && t > D * 0.15) note(`t=${t.toFixed(1)}s 画面里没有任何角色`);
    for (const a of shown) {
      const b = isPerson(a) ? kidBounds(a) : bboxOf(a.root);
      const nm = `${a.kind}${a.name ? "「" + a.name + "」" : ""}`;
      if (b.w < 2) continue;
      const vis = Math.max(0, Math.min(b.x + b.w, W) - Math.max(b.x, 0)) * Math.max(0, Math.min(b.y + b.h, H) - Math.max(b.y, 0)) / (b.w * b.h);
      if (vis < 0.6 && vis > 0 && !framing.allowExit(t, a))
        note(`t=${t.toFixed(1)}s ${nm} 有 ${(100 - vis * 100).toFixed(0)}% 在画面外`);
      const height = framing.minHeight > 0.1 ? bboxOf(a.root).h : b.h;
      if (isPerson(a) && height < H * framing.minHeight && vis > 0.5 && !framing.ignore(t, a))
        note(`t=${t.toFixed(1)}s ${nm} 人物占画面过小（高 ${(height / H * 100).toFixed(0)}%，要求至少 ${100 * framing.minHeight}%）`);
      if (isPerson(a) && a.headNode && a.headNode.getCTM) {
        const m = (director.tracks.get(a)?.active ? a.root : a.headNode).getCTM();
        const sx = Math.hypot(m.a, m.b), sy = Math.hypot(m.c, m.d);
        if (sx > 0 && sy > 0 && Math.abs(sx / sy - 1) > 0.08)
          note(`t=${t.toFixed(1)}s ${nm} 被非等比缩放（横 ${sx.toFixed(2)} / 竖 ${sy.toFixed(2)}，人物被拉长或压扁）：只能用 set({s}) 等比缩放，不要把角色放进 scale(x y) 不相等的组里`);
      }
      if (isPerson(a) && b.y + b.h * 0.35 > CAP_TOP && vis > 0.5) note(`t=${t.toFixed(1)}s ${nm} 的脸进入了底部歌词区（y>${Math.round(CAP_TOP)}），请把角色往上放`);
    }
    // 人物的头互相遮挡
    const kids = shown.filter(isPerson);
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const A = bboxOf(kids[i].headNode), B = bboxOf(kids[j].headNode);
      const ov = Math.max(0, Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x)) / Math.min(A.w, B.w);
      const ovy = Math.max(0, Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y)) / Math.min(A.h, B.h);
      if (ov > 0.3 && ovy > 0.3) note(`t=${t.toFixed(1)}s 人物「${kids[i].name}」和「${kids[j].name}」的头重叠太多，拉开距离`);
    }
  }

  // ---------------- 扩展角色 ----------------
  // kit：给扩展文件用的内部工具（画法、渐变、描边、节拍、自检登记）。扩展的角色对象要 actors.push(自己)。
  const kit = {
    W, H, D, PAL, svg, defs, layers, fx, el, grad, lerp, clamp, ease, span, rand, rng, shade, stroke, OUT, SW, tf,
    hex, mix, ink, paint, radial, wash, contour, line, oval, dot, patch, fabricPattern, glossEye, kidHair, kidHat, SKIN,
    envAt, wordAt, beatIndex, beatPhase, beatPulse, actors, kid, animal, kidPoses,
    rigData, cast: opt.cast || {}, paddleProp: scenery.paddle, director,
  };
  const EXTRA_ANIMALS = {}, PEOPLE = {}, FRIENDS = {}, RIG_KIDS = {};
  installRigKids(kit, RIG_KIDS);
  installAnimals(kit, EXTRA_ANIMALS);
  installPeople(kit, PEOPLE);
  installFriends(kit, FRIENDS);
  const personSvg = (role, spec = {}, layer = "mid") => {
    if (!Object.hasOwn(PEOPLE, role)) throw new Error(`K.personSvg 没有「${role}」（可用 ${Object.keys(PEOPLE).join(" ") || "无"}）`);
    return PEOPLE[role](spec, layer);
  };
  const person = (role, spec = {}, layer = "mid") => RIG_KIDS.person(role, spec, layer) ?? personSvg(role, spec, layer);
  const friend = (kind, spec = {}, layer = "mid") => {
    if (!Object.hasOwn(FRIENDS, kind)) throw new Error(`K.friend 没有「${kind}」（可用 ${Object.keys(FRIENDS).join(" ") || "无"}）`);
    return FRIENDS[kind](spec, layer);
  };

  const K = {
    person, personSvg, friend, roster: () => ({ animals: [...Object.keys(animalColors), ...Object.keys(EXTRA_ANIMALS)],
                                              people: [...new Set([...RIG_KIDS.roles, ...Object.keys(PEOPLE)])],
                                              friends: Object.keys(FRIENDS) }),
    W, H, D, PAL, svg, defs, layers, fx, el, grad, lerp, clamp, ease, span, rand, rng, shade, stroke, OUT,
    song: SONG, beats, tempo: SONG.tempo || 100, beatIndex, beatPhase, beatPulse, sing: envAt, wordAt, lineAt, capTop: CAP_TOP,
    camera(p = {}) { Object.assign(cam, p); applyCam(); },
    checkFraming(options) { Object.assign(framing, options); },
    kid: RIG_KIDS.kid, kidSvg: kid, kids: RIG_KIDS.looks, animal, ...scenery, ...effects, ...director.api, cast: opt.cast || {},
    // 按导演定好的角色表建角色（保证各段外观一致）：K.actor("mia")
    actor(id, layer = "mid") {
      const c = (opt.cast || {})[id];
      if (!c) throw new Error(`角色表里没有 ${id}（可用：${Object.keys(opt.cast || {}).join("、")}）`);
      if (c.type === "kid") return RIG_KIDS.kid({ ...c, name: id }, layer);
      if (c.type === "person") return person(c.role, { ...c, name: id }, layer);
      if (Object.hasOwn(FRIENDS, c.type)) return friend(c.type, { ...c, name: id }, layer);
      return animal(c.type, { ...c, name: id }, layer);
    },
  };
  applyCam();
  const update = build(K);
  if (typeof update !== "function") throw new Error("build(K) 必须返回 (t) => {...}");
  director.seal();
  await RIG_KIDS.ready();

  function renderAt(t) {
    t = Math.max(0, Math.min(D, t));
    director.evaluate(t);
    update(t);
    director.after(t);
    applyCam();
  }
  window.__kk = {
    renderAt,
    selfCheck(times) {
      issues.length = 0;
      const snapshots = (t) => {
        renderAt(t);
        return new Map([...director.tracks].map(([actor, track]) => [actor, track.rig.snapshot()]));
      };
      for (const t of times) {
        const dt = 0.055;
        const before = snapshots(t - dt), after = snapshots(t + dt), now = snapshots(t);
        check(t);
        physicsIssues(director, { before, now, after, t, dt }, note);
      }
      checkStrokes(director, snapshots, D, note);
      return issues.slice();
    },
  };
  const state = { t: 0 };
  const tl = window.__panelTl;
  if (tl) tl.to(state, { t: D, duration: D, ease: "none", onUpdate: () => renderAt(state.t) }, 0);
  window.addEventListener("hf-seek", (e) => { if (typeof e.detail?.time === "number") renderAt(e.detail.time); });
  renderAt(0);
}
