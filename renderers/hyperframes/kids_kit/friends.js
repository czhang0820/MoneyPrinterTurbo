// K.friend(kind, spec = {}, layer = "mid") · 有脸的物件、交通工具，尺寸为 s=1 的近似像素。
// 共享 set({x,y,s,rot,flip,opacity,hop,mouth,blink,expr,t})；rot 为度，hop 为本地像素，
// mouth/blink/opacity 为 0~1，expr: happy / surprised / sleepy / sad / excited。
// sing(t,gain=1) 按人声响度对口型。t 为秒，供雨滴、烟、蒸汽和烛火按时间运动。
// spec.color 接受 #RGB 或 #RRGGBB。动画参数可在 spec 中给初值，也可逐帧 set。
// 除下列注明外，原点为主体中心，宽×高不计附加特效。车辆、飞机、帆船默认朝左。
// star 160×156：spec.color，twinkle 0~1；moon 170×200：nightcap 布尔；sun 280×280：spin 度数。
// cloud 320×165：rain 0~1；rainbow 460×250：双云托住彩虹。两者原点均在主体中心。
// egg 150×225：sit / fall 0~1，可用 true/false；crack 0~1；sit=1 时臀部在本地 y=69。
// wall 385×170：原点为顶面中央，egg 放在其上时 y = wall.y - 69 * egg.s。
// bus 900×400：spec.riders 0~6，wheel（spin 别名）度数，doors/wipers/horn 0~1。
// train 480×375 + 每节约 296：原点为车头中心，spec.cars 0~8（默认 2），wheel/spin 度数，smoke 0~1。
// car 490×238：spec.color；firetruck 650×325；tractor 480×330。三者支持 wheel/spin 度数。
// airplane 620×310；rocket 190×330：火焰 flame 0~1；hotairballoon 350×485；sailboat 550×445。
// teapot 420×260：tip 0~1 向壶嘴倾倒，steam 0~1；clock 216×380：swing 度数，
// swing 的机械摆幅为 ±14°；hour/minute 是钟面的时、分（时针随分钟推进，默认 10:10）。
// cake 300×240：candles 0~10（默认 3），flame 0~1（默认 1，t 使其摇曳）。
// apple 200×230；banana 278×240；strawberry 195×242；ball 189×189。
// balloon 146×245：spec.color，原点在绳尾，可直接传给 kid.hold。
// book 330×226；bed 590×280：slots(n) 按床内从左至右返回 {x,y,s,rot,flip}，计入床的当前变换。
// slots 给出的点是小朋友臀部原点，和 kid.pose("sleep", phase).set(slot) 配合使用。
// spider_web 274×267：原点在网心，中央露珠带脸。

const EXPRESSIONS = {
  happy:     { eye: 1,    lid: 0,    brow: "M-14 -30 Q0 -37 13 -30", smile: "M-12 0 Q0 12 12 0", rest: 0.27 },
  surprised: { eye: 1.12, lid: 0,    brow: "M-14 -34 Q0 -45 13 -34", smile: "M-8 1 Q0 5 8 1",   rest: 0.66 },
  sleepy:    { eye: 0.91, lid: 0.62, brow: "M-14 -28 Q-1 -32 13 -27", smile: "M-9 1 Q0 8 9 1",   rest: 0 },
  sad:       { eye: 0.98, lid: 0.13, brow: "M-14 -26 Q0 -29 13 -37", smile: "M-10 8 Q0 -2 10 8", rest: 0 },
  excited:   { eye: 1.07, lid: 0,    brow: "M-14 -32 Q0 -42 13 -32", smile: "M-15 0 Q0 13 15 0", rest: 0.57 },
};
const BASE = { x: 0, y: 0, s: 1, rot: 0, flip: false, opacity: 1, hop: 0, mouth: 0, blink: 0, expr: "happy", t: 0 };
const finite = (value, fallback) => {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const unit = (value, fallback = 0) => Math.max(0, Math.min(1, finite(typeof value === "boolean" ? +value : value, fallback)));
const enabled = (value) => value === true || value === 1;
const count = (value, fallback, max) => Math.max(0, Math.min(max, Math.floor(finite(value, fallback))));
const turn = (value) => value % 360;
const cycle = (value) => value - Math.floor(value);
const angle = Math.PI / 180;

export function install(kit, registry) {
  const { el, tf, layers, contour, stroke, line, patch, oval, dot, glossEye, radial, wash, mix, ink, hex, envAt } = kit;
  const cream = "#fff3df", ivory = "#fff9ee", brown = "#714940";
  const fills = new Map();
  const blush = radial([[0, "#de777e", 0.76], [0.55, "#e58c91", 0.44], [1, "#efaaa3", 0]], {
    cx: 0.5, cy: 0.5, fx: 0.5, fy: 0.5, r: 0.5,
  });
  const color = (value, fallback) => typeof value === "string" && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value) ? hex(value) : fallback;
  function coat(c) {
    if (!fills.has(c)) fills.set(c, wash(c, 0.30, 0.24));
    return fills.get(c);
  }
  const softly = (c) => radial([[0, mix(c, cream, 0.45)], [0.53, c], [1, mix(c, "#a67062", 0.22)]]);
  const softShape = (g, d, c, w = 2.55) => contour(g, d, softly(c), ink(c), w);
  const shape = (g, d, c, w = 2.55) => contour(g, d, coat(c), ink(c), w);
  const ellipse = (g, x, y, rx, ry, c, w = 2.4) => el("ellipse", {
    cx: x, cy: y, rx, ry, fill: coat(c), ...stroke, stroke: ink(c), "stroke-width": w,
  }, g);
  const box = (g, x, y, width, height, rx, c, w = 2.5) => el("rect", {
    x, y, width, height, rx, fill: coat(c), ...stroke, stroke: ink(c), "stroke-width": w,
  }, g);
  const group = (g, x = 0, y = 0, s = 1, rot = 0) => el("g", { transform: tf(x, y, s, rot) }, g);
  const transform = (node, v) => node.setAttribute("transform", v);
  const opacity = (node, v) => node.setAttribute("opacity", v);
  const visible = (node, yes) => node.setAttribute("display", yes ? "inline" : "none");
  function highlight(g, d, width = 2.7, alpha = 0.64) {
    opacity(line(g, d, "#fff6df", width), alpha);
  }
  function crease(g, d, c, width = 1.6, alpha = 0.53) {
    opacity(line(g, d, ink(c), width), alpha);
  }
  function sparkle(g, x, y, size, c) {
    const s = group(g, x, y, size);
    patch(s, "M0 -12 Q2 -2 9 0 Q2 2 0 12 Q-2 2 -9 0 Q-2 -2 0 -12 Z", c);
    return s;
  }

  function face(parent, x, y, size, spacing = 25) {
    const g = group(parent, x, y, size);
    const eyes = [-1, 1].map((side) => {
      oval(g, side * (spacing + 12), 17, 19, 12, blush);
      opacity(line(g, `M${side * (spacing + 10)} 20 l2 -3 m3 4 l2 -3 m3 3 l2 -3`, "#bf6b73", 1.03), 0.36);
      const lashes = group(g, side * spacing, 0);
      const open = group(lashes);
      glossEye(open, 0, 0, 0.92, "#80523e", -1);
      const shut = line(lashes, "M-14 -1 Q-2 10 13 0 M-12 1 L-16 -2", "#5f3b33", 2.5);
      const brow = line(lashes, EXPRESSIONS.happy.brow, "#805748", 2.2);
      if (side === 1) transform(brow, "scale(-1 1)");
      return { open, shut, brow };
    });
    const mouth = group(g, 0, 25);
    const smile = line(mouth, EXPRESSIONS.happy.smile, brown, 2.5);
    const singing = group(mouth);
    const cavity = el("path", { fill: "#58303b", ...stroke, stroke: brown, "stroke-width": 1.65 }, singing);
    opacity(oval(singing, 0, 11.5, 8.1, 4.5, coat("#e5919d")), 0.94);
    opacity(line(singing, "M-4 11 Q0 9 3 10", "#fac2b9", 1.3), 0.6);
    let previous, previousBlink, previousMouth;
    return (expr, blink, amount) => {
      const pose = EXPRESSIONS[expr];
      const b = Math.max(blink, pose.lid);
      if (pose !== previous) {
        for (const eye of eyes) eye.brow.setAttribute("d", pose.brow);
        smile.setAttribute("d", pose.smile);
        cavity.setAttribute("d", expr === "surprised" ? "M-10 8 C-10 -7 10 -7 10 8 C10 22 -10 22 -10 8 Z"
          : "M-15 0 Q0 5 15 0 C13 13 7 19 0 18 C-7 18 -13 13 -15 0 Z");
      }
      if (b !== previousBlink || pose !== previous) {
        for (const eye of eyes) {
          transform(eye.open, `scale(${pose.eye} ${pose.eye * (1 - 0.76 * b)})`);
          opacity(eye.open, b < 0.84 ? 1 : 0);
          opacity(eye.shut, b < 0.84 ? 0 : 1);
        }
      }
      const m = Math.max(pose.rest, amount);
      if (m !== previousMouth || pose !== previous) {
        transform(singing, `scale(${0.83 + 0.17 * m} ${0.42 + 0.68 * m})`);
        opacity(singing, m > 0.07 ? 1 : 0);
        opacity(smile, m > 0.07 ? 0 : 1);
      }
      previous = pose;
      previousBlink = b;
      previousMouth = m;
    };
  }

  function register(kind, design, controls = {}) {
    registry[kind] = (spec, layer) => {
      if (!spec || typeof spec !== "object") spec = {};
      const root = el("g", {}, layers[layer] || layer);
      const rig = design(root, spec);
      const state = { ...BASE };
      const keys = Object.keys(controls);
      let lastTransform, lastOpacity, lastMotion;
      function apply(p) {
        for (const key of ["x", "y", "rot", "hop"]) {
          if (Object.hasOwn(p, key)) state[key] = finite(p[key], state[key]);
        }
        if (Object.hasOwn(p, "t")) state.t = Math.max(-1e6, Math.min(1e6, finite(p.t, state.t)));
        if (Object.hasOwn(p, "s")) state.s = Math.max(0, finite(p.s, state.s));
        if (Object.hasOwn(p, "flip")) state.flip = enabled(p.flip);
        for (const key of ["opacity", "blink", "mouth"]) {
          if (Object.hasOwn(p, key)) state[key] = unit(p[key], state[key]);
        }
        if (Object.hasOwn(p, "expr")) state.expr = Object.hasOwn(EXPRESSIONS, p.expr) ? p.expr : "happy";
        for (const key of keys) {
          if (key === "wheel" && !Object.hasOwn(p, key) && Object.hasOwn(p, "spin")) {
            state.wheel = controls.wheel(p.spin, state.wheel);
          } else if (Object.hasOwn(p, key)) {
            state[key] = controls[key](p[key], state[key]);
          }
        }
      }
      for (const key of keys) state[key] = controls[key]();
      apply(spec);
      const actor = {
        kind, name: spec.name ?? kind, root,
        set(p = {}) { if (p && typeof p === "object") apply(p); return actor.draw(); },
        sing(t, gain = 1) {
          const time = Math.max(-1e6, Math.min(1e6, finite(t, 0)));
          return actor.set({ t: time, mouth: unit(envAt(time) * 1.3 * finite(gain, 1)) });
        },
        draw() {
          const y = state.y - state.hop * state.s;
          const tr = tf(state.x, Number.isFinite(y) ? y : state.y, state.s, turn(state.rot), state.flip);
          if (tr !== lastTransform) { transform(root, tr); lastTransform = tr; }
          if (state.opacity !== lastOpacity) { opacity(root, state.opacity); lastOpacity = state.opacity; }
          rig.face(state.expr, state.blink, state.mouth);
          if (rig.move) {
            const next = rig.motionKeys.map((key) => state[key]);
            if (!lastMotion || next.some((v, i) => v !== lastMotion[i])) rig.move(state);
            lastMotion = next;
          }
          return actor;
        },
      };
      if (rig.slots) actor.slots = (n) => rig.slots(n, state);
      kit.actors.push(actor);
      return actor.draw();
    };
  }
  const degree = (v, fallback = 0) => turn(finite(v, fallback));
  const wheelControls = { wheel: degree };

  function starPath(radius, inner) {
    const points = Array.from({ length: 10 }, (_, i) => {
      const r = i % 2 ? inner : radius;
      return [Math.sin(i * Math.PI / 5) * r, -Math.cos(i * Math.PI / 5) * r];
    });
    const between = (a, b) => a.map((v, k) => Math.round(v * 0.83 + b[k] * 0.17)).join(" ");
    return points.map((p, i) => {
      const start = between(p, points[(i + 9) % 10]);
      const end = between(p, points[(i + 1) % 10]);
      return `${i === 0 ? "M" : "L"}${start} Q${p.map(Math.round).join(" ")} ${end}`;
    }).join(" ") + " Z";
  }
  function halo(g, size, c) {
    return oval(g, 0, 0, size, size, radial([[0, c, 0.86], [0.55, c, 0.43], [1, c, 0]], {
      cx: 0.5, cy: 0.5, fx: 0.5, fy: 0.5, r: 0.5,
    }));
  }

  register("star", (g, spec) => {
    const c = color(spec.color, "#f5cf6c");
    const glow = halo(g, 133, mix(c, "#fff5c1", 0.5));
    const stars = group(g);
    sparkle(stars, -87, -47, 0.88, ivory);
    sparkle(stars, 91, 28, 0.79, "#fff3be");
    sparkle(stars, 61, -72, 0.43, ivory);
    softShape(g, starPath(87, 45), c);
    highlight(g, "M-46 -21 L-29 -24 Q-23 -27 -19 -34 L-6 -65 M-59 -12 L-65 -11", 3.3);
    return { face: face(g, 0, -3, 0.66), motionKeys: ["twinkle"], move({ twinkle }) {
      opacity(glow, 0.16 + twinkle * 0.84);
      opacity(stars, twinkle);
      transform(stars, `scale(${0.86 + twinkle * 0.17})`);
    } };
  }, { twinkle: unit });

  register("moon", (g) => {
    softShape(g, "M45 -102 C-37 -133 -108 -51 -91 25 C-79 91 -10 119 54 96 Q81 85 88 64 Q91 54 78 58 C20 79 -23 32 -16 -12 C-12 -52 15 -78 45 -91 Q57 -97 45 -102 Z", "#f3dca0");
    highlight(g, "M19 -101 C-43 -106 -80 -55 -81 -10 M-80 0 L-78 8", 3.7);
    ellipse(g, -53, 51, 11, 8, "#e7bf8c", 1.1);
    ellipse(g, -38, 67, 5, 4, "#e7bf8c", 0.95);
    const expression = face(g, -46, 8, 0.66, 23);
    const cap = group(g);
    shape(cap, "M-69 -78 C-45 -116 -9 -136 30 -135 C54 -134 79 -125 92 -105 Q95 -95 87 -95 C65 -110 42 -103 31 -88 L19 -62 Z", "#a39abc");
    highlight(cap, "M-44 -102 C-23 -121 13 -131 35 -126 M47 -125 L54 -122");
    for (const [x, y, s] of [[-26, -104, 0.52], [12, -115, 0.61], [51, -115, 0.40]]) sparkle(cap, x, y, s, "#fbe7ba");
    shape(cap, "M-72 -81 Q-29 -93 26 -73 Q35 -67 29 -55 Q24 -47 15 -52 Q-33 -67 -70 -59 Q-81 -59 -80 -70 Q-79 -78 -72 -81 Z", "#dfd5e3");
    highlight(cap, "M-70 -73 Q-28 -83 15 -66", 2.5);
    ellipse(cap, 92, -96, 12, 12, "#f6dfb2", 1.7);
    return { face: expression, motionKeys: ["nightcap"], move({ nightcap }) {
      visible(cap, nightcap);
    } };
  }, { nightcap: enabled });

  register("sun", (g) => {
    halo(g, 166, "#ffe59a");
    const rays = group(g);
    for (let i = 0; i < 12; i++) {
      const ray = group(rays, 0, 0, 1, i * 30);
      const dy = i % 2 === 0 ? 8 : 0;
      shape(ray, `M-14 -98 Q-16 -116 -5 ${-135 - dy} Q0 ${-143 - dy} 6 ${-135 - dy} Q16 -116 14 -99 Q1 -92 -14 -98 Z`, i % 2 ? "#f3bd66" : "#f4cc70", 2);
      highlight(ray, `M-3 -109 Q-3 -120 0 ${-132 - dy}`, 1.8);
    }
    oval(g, 0, 0, 91, 91, softly("#f6cd70"), true).setAttribute("stroke-width", 2.55);
    highlight(g, "M-69 -42 C-58 -62 -33 -78 -8 -80 M4 -80 L12 -79", 4.1);
    return { face: face(g, 0, -4, 1.2), motionKeys: ["spin"], move({ spin }) { transform(rays, `rotate(${spin})`); } };
  }, { spin: degree });

  function cloudPuff(g, c) {
    shape(g, "M-116 60 C-152 59 -173 34 -159 8 C-153 -7 -139 -15 -123 -16 C-118 -46 -90 -62 -61 -55 C-43 -94 -1 -104 27 -84 C42 -74 51 -60 54 -47 C89 -66 122 -44 128 -17 C152 -11 166 7 164 29 C161 51 143 64 102 65 Z", c);
    highlight(g, "M-144 21 Q-139 -1 -116 -4 Q-110 -37 -78 -44 M-51 -63 Q-18 -96 15 -78 M22 -73 L29 -67", 3.7);
    crease(g, "M-119 44 Q-104 50 -91 49 M111 45 Q133 43 142 31", c, 2);
  }
  register("cloud", (g) => {
    const rainGroup = group(g);
    const drops = Array.from({ length: 9 }, (_, i) => {
      const drop = group(rainGroup);
      shape(drop, "M0 -11 C-3 -4 -8 3 -7 8 C-5 15 6 15 7 7 C8 3 3 -5 0 -11 Z", "#91bedb", 1.38);
      highlight(drop, "M-3 4 Q-4 8 -1 10", 1.4, 0.85);
      return drop;
    });
    cloudPuff(g, "#eef0f5");
    return { face: face(g, 0, -3, 1.18), motionKeys: ["rain", "t"], move({ rain, t }) {
      visible(rainGroup, rain > 0);
      if (!rain) return;
      for (let i = 0; i < drops.length; i++) {
        const p = cycle(t * 0.93 + i * 0.37);
        transform(drops[i], tf(-125 + i * 31 - p * 13, 67 + 105 * p, 0.65 + 0.34 * rain, 13));
        opacity(drops[i], rain * Math.min(1, p * 6, (1 - p) * 5));
      }
    } };
  }, { rain: unit });

  register("rainbow", (g) => {
    const bands = ["#e99a91", "#efb17c", "#f4d175", "#a5bd8c", "#8cb9cc", "#ac9bc3"];
    const arc = (rx, ry) => `M${-rx} 77 A${rx} ${ry} 0 0 1 ${rx} 77`;
    contour(g, "M-225 77 A225 208 0 0 1 225 77 H111 A111 94 0 0 0 -111 77 Z", "#be9a87", "#ae8c7b", 1.6);
    bands.forEach((c, i) => line(g, arc(215 - i * 18.8, 198 - i * 18.8), coat(c), 19));
    highlight(g, "M-171 -34 Q-126 -98 -63 -113 M-53 -116 L-45 -118", 3.5);
    cloudPuff(group(g, -172, 84, 0.39), "#f6f1ed");
    cloudPuff(group(g, 172, 84, 0.39), "#f6f1ed");
    return { face: face(g, 0, -78, 0.85, 24) };
  });

  register("egg", (g) => {
    const pose = group(g);
    const arms = [], legs = [];
    for (const side of [-1, 1]) {
      const arm = group(pose, side * 58, 2);
      transform(arm, `translate(${side * 58} 2) scale(${side} 1)`);
      const armPose = group(arm);
      shape(armPose, "M-5 -9 Q13 -14 22 1 L34 19 Q44 17 47 25 Q47 35 36 36 Q28 36 24 29 L8 16 Q-1 14 -5 -9 Z", "#e7b78f");
      crease(armPose, "M29 25 Q29 22 33 22 M37 31 L40 28", "#b26856", 1.3);
      arms.push(armPose);
      const leg = group(pose, side * 23, 63);
      transform(leg, `translate(${side * 23} 63) scale(${side} 1)`);
      const legPose = group(leg);
      shape(legPose, "M-9 -6 Q0 -9 8 -4 L11 24 Q14 32 4 34 Q-8 37 -8 27 Z", "#e3ac82");
      shape(legPose, "M-8 24 Q3 29 11 24 L23 26 Q32 30 30 37 Q29 42 16 43 L-6 42 Q-13 40 -12 34 Z", "#82a5a1");
      highlight(legPose, "M-6 33 Q6 36 22 32", 2.1);
      legs.push(legPose);
    }
    softShape(pose, "M0 -116 C37 -116 64 -66 71 -27 C84 33 63 70 1 73 C-54 74 -82 41 -74 -13 C-70 -50 -40 -116 0 -116 Z", "#fae4be");
    highlight(pose, "M-50 -43 C-43 -68 -26 -91 -9 -100 M-54 -32 L-56 -25", 4);
    shape(pose, "M-68 33 Q-49 42 -30 42 Q0 52 30 42 Q52 41 67 30 Q57 66 26 70 Q-33 82 -57 59 Q-65 48 -68 33 Z", "#95b2ab", 2.2);
    shape(pose, "M0 51 Q-12 44 -21 45 Q-25 51 -21 59 Q-14 62 0 56 Q13 62 22 58 Q24 51 21 45 Q10 45 0 51 Z", "#db8b83", 1.8);
    ellipse(pose, 0, 53, 5.5, 5.4, "#e9a29a", 1.2);
    const fissures = group(pose);
    const fracture = line(fissures, "M23 -106 L12 -87 L30 -76 L18 -62 L32 -52 M18 -62 L7 -69 L-3 -63", "#a8735f", 2.3);
    fracture.setAttribute("pathLength", 1);
    fracture.setAttribute("stroke-dasharray", 1);
    return { face: face(pose, 0, -13, 1.06), motionKeys: ["sit", "fall", "crack"], move({ sit, fall, crack }) {
      transform(pose, `translate(${25 * fall} ${26 * fall}) rotate(${79 * fall} 0 61)`);
      arms.forEach((arm, i) => transform(arm, `rotate(${sit * 12 - fall * (i ? 104 : 136)})`));
      legs.forEach((leg, i) => transform(leg, `translate(0 ${-4 * sit}) rotate(${-sit * (i ? 39 : 46) - fall * (i ? 21 : 49)})`));
      fracture.setAttribute("stroke-dashoffset", 1 - crack);
      opacity(fissures, crack ? 0.88 : 0);
    } };
  }, { sit: unit, fall: unit, crack: unit });

  register("wall", (g) => {
    box(g, -189, 4, 378, 165, 10, "#e7c09e");
    const bricks = ["#d7947e", "#dda58a", "#d48a78", "#e6af93", "#d79d85"];
    for (let row = 0; row < 3; row++) {
      const widths = row === 1 ? [51, 87, 85, 87, 50] : [86, 91, 88, 95];
      let x = -180;
      widths.forEach((w, i) => {
        box(g, x, 20 + row * 48, w - 4, 43, 5, bricks[(i + row * 2) % bricks.length], 1.5);
        highlight(g, `M${x + 8} ${26 + row * 48} h${w - 23}`, 2, 0.47);
        x += w;
      });
    }
    box(g, -194, -9, 388, 30, 10, "#deb295");
    highlight(g, "M-181 -1 Q-44 -6 164 -1", 3.1);
    // 浅色抹灰形成脸所在的连续表面。
    shape(g, "M-65 56 Q-53 42 -22 45 L43 46 Q69 47 73 70 L73 110 Q69 130 44 133 L-43 134 Q-70 132 -73 107 L-73 77 Q-72 64 -65 56 Z", "#eab8a1", 1.45);
    return { face: face(g, 0, 83, 0.89) };
  });

  const glass = "#a6ccd9", rubber = "#6d605e", hub = "#b8aba5";
  function windowBox(g, x, y, w, h, r = 12) {
    const pane = box(g, x, y, w, h, r, glass, 2.35);
    highlight(g, `M${x + 9} ${y + h * 0.47} l${w * 0.28} ${-h * 0.34} M${x + 15} ${y + h * 0.51} l${w * 0.19} ${-h * 0.22}`, 2.9, 0.76);
    return pane;
  }
  function tire(g, x, y, r, c = hub) {
    const wheel = group(g, x, y, r / 50);
    ellipse(wheel, 0, 0, 50, 50, rubber, 2.75);
    ellipse(wheel, 0, 0, 37, 37, "#80736d", 1.7);
    const rim = group(wheel);
    ellipse(rim, 0, 0, 28, 28, c, 2);
    for (let i = 0; i < 6; i++) {
      const spoke = group(rim, 0, 0, 1, i * 60);
      line(spoke, "M-4 -43 Q0 -45 4 -43", "#a0978d", 2);
      ellipse(spoke, 0, -17, 3.7, 5, mix(c, "#675653", 0.58), 0.95);
    }
    ellipse(rim, 0, 0, 8.5, 8.5, mix(c, cream, 0.37), 1.4);
    highlight(wheel, "M-42 -15 Q-37 -32 -23 -40", 2, 0.53);
    return rim;
  }
  const spinWheels = (wheels, degrees) => {
    for (const rim of wheels) transform(rim, `rotate(${degrees})`);
  };
  function movingWheels(expression, wheels) {
    return { face: expression, motionKeys: ["wheel"], move({ wheel }) { spinWheels(wheels, wheel); } };
  }
  function passenger(g, x, y, i) {
    const head = group(g, x, y, 0.72);
    const skin = [kit.SKIN.peach, kit.SKIN.honey, kit.SKIN.warm, kit.SKIN.brown][i % 4];
    const hair = ["#523932", "#45302c", "#6d4537"][i % 3];
    const hairStyle = ["short", "bun", "pigtails", "curly", "spiky", "ponytail"][i];
    kit.kidHair(group(head, 0, 47, 0.34), hairStyle, hair, "#d99091", true);
    shape(head, "M-35 30 Q-32 12 -15 10 H17 Q32 10 37 30 Z", ["#cf9691", "#eac879", "#a8b99a", "#ad9abb"][i % 4], 1.55);
    ellipse(head, -30, -9, 6, 8, skin, 1.1);
    ellipse(head, 30, -9, 6, 8, skin, 1.1);
    ellipse(head, 0, -14, 31, 33, skin, 1.45);
    kit.kidHair(group(head, 0, 55, 0.32), hairStyle, hair, "#d99091", false);
    face(head, 0, -11, 0.44)(i % 2 ? "excited" : "happy", 0, 0);
  }

  register("bus", (g, spec) => {
    const shell = group(g);
    const yellow = "#edbf61", golden = "#d89347";
    shape(shell, "M-442 69 L-434 21 Q-431 5 -407 -2 L-384 -96 Q-374 -154 -318 -157 L356 -157 Q415 -156 433 -111 L449 83 Q450 135 408 139 L-416 139 Q-449 138 -449 108 Z", yellow, 3.5);
    shape(shell, "M-429 87 Q-206 97 436 85 L438 113 Q433 131 406 132 H-417 Q-436 132 -437 112 Z", golden, 2.65);
    box(shell, -447, 102, 73, 26, 10, "#beaaa0", 2.75);
    box(shell, 396, 103, 55, 24, 9, "#beaaa0", 2.6);
    highlight(shell, "M-367 -132 Q-344 -147 -314 -147 H350 Q379 -147 396 -137", 5.2);
    for (const x of [-331, -308, 350, 373]) {
      ellipse(shell, x, -137, 6.8, 4.5, "#e5a36c", 1.15);
    }
    crease(shell, "M-136 15 H405 M-135 24 H405 M-134 74 H405", golden, 3.5, 0.86);
    // 驾驶窗和雨刷位于车头，乘客只使用后排六个窗格。
    shape(shell, "M-395 -19 L-377 -92 Q-369 -119 -350 -123 H-278 Q-272 -123 -272 -115 V-20 Q-272 -13 -280 -13 H-389 Q-397 -13 -395 -19 Z", glass, 2.65);
    highlight(shell, "M-378 -38 L-358 -85 M-371 -38 L-350 -77", 3.4);
    const wipers = [-358, -316].map((x) => {
      const wiper = group(shell, x, -21);
      line(wiper, "M0 0 L5 -30", "#756965", 3.1);
      line(wiper, "M-1 -44 L9 -18", "#67554b", 4.5);
      dot(shell, x, -21, 4, "#736155");
      return [wiper, x];
    });
    const riders = count(spec.riders, 0, 6);
    for (let i = 0; i < 6; i++) {
      const x = -140 + 91 * i;
      windowBox(shell, x, -120, 77, 101);
      if (i < riders) passenger(shell, x + 38.5, -52, i);
      highlight(shell, `M${x + 9} -108 h53`, 2.1);
    }
    box(shell, -260, -121, 107, 222, 14, "#b47d54", 2.75);
    const doorway = el("svg", { x: -258, y: -119, width: 103, height: 218, viewBox: "0 0 103 218", overflow: "hidden" }, shell);
    box(doorway, 0, 0, 103, 218, 10, "#8e7767", 1.95);
    for (let i = 1; i <= 3; i++) line(doorway, `M6 ${146 + i * 16} H97`, "#c0a594", 5);
    const doorPanels = [0, 51.5].map((x) => {
      const panel = group(doorway, x, 0);
      box(panel, 0, 0, 51.5, 218, 6.5, "#e7ab55", 1.9);
      windowBox(panel, 7, 10, 37, 115, 7);
      line(panel, "M15 147 h21", "#95664c", 3.4);
      return panel;
    });
    const lamp = ellipse(shell, -420, 47, 18, 12, "#ffdf8b");
    const beam = oval(shell, -425, 47, 43, 35, radial([[0, "#fff2b0", 0.95], [0.58, "#fff2b0", 0.38], [1, "#fff2b0", 0]]));
    highlight(shell, "M-429 44 L-420 41", 3);
    ellipse(shell, 422, -10, 11, 14, "#d6897c", 1.8);
    for (const x of [-290, 303]) {
      shape(shell, `M${x - 77} 129 Q${x - 76} 72 ${x} 71 Q${x + 71} 72 ${x + 76} 129 Z`, "#b58b66", 2.2);
      highlight(shell, `M${x - 57} 104 Q${x - 39} 79 ${x} 79`, 3);
    }
    const wheels = [-290, 303].map((x) => tire(g, x, 130, 64));
    return { face: face(shell, -351, 28, 1.24, 24), motionKeys: ["wheel", "doors", "wipers", "horn"], move({ wheel, doors, wipers: sweep, horn }) {
      spinWheels(wheels, wheel);
      transform(shell, `translate(0 ${-12 * horn}) rotate(${horn * 1.35} 0 120)`);
      doorPanels.forEach((panel, i) => transform(panel, `translate(${i ? 51.5 + 39 * doors : -39 * doors} 0)`));
      for (const [wiper, x] of wipers) transform(wiper, tf(x, -21, 1, 52 - 111 * sweep));
      opacity(beam, horn);
      opacity(lamp, 0.83 + horn * 0.17);
    } };
  }, { ...wheelControls, doors: unit, wipers: unit, horn: unit });

  function puffs(g, n, c) {
    const plume = group(g);
    const fill = radial([[0, mix(c, ivory, 0.24), 0.94], [0.64, c, 0.80], [1, c, 0.09]]);
    const nodes = Array.from({ length: n }, () => {
      const node = group(plume);
      patch(node, "M-22 10 C-32 1 -23 -10 -14 -11 Q-14 -22 -3 -25 Q8 -28 15 -17 C29 -20 36 -10 33 0 Q43 11 29 20 Q22 24 9 21 Q-3 25 -11 19 Q-21 20 -22 10 Z", fill);
      return node;
    });
    return { plume, nodes };
  }
  function drawPuffs({ plume, nodes }, t, amount, x, y, dx, dy) {
    visible(plume, amount > 0);
    if (!amount) return;
    for (let i = 0; i < nodes.length; i++) {
      const p = cycle(t * 0.69 + i / nodes.length);
      const curl = Math.sin(p * 7 + i * 0.59);
      transform(nodes[i], tf(x + dx * p + 12 * p * curl, y + dy * p, 0.39 + p * (1.05 + curl * 0.23), 30 * curl));
      opacity(nodes[i], amount * Math.min(1, p * 12) * (1 - p) ** 0.7);
    }
  }

  register("train", (g, spec) => {
    const smoke = puffs(g, 6, "#d5c7c5");
    const wheels = [];
    const cars = count(spec.cars, 2, 8);
    const liveries = ["#e1af70", "#9bb7ab", "#c99eae", "#a2afcb"];
    for (let i = cars - 1; i >= 0; i--) {
      const c = liveries[i % liveries.length];
      const car = group(g, 356 + i * 296, 0);
      box(car, -171, 91, 92, 17, 7, "#a98679");
      shape(car, "M-144 -63 Q-145 -80 -125 -83 H120 Q142 -83 144 -64 L147 107 H-147 Z", c, 3);
      box(car, -155, 90, 310, 22, 10, mix(c, brown, 0.26));
      box(car, -151, -91, 302, 25, 12, mix(c, brown, 0.18), 2.7);
      for (const x of [-109, -33, 43]) windowBox(car, x, -49, 65, 75, 12);
      highlight(car, "M-133 -79 H123 M-129 51 H127", 3.2);
      crease(car, "M-119 64 H119", c, 2.3);
      for (const x of [-88, 88]) wheels.push(tire(car, x, 126, 42));
    }
    const blue = "#86aeb9", red = "#ca8578";
    box(g, -232, 63, 434, 61, 15, red, 3.05);
    shape(g, "M-27 70 V-105 Q-23 -138 15 -138 H153 Q184 -137 189 -105 V71 Z", "#82aa9a", 3.2);
    box(g, -44, -143, 248, 30, 14, "#8e7770", 3.15);
    highlight(g, "M-26 -133 H184", 3.7);
    windowBox(g, 80, -99, 84, 79, 14);
    box(g, -203, -65, 272, 145, 56, blue, 3.2);
    shape(g, "M-214 -54 Q-201 -73 -167 -73 Q-140 -66 -136 -33 V44 Q-141 76 -171 79 Q-204 76 -216 54 Z", "#a2bbc5", 2.55);
    box(g, -156, -129, 43, 66, 9, red, 2.7);
    box(g, -171, -156, 70, 35, 11, "#8e7770", 2.8);
    highlight(g, "M-164 -142 H-111 M-125 -115 V-75", 3);
    ellipse(g, -201, -61, 18, 17, "#edca7d", 2.1);
    highlight(g, "M-115 -54 H42 M-88 51 H38", 3.8);
    shape(g, "M-206 93 Q-218 94 -247 126 Q-250 135 -239 137 H-150 L-137 112 L-144 92 Z", "#d19b85", 2.4);
    for (const x of [-218, -195, -172]) crease(g, `M${x} 128 l19 -22`, "#995c51", 3.7, 0.72);
    for (const [x, r] of [[-111, 49], [10, 57], [132, 51]]) wheels.push(tire(g, x, 128, r, "#d6a192"));
    return { face: face(g, -84, -12, 1.23, 26), motionKeys: ["wheel", "smoke", "t"], move({ wheel, smoke: amount, t }) {
      spinWheels(wheels, wheel);
      drawPuffs(smoke, t, amount, -135, -156, 143, -116);
    } };
  }, { ...wheelControls, smoke: unit });

  register("car", (g, spec) => {
    const c = color(spec.color, "#9abeb0");
    shape(g, "M-233 48 Q-245 33 -234 12 Q-216 -20 -155 -27 L-121 -76 Q-93 -119 -42 -125 Q21 -134 76 -115 Q117 -100 151 -44 L206 -23 Q239 -9 247 23 L244 52 Q241 69 218 71 H-213 Q-235 70 -233 48 Z", c, 3);
    shape(g, "M-141 -34 L-113 -73 Q-84 -111 -38 -114 Q33 -124 74 -104 Q101 -91 136 -44 Q139 -38 129 -37 Z", glass, 2.5);
    highlight(g, "M-113 -61 Q-85 -102 -43 -103 M39 -104 Q72 -99 90 -82 M-215 4 Q-200 -10 -170 -13", 3.6);
    line(g, "M-5 -113 L-15 -37", ink(c), 4.7);
    crease(g, "M-16 -33 Q-23 2 -19 51 H117 Q130 35 137 10 L137 -34", c, 2, 0.76);
    line(g, "M86 -18 h25", ink(c), 3.8);
    ellipse(g, -224, 25, 17, 12, "#ffdc8c", 2);
    ellipse(g, 228, 4, 13, 11, "#d88e87", 2);
    box(g, -243, 51, 56, 15, 7, "#bcaca0", 2);
    const wheels = [-151, 150].map((x) => tire(g, x, 57, 48));
    return movingWheels(face(g, -70, 7, 0.98, 24), wheels);
  }, wheelControls);

  register("firetruck", (g) => {
    const red = "#d98277";
    box(g, -327, 57, 650, 47, 13, "#a97a72", 3);
    box(g, -100, -91, 414, 166, 23, red, 3.05);
    box(g, -74, -76, 122, 113, 10, "#c89984");
    box(g, -55, -62, 86, 75, 9, "#e2b396", 1.8);
    for (let j = 0; j < 5; j++) crease(g, `M-47 ${-52 + j * 11} h69`, "#bf8d7c", 1.8, 0.77);
    ellipse(g, 121, -8, 47, 47, "#ba8273");
    for (const r of [36, 27, 18]) {
      el("circle", { cx: 121, cy: -8, r, fill: "none", stroke: "#e7b3a0", "stroke-width": 3 }, g);
    }
    line(g, "M133 5 Q162 32 185 8", "#e7b3a0", 4.2);
    box(g, 189, -66, 101, 103, 11, "#d6a190");
    box(g, 211, -36, 58, 15, 7, "#e7bf9a", 1.5);
    const ladder = group(g, 96, -113, 1, -5);
    for (let i = 0; i < 12; i++) box(ladder, -204 + i * 35, -12, 11, 37, 4, "#baaaa1", 1.36);
    for (const y of [-17, 22]) box(ladder, -219, y, 442, 13, 5, "#c9b8ac", 1.9);
    shape(g, "M-311 70 L-315 -33 L-294 -105 Q-284 -133 -252 -135 H-149 Q-109 -133 -104 -97 V69 Z", red, 3.2);
    shape(g, "M-304 -29 L-281 -95 Q-274 -116 -251 -117 H-180 L-183 -29 Z", glass, 2.5);
    windowBox(g, -168, -114, 47, 86, 8);
    highlight(g, "M-287 -52 L-273 -95 M-309 11 H-297 M-165 -127 H-142", 3.2);
    box(g, -252, -155, 82, 19, 6, "#8f7b6f", 1.8);
    box(g, -232, -183, 41, 29, 12, "#db9486", 2.2);
    highlight(g, "M-221 -174 q9 -7 19 0", 3.1);
    ellipse(g, -305, 43, 16, 11, "#f4d998", 2.15);
    ellipse(g, 310, 51, 9, 13, "#f0bc82", 1.9);
    crease(g, "M-99 50 H300", "#f7dfad", 3.6);
    const wheels = [-204, 130, 252].map((x) => tire(g, x, 95, 47));
    return movingWheels(face(g, -234, 12, 1.14), wheels);
  }, wheelControls);

  register("tractor", (g) => {
    const green = "#a0b48a", dark = "#748d73";
    box(g, -209, 15, 404, 64, 14, dark, 3);
    shape(g, "M-21 39 L4 -94 Q8 -118 31 -120 H130 Q154 -120 165 -93 L195 39 Z", green, 3.05);
    shape(g, "M15 -33 L30 -95 Q34 -103 46 -103 H118 Q130 -102 136 -91 L155 -35 Z", glass, 2.5);
    highlight(g, "M28 -48 L43 -91 M68 -93 L56 -75", 3);
    box(g, -5, -132, 175, 20, 10, dark);
    box(g, -115, -116, 24, 75, 5, "#8d7a70", 2.15);
    box(g, -125, -125, 43, 14, 6, "#ae9787", 2.05);
    shape(g, "M-231 -2 Q-242 -7 -239 -39 Q-236 -65 -206 -65 H-46 Q-20 -64 -19 -38 V20 H-210 Q-231 19 -231 -2 Z", green, 3.1);
    highlight(g, "M-223 -51 Q-214 -57 -202 -57 H-54", 4.1);
    for (let i = 0; i < 4; i++) crease(g, `M${-88 + 11 * i} -31 v30`, green, 2.4, 0.79);
    ellipse(g, -231, -22, 14, 12, "#f2d48c", 2);
    shape(g, "M21 52 Q27 -30 122 -35 Q199 -35 230 36 L207 47 Q180 -11 121 -11 Q59 -10 43 55 Z", dark, 2.65);
    const wheels = [tire(g, -155, 81, 49, "#ddbc72"), tire(g, 125, 73, 91, "#dec27d")];
    return movingWheels(face(g, -156, -22, 0.98, 25), wheels);
  }, wheelControls);

  register("airplane", (g) => {
    const blue = "#8eb6c6", white = "#f0e6d7";
    shape(g, "M151 -19 L166 -106 Q170 -125 192 -129 H230 Q248 -128 244 -111 L227 -16 Z", blue, 2.9);
    highlight(g, "M179 -105 Q183 -114 194 -116 H229", 3);
    shape(g, "M18 -17 L94 -87 Q105 -96 127 -95 H182 L129 -7 Z", "#a4c5d1", 2.6);
    shape(g, "M-303 31 C-312 15 -306 -11 -287 -24 Q-266 -41 -217 -43 L-126 -44 Q-82 -53 -23 -48 L187 -39 L276 -49 Q297 -50 305 -37 Q312 -25 291 -13 L234 12 Q223 60 170 68 L-175 88 Q-264 88 -303 31 Z", white, 3.15);
    shape(g, "M-275 58 Q-230 74 -180 74 L164 57 Q198 54 220 35 Q206 67 169 71 L-178 91 Q-244 90 -275 58 Z", blue, 2.28);
    shape(g, "M-273 -21 Q-252 -34 -221 -34 H-175 Q-165 -34 -167 -25 L-173 -12 Q-179 -7 -194 -7 L-281 -7 Z", glass, 2);
    highlight(g, "M-255 -22 q17 -7 33 -7 M-147 -34 Q-114 -40 -87 -38", 3.1);
    for (const x of [-105, -56, -7, 42, 91, 140]) windowBox(g, x, -17, 33, 29, 9);
    shape(g, "M-30 39 Q-18 33 13 33 H81 Q93 34 87 45 L18 143 Q5 162 -18 165 L-88 170 Q-102 169 -96 160 Z", blue, 2.9);
    highlight(g, "M-76 148 Q-28 65 -16 48 H64", 3.7);
    shape(g, "M205 -1 L262 -28 Q273 -32 295 -27 L277 4 L225 23 Z", blue, 2.4);
    return { face: face(g, -222, 26, 0.94, 26) };
  });

  register("rocket", (g) => {
    const flame = group(g, 0, 113);
    shape(flame, "M-37 0 Q-48 41 -22 66 Q-25 54 -18 50 Q-14 78 0 104 Q17 81 22 50 Q28 54 28 66 Q51 37 38 0 Z", "#edb174", 2.6);
    shape(flame, "M-20 2 Q-24 25 -14 43 Q-12 36 -8 32 Q-7 52 1 67 Q14 51 16 33 Q20 40 20 45 Q29 23 21 2 Z", "#f4d181", 1.68);
    highlight(flame, "M-7 9 Q-12 25 -4 39", 2.8, 0.85);
    const red = "#d98c82", white = "#eee6dc";
    shape(g, "M-53 38 Q-88 65 -95 112 L-97 148 Q-96 158 -88 153 L-44 124 Z M52 38 Q88 65 95 112 L97 148 Q96 158 88 153 L44 124 Z", red, 2.9);
    shape(g, "M-42 88 H42 L48 125 Q49 136 37 137 H-37 Q-49 137 -47 125 Z", "#a38d89", 2.55);
    shape(g, "M0 -170 C-16 -170 -58 -116 -66 -49 Q-77 23 -55 91 Q-50 107 -38 108 H38 Q50 107 55 91 Q77 23 66 -49 C58 -116 17 -170 0 -170 Z", white, 3.05);
    shape(g, "M0 -170 C-17 -169 -44 -136 -56 -96 Q0 -86 56 -96 C44 -136 17 -169 0 -170 Z", red, 2.55);
    highlight(g, "M-43 -105 Q-28 -141 -9 -154 M-55 -56 Q-62 -20 -60 6", 3.9);
    ellipse(g, 0, -20, 49, 48, "#98b9c7", 2.7);
    ellipse(g, 0, -20, 42, 41, "#bbd4dc", 1.75);
    highlight(g, "M-29 -43 Q-21 -55 -9 -58", 3.1);
    for (const x of [-32, 0, 32]) dot(g, x, 87, 4, "#b59b8f");
    return { face: face(g, 0, -24, 0.75, 22), motionKeys: ["flame", "t"], move({ flame: f, t }) {
      visible(flame, f > 0);
      if (!f) return;
      const flicker = Math.sin(t * 19);
      transform(flame, `translate(0 113) skewX(${flicker * f * 5}) scale(${0.77 + f * 0.23} ${0.22 + f * (0.76 + 0.10 * flicker)})`);
      opacity(flame, f);
    } };
  }, { flame: unit });

  register("hotairballoon", (g) => {
    for (const x of [-67, 67]) line(g, `M${x} 95 L${x * 0.68} 174`, "#9a7664", 3.8);
    const shell = "M0 -249 C-95 -250 -176 -193 -175 -103 C-173 -24 -106 35 -73 96 Q-63 110 -49 110 H49 Q64 110 73 96 C106 35 173 -24 175 -103 C176 -193 95 -250 0 -249 Z";
    shape(g, shell, "#e8ba8e", 3.15);
    shape(g, "M0 -248 C-69 -243 -118 -189 -119 -104 C-119 -30 -72 56 -42 109 H42 C72 56 119 -30 119 -104 C118 -190 69 -243 0 -248 Z", "#cf969e", 2.3);
    shape(g, "M0 -248 C-29 -244 -48 -187 -50 -106 C-51 -26 -29 55 -17 110 H17 C29 55 51 -26 50 -106 C48 -187 29 -244 0 -248 Z", "#f1ce9d", 2.1);
    highlight(g, "M-145 -134 Q-130 -197 -72 -223 M-64 -226 L-52 -231 M-30 -157 Q-19 -210 -8 -226", 4.1);
    const facePlate = ellipse(g, 0, -85, 81, 65, "#f0c5a7", 1.7);
    opacity(facePlate, 0.89);
    box(g, -61, 157, 122, 26, 10, "#d2a37d");
    shape(g, "M-60 173 H60 L51 218 Q49 232 35 233 H-35 Q-49 232 -52 219 Z", "#c9986d", 2.45);
    for (let i = 0; i < 3; i++) {
      const y = 185 + i * 13;
      crease(g, `M-49 ${y} Q0 ${y + 5} 48 ${y}`, "#b38467", 1.7, 0.72);
      for (let x = -38 + (i % 2) * 8; x < 43; x += 16) highlight(g, `M${x} ${y + 2} l2 8`, 1.65, 0.49);
    }
    return { face: face(g, 0, -92, 1.21) };
  });

  register("sailboat", (g) => {
    const maple = "#d5a47e", sail = "#faf0df";
    box(g, -4, -215, 12, 344, 5.5, maple, 2.55);
    shape(g, "M3 -215 Q36 -225 73 -206 Q92 -194 112 -190 Q95 -178 66 -181 Q36 -191 3 -181 Z", "#d99289", 2.25);
    highlight(g, "M13 -209 Q37 -216 70 -203", 2.25);
    shape(g, "M-10 -191 C-71 -150 -128 -59 -176 56 Q-84 70 -10 53 Z", sail, 2.8);
    shape(g, "M19 -164 C79 -108 128 -23 183 62 Q94 67 19 47 Z", "#adc4c5", 2.65);
    highlight(g, "M31 -139 Q98 -73 154 40 M-21 -168 C-65 -133 -115 -65 -142 -10", 3.5);
    crease(g, "M-155 38 Q-88 53 -23 39 M32 34 Q95 47 155 45", maple, 2);
    line(g, "M-208 77 L-4 -196 M185 77 L5 -141", "#9c8272", 2.5);
    shape(g, "M-272 82 Q-203 101 -92 100 H216 Q236 100 275 79 Q252 142 218 180 Q191 212 123 218 H-128 Q-199 213 -232 169 Q-258 130 -272 82 Z", "#dc9c7b", 3.15);
    shape(g, "M-270 82 Q-228 97 -114 97 H205 Q242 97 275 79 L267 99 Q232 117 195 118 H-119 Q-224 115 -263 104 Z", maple, 2.5);
    highlight(g, "M-241 107 Q-190 117 -141 116 M-207 170 Q-154 194 -91 193 M48 198 H106", 3.6);
    crease(g, "M-233 144 Q-221 148 -211 149 M-41 147 Q82 156 228 140 M-175 187 Q-165 191 -151 193", maple, 2);
    return { face: face(g, -103, 146, 1.28, 29) };
  });

  register("teapot", (g) => {
    const steam = puffs(g, 5, "#c4d3ce");
    const pot = group(g);
    const c = "#a5beb9", green = "#7d9f9c";
    shape(pot, "M102 -54 C165 -108 228 -65 212 4 Q199 53 118 64 L109 42 Q171 33 181 -5 C193 -48 155 -63 122 -29 Z", green, 3);
    highlight(pot, "M132 -53 Q176 -80 199 -43 M202 -30 Q204 -24 202 -15", 3);
    shape(pot, "M-103 -30 C-151 -16 -155 -48 -187 -72 Q-204 -83 -221 -69 L-207 -57 Q-189 -45 -180 -11 Q-172 24 -122 45 Z", c, 3);
    ellipse(pot, -207, -66, 15, 5.8, "#8d9b94", 1.75);
    highlight(pot, "M-186 -56 Q-173 -43 -161 -24 Q-144 1 -115 -7", 3);
    softShape(pot, "M-82 -78 Q-139 -66 -147 -13 C-162 61 -110 105 -4 105 C97 106 149 60 142 -9 Q138 -60 87 -79 Z", c, 3.05);
    shape(pot, "M-138 30 Q-110 79 -1 81 Q92 80 134 38 Q123 82 82 95 Q4 120 -77 95 Q-128 80 -138 30 Z", "#8badab", 1.9);
    highlight(pot, "M-126 -24 Q-110 -62 -76 -66 M-131 -12 L-132 -4 M-107 65 Q-88 79 -51 84 M48 86 Q77 82 93 74", 4);
    ellipse(pot, 0, -75, 95, 19, green);
    shape(pot, "M-86 -82 Q-70 -112 -19 -115 H19 Q69 -112 87 -82 Q-2 -60 -86 -82 Z", "#a9c3bd");
    ellipse(pot, 0, -119, 22, 16, "#d7938c", 2.12);
    highlight(pot, "M-67 -85 Q-37 -104 -19 -104 M-10 -127 Q-2 -132 8 -128", 2.8);
    for (const x of [-96, 96]) {
      const flower = group(pot, x, 28);
      for (let i = 0; i < 5; i++) oval(group(flower, 0, 0, 1, i * 72), 0, -9, 4, 6, "#f7dece");
      dot(flower, 0, 0, 4, "#d3a978");
    }
    return { face: face(pot, 0, 4, 1.32, 28), motionKeys: ["tip", "steam", "t"], move({ tip, steam: amount, t }) {
      const tilt = -35 * tip;
      const cos = Math.cos(tilt * angle), sin = Math.sin(tilt * angle);
      transform(pot, `rotate(${tilt} -20 46)`);
      drawPuffs(steam, t, amount, -20 - 187 * cos + 116 * sin, 46 - 187 * sin - 116 * cos, 33, -105);
    } };
  }, { tip: unit, steam: unit });

  register("clock", (g) => {
    const wood = "#b78468", trim = "#d7aa7d";
    shape(g, "M-99 169 L-91 -114 Q-88 -164 -58 -185 Q-12 -213 38 -194 Q84 -181 91 -124 L99 169 Z", wood, 3.2);
    shape(g, "M-73 164 L-69 -108 Q-67 -158 -39 -173 Q-3 -194 33 -177 Q62 -164 68 -116 L74 164 Z", trim, 2.5);
    highlight(g, "M-84 -74 L-79 -123 Q-77 -159 -55 -176 M48 -177 Q71 -165 77 -134 M-88 0 L-91 140", 3.8);
    crease(g, "M84 -39 Q79 33 87 76 M-81 81 Q-86 115 -82 144", wood, 1.8);
    box(g, -104, 157, 208, 33, 10, trim, 2.85);
    box(g, -108, 177, 216, 18, 8, wood, 2.7);
    shape(g, "M-51 25 Q-52 -21 -9 -23 H9 Q52 -21 51 25 L47 141 Q-1 156 -47 141 Z", "#876c64", 2.4);
    const pendulum = group(g, 0, 0);
    line(pendulum, "M0 17 V109", "#e2c493", 6);
    ellipse(pendulum, 0, 107, 23, 23, "#e6bd75", 2.3);
    ellipse(pendulum, 0, 107, 15, 15, "#efce89", 1.65);
    highlight(pendulum, "M-11 111 Q-14 101 -4 96", 2.5);
    ellipse(g, 0, -98, 76, 79, "#f2dcb8", 2.85);
    ellipse(g, 0, -98, 68, 71, "#f8e8cc", 1.6);
    for (let i = 0; i < 12; i++) {
      const tick = group(g, 0, -106, 1, i * 30);
      line(tick, i % 3 === 0 ? "M0 -57 v8" : "M0 -56 v4", "#a4856c", i % 3 === 0 ? 2.55 : 1.65);
    }
    const hour = group(g, 0, -110);
    const minute = group(g, 0, -110);
    shape(hour, "M-3 4 Q-7 -2 -3 -10 L0 -30 L4 -9 Q6 -1 3 4 Z", "#a9806f", 1.6);
    shape(minute, "M-2 2 Q-4 -2 -2 -9 L0 -44 L3 -8 Q4 -1 2 2 Z", "#99786d", 1.55);
    ellipse(g, 0, -110, 4.8, 4.8, "#b88a6f", 1.4);
    return { face: face(g, 0, -72, 0.72, 25), motionKeys: ["swing", "hour", "minute"], move(s) {
      transform(pendulum, `rotate(${kit.clamp(s.swing, -14, 14)} 0 17)`);
      transform(hour, tf(0, -110, 1, 30 * (s.hour + s.minute / 60)));
      transform(minute, tf(0, -110, 1, 6 * s.minute));
    } };
  }, { swing: degree, hour: (v, fallback = 10) => finite(v, fallback) % 12,
    minute: (v, fallback = 10) => finite(v, fallback) % 60 });

  register("cake", (g) => {
    const pastry = "#deb089", icing = "#efd0c6";
    ellipse(g, 0, 88, 154, 34, "#a9bdba", 2.6);
    ellipse(g, 0, 83, 141, 25, "#c0cfc6", 1.5);
    shape(g, "M-133 -26 H133 V71 C133 114 -133 114 -133 71 Z", pastry, 2.9);
    shape(g, "M-133 50 C-99 80 94 84 133 50 V59 C104 96 -108 91 -133 61 Z", "#d8938a", 1.9);
    shape(g, "M-133 -34 H133 V7 Q131 24 111 20 Q98 14 91 24 Q81 44 65 35 Q53 29 43 36 Q28 47 16 38 Q4 28 -9 35 Q-26 50 -42 35 Q-55 29 -68 33 Q-81 42 -93 25 Q-100 15 -111 21 Q-131 25 -133 10 Z", icing, 2.6);
    ellipse(g, 0, -32, 133, 41, "#f6e6d7", 2.6);
    highlight(g, "M-119 -33 C-96 -59 -15 -69 64 -59 M-122 63 Q-110 75 -82 80", 3.25);
    const sprinkles = ["#d79692", "#aab592", "#b6a5bf", "#e6b57e"];
    for (let i = 0; i < 23; i++) {
      const a = i * 2.39996, r = 0.40 + (i % 5) * 0.13;
      const x = Math.cos(a) * r * 120, y = -33 + Math.sin(a) * r * 32;
      const sprinkle = group(g, x, y, 1, i * 62);
      line(sprinkle, "M-3 0 h6", sprinkles[i % 4], 2.9);
    }
    const lights = Array.from({ length: 10 }, (_, i) => {
      const candle = group(g);
      const c = sprinkles[i % 4];
      box(candle, -6.5, -49, 13, 48, 4, c, 1.6);
      for (const y of [-40, -29, -18]) highlight(candle, `M-4 ${y} l8 -4`, 1.9, 0.88);
      line(candle, "M0 -48 v-7", brown, 1.55);
      const flame = group(candle, 0, -54);
      halo(flame, 20, "#f5ce7d");
      shape(flame, "M0 -22 Q-4 -15 -9 -8 Q-11 2 0 3 Q12 1 10 -7 Q7 -13 0 -22 Z", "#efba72", 1.5);
      oval(flame, 0, -4, 3.2, 5, "#fff0b3");
      return { candle, flame };
    });
    let lastCount;
    return { face: face(g, 0, 43, 0.96, 29), motionKeys: ["candles", "flame", "t"], move({ candles, flame, t }) {
      if (candles !== lastCount) {
        const spacing = Math.min(52, 197 / Math.max(1, candles - 1));
        lights.forEach(({ candle }, i) => {
          visible(candle, i < candles);
          if (i < candles) transform(candle, tf((i - (candles - 1) / 2) * spacing, -31 - 7 * (i % 2)));
        });
        lastCount = candles;
      }
      for (let i = 0; i < candles; i++) {
        const node = lights[i].flame;
        visible(node, flame > 0);
        if (!flame) continue;
        const w = Math.sin(t * 11 + i * 2.1);
        transform(node, `translate(0 -54) skewX(${w * 11}) scale(${0.77 + flame * 0.23} ${0.36 + flame * (0.64 + w * 0.12)})`);
        opacity(node, flame);
      }
    } };
  }, { candles: (v, fallback = 3) => count(v, fallback, 10), flame: (v, fallback = 1) => unit(v, fallback) });

  register("apple", (g) => {
    const c = "#dc9082";
    shape(g, "M-1 -53 Q-1 -83 7 -108 Q13 -119 22 -113 Q27 -109 20 -99 Q9 -76 9 -50 Z", "#a97e62");
    shape(g, "M14 -86 C36 -119 64 -119 88 -108 Q72 -72 26 -78 Q18 -80 14 -86 Z", "#9db385");
    crease(g, "M18 -84 Q45 -100 79 -106", "#789467", 2.1, 0.75);
    highlight(g, "M33 -92 Q55 -106 72 -106", 2);
    softShape(g, "M1 -63 C-39 -96 -91 -69 -99 -16 C-108 39 -74 110 -33 112 Q-18 113 1 103 Q21 117 41 111 C79 105 104 53 101 8 C100 -42 81 -73 50 -75 Q26 -80 1 -63 Z", c, 2.9);
    highlight(g, "M-84 -15 Q-81 -48 -58 -60 M-87 -2 L-88 5 M-63 68 Q-43 96 -29 94", 4.5);
    crease(g, "M-25 -68 Q-6 -58 8 -64 M30 97 Q58 100 71 76", c, 2.2);
    return { face: face(g, 0, 22, 1.14) };
  });

  register("banana", (g) => {
    const c = "#edcb70";
    shape(g, "M-127 -11 C-46 65 59 37 91 -72 Q98 -96 92 -110 L112 -116 Q115 -102 127 -92 C148 -43 129 14 105 50 C65 111 -4 134 -60 106 Q-115 80 -137 29 Q-147 3 -127 -11 Z", c, 2.95);
    shape(g, "M-137 28 Q-103 73 -47 86 C28 112 104 57 127 -22 Q132 9 105 50 C65 111 -4 134 -60 106 Q-118 79 -137 28 Z", "#e3b768", 1.95);
    shape(g, "M92 -110 Q88 -117 94 -120 Q105 -123 112 -119 Q119 -117 117 -108 Q103 -101 92 -110 Z", "#b39b6b", 1.9);
    shape(g, "M-127 -11 Q-118 -3 -109 6 Q-118 13 -120 24 Q-132 20 -141 13 Q-147 0 -138 -8 Q-134 -13 -127 -11 Z", "#a58061", 1.9);
    highlight(g, "M-96 28 Q-56 58 -12 55 M59 34 Q107 3 116 -56 M118 -64 L119 -72", 3.8);
    crease(g, "M-107 57 Q-64 92 -34 96 M67 68 Q90 48 100 29", c, 2.03);
    return { face: face(g, 32, 59, 0.88, 25) };
  });

  register("strawberry", (g) => {
    const c = "#d88082";
    softShape(g, "M-44 -61 C-80 -68 -100 -45 -96 -5 C-90 53 -49 113 -12 122 Q3 126 17 119 C63 98 100 36 97 -10 C96 -51 69 -68 32 -61 Q1 -52 -44 -61 Z", c, 2.95);
    const leaves = group(g, 0, -59);
    shape(leaves, "M-6 0 Q-16 -27 -8 -52 Q-3 -63 9 -58 Q17 -55 11 -44 Q1 -25 4 -3 Z", "#9db088", 2);
    shape(leaves, "M0 -5 Q-45 -36 -81 -9 Q-72 8 -40 8 Q-56 17 -53 29 Q-21 24 -2 8 Q19 25 48 25 Q53 20 39 7 Q63 11 80 -9 Q45 -36 0 -5 Z", "#9fb486", 2.25);
    highlight(leaves, "M-70 -7 Q-52 -18 -33 -15 M30 -16 Q50 -21 65 -11", 2.5);
    const seeds = [[-65,-19],[-41,-13],[-16,-19],[15,-17],[47,-14],[73,-19],[-77,7],[75,7],[-71,36],[69,37],[-59,57],[59,58],[-42,77],[-18,70],[17,72],[39,79],[-22,92],[19,95],[0,106]];
    for (const [x, y] of seeds) {
      const seed = group(g, x, y, 1, -x / 2.8);
      ellipse(seed, 0, 0, 2.5, 5.3, "#f4c998", 0.95);
    }
    highlight(g, "M-83 -9 Q-86 7 -79 20 M-70 45 L-67 51", 3.7, 0.59);
    return { face: face(g, 0, 24, 1.05, 25) };
  });

  register("ball", (g) => {
    const red = "#d99891", blue = "#9cbfc8", yellow = "#edc67d";
    ellipse(g, 0, 0, 94, 94, yellow, 2.9);
    shape(g, "M-86 39 C-75 12 -57 -12 -32 -26 C-42 -51 -39 -73 -30 -89 C-72 -75 -94 -47 -94 -1 Q-95 20 -86 39 Z", red, 2.45);
    shape(g, "M-30 -89 C6 -99 41 -91 61 -71 Q34 -61 18 -43 Q-8 -43 -32 -26 C-42 -51 -39 -73 -30 -89 Z", "#e8a77f", 2.2);
    shape(g, "M61 -71 C103 -36 108 26 72 60 Q59 37 41 24 Q45 -9 18 -43 Q37 -63 61 -71 Z", blue, 2.4);
    shape(g, "M72 60 C31 108 -35 104 -74 58 Q-63 56 -49 51 C-23 67 24 65 41 24 Q58 37 72 60 Z", "#a8b895", 2.35);
    highlight(g, "M-77 -36 Q-67 -61 -46 -72 M-75 -25 L-72 -30 M28 -77 L41 -73 M63 -49 Q80 -28 82 -8", 3.7);
    return { face: face(g, -9, 3, 1.02, 24) };
  });

  register("balloon", (g, spec) => {
    const c = color(spec.color, "#c89fb7");
    line(g, "M0 0 C35 -12 -37 -27 -11 -47 Q11 -58 0 -78", "#a18e8a", 2.15);
    shape(g, "M-5 -91 Q0 -94 5 -91 L12 -77 Q2 -75 -11 -77 Z", c, 1.81);
    softShape(g, "M0 -249 C49 -249 76 -216 73 -174 Q71 -126 28 -102 Q6 -90 4 -86 H-4 Q-11 -94 -30 -104 Q-70 -128 -73 -171 C-78 -214 -48 -248 0 -249 Z", c, 2.6);
    const sheen = radial([[0, "#fff8e9", 0.80], [0.66, "#fff7e6", 0.18], [1, "#fff7e6", 0]]);
    oval(group(g, -29, -212, 1, 28), 0, 0, 17, 28, sheen);
    highlight(g, "M-54 -176 Q-53 -200 -37 -213 M-55 -166 v5", 3.1, 0.72);
    crease(g, "M52 -140 Q38 -116 18 -108", c, 1.8, 0.44);
    return { face: face(g, 0, -176, 0.98, 24) };
  });

  register("book", (g) => {
    const binding = "#9ba9c2", paper = "#f7e9d2";
    shape(g, "M-164 -79 Q-131 -110 -53 -91 Q-20 -86 0 -70 Q27 -92 75 -96 Q128 -102 162 -82 L168 88 Q134 81 76 91 Q27 99 0 114 Q-31 101 -75 96 Q-132 90 -165 99 Z", binding, 3);
    shape(g, "M-152 -90 Q-126 -115 -65 -106 Q-23 -101 0 -84 Q36 -108 85 -110 Q127 -115 151 -94 L158 76 Q99 68 52 80 Q23 88 0 103 Q-27 92 -68 84 Q-116 75 -154 88 Z", "#e5c9a6", 2.45);
    shape(g, "M-151 -93 Q-119 -116 -58 -103 Q-20 -96 0 -80 V95 Q-34 82 -70 74 Q-119 65 -153 79 Z", paper, 2.3);
    shape(g, "M0 -80 Q39 -109 89 -110 Q130 -113 151 -94 L157 72 Q117 60 72 70 Q29 78 0 95 Z", "#f9ead5", 2.3);
    highlight(g, "M-142 -85 Q-100 -105 -61 -95 M19 -79 Q81 -109 137 -97", 3.2);
    for (let i = 0; i < 5; i++) crease(g, `M-133 ${4 + 11 * i} Q-88 ${-8 + 11 * i} -28 ${13 + 11 * i}`, paper, 1.7, 0.46);
    const vignette = group(g, -83, -48, 1.1);
    ellipse(vignette, 0, 0, 35, 24, "#e3dac0", 1.4);
    shape(vignette, "M-30 7 Q-14 -12 -10 -6 L-1 1 Q10 -16 29 7 Q5 29 -24 16 Z", "#a4b391", 1.2);
    dot(vignette, 2, -9, 5, "#e2b978");
    shape(g, "M119 -108 L138 -105 L139 -53 L129 -59 L121 -52 Z", "#d99792", 1.4);
    return { face: face(g, 80, -20, 1.03, 26) };
  });

  register("bed", (g) => {
    const wood = "#be9177", quilt = "#a6b9c7", panel = "#d8aa86";
    box(g, -276, -133, 552, 173, 28, wood, 3.1);
    shape(g, "M-247 -37 V-94 Q-246 -114 -223 -113 H222 Q246 -113 247 -92 V-37 Z", panel, 2.45);
    highlight(g, "M-258 -104 Q-254 -122 -226 -122 H224 Q250 -122 258 -107", 4);
    for (const x of [-276, 276]) {
      box(g, x - 15, -128, 30, 249, 12, wood, 2.8);
      ellipse(g, x, -130, 18, 16, panel, 2.35);
    }
    box(g, -270, -61, 540, 144, 28, "#ddd0be", 2.85);
    for (const x of [-170, 0, 170]) {
      shape(g, `M${x - 69} -45 Q${x - 75} -70 ${x - 48} -74 H${x + 46} Q${x + 71} -72 ${x + 70} -48 L${x + 66} -23 H${x - 68} Z`, "#f3e2cd", 2.1);
      highlight(g, `M${x - 57} -57 Q${x - 42} -66 ${x - 28} -65`, 2.4);
    }
    shape(g, "M-270 6 Q-269 -38 -235 -37 Q-7 -28 232 -37 Q272 -38 272 3 L269 92 H-267 Z", quilt, 2.65);
    shape(g, "M-268 2 Q-269 -37 -235 -37 Q-7 -27 232 -37 Q271 -38 272 3 Q205 13 -4 12 Q-204 12 -268 2 Z", "#c6d1d5", 1.95);
    for (const x of [-218, -109, 0, 109, 218]) {
      crease(g, `M${x} 13 Q${x - 11} 35 ${x + 7} 60`, quilt, 1.5, 0.52);
      for (const dx of [-24, 23]) sparkle(g, x + dx, 35 + dx / 4, 0.68, "#d9dfd9");
    }
    box(g, -279, 61, 558, 64, 18, panel, 3);
    for (const x of [-276, 276]) {
      box(g, x - 16, 57, 32, 82, 11, wood, 2.7);
      ellipse(g, x, 57, 19, 15, panel, 2.4);
    }
    highlight(g, "M-251 72 H-103 M105 73 H248", 3.3);
    ellipse(g, 0, 92, 81, 35, "#dfb391", 1.55);
    return { face: face(g, 0, 87, 0.89, 25), slots(n, s) {
      const size = count(n, 3, 32), pitch = 500 / Math.max(1, size);
      const childScale = Math.min(0.34, pitch / 224);
      const theta = turn(s.rot) * angle, cos = Math.cos(theta), sin = Math.sin(theta);
      const finiteOr = (v, fallback) => Number.isFinite(v) ? v : fallback;
      return Array.from({ length: size }, (_, i) => {
        const x = (i - (size - 1) / 2) * pitch * s.s * (s.flip ? -1 : 1);
        const y = (-50 + 220 * childScale) * s.s;
        return {
          x: finiteOr(s.x + x * cos - y * sin, s.x),
          y: finiteOr(s.y - s.hop * s.s + x * sin + y * cos, s.y),
          s: childScale * s.s, rot: s.rot, flip: s.flip,
        };
      });
    } };
  });

  register("spider_web", (g) => {
    const thread = "#ae9e9b", sparkleColor = "#f6f4e9";
    const ends = [[0,-135],[95,-102],[137,-20],[119,69],[65,120],[-51,130],[-116,70],[-136,-19],[-97,-103]];
    for (const [x, y] of ends) {
      line(g, `M0 0 Q${x / 2 + 4} ${y / 2 - 1} ${x} ${y}`, thread, 2.45);
      dot(g, x, y, 3.5, "#b6a8a2");
    }
    for (const k of [0.38, 0.59, 0.77, 0.96]) {
      const path = ends.map(([x, y], i) => {
        const [nx, ny] = ends[(i + 1) % ends.length];
        return `${i === 0 ? `M${x * k} ${y * k} ` : ""}Q${(x + nx) * k * 0.40} ${(y + ny) * k * 0.40} ${nx * k} ${ny * k}`;
      }).join(" ");
      line(g, path + " Z", thread, 2.4);
    }
    for (const [x, y, s] of [[-82,-41,0.69],[79,-73,0.86],[101,8,0.80],[-66,83,0.64],[75,67,0.50]]) {
      ellipse(g, x, y, 4.5 * s, 5.8 * s, "#c6dade", 1.2);
      sparkle(g, x - 3, y - 6, s, sparkleColor);
    }
    shape(g, "M0 -48 C-11 -32 -46 -5 -44 22 Q-42 56 0 56 Q43 55 44 22 C45 -6 11 -30 0 -48 Z", "#afd0d6", 2.45);
    highlight(g, "M-30 5 Q-23 -9 -14 -15 M-34 15 L-34 19", 3.1);
    return { face: face(g, 0, 14, 0.69, 24) };
  });
}
