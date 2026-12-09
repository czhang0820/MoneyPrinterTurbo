// K.animal 新增 50 种动物，默认向左。原点 (0,0) 在躯干中心附近；
// 章鱼、水母在头囊中心，海星在中央盘，蛇在盘身中心，蜗牛在壳中心。
// 农场：goat rooster hen donkey turkey goose
// 野生：giraffe zebra tiger panda kangaroo penguin polarbear hippo crocodile snake
//       fox deer squirrel hedgehog mouse raccoon koala sloth rhino camel
// 海洋：shark octopus crab turtle starfish dolphin jellyfish seahorse seal
// 小虫：bee ladybug ant caterpillar snail dragonfly firefly
// 鸟类：parrot swan flamingo peacock eagle
// 幻想：dinosaur unicorn dragon
// 各种均接受 spec.name、spec.color（主色）、spec.color2（副色），layer 可传图层名或 SVG <g>。
// shark 另接受 spec.size：baby（默认）、mommy、daddy、grandma、grandpa；改变配色、体型和脸部细节。
// set({x,y,s,rot,flip,flap,mouth,opacity,hop}) 及 sing(t, gain=1) 可链式调用。
// flap/mouth/opacity 范围 0–1；rot 为度；hop 向上移动、随 s 缩放；flip=true 改为向右。
// s=1 时体宽通常约 200px，长颈鹿、张尾孔雀、成年大鲨鱼等更大。

const CREAM = "#fff0d8";
const DARK = "#655052";
const PINK = "#ec9e9e";

function makeBrush(kit, root, c, a) {
  const fills = new Map();
  const { el, mix, ink, contour, patch, line, oval, radial, stroke, glossEye } = kit;
  const blush = radial([[0, "#e5858b", 0.8], [0.6, "#ed9a9c", 0.43], [1, "#ed9a9c", 0]],
    { cx: 0.5, cy: 0.5, fx: 0.5, fy: 0.5, r: 0.5 });
  const light = mix(c, "#fff5df", 0.62);
  const shade = mix(c, "#85564c", 0.27);
  const moving = [];
  const parts = {};
  let speak;
  const edge = (color) => ink(color);
  function fill(color) {
    if (!fills.has(color)) {
      fills.set(color, radial([
        [0, mix(color, "#fff4df", 0.39)],
        [0.58, color],
        [1, mix(color, "#a57467", 0.28)],
      ]));
    }
    return fills.get(color);
  }
  const shape = (g, d, color, width = 2.2) => contour(g, d, fill(color), edge(color), width);
  const mark = (g, d, color) => patch(g, d, fill(color));
  const egg = (g, x, y, rx, ry, color, outline = true) => el("ellipse", {
    cx: x, cy: y, rx, ry, fill: fill(color),
    ...(outline ? { ...stroke, stroke: edge(color), "stroke-width": 2.15 } : {}),
  }, g);
  const detail = (g, d, color = DARK, width = 1.55, opacity = 0.72) => {
    line(g, d, color, width).setAttribute("opacity", opacity);
  };
  const gleam = (g, d) => detail(g, d, "#fff1da", 2.6, 0.56);
  const cheek = (g, x, y, rx = 15, ry = 8) => oval(g, x, y, rx, ry, blush);
  const eye = (g, x, y, s = 0.78) => glossEye(g, x, y, s, "#724735", -1);
  const group = (g = root, x = 0, y = 0, rot = 0, s = 1) =>
    el("g", { transform: kit.tf(x, y, s, rot) }, g);
  function hinge(name, x, y, degrees, rest = 0, parent = root, lift = 0) {
    const pivot = group(parent, x, y);
    const joint = el("g", {}, pivot);
    parts[name] = joint;
    moving.push((flap, hop) => joint.setAttribute("transform", `rotate(${rest + degrees * flap + lift * hop})`));
    return joint;
  }
  function mouth(g, x, y, s = 1, teeth = null) {
    const base = group(g, x, y, 0, s);
    const closed = line(base, "M-13 -1 Q-3 9 12 -3", "#70433d", 2.1);
    const open = el("g", {}, base);
    parts.mouth = open;
    shape(open, "M-14 -1 Q-3 3 13 -4 Q11 16 -2 15 Q-13 13 -14 -1 Z", "#56343c", 1.6);
    egg(open, -1, 9, 6.1, 3.1, "#ee8f9e", false);
    if (teeth) mark(open, teeth, CREAM);
    speak = (m) => {
      open.setAttribute("opacity", m > 0.055 ? 1 : 0);
      closed.setAttribute("opacity", m > 0.055 ? 0 : 1);
      open.setAttribute("transform", `scale(1 ${0.38 + 0.62 * m})`);
    };
  }
  function beak(g, x, y, color = "#efb15e", type = "short", s = 1) {
    const base = group(g, x, y, 0, s);
    const jaw = el("g", {}, base);
    parts.mouth = jaw;
    const bills = {
      short: ["M4 -2 H-27 Q-19 12 -1 9 Z", "M5 -8 Q-7 -15 -28 -1 Q-32 3 -23 5 Q-1 7 5 -1 Z"],
      flat: ["M3 -2 H-38 Q-42 7 -31 10 Q-12 14 2 7 Z", "M5 -6 Q-9 -15 -24 -10 Q-44 -10 -44 -2 Q-44 7 -22 6 Q-2 7 5 1 Z"],
      hook: ["M4 0 L-31 -1 Q-24 13 -7 10 Q0 9 4 0 Z", "M6 -10 Q-9 -19 -26 -10 Q-40 -4 -34 11 Q-31 15 -27 6 Q-14 3 2 4 Q8 1 6 -10 Z"],
      bent: ["M5 0 L-26 4 L-38 16 Q-34 24 -23 18 Q-12 12 4 7 Z", "M5 -10 Q-11 -15 -25 -6 Q-39 4 -44 18 Q-42 25 -34 17 Q-19 8 3 4 Z"],
    };
    const [lower, upper] = bills[type];
    shape(jaw, lower, mix(color, "#9e6153", 0.45), 1.9);
    shape(base, upper, color, 2.05);
    if (type === "bent") mark(base, "M-31 -1 Q-39 6 -44 18 Q-42 25 -34 17 Q-29 13 -24 10 Z", DARK);
    oval(base, -8, -5, 2.8, 1.55, edge(color));
    speak = (m) => jaw.setAttribute("transform", `rotate(${-29 * m})`);
  }
  const face = (g, eyes, cheeks, lips) => {
    for (const [x, y, rx, ry] of cheeks) cheek(g, x, y, rx, ry);
    for (const [x, y, s] of eyes) eye(g, x, y, s);
    mouth(g, ...lips);
  };
  return { root, c, a, light, shade, shape, mark, egg, detail, gleam, cheek, eye, group,
    hinge, mouth, beak, face, parts, moving, oval, radial, speak: (m) => speak(m) };
}

function leg(r, name, x, y, color, foot, len, swing, stripes = false) {
  const { hinge, shape, mark, detail, gleam } = r;
  const g = hinge(name, x, y, swing, 0, r.root, swing * 0.48);
  shape(g, `M-13 0 Q-2 -8 13 0 L10 ${len - 12} Q16 ${len - 2} 8 ${len}
    H-12 Q-24 ${len - 2} -18 ${len - 11} Q-12 ${len - 18} -13 0Z`, color);
  mark(g, `M-18 ${len - 11} Q-7 ${len - 15} 11 ${len - 11} Q17 ${len - 1} 7 ${len - 1}
    H-12 Q-22 ${len - 1} -18 ${len - 11}Z`, foot);
  if (stripes) {
    mark(g, "M-12 15 Q-1 19 11 10 L11 18 Q-3 27 -12 22Z M-12 29 Q-2 33 10 25 L10 33 Q-4 41 -13 36Z", foot);
  }
  detail(g, `M-10 ${len - 9} l-1 6 M-4 ${len - 9} l-1 6`, DARK, 1.1, 0.55);
  gleam(g, "M-7 5 Q-7 13 -9 16");
}

function ear(r, head, name, x, y, angle, length, color, inside, tip) {
  const { hinge, shape, mark } = r;
  const g = hinge(name, x, y, name === "ear" ? 15 : -11, angle, head);
  shape(g, `M-13 2 Q-21 -21 -8 ${-length + 4} Q-2 ${-length - 4} 2 ${-length}
    Q23 ${-length + 13} 13 2 Q0 13 -13 2Z`, color);
  mark(g, `M-8 -4 Q-11 -22 0 ${-length + 6} Q13 ${-length + 17} 8 -5 Q0 2 -8 -4Z`, inside);
  if (tip) mark(g, `M-10 ${-length + 9} Q-5 ${-length - 1} 1 ${-length}
    Q8 ${-length + 4} 11 ${-length + 13} Q2 ${-length + 10} -4 ${-length + 16}Z`, tip);
}

function tail(r, x, y, type) {
  const { hinge, shape, mark, detail, gleam, c, a } = r;
  const g = hinge("tail", x, y, type === "brush" ? -19 : -29, 0, r.root, -8);
  if (type === "brush") {
    shape(g, "M-7 5 Q15 -3 20 -24 Q23 -52 61 -50 Q78 -18 53 3 Q26 26 -6 15 Z", c);
    mark(g, "M38 -40 Q50 -48 60 -49 Q72 -31 62 -13 Q55 -19 50 -16 Q51 -27 40 -24 Q43 -32 38 -40 Z", a);
    gleam(g, "M29 -21 Q34 -38 48 -42");
  } else if (type === "ring") {
    shape(g, "M-8 7 Q10 -28 38 -37 Q64 -44 68 -23 Q67 3 33 17 Q6 28 -8 18Z", c);
    mark(g, "M9 -17 Q16 -4 25 1 L17 21 L0 23 Q8 9 1 -7Z M30 -33 Q38 -30 43 -14 Q49 -2 57 1 L45 10 Q34 3 29 -10 Q24 -22 19 -25Z M51 -38 Q69 -37 67 -23 Q67 -17 63 -11 Q56 -15 54 -22Z", a);
    gleam(g, "M18 -19 Q27 -29 39 -31");
  } else if (type === "long") {
    shape(g, "M-5 -4 Q18 0 26 -23 Q33 -47 48 -38 Q61 -28 39 -10 Q28 18 -4 12Z", c);
    mark(g, "M14 1 Q19 5 24 5 L30 -1 Q24 -3 22 -7Z M27 -23 Q29 -17 38 -15 L43 -20 Q35 -21 32 -31Z M39 -37 Q48 -43 52 -34 Q54 -27 47 -23 Q44 -32 39 -37Z", a);
  } else if (type === "tuft") {
    shape(g, "M-4 -4 Q16 -4 22 16 Q26 28 32 27 L29 36 Q17 36 14 25 Q9 10 -3 9 Z", c);
    shape(g, "M23 24 Q39 24 39 39 Q36 47 27 44 Q20 40 23 24Z", a, 1.7);
    detail(g, "M29 28 Q34 35 31 40");
  } else {
    shape(g, "M-5 -4 Q12 -9 21 -24 Q28 -24 25 -13 Q25 7 7 14 L-7 11Z", c);
    mark(g, "M12 -14 Q21 -26 24 -23 Q28 -14 21 -8 Q19 -10 12 -14 Z", a);
  }
}

function spots(r, g, positions, color) {
  for (const [x, y, s, rot] of positions) {
    const spot = r.group(g, x, y, rot, s);
    r.mark(spot, "M-10 -3 Q-6 -12 1 -10 Q11 -10 10 -1 Q14 6 5 8 Q-2 12 -8 6 Q-13 3 -10 -3Z", color);
  }
}

const HIND_STRIPES = [
  "M-1 -42 Q5 -34 8 -28 Q10 -18 4 -9 Q2 -26 -12 -38Z",
  "M24 -45 Q34 -37 36 -24 Q33 -15 25 -9 Q26 -33 15 -43Z",
  "M50 -38 Q58 -33 62 -27 Q63 -12 49 -2 Q53 -20 43 -42Z",
  "M74 -20 Q80 -13 80 -6 Q72 4 59 7 Q71 -2 67 -27Z",
  "M49 35 Q43 29 32 27 Q46 24 62 31Z",
  "M17 41 Q11 33 1 30 Q15 29 29 39Z",
];

function quadruped(r, kind) {
  const { root, c, a, shade, light, shape, mark, egg, detail, gleam, group, face } = r;
  const hoofed = ["goat", "donkey", "zebra", "deer", "unicorn"].includes(kind);
  const stripes = kind === "zebra" || kind === "tiger";
  const pony = ["donkey", "zebra", "unicorn"].includes(kind);
  const tailTypes = { goat: "stub", donkey: "tuft", zebra: "tuft", deer: "stub", fox: "brush", tiger: "long", raccoon: "ring", unicorn: "brush" };
  const zebra = kind === "zebra";
  const fox = kind === "fox";
  const feet = hoofed || kind === "raccoon" ? a : fox ? "#9a6655" : shade;
  tail(r, 71, 3, tailTypes[kind] || "stub");
  leg(r, "farFore", -18, 16, shade, feet, 57, 19, zebra);
  leg(r, "farHind", 65, 18, shade, feet, 55, -19, zebra);
  if (pony) {
    shape(root, "M-47 -81 Q-18 -93 -9 -69 Q5 -46 8 -24 Q-4 -19 -10 -4 Q-30 -12 -34 -37Z", a);
    detail(root, "M-21 -67 Q-24 -44 -12 -30 M-16 -69 Q-13 -48 -6 -40", DARK, 1.6, 0.52);
  }
  shape(root, "M-60 -23 Q-43 -51 -8 -43 Q14 -39 31 -44 Q69 -47 80 -18 Q94 9 77 31 Q64 47 29 42 Q-4 44 -30 38 Q-53 34 -61 16 Q-68 -1 -60 -23Z", c);
  mark(root, "M-56 9 Q-42 28 -16 29 Q24 43 77 22 Q65 45 29 41 Q-4 44 -30 36 Q-51 32 -56 9Z", light);
  gleam(root, "M-7 -35 Q15 -33 25 -37 Q46 -40 57 -33");
  if (stripes) HIND_STRIPES.forEach((d) => mark(root, d, a));
  if (kind === "deer") spots(r, root, [[1,-24,0.49,5],[25,-30,0.58,-20],[49,-24,0.47,48],[15,-9,0.45,34],[38,-10,0.5,-9],[61,-13,0.4,0]], CREAM);
  if (kind === "raccoon") detail(root, "M36 -35 Q49 -38 56 -32 M65 -24 l6 6", light, 2.4);
  if (kind === "unicorn") {
    mark(root, "M50 -25 Q51 -15 60 -14 Q51 -12 49 -2 Q47 -12 38 -13 Q47 -17 50 -25Z", "#f5cf80");
    egg(root, 62, -4, 2.6, 3.6, CREAM, false);
  }
  leg(r, "fore", -38, 22, c, feet, hoofed ? 57 : 44, -23, zebra);
  leg(r, "hind", 48, 22, c, feet, hoofed ? 57 : 44, 23, zebra);
  const head = group(root, pony ? -51 : -59, -38);
  if (kind === "goat") {
    shape(head, "M-33 -26 Q-44 -61 -29 -70 Q-19 -66 -20 -43 L-18 -27Z", a);
    shape(head, "M-2 -30 Q-12 -63 7 -74 Q17 -73 10 -54 L15 -27 Z", a);
    detail(head, "M-34 -56 l10 3 M-34 -49 l13 3 M0 -58 l9 3 M-2 -51 l11 4");
    shape(head, "M-23 24 Q0 27 -2 39 Q-6 47 -17 57 Q-18 48 -22 51 Q-24 40 -30 35Z", a);
  }
  if (kind === "deer") {
    shape(head, "M-29 -31 Q-36 -41 -39 -55 Q-45 -64 -41 -69 Q-36 -70 -31 -58 Q-30 -52 -26 -52 Q-27 -71 -20 -71 Q-16 -70 -18 -58 Q-18 -45 -20 -32Z", a, 1.9);
    shape(head, "M3 -31 Q2 -46 -2 -59 Q-12 -67 -7 -73 Q-1 -74 6 -60 Q11 -70 15 -69 Q21 -67 11 -55 Q10 -45 16 -33Z", a, 1.9);
  }
  const roundEars = kind === "tiger" || kind === "raccoon";
  ear(r, head, "earFar", -28, -25, pony ? -26 : -49, kind === "donkey" ? 57 : roundEars ? 23 : 38, shade, PINK, fox || zebra ? feet : null);
  ear(r, head, "ear", 15, -25, pony ? 16 : 34, kind === "donkey" ? 61 : zebra ? 38 : roundEars ? 26 : 45, c, PINK, fox || zebra ? feet : null);
  const facePath = pony
    ? "M-35 -27 Q-14 -41 9 -31 Q33 -18 27 12 Q21 39 -12 43 Q-50 47 -58 24 Q-61 11 -53 2 Q-46 -3 -43 -15Z"
    : "M-42 -24 Q-24 -42 8 -32 Q35 -26 37 -1 Q38 25 17 36 Q-9 48 -36 35 Q-67 23 -62 8 Q-58 -4 -50 -6 Q-48 -18 -42 -24Z";
  shape(head, facePath, c);
  if (kind === "fox") mark(head, "M-60 7 Q-40 4 -29 15 Q-13 27 20 17 Q29 12 36 10 Q28 38 8 39 Q-18 47 -39 32 Q-67 22 -60 7Z", a);
  else if (kind === "raccoon") {
    mark(head, "M-53 -6 Q-36 -1 -23 -4 Q-10 -14 7 -14 Q22 -10 35 -14 Q39 1 37 11 Q20 9 7 16 Q-10 19 -21 8 Q-34 20 -56 15 Q-64 7 -53 -6Z", a);
    mark(head, "M-47 -13 Q-36 -25 -21 -27 Q-14 -18 -24 -10 Q-36 -5 -47 -13Z M-55 21 Q-38 12 -24 22 Q-4 34 22 31 Q7 43 -19 39 Q-40 37 -55 21Z", CREAM);
  } else {
    egg(head, pony ? -38 : -38, 20, pony ? 21 : 23, 16, kind === "donkey" ? "#d8b7a8" : light, true);
  }
  if (stripes) {
    mark(head, "M-38 -26 Q-28 -32 -18 -32 Q-20 -25 -30 -15 Q-31 -23 -38 -26Z M-13 -34 L-1 -34 Q-2 -26 -13 -17 Q-8 -25 -13 -34Z M14 -30 Q21 -27 24 -23 Q21 -15 12 -13 Q18 -22 14 -30Z M30 15 Q22 19 14 25 Q23 24 27 23 Z", a);
  }
  if (pony || kind === "goat") {
    const mane = kind === "unicorn" ? a : kind === "goat" ? light : a;
    shape(head, "M-42 -23 Q-37 -42 -18 -39 Q-12 -48 2 -39 Q16 -36 20 -25 Q3 -29 -1 -19 Q-7 -16 -16 -25 Q-28 -16 -42 -23Z", mane, 1.85);
    gleam(head, "M-32 -29 Q-22 -36 -10 -33 M-2 -36 Q6 -35 11 -31");
  }
  if (kind === "unicorn") {
    shape(head, "M-42 -25 Q-46 -45 -56 -64 Q-57 -70 -50 -66 Q-28 -50 -25 -30 Q-29 -24 -42 -25Z", "#efc978");
    detail(head, "M-47 -47 Q-40 -46 -38 -51 M-42 -38 Q-36 -36 -32 -41 M-40 -30 Q-34 -29 -28 -33", "#a46b59");
    shape(head, "M5 -31 Q25 -32 28 -12 Q32 8 42 14 Q24 23 19 12 Q32 30 17 36 Q16 25 5 18 Q-4 9 3 -2 Q8 -14 5 -31Z", "#a1bbcc", 1.8);
    gleam(head, "M14 -19 Q19 -8 15 0 M21 12 Q27 16 29 15");
  }
  egg(head, -50, pony ? 16 : 12, pony ? 4 : 6.5, pony ? 3.4 : 4.5, pony ? "#8d6a66" : "#6b4645", false);
  if (pony || kind === "goat") egg(head, -37, 16, 2.8, 2.6, "#9f7770", false);
  if (kind === "fox" || kind === "tiger") detail(head, "M-50 20 l-15 -3 M-48 25 l-15 4 M-22 23 l12 2");
  face(head, [[-32,-5,0.82],[-5,-6,0.61]], [[6,13,14,8],[-50,2,8,6]], [-38,26,0.75]);
}

function tallMammal(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, group, face } = r;
  const giraffe = kind === "giraffe";
  const neck = giraffe ? -105 : -63;
  tail(r, 87, -2, "tuft");
  leg(r, "farFore", -18, 14, shade, a, 92, 14);
  leg(r, "farHind", 77, 15, shade, a, 91, -15);
  shape(root, giraffe
    ? "M-73 -107 Q-58 -120 -34 -106 C-31 -75 -38 -49 -15 -31 Q9 -24 32 -30 Q79 -48 93 -15 Q109 14 90 34 Q73 54 21 49 Q-20 49 -48 24 Q-74 -7 -73 -107Z"
    : "M-80 -61 Q-65 -77 -43 -62 Q-37 -31 -21 -24 Q-13 -26 -3 -49 Q9 -69 23 -65 Q38 -64 48 -44 Q56 -63 73 -56 Q86 -51 90 -28 Q108 -8 97 25 Q89 53 38 48 Q-8 53 -38 36 Q-72 18 -80 -61Z", c);
  mark(root, giraffe
    ? "M-67 -83 Q-60 -10 -27 24 Q0 49 51 44 Q11 51 -19 42 Q-63 25 -68 -44Z"
    : "M-75 -46 Q-64 -8 -40 18 Q-9 41 31 42 Q72 44 96 24 Q83 50 36 47 Q-9 51 -38 35 Q-66 18 -75 -46Z", light);
  if (giraffe) spots(r, root, [[-56,-83,0.83,10],[-47,-62,0.62,30],[-57,-41,0.72,5],[-43,-20,0.81,-35],[-22,-12,0.71,-25],[-12,9,0.95,15],[13,-11,0.83,-20],[35,8,0.96,12],[50,-19,0.88,55],[74,-4,0.95,-25],[70,22,0.8,22],[16,30,0.7,6]], a);
  else gleam(root, "M4 -48 Q13 -62 22 -58 M58 -44 Q68 -55 76 -47");
  leg(r, "fore", -40, 23, c, a, 91, -18);
  leg(r, "hind", 58, 24, c, a, 91, 17);
  const g = group(root, -63, neck);
  if (giraffe) {
    shape(g, "M-29 -25 L-33 -54 Q-44 -61 -35 -67 Q-21 -71 -21 -59 L-16 -26Z", a);
    shape(g, "M1 -24 L3 -57 Q-4 -65 4 -70 Q17 -74 20 -65 Q22 -61 15 -56 L14 -23Z", a);
  }
  ear(r, g, "earFar", -32, -21, -49, 27, shade, PINK);
  ear(r, g, "ear", 19, -22, 58, 38, c, PINK);
  shape(g, "M-44 -23 Q-27 -40 5 -32 Q36 -22 36 3 Q33 29 6 40 Q-24 49 -48 37 Q-69 32 -66 14 Q-65 1 -52 -1 Q-51 -14 -44 -23Z", c);
  egg(g, -43, 20, 22, 16, light);
  if (giraffe) spots(r, g, [[18,-22,0.52,-7],[24,4,0.47,12],[-17,-25,0.36,4]], a);
  else {
    shape(g, "M-33 -29 Q-28 -44 -14 -35 Q-4 -46 10 -36 Q23 -35 26 -25 Q12 -31 3 -22 Q-5 -21 -13 -26 Q-24 -20 -33 -29Z", a, 1.8);
    detail(g, "M-46 -7 Q-41 -13 -35 -13 M-14 -10 Q-10 -13 -5 -12");
  }
  egg(g, -54, 16, 3.5, 2.8, "#8e6558", false);
  egg(g, -42, 15, 2.8, 2.4, "#8e6558", false);
  face(g, [[-36,-4,0.8],[-7,-5,0.59]], [[5,13,13,9]], [-42,26,0.84]);
}

function bearLike(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, group, hinge, detail, gleam, face } = r;
  const panda = kind === "panda";
  const polar = kind === "polarbear";
  const koala = kind === "koala";
  const sloth = kind === "sloth";
  const limb = panda ? a : shade;
  const hx = polar ? -52 : -38;
  const hy = polar ? -29 : -40;
  if (polar) {
    tail(r, 61, 3, "stub");
    leg(r, "farFore", -25, 13, shade, shade, 55, 17);
    leg(r, "farHind", 57, 13, shade, shade, 49, -17);
    shape(root, "M-58 -22 Q-30 -59 14 -41 Q61 -48 75 -18 Q88 12 68 34 Q44 52 2 43 Q-42 50 -57 26 Q-72 6 -58 -22Z", c);
    gleam(root, "M0 -34 Q25 -36 45 -30");
    leg(r, "fore", -42, 24, c, c, 47, -22);
    leg(r, "hind", 47, 21, c, c, 47, 22);
  } else {
    const rear = hinge("hind", 47, 28, -19, -14);
    egg(rear, 10, 18, 25, 20, limb);
    const bodyX = koala ? 8 : 18;
    egg(root, bodyX, 2, 57, 60, c);
    egg(root, bodyX - 9, 16, 34, 38, panda ? light : a, false);
    const arm = hinge("arm", 21, -5, -47, koala ? 19 : 0, root, 12);
    if (sloth) {
      shape(arm, "M-3 -15 Q19 -23 24 -5 Q29 18 11 38 Q1 49 -15 54 Q-31 60 -35 49 Q-40 38 -27 33 Q-8 26 -11 9 Q-14 -7 -3 -15Z", limb);
      for (const [x, y] of [[-34,41],[-30,48],[-24,52]]) {
        shape(arm, `M${x} ${y} q-6 -1 -10 5 q-1 4 4 3 l8 -4Z`, CREAM, 1.15);
      }
    } else {
      shape(arm, "M-5 -11 Q15 -17 22 1 Q20 25 -3 40 Q-17 48 -23 35 Q-25 24 -14 13Z", limb);
      detail(arm, "M-17 32 l6 3 M-14 27 l6 3");
    }
    const paw = hinge("fore", -11, 37, 22, 0, root, 8);
    shape(paw, "M-3 -12 Q13 -15 19 -1 Q26 19 13 28 Q-7 38 -27 26 Q-36 22 -29 12 Q-26 6 -20 5 Q-14 -7 -3 -12Z", limb);
    mark(paw, "M-25 15 Q-10 12 -7 25 Q-17 30 -26 24 Q-33 21 -25 15Z", panda ? "#bc9290" : light);
  }
  const head = group(root, hx, hy);
  for (const [name, x, y, swing] of [["earFar",-36,-26,-15],["ear",26,-30,18]]) {
    const ear = hinge(name, x, y, swing, 0, head);
    const size = koala ? 28 : polar ? 16 : 21;
    if (koala) {
      shape(ear, "M-23 14 Q-36 8 -27 0 Q-35 -11 -24 -15 Q-24 -28 -12 -25 Q-5 -34 5 -29 Q20 -34 26 -21 Q38 -14 30 -2 Q36 9 25 19 Q13 31 -3 26Z", c);
      egg(ear, 0, 0, 19, 20, a, false);
      detail(ear, "M-21 -10 l-7 -5 M-20 -1 l-9 -2 M20 3 l9 -3", CREAM, 2);
    } else {
      egg(ear, 0, 0, size, size * 0.92, panda ? a : c);
      egg(ear, 0, 1, size * 0.56, size * 0.54, panda ? "#987577" : polar ? a : "#e7c9c6", false);
    }
  }
  shape(head, polar
    ? "M-41 -27 Q-19 -45 14 -34 Q42 -25 44 2 Q43 38 6 44 Q-22 48 -44 33 Q-68 30 -67 13 Q-67 0 -53 -1Z"
    : "M-45 -22 Q-30 -43 8 -38 Q41 -34 51 -8 Q64 26 37 43 Q14 55 -20 45 Q-52 38 -61 18 Q-69 -1 -45 -22Z", c);
  if (panda) {
    const l = group(head, -34, 3, 24);
    egg(l, 0, 0, 22, 24, a, false);
    const rr = group(head, 8, 3, -25);
    egg(rr, 0, 0, 20, 24, a, false);
  } else if (sloth) {
    mark(head, "M-59 2 Q-51 -20 -29 -19 Q-16 -21 -12 -11 Q0 -23 18 -19 Q42 -17 50 2 Q56 28 33 41 Q6 55 -26 42 Q-55 36 -59 2Z", CREAM);
    mark(head, "M-57 -1 Q-46 -18 -30 -11 Q-15 -6 -15 6 Q-30 9 -51 19 Q-58 12 -57 -1Z M-4 3 Q1 -14 16 -13 Q37 -11 46 1 Q49 14 34 22 Q18 8 -4 3Z", a);
  } else {
    egg(head, polar ? -43 : -20, 21, polar ? 24 : 22, polar ? 16 : 19, koala ? light : CREAM, false);
  }
  const nx = polar ? -54 : koala ? -15 : -21;
  const ny = koala ? 9 : 17;
  egg(head, nx, ny, koala ? 11 : 8, koala ? 18 : 6, "#62484c", true);
  gleam(head, `M${nx - 4} ${ny - (koala ? 8 : 2)} q3 -3 7 -2`);
  face(head, polar ? [[-40,-8,0.8],[-10,-9,0.59]] : [[-35,-1,0.84],[10,-3,0.7]],
    polar ? [[2,15,15,8]] : [[-47,23,12,8],[30,21,16,9]], [polar ? -48 : -20, 29, 0.83]);
}

function chunky(r, kind) {
  const { root, c, a, shade, light, shape, egg, mark, detail, gleam, group, face } = r;
  const hippo = kind === "hippo";
  tail(r, 76, -2, hippo ? "stub" : "tuft");
  leg(r, "farFore", -23, 19, shade, a, 49, 17);
  leg(r, "farHind", 68, 19, shade, a, 47, -19);
  shape(root, "M-65 -15 Q-52 -49 1 -47 Q46 -52 72 -30 Q97 -13 91 15 Q92 42 60 54 Q22 63 -19 49 Q-65 44 -68 12Z", c);
  mark(root, "M-56 21 Q-13 50 36 46 Q68 44 87 26 Q76 50 51 52 Q-6 62 -48 41Z", light);
  gleam(root, "M5 -39 Q31 -44 50 -35 M60 -31 l7 4");
  leg(r, "fore", -40, 25, c, a, 48, -20);
  leg(r, "hind", 54, 28, c, a, 47, 21);
  const g = group(root, -61, -27);
  ear(r, g, "earFar", -23, -27, -37, 27, shade, PINK);
  ear(r, g, "ear", 25, -22, 41, hippo ? 24 : 36, c, PINK);
  shape(g, "M-42 -27 Q-13 -48 21 -28 Q46 -14 43 15 Q40 40 11 48 Q-21 50 -50 36 Q-74 26 -76 11 Q-77 -7 -54 -11Z", c);
  if (!hippo) {
    shape(g, "M-66 6 Q-81 -12 -78 -35 Q-76 -44 -71 -37 Q-64 -25 -42 -11 Q-40 3 -49 9Z", CREAM);
    shape(g, "M-40 -5 Q-43 -15 -37 -23 Q-33 -25 -32 -19 Q-31 -13 -25 -9Z", "#efddc6", 1.75);
  }
  shape(g, hippo
    ? "M-68 -1 Q-62 -13 -42 -8 Q-19 -15 -13 5 Q-4 29 -23 38 Q-42 45 -63 31 Q-80 27 -79 12 Q-78 3 -68 -1Z"
    : "M-69 4 Q-56 -4 -43 1 Q-27 7 -26 20 Q-22 34 -41 37 Q-65 39 -75 26 Q-81 14 -69 4Z", a);
  egg(g, -67, 10, hippo ? 5 : 4, 3.5, "#916d75", false);
  egg(g, -43, 8, hippo ? 4.5 : 3, 3.0, "#916d75", false);
  if (hippo) {
    shape(g, "M-63 28 L-52 29 L-53 40 Q-58 45 -63 39Z", CREAM, 1.4);
    shape(g, "M-41 29 L-31 26 L-30 37 Q-35 43 -40 38Z", CREAM, 1.4);
  } else detail(g, "M3 19 Q16 28 10 37 M18 -18 Q30 -13 33 -5", shade, 2.1);
  face(g, [[-37,-13,0.78],[-6,-17,0.67]], [[20,12,16,10]], [-51,25,0.94]);
}

function littleMammal(r, kind) {
  const { root, c, a, shade, light, shape, mark, egg, detail, gleam, group, hinge, face } = r;
  const hedgehog = kind === "hedgehog";
  const mouse = kind === "mouse";
  const kangaroo = kind === "kangaroo";
  const squirrel = kind === "squirrel";
  const tail = hinge("tail", 53, 12, -25, 0, root, -9);
  if (mouse) {
    shape(tail, "M-3 1 Q20 5 30 28 Q39 46 57 45 Q73 44 69 32 Q65 24 71 24 Q87 29 80 45 Q72 63 49 56 Q30 52 21 37 Q10 16 -6 14Z", a, 1.9);
    gleam(tail, "M27 31 Q35 47 46 48");
  } else if (squirrel) {
    shape(tail, "M-3 8 Q16 4 10 -23 Q-3 -60 16 -93 Q36 -126 67 -111 Q96 -100 87 -70 Q82 -51 65 -46 Q76 -66 61 -65 Q47 -65 51 -51 Q67 -19 49 7 Q31 33 0 24Z", a);
    mark(tail, "M20 -78 Q38 -113 65 -104 Q83 -98 81 -77 Q76 -94 58 -91 Q35 -84 34 -61 Q32 -39 43 -20 Q26 -19 20 -35 Q11 -59 20 -78Z", light);
    gleam(tail, "M25 -79 Q33 -93 47 -98");
    detail(tail, "M20 9 Q38 0 43 -14 M21 -69 Q31 -94 51 -98", shade, 2);
  } else if (kangaroo) {
    shape(tail, "M-19 0 Q14 4 42 24 Q69 44 99 29 Q119 21 110 35 Q101 52 69 55 Q28 54 -17 27Z", c);
    gleam(tail, "M33 35 Q56 49 76 44");
  }
  if (hedgehog) {
    const coat = hinge("quills", 15, -3, 9, 0, root, -4);
    shape(coat, "M-69 20 Q-81 3 -67 -13 L-70 -28 Q-62 -34 -49 -33 L-51 -48 Q-40 -53 -29 -46 Q-24 -55 -15 -62 Q-8 -62 -1 -53 Q10 -62 19 -62 Q24 -59 26 -50 Q40 -58 49 -53 Q53 -50 52 -39 Q66 -42 73 -34 Q79 -29 76 -21 Q90 -18 90 -7 Q89 0 84 4 Q95 11 91 19 Q89 25 80 30 Q90 41 77 47 Q31 71 -24 53 Q-64 45 -69 20Z", a);
    for (const d of [
      "M-28 -40 q9 2 11 9 M-6 -45 q6 3 7 10 M17 -43 q7 3 8 10 M43 -39 q7 3 6 9",
      "M-11 -23 q8 1 10 8 M12 -21 q9 2 10 9 M37 -21 q10 0 12 8 M61 -16 q8 1 10 7",
      "M15 -1 q9 1 13 8 M40 -1 q9 0 12 7 M65 1 q10 2 12 8 M22 19 q7 1 12 6 M47 20 q9 -1 13 6 M66 28 q6 0 9 2",
    ]) detail(coat, d, "#f6d3a7", 2.2, 0.64);
  }
  const bodyX = kangaroo ? 7 : 20;
  egg(root, bodyX, hedgehog ? 19 : 5, hedgehog ? 57 : 55, hedgehog ? 38 : 51, c);
  egg(root, bodyX - 12, 17, 35, 32, light, false);
  if (kangaroo) {
    shape(root, "M-32 9 Q-9 22 15 7 Q21 38 -5 46 Q-28 48 -32 9Z", a, 1.8);
    detail(root, "M-26 12 Q-9 22 10 12", "#9b6252", 2.2);
  }
  const hind = hinge("hind", 32, 21, hedgehog ? 13 : -21, 0, root, 10);
  if (kangaroo || squirrel) {
    shape(hind, "M-12 -13 Q18 -28 29 -3 Q45 25 20 44 Q0 58 -42 56 Q-53 55 -51 46 Q-51 38 -24 35 Q-8 33 -0 22 Q-24 13 -12 -13Z", c);
    detail(hind, "M-37 46 l-1 8 M-43 46 l-1 7");
    gleam(hind, "M0 -11 Q14 -15 20 -5");
  } else {
    egg(hind, 1, 24, 25, 14, a);
    detail(hind, "M-13 27 l-1 7 M-6 28 l-1 6");
  }
  const paw = hinge("fore", -25, 16, -36, 0, root, -7);
  shape(paw, "M-1 -11 Q12 -12 12 1 Q7 22 -11 27 Q-24 30 -25 20 Q-27 12 -13 7Z", c, 1.9);
  const g = group(root, kangaroo ? -48 : -58, hedgehog ? -4 : -35);
  if (mouse) {
    for (const [name, x, y, deg] of [["earFar",-31,-30,-18],["ear",27,-37,19]]) {
      const e = hinge(name, x, y, deg, 0, g);
      egg(e, 0, 0, name === "ear" ? 28 : 19, name === "ear" ? 28 : 20, c);
      egg(e, 0, 1, name === "ear" ? 20 : 13, name === "ear" ? 20 : 13, a, false);
      gleam(e, "M-12 -12 Q-8 -17 -3 -18");
    }
  } else {
    ear(r, g, "earFar", -26, -23, -24, kangaroo ? 55 : 24, shade, PINK);
    ear(r, g, "ear", 19, -26, 33, kangaroo ? 60 : 30, c, PINK);
  }
  shape(g, hedgehog
    ? "M-27 -31 Q0 -38 21 -20 Q37 -4 27 21 Q12 43 -15 42 Q-38 42 -51 26 Q-64 15 -68 8 Q-69 1 -57 -2 Q-42 -4 -38 -17Z"
    : "M-34 -26 Q-12 -44 22 -29 Q46 -13 39 12 Q37 38 9 43 Q-17 49 -43 34 Q-62 24 -66 12 Q-70 3 -56 -3 Q-42 -8 -34 -26Z", c);
  mark(g, "M-65 9 Q-50 11 -39 7 Q-27 16 -21 18 Q-5 29 22 25 Q7 46 -15 42 Q-47 40 -65 9Z", light);
  if (squirrel) {
    mark(g, "M-24 -32 Q-17 -30 -13 -27 Q-17 -22 -24 -19 Q-25 -26 -24 -32Z M-12 -35 Q-1 -35 5 -32 Q3 -27 -6 -22 Q-5 -28 -12 -35Z", a);
    detail(g, "M9 20 Q18 15 22 18", a, 2.2);
  }
  egg(g, -59, 8, 7, 5.5, mouse ? "#996479" : "#6a4847", false);
  gleam(g, "M-63 7 q2 -2 5 -2");
  if (mouse) detail(g, "M-48 15 l-17 -2 M-46 20 l-16 4 M-24 19 l15 3");
  face(g, [[-32,-4,0.8],[-4,-8,0.58]], [[5,12,13,8]], [-49,23,0.84]);
}

function reptile(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, group, hinge, face } = r;
  if (kind === "snake") {
    const tail = hinge("tail", 56, 14, -39);
    shape(tail, "M-12 -5 Q13 -9 29 -17 Q47 -30 48 -48 Q55 -56 61 -49 Q72 -28 55 -8 Q37 14 0 18Z", c);
    shape(root, "M-80 21 Q-85 1 -57 -7 Q-25 -21 28 -10 Q65 -5 72 11 Q85 39 47 52 Q-2 69 -54 55 Q-81 49 -80 21Z", c);
    mark(root, "M-79 27 Q-14 58 69 25 Q63 53 17 57 Q-27 62 -59 52 Q-77 46 -79 27Z", a);
    detail(root, "M-53 50 l-3 -10 M-30 55 l-1 -11 M-2 56 l1 -10 M27 53 l2 -11 M48 46 l3 -11", shade, 1.8);
    shape(root, "M-48 -59 Q-12 -79 3 -47 Q15 -29 -4 -11 Q-14 2 -8 12 Q5 25 46 14 Q65 10 65 19 Q63 31 36 36 Q-22 47 -47 25 Q-64 7 -43 -17 Q-34 -26 -40 -36Z", c);
    spots(r, root, [[-27,-29,0.55,1],[-35,4,0.55,6],[-17,25,0.55,45],[12,28,0.55,16],[39,24,0.45,5]], shade);
    const g = group(root, -57, -49);
    shape(g, "M-44 -8 Q-39 -31 -11 -34 Q18 -38 38 -18 Q52 0 34 20 Q17 38 -20 32 Q-51 27 -54 11 Q-58 2 -44 -8Z", c);
    mark(g, "M-52 10 Q-14 28 36 18 Q20 35 -16 31 Q-44 26 -52 10Z", a);
    gleam(g, "M-24 -24 Q-12 -30 1 -27");
    face(g, [[-26,-6,0.83],[4,-9,0.7]], [[19,12,14,8]], [-32,20,0.92]);
    return;
  }

  const croc = kind === "crocodile";
  const dragon = kind === "dragon";
  const tail = hinge("tail", 50, croc ? 19 : 24, -32, 0, root, -10);
  shape(tail, "M-14 -13 Q24 1 49 -13 Q68 -25 76 -42 Q84 -42 82 -30 Q83 1 53 14 Q15 31 -18 16Z", c);
  mark(tail, "M-9 4 Q41 22 78 -22 Q72 4 53 13 Q15 31 -18 16Z", a);
  if (dragon) shape(tail, "M72 -29 Q65 -35 68 -46 Q80 -45 85 -55 Q93 -46 90 -36 Q86 -26 72 -29Z", a);
  if (croc) {
    leg(r, "farFore", -39, 22, shade, a, 36, 20);
    leg(r, "farHind", 52, 25, shade, a, 36, -22);
  } else if (dragon) {
    const wing = hinge("wingFar", 15, -17, -34, 0);
    shape(wing, "M-10 4 Q-8 -35 26 -69 Q42 -83 54 -83 Q43 -66 49 -51 Q57 -41 72 -41 Q46 -28 47 -11 Q21 -17 -2 15Z", a);
    detail(wing, "M1 -2 Q18 -49 46 -72 M2 1 Q27 -35 52 -43", shade, 2.4);
  }
  const ridge = croc ? [[-24,-24],[0,-36],[25,-38],[49,-27],[69,-20]]
    : dragon ? [[-9,-54],[13,-33],[39,-27],[59,-10]] : [];
  for (const [x,y] of ridge) {
    const g = group(root, x, y);
    shape(g, "M-13 10 Q-12 -6 -3 -15 Q0 -18 4 -13 Q12 -3 11 11Z", a, 1.9);
  }
  if (!croc && !dragon) {
    const far = hinge("farHind", -6, 26, -18, 0, root, 9);
    shape(far, "M-9 -12 Q8 -20 22 -5 Q34 20 12 39 Q-8 49 -27 45 Q-38 43 -33 34 Q-29 27 -11 28 Q-3 21 -9 14 Q-22 1 -9 -12Z", shade);
  }
  shape(root, croc
    ? "M-67 -17 Q-44 -30 -26 -23 Q-7 -39 24 -34 Q65 -35 76 -8 Q88 21 65 39 Q36 58 -24 48 Q-66 51 -72 14Z"
    : "M-54 -48 Q-32 -53 -16 -34 Q0 -26 23 -25 Q61 -31 69 4 Q81 34 49 55 Q10 75 -31 54 Q-61 37 -60 7Z", c);
  mark(root, croc
    ? "M-64 17 Q-28 42 14 38 Q49 39 73 24 Q63 47 26 48 Q-24 53 -57 41Z"
    : "M-51 -25 Q-45 -11 -25 -8 Q-32 22 -2 36 Q21 50 51 47 Q22 68 -13 60 Q-58 53 -57 8Z", light);
  if (croc) {
    spots(r, root, [[-8,-14,0.55,8],[14,-18,0.64,28],[37,-16,0.61,-5],[58,-4,0.51,7],[25,4,0.52,2],[48,13,0.44,12]], shade);
    leg(r, "fore", -43, 26, c, a, 35, -23);
    leg(r, "hind", 45, 28, c, a, 36, 23);
  } else {
    detail(root, "M-55 7 Q-42 15 -31 12 M-50 23 Q-39 28 -27 27 M-43 37 Q-29 43 -17 42", shade, 1.8);
    const hind = hinge("hind", 30, 27, 24, 0, root, 14);
    shape(hind, "M-11 -16 Q13 -24 24 -3 Q38 18 16 35 Q2 48 -32 46 Q-44 46 -43 35 Q-43 26 -18 26 Q-7 20 -13 15 Q-28 0 -11 -16Z", c);
    detail(hind, "M-34 36 l-1 7 M-27 35 l-1 8");
    const arm = hinge("arm", -30, 7, -31, 0, root, -14);
    shape(arm, "M-7 -8 Q7 -12 11 -1 Q10 13 -8 18 Q-23 22 -26 14 Q-29 8 -17 7 Q-11 3 -7 -8Z", c, 1.95);
    detail(arm, "M-24 12 l6 2 M-19 8 l4 2");
    if (!dragon) shape(arm, "M-23 11 Q-32 10 -31 6 Q-29 2 -22 5 Q-24 0 -19 -1 Q-15 -1 -14 5Z", c, 1.45);
    if (dragon) {
      const wing = hinge("wing", 21, -9, -42);
      shape(wing, "M-7 8 Q-8 -23 11 -53 Q22 -72 43 -77 Q29 -57 39 -43 Q45 -37 57 -35 Q37 -25 38 -8 Q20 -17 1 12Z", a);
      detail(wing, "M0 4 Q12 -45 33 -65 M2 6 Q22 -30 42 -36", shade, 2.3);
      gleam(wing, "M5 -20 Q12 -40 22 -51");
    }
  }

  const g = group(root, croc ? -65 : -53, croc ? -21 : -45);
  if (dragon) {
    shape(g, "M-32 -26 Q-40 -47 -35 -53 Q-29 -56 -21 -43 L-13 -27Z", CREAM);
    shape(g, "M6 -28 Q10 -59 20 -65 Q27 -69 26 -57 Q23 -46 27 -30Z", CREAM);
    ear(r, g, "ear", 29, -22, 55, 40, c, a);
  }
  shape(g, croc
    ? "M-27 -17 Q-23 -38 -5 -34 Q7 -37 16 -22 Q39 -25 43 -3 Q48 21 25 30 Q-2 40 -35 32 Q-77 31 -82 14 Q-92 -2 -77 -10 Q-61 -18 -48 -9 Q-37 -8 -27 -17Z"
    : dragon
      ? "M-45 -22 Q-25 -46 12 -41 Q39 -39 47 -17 Q57 10 40 31 Q22 49 -9 41 Q-40 45 -61 28 Q-79 19 -77 2 Q-78 -13 -65 -17 Q-56 -19 -45 -22Z"
      : "M-45 -27 Q-21 -51 14 -44 Q41 -43 49 -20 Q61 10 38 32 Q15 52 -18 45 Q-54 48 -74 29 Q-88 16 -86 -2 Q-86 -20 -69 -23 Q-54 -23 -45 -27Z", c);
  mark(g, croc
    ? "M-80 11 Q-68 18 -43 18 Q-18 18 3 9 Q19 10 24 22 Q18 34 -19 35 Q-54 34 -74 24Z"
    : "M-74 12 Q-60 22 -34 19 Q-21 29 22 28 Q30 27 42 20 Q31 42 1 42 Q-33 42 -53 31 Q-69 25 -74 12Z", light);
  egg(g, croc ? -70 : -61, croc ? -1 : -7, 4.3, 3, shade, false);
  egg(g, croc ? -56 : -48, croc ? 0 : -7, 3.1, 2.7, shade, false);
  if (croc) {
    for (const x of [-68,-51,-34]) shape(g, `M${x} 16 l9 0 q-2 11 -6 9Z`, CREAM, 1.3);
  } else if (!dragon) {
    spots(r, g, [[-8,-30,0.49,8],[10,-30,0.58,-10],[26,-23,0.43,33]], shade);
  }
  face(g, croc ? [[-21,-13,0.85],[8,-15,0.67]] : [[-36,-9,0.83],[-7,-13,0.72]],
    [[croc ? 25 : 13,12,16,9]], [-48, croc ? 24 : 21, 1.06,
      dragon ? null : "M-12 -1 l7 1 q-1 4 -4 5Z M5 0 l6 -3 q0 5 -3 6Z"]);
}

function birdFoot(r, x, y, swing, webbed, color = "#e9ab65") {
  const g = r.hinge(x < 0 ? "foreFoot" : "hindFoot", x, y, swing, 0, r.root, 8);
  r.shape(g, webbed
    ? "M-5 -6 H4 L2 14 Q-1 16 -1 18 Q12 24 7 31 Q-1 35 -8 33 Q-18 35 -23 29 Q-34 29 -28 22 L-10 13Z"
    : "M-4 -8 H4 L3 16 Q5 21 5 24 Q2 29 -2 25 Q-4 20 -12 25 Q-22 36 -26 29 Q-27 24 -20 20 Q-30 25 -32 21 Q-33 17 -25 14 L-7 12Z", color, 1.85);
  r.detail(g, "M-15 24 l5 -5 M-8 28 l3 -6", "#a57557", 1.3);
}

function feather(r, g, x, y, angle, length, width, color, eyespot) {
  const f = r.group(g, x, y, angle);
  r.shape(f, `M0 4 Q${-width * 0.8} ${-length * 0.47} ${-width} ${-length * 0.72}
    Q${-width * 0.9} ${-length} 0 ${-length}
    Q${width} ${-length} ${width} ${-length * 0.72} Q${width * 0.83} ${-length * 0.42} 0 4Z`, color, 1.95);
  r.detail(f, `M0 -3 Q-2 ${-length * 0.52} 1 ${-length * 0.8}`, "#ffedcd", 1.9, 0.57);
  if (eyespot) {
    const yy = -length * 0.77;
    r.egg(f, 0, yy, width * 0.71, width * 0.91, "#e3c37c");
    r.egg(f, 0, yy + 1, width * 0.52, width * 0.66, "#78b9b3", false);
    r.egg(f, 0, yy + 3, width * 0.29, width * 0.43, "#777aa7", false);
    r.gleam(f, `M-4 ${yy - 5} q2 -3 5 -3`);
  }
}

function landBird(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, cheek, eye, group, hinge, beak } = r;
  const rooster = kind === "rooster";
  const hen = kind === "hen";
  const turkey = kind === "turkey";
  const peacock = kind === "peacock";
  const parrot = kind === "parrot";
  const eagle = kind === "eagle";
  const fowl = rooster || hen;
  const tail = hinge("tail", turkey || peacock ? 39 : 49, 8, peacock ? 15 : -20, 0, root, -8);
  if (turkey || peacock) {
    for (let i = 0; i < 9; i++) {
      const color = peacock ? (i % 2 ? a : "#79ad91") : (i % 2 ? a : "#b98065");
      feather(r, tail, 0, 0, -56 + i * 16, (peacock ? 144 : 113) - Math.abs(i - 4) * 5, peacock ? 18 : 17, color, peacock);
      if (turkey) {
        const g = group(tail, 0, 0, -56 + i * 16);
        const l = 113 - Math.abs(i - 4) * 5;
        detail(g, `M-13 ${-l + 16} Q0 ${-l + 7} 13 ${-l + 16}`, "#f6d5a5", 5.5);
      }
    }
  } else if (rooster) {
    shape(tail, "M-10 13 Q-8 -39 25 -65 Q51 -83 70 -59 Q84 -45 74 -25 Q69 -43 56 -41 Q39 -41 24 -8 Q13 16 -10 13Z", a);
    shape(tail, "M-1 12 Q5 -30 33 -44 Q57 -55 77 -39 Q89 -21 80 -5 Q72 -24 56 -22 Q37 -20 24 8 Q9 20 -1 12Z", "#79978f");
    gleam(tail, "M19 -34 Q37 -64 54 -63");
  } else {
    const colors = parrot ? [a,"#8f9fc4","#e5ba77"] : [a,c,a];
    for (let i = 0; i < 3; i++) feather(r, tail, 3, 3, 116 - i * 24, (parrot ? 99 : 73) - i * 7, 12, colors[i], false);
  }
  birdFoot(r, 20, 39, 24, false);
  birdFoot(r, -15, 43, -26, false);
  shape(root, "M-60 -22 Q-34 -56 7 -38 Q41 -32 61 -10 Q77 16 57 40 Q26 62 -10 55 Q-55 53 -65 17 Q-71 -2 -60 -22Z", c);
  mark(root, "M-61 8 Q-39 38 -10 39 Q31 43 61 31 Q48 54 14 56 Q-35 64 -55 35Z", light);
  const wing = hinge("wing", 1, -8, -52, 0, root, 8);
  shape(wing, "M-23 -4 Q0 -25 21 -10 Q32 -6 49 -9 Q51 3 36 13 Q49 13 45 20 Q42 27 30 30 Q33 37 20 43 Q2 51 -15 41 Q-34 30 -32 14 Q-30 3 -23 -4Z", parrot ? a : shade);
  if (parrot) mark(wing, "M19 -8 Q32 -6 47 -8 Q49 3 33 14 Q46 14 44 20 Q38 30 26 31 Q33 36 22 41 Q16 45 8 45 Q18 28 13 21 Q19 20 19 13 Q27 7 19 -8Z", "#8eaccb");
  else if (hen || turkey) detail(wing, "M-9 14 q7 10 16 6 q8 10 15 4 M-14 28 q8 10 15 6 q8 8 13 5", light, 2.7);
  else detail(wing, "M7 13 Q25 13 39 1 M3 27 Q17 30 32 22", parrot ? CREAM : light, 2.2);
  gleam(wing, "M-21 9 Q-11 -5 2 -7");
  const g = group(root, -52, turkey ? -38 : -47);
  if (fowl) {
    shape(g, rooster
      ? "M-34 -25 Q-45 -34 -41 -43 Q-36 -53 -24 -41 Q-29 -65 -15 -68 Q-2 -70 -1 -50 Q9 -64 16 -56 Q23 -47 14 -34 Q34 -45 35 -32 Q30 -19 16 -16Z"
      : "M-29 -24 Q-37 -44 -26 -46 Q-19 -49 -13 -39 Q-12 -55 0 -52 Q8 -50 6 -38 Q25 -49 28 -35 Q30 -25 14 -20Z", "#d98376");
    shape(g, "M-37 13 Q-53 21 -49 34 Q-45 43 -37 35 Q-38 47 -27 45 Q-18 42 -21 25Z", "#d98376", 1.85);
  }
  if (peacock) {
    const crest = hinge("crest", 0, -24, 16, 0, g);
    for (const [x,y] of [[-10,-31],[5,-42],[20,-33]]) {
      detail(crest, `M2 1 Q3 -15 ${x} ${y}`, a, 3.2, 1);
      egg(crest, x, y, 6.5, 8.2, a);
    }
  }
  if (turkey) {
    shape(g, "M-36 -13 Q-49 -15 -49 3 Q-43 9 -45 21 Q-53 32 -42 38 Q-30 39 -28 24 Q-25 10 -31 3Z", "#dc8790");
  }
  shape(g, eagle
    ? "M-42 -18 Q-36 -37 -6 -40 Q23 -43 36 -20 Q46 -4 37 13 Q44 20 36 23 L24 22 Q19 34 11 28 Q2 41 -7 34 Q-19 42 -27 32 Q-39 35 -41 24 Q-56 16 -52 3Z"
    : "M-45 -18 Q-32 -41 -1 -37 Q28 -37 38 -14 Q52 11 30 30 Q6 49 -24 37 Q-47 29 -52 9 Q-54 -4 -45 -18Z", eagle ? a : turkey ? "#e6a493" : c);
  if (parrot || peacock) mark(g, "M-45 -8 Q-28 -22 -9 -17 Q6 -10 0 8 Q-8 28 -25 23 Q-48 18 -45 -8Z", CREAM);
  if (eagle) mark(g, "M-45 -8 Q-30 -18 -13 -15 Q-3 -12 -5 -3 Q-8 14 -28 16 Q-44 16 -45 -8Z", "#f0d9ac");
  if (parrot) {
    mark(g, "M-32 -27 Q-13 -39 13 -32 Q7 -24 -7 -24 Q-23 -21 -32 -27Z", "#e9bd75");
    gleam(g, "M-18 -28 Q-10 -31 -2 -30");
  }
  eye(g, -26, -4, 0.89);
  cheek(g, -8, 16, 15, 9);
  detail(g, "M8 7 q9 -1 12 -7 M9 13 q11 1 15 -5", light, 2.1);
  beak(g, -40, 14, parrot ? "#e5b679" : "#efb05f", parrot || eagle ? "hook" : "short");
}

function waterBird(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, cheek, eye, group, hinge, beak } = r;
  const penguin = kind === "penguin";
  const flamingo = kind === "flamingo";
  const swan = kind === "swan";
  if (penguin) {
    birdFoot(r, 14, 64, 19, true);
    birdFoot(r, -32, 65, -18, true);
    const far = hinge("wingFar", -49, -8, 32);
    shape(far, "M5 -12 Q-19 -18 -41 13 Q-46 24 -39 28 Q-17 32 7 8Z", shade);
    shape(root, "M-64 -35 Q-53 -59 -20 -53 Q6 -54 25 -34 Q53 -12 61 16 Q70 46 47 66 Q19 90 -25 77 Q-65 69 -71 32 Q-83 -2 -64 -35Z", c);
    mark(root, "M-58 -11 Q-36 -25 -12 -7 Q18 -6 28 23 Q45 59 16 73 Q-2 83 -31 73 Q-70 62 -69 28 Q-70 4 -58 -11Z", a);
    const wing = hinge("wing", 26, 6, -43);
    shape(wing, "M-15 -10 Q2 -29 19 -12 Q33 2 44 32 Q47 41 34 41 Q20 43 10 29 Q-3 22 -15 -10Z", c);
    gleam(wing, "M1 -11 Q12 -13 21 0");
    eye(root, -48, -22, 0.82);
    cheek(root, -35, 3, 16, 9);
    beak(root, -67, 1, "#efae66", "short", 1);
    return;
  }
  const tail = hinge("tail", 59, 13, -26);
  shape(tail, "M-12 -4 Q9 -17 29 -22 Q48 -32 45 -23 Q40 -3 26 6 Q40 2 39 9 Q35 26 7 27 L-17 15Z", c);
  if (flamingo) {
    for (const [name, x, swing, pose] of [["farLeg",26,23,-14],["leg",-16,-21,-3]]) {
      const g = hinge(name, x, 28, swing, pose, root, 17);
      shape(g, name === "leg"
        ? "M-5 -3 L5 -3 L4 49 L8 87 Q9 92 4 95 L-26 96 Q-35 92 -29 88 L-7 85 L-6 48Z"
        : "M-4 -5 H5 L25 36 Q29 43 22 47 L0 60 Q-5 70 -13 66 Q-22 62 -16 57 L15 39Z", "#dc9b9a", 2.35);
      detail(g, name === "leg" ? "M-3 43 l6 -1" : "M19 37 l5 1", "#a57171", 2.2);
    }
  } else if (!swan) {
    birdFoot(r, 14, 43, 28, true);
    birdFoot(r, -22, 46, -27, true);
  } else {
    const foot = hinge("foot", 18, 37, -34);
    shape(foot, "M-10 -1 Q13 -6 31 -7 Q44 -4 40 6 Q40 15 31 16 Q24 25 16 21 Q12 17 10 10 L-4 14Z", "#b39288", 1.85);
  }
  const neck = flamingo
    ? "M-49 -90 Q-79 -72 -65 -43 Q-58 -29 -47 -22 Q-37 -16 -47 -7 Q-68 7 -63 32 Q-56 38 -46 32 Q-46 20 -33 10 Q-12 -5 -23 -23 Q-28 -34 -40 -41 Q-56 -53 -32 -72Z"
    : swan
      ? "M-70 -102 Q-37 -96 -39 -78 Q-46 -59 -57 -46 Q-70 -27 -49 -17 Q-33 -11 -15 -15 Q-8 -13 -7 1 Q-29 26 -63 27 Q-88 22 -93 -4 Q-96 -30 -81 -48 Q-69 -64 -80 -78Z"
      : "M-76 -82 Q-55 -82 -37 -69 Q-35 -47 -39 -25 Q-39 -7 -16 0 Q-33 31 -65 26 Q-78 8 -74 -18 Q-66 -40 -76 -50Z";
  shape(root, neck, c);
  shape(root, "M-57 1 Q-41 -20 -11 -15 Q21 -21 45 -8 Q60 -1 70 15 Q82 36 42 51 Q6 64 -32 52 Q-66 44 -69 25 Q-72 12 -57 1Z", c);
  mark(root, "M-63 25 Q-32 46 11 43 Q37 42 67 30 Q58 47 26 53 Q-10 62 -40 47 Q-58 41 -63 25Z", light);
  const wing = hinge("wing", 2, 11, -58, flamingo ? 7 : 0);
  shape(wing, swan
    ? "M-30 8 Q-30 -8 -7 -21 Q11 -30 18 -47 Q27 -52 32 -42 Q39 -31 23 -12 Q48 -30 51 -21 Q55 -12 37 1 Q61 -11 62 -2 Q61 7 45 16 Q61 14 57 24 Q47 40 19 42 Q-14 46 -28 31 Q-36 21 -30 8Z"
    : "M-29 1 Q-18 -16 8 -12 Q38 -14 52 -26 Q58 -25 56 -18 Q49 -5 40 0 Q59 -5 57 2 Q54 14 38 20 Q50 20 44 29 Q26 42 5 41 Q-19 43 -29 27 Q-39 15 -29 1Z",
  flamingo || swan ? a : shade);
  detail(wing, "M1 21 Q20 23 35 10 M-2 11 Q7 10 21 2", light, 2.6);
  gleam(wing, "M-24 10 Q-20 -3 -9 -7");
  const g = group(root, flamingo ? -53 : -63, flamingo ? -91 : swan ? -92 : -76);
  shape(g, "M-36 -17 Q-22 -36 1 -32 Q27 -33 34 -10 Q43 13 23 26 Q-1 41 -23 26 Q-44 18 -43 1Z", c);
  if (swan) mark(g, "M-43 3 Q-36 -11 -26 -11 Q-20 -9 -19 -4 Q-25 8 -37 17Z", "#665357");
  if (!flamingo && !swan) mark(g, "M-31 -20 Q-10 -37 10 -30 Q14 -23 5 -19 Q-15 -19 -23 -12 Z", a);
  cheek(g, 3, 14, 15, 9);
  eye(g, -21, -5, 0.85);
  beak(g, -34, 11, flamingo ? "#efb5a6" : "#efb166", flamingo ? "bent" : swan ? "short" : "flat", flamingo || swan ? 1 : 1.12);
}

const SHARK_SIZES = {
  baby:    [0.83, "#eac572", "#fff0d3"],
  mommy:   [1.00, "#dc9fb5", "#fce3df"],
  daddy:   [1.18, "#89b6d1", "#e0eef4"],
  grandma: [0.95, "#ae9fc8", "#f0e8f6"],
  grandpa: [1.08, "#87b7af", "#e5eee4"],
};

function swimmer(r, kind, variant) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, cheek, eye, hinge, group, mouth } = r;
  const shark = kind === "shark";
  const seal = kind === "seal";
  const tail = hinge("tail", 65, seal ? 14 : 10, -38, 0, root, -9);
  if (shark) {
    shape(tail, "M-11 -8 Q11 -9 20 -22 Q34 -43 42 -61 Q54 -66 50 -49 Q51 -20 34 -3 Q29 3 34 10 Q48 22 46 38 Q43 51 33 43 Q17 31 12 20 L-10 15Z", c);
    gleam(tail, "M22 -16 Q33 -33 41 -48");
  } else {
    shape(tail, seal
      ? "M-10 -9 Q11 -10 24 -22 Q38 -32 49 -29 Q56 -27 52 -18 Q42 -6 28 -1 Q52 -5 56 7 Q59 17 45 20 Q27 27 4 16 L-10 13Z"
      : "M-12 -9 Q8 -10 14 -24 Q24 -43 51 -45 Q63 -44 59 -36 Q51 -23 34 -17 Q50 -18 62 -5 Q67 3 60 7 Q39 14 24 4 Q13 18 -10 19Z", c);
    detail(tail, seal ? "M21 3 Q33 5 42 11 M22 -4 Q35 -12 40 -18" : "M27 -17 Q36 -29 49 -36", shade, 2);
  }
  if (!seal) {
    shape(root, shark
      ? "M-35 -34 Q-13 -44 -4 -64 Q5 -92 18 -87 Q18 -70 31 -51 Q41 -42 44 -31Z"
      : "M-32 -37 Q-13 -52 -9 -66 Q-5 -76 12 -77 Q23 -76 18 -70 Q13 -63 19 -56 Q28 -47 41 -35Z", c);
  }
  const body = shark
    ? "M-105 -1 Q-99 -25 -61 -39 Q-23 -56 20 -41 Q50 -32 68 -12 Q81 0 76 14 Q63 41 17 47 Q-24 55 -69 44 Q-107 36 -109 15 Q-111 6 -105 -1Z"
    : seal
      ? "M-87 -28 Q-73 -56 -41 -51 Q-19 -49 -13 -23 Q-3 -11 23 -8 Q50 -6 69 7 Q79 14 73 27 Q53 52 2 50 Q-52 52 -74 39 Q-90 30 -94 12 Q-104 -2 -92 -15Z"
      : "M-85 -13 Q-79 -39 -48 -46 Q-2 -59 36 -33 Q58 -20 74 0 Q80 12 68 23 Q47 41 7 44 Q-39 48 -70 28 Q-82 21 -92 24 Q-119 27 -123 14 Q-125 5 -115 4 Q-94 5 -85 -13Z";
  shape(root, body, c);
  mark(root, shark
    ? "M-108 17 Q-94 30 -79 24 Q-36 14 -5 24 Q36 41 72 19 Q56 42 17 46 Q-29 54 -69 43 Q-105 36 -108 17Z"
    : seal
      ? "M-90 16 Q-68 33 -38 31 Q4 45 66 28 Q43 51 2 49 Q-49 51 -70 39 Q-87 31 -90 16Z"
      : "M-122 14 Q-105 16 -86 10 Q-67 14 -58 22 Q1 51 70 19 Q45 41 7 43 Q-42 47 -70 27 Q-81 20 -92 23 Q-119 26 -122 14Z", a);
  gleam(root, seal ? "M-63 -38 Q-49 -45 -37 -41 M-1 0 Q16 1 34 7" : "M-73 -25 Q-39 -46 -9 -39 M9 -37 l10 3");
  const fin = hinge("fin", seal ? -28 : -2, 16, -47);
  shape(fin, seal
    ? "M-12 -6 Q8 -20 28 5 Q44 21 28 38 Q15 52 5 41 Q-12 25 -18 11Z"
    : "M-17 -5 Q-6 -23 15 -10 Q31 -2 44 22 Q52 34 43 36 Q24 42 0 28 Q-16 17 -17 -5Z", c);
  gleam(fin, "M-8 -3 Q3 -11 14 -2");
  if (seal) {
    spots(r, root, [[-9,0,0.56,1],[11,4,0.47,-20],[43,13,0.5,15],[28,18,0.35,5]], shade);
    egg(root, -80, 6, 19, 13, light, false);
    egg(root, -88, 1, 6.4, 4.3, "#6c4b4b", false);
    detail(root, "M-76 8 l-15 1 M-72 13 l-22 7 M-67 14 l15 3");
  }
  if (shark) {
    for (const x of [-19, -10, -1]) detail(root, `M${x} -20 q-6 8 -2 16`, shade, 2.35, 0.95);
    if (variant === "grandma" || variant === "grandpa") {
      const glasses = group(root, -66, -10);
      egg(glasses, 0, 0, 22, 23, variant === "grandma" ? "#967fa6" : "#668c8c");
      egg(glasses, 0, 0, 18.7, 20, a, false);
      detail(glasses, "M19 -1 Q25 -8 34 -7", variant === "grandma" ? "#7b627f" : "#547875", 2.8, 1);
      if (variant === "grandpa") {
        mark(root, "M-94 20 Q-86 10 -79 17 Q-71 10 -63 18 Q-70 24 -78 23 Q-88 27 -94 20Z", CREAM);
      }
    }
  }
  eye(root, shark ? -66 : seal ? -67 : -63, shark ? -10 : -15, shark && variant === "baby" ? 0.91 : 0.81);
  cheek(root, shark ? -47 : -50, 11, 16, 9);
  mouth(root, shark ? -79 : seal ? -80 : -94, shark ? 24 : 17, shark ? 1.25 : 0.88,
    shark ? "M-12 -1 l7 1 q-1 4 -4 5Z M5 0 l6 -3 q0 5 -3 6Z" : null);
}

function softSea(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, face, hinge, group } = r;
  if (kind === "octopus") {
    const tentacles = [
      [-66,11,30,0.92], [-57,22,19,0.94], [-38,32,8,0.89], [-18,36,-1,0.98],
      [5,37,-11,1], [28,35,-23,0.93], [48,30,-35,0.92], [62,16,-47,0.88],
    ];
    tentacles.forEach(([x, y, angle, scale], i) => {
      const tip = hinge(`arm${i}`, x, y, i % 2 ? -23 : 25, angle);
      const g = group(tip, 0, 0, 0, scale);
      if (i >= 4) g.setAttribute("transform", `scale(${-scale} ${scale})`);
      shape(g, "M-12 -8 Q4 -13 13 0 Q14 27 4 39 Q-2 57 -22 57 Q-39 55 -41 41 Q-42 32 -34 33 Q-20 45 -14 29 Q-8 18 -12 -8Z", i % 2 ? c : a);
      for (const [sx,sy,s] of [[-1,26,3.8],[-7,39,3.5],[-20,47,3.2],[-33,43,2.5]]) egg(g, sx, sy, s, s * 0.65, light, false);
    });
    shape(root, "M-70 -5 Q-75 -47 -46 -64 Q-19 -84 24 -65 Q57 -54 66 -19 Q85 13 61 34 Q32 58 -14 49 Q-56 50 -68 27 Q-78 14 -70 -5Z", c);
    mark(root, "M-67 20 Q-34 43 5 37 Q42 35 68 21 Q55 44 24 48 Q-33 58 -56 36Z", light);
    gleam(root, "M-53 -44 Q-37 -62 -17 -62 M-8 -63 l7 1");
    spots(r, root, [[28,-45,0.53,3],[44,-33,0.43,20],[46,-46,0.31,14]], a);
    face(root, [[-41,-10,0.95],[-3,-14,0.73]], [[-55,13,13,8],[19,9,17,9]], [-27,21,1.02]);
  } else if (kind === "jellyfish") {
    for (let i = 0; i < 6; i++) {
      const arm = hinge(`tentacle${i}`, -54 + i * 21, 20, (i % 2 ? 1 : -1) * (15 + i * 2));
      const length = 71 + (i % 3) * 16;
      shape(arm, `M-7 -5 Q10 7 6 30 Q2 45 9 57 Q15 ${length - 15} 8 ${length - 3}
        Q4 ${length + 5} 0 ${length - 1} Q-3 ${length - 7} 1 ${length - 15} Q4 63 0 57
        Q-14 42 -4 25 Q2 10 -9 1Z`, i % 2 ? c : a, 1.75);
      gleam(arm, "M3 11 Q7 22 1 32");
    }
    shape(root, "M-88 9 Q-84 -41 -53 -58 Q-29 -79 10 -71 Q61 -68 76 -34 Q91 -10 92 11 Q96 23 81 27 Q69 39 52 30 Q40 44 22 35 Q5 48 -11 36 Q-26 47 -43 34 Q-59 41 -71 29 Q-90 32 -88 9Z", c);
    mark(root, "M-86 11 Q-73 23 -62 13 Q-48 27 -33 18 Q-15 30 -1 21 Q15 33 32 23 Q49 33 61 21 Q82 27 91 12 Q96 25 81 26 Q70 38 52 29 Q39 44 22 34 Q5 48 -11 36 Q-26 46 -43 33 Q-59 40 -71 28 Q-88 31 -86 11Z", a);
    gleam(root, "M-65 -32 Q-53 -52 -35 -55 M-28 -58 l10 -2 M30 -56 Q48 -50 57 -41");
    egg(root, 43, -22, 8, 12, light, false);
    face(root, [[-46,-14,0.81],[-9,-18,0.73]], [[-64,5,12,7],[12,1,16,9]], [-30,12,0.87]);
  } else {
    const star = group(root);
    r.parts.rays = star;
    r.moving.push((flap) => star.setAttribute("transform", `skewX(${-10 * flap}) scale(1 ${1 - 0.06 * flap})`));
    shape(star, "M-20 -29 Q-15 -53 -5 -87 Q-1 -101 10 -92 Q23 -77 34 -37 Q57 -42 87 -38 Q105 -36 95 -23 Q88 -12 54 14 Q65 36 72 65 Q79 84 63 83 Q43 80 12 59 Q-7 79 -30 93 Q-44 99 -46 82 Q-46 61 -36 33 Q-71 25 -95 10 Q-108 1 -99 -11 Q-88 -22 -49 -21Z", c);
    mark(star, "M-88 -8 Q-56 -14 -30 -8 Q-13 -17 -9 -42 Q-5 -62 4 -70 Q9 -39 20 -17 Q38 -19 65 -24 Q87 -28 85 -23 Q60 -9 36 12 Q49 30 55 59 Q29 47 11 32 Q-14 55 -29 71 Q-31 46 -18 24 Q-47 13 -63 8Z", a);
    for (const [x,y,s] of [[2,-51,4],[5,-70,2.5],[70,-23,3.8],[54,-19,2.8],[51,60,4],[42,48,3],[-27,69,4],[-25,54,3],[-73,-3,4],[-58,0,3.4],[-19,43,3.2],[32,27,3.2]]) {
      egg(star, x, y, s, s * 0.75, light, false);
    }
    gleam(star, "M-81 -7 Q-72 -10 -64 -9 M-4 -74 l4 -11");
    face(root, [[-26,-8,0.84],[8,-13,0.71]], [[-42,13,13,8],[23,9,15,8]], [-12,20,0.84]);
  }
}

function shellSea(r, kind) {
  const { root, c, a, light, shade, shape, mark, egg, detail, gleam, face, hinge, group } = r;
  if (kind === "crab") {
    for (const sign of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const leg = hinge(`leg${sign}:${i}`, sign * (26 + i * 12), 11 + i * 4, sign * (26 - i * 5), sign * (9 - i * 10));
        const g = group(leg);
        if (sign < 0) g.setAttribute("transform", "scale(-1 1)");
        shape(g, "M-3 -4 Q10 -11 22 2 Q38 15 42 34 Q46 49 39 50 Q34 51 31 40 Q26 23 14 19 Q1 19 -4 9Z", i % 2 ? a : c, 1.85);
        detail(g, "M23 10 l-4 7", shade, 1.7);
      }
      const arm = hinge(sign < 0 ? "leftClaw" : "rightClaw", sign * 53, -6, sign * 42, sign * 12);
      const g = group(arm);
      if (sign < 0) g.setAttribute("transform", "scale(-1 1)");
      shape(g, "M-6 0 Q6 -5 13 -23 Q17 -30 24 -23 Q28 -19 25 -12 Q17 11 3 13Z", c);
      shape(g, "M11 -24 Q0 -44 14 -60 Q27 -76 32 -68 Q32 -64 27 -55 Q23 -46 29 -40 Q34 -43 38 -56 Q42 -66 49 -60 Q68 -38 48 -21 Q28 -8 11 -24Z", c);
      mark(g, "M12 -28 Q32 -16 53 -34 Q50 -23 40 -19 Q23 -13 12 -28Z", a);
      gleam(g, "M14 -45 Q16 -53 22 -58 M40 -34 q8 -4 10 -10");
    }
    shape(root, "M-70 1 Q-63 -36 -33 -39 Q-15 -37 -1 -34 Q43 -44 62 -19 Q78 12 57 35 Q32 58 -6 51 Q-45 55 -64 30 Q-72 19 -70 1Z", c);
    mark(root, "M-66 16 Q-42 36 -8 35 Q31 38 64 18 Q51 48 17 50 Q-15 54 -38 45 Q-58 39 -66 16Z", a);
    for (const [x,y,s] of [[-35,-27,0.91],[4,-30,0.87]]) {
      const g = group(root, x, y);
      shape(g, "M-10 15 L-11 -1 Q-10 -19 2 -18 Q16 -19 17 -4 L15 16Z", c);
      r.eye(g, 1, -4, s);
    }
    r.cheek(root, -50, 5, 15, 10);
    r.cheek(root, 29, 4, 16, 9);
    r.mouth(root, -20, 17, 1.12);
  } else {
    const tail = hinge("tail", 66, 26, -34);
    shape(tail, "M-4 -10 Q21 -9 33 -15 Q45 -14 41 -8 Q28 9 1 10Z", c);
    for (const [name,x,y,angle] of [["farFront",-31,23,32],["farRear",48,21,-29],["rear",48,32,36]]) {
      const g = hinge(name, x, y, angle);
      shape(g, "M-12 -7 Q10 -15 20 7 Q32 20 23 28 Q10 41 -12 27 Q-28 16 -12 -7Z", shade);
    }
    shape(root, "M-68 12 Q-59 -47 -18 -56 Q37 -72 64 -37 Q85 -14 78 20 Q55 49 -8 45 Q-47 44 -69 23Z", a);
    shape(root, "M-68 14 Q-47 26 -13 29 Q34 32 79 11 Q85 25 66 35 Q39 55 -8 52 Q-49 49 -66 31 Q-73 26 -68 14Z", "#e0bc85", 2.45);
    mark(root, "M-39 -19 Q-28 -37 -2 -41 L23 -23 L18 5 Q4 15 -22 13Z", light);
    mark(root, "M28 -28 L45 -48 Q65 -35 71 -13 L49 1Z M-4 -44 L-17 -54 Q10 -63 35 -54 L24 -31Z M-46 -21 L-53 -34 Q-41 -49 -25 -53 L-12 -44Z", light);
    detail(root, "M-66 13 L-39 -19 L-53 -34 M-39 -19 L-22 13 L-30 25 M-39 -19 L-2 -41 L-15 -55 M-2 -41 L23 -23 L47 -47 M23 -23 L18 5 L33 25 M23 -23 L49 1 L74 -13 M49 1 L56 19 M18 5 L-22 13", "#7b7956", 2.15);
    gleam(root, "M-30 -31 Q-19 -39 -7 -40 M-50 32 Q-36 39 -24 40");
    const front = hinge("flipper", -38, 34, -42);
    shape(front, "M-16 -8 Q0 -18 15 -7 Q33 8 28 25 Q27 43 15 44 Q4 45 -3 32 Q-17 25 -21 9Z", c);
    spots(r, front, [[-1,5,0.37,1],[8,12,0.43,7],[15,20,0.32,0]], shade);
    const g = group(root, -81, -12);
    shape(g, "M-45 -11 Q-29 -35 -1 -33 Q24 -31 32 -13 Q43 12 22 28 Q-4 42 -31 24 Q-54 11 -45 -11Z", c);
    mark(g, "M-47 4 Q-23 28 27 20 Q10 39 -16 30 Q-40 22 -47 4Z", light);
    face(g, [[-27,-9,0.81],[1,-11,0.57]], [[12,11,15,8]], [-29,18,0.82]);
  }
}

function seahorse(r) {
  const { root, c, a, shade, light, shape, mark, egg, detail, gleam, face, hinge, group } = r;
  const tail = hinge("tail", 4, 28, 27, 0, root, 10);
  shape(tail, "M-29 -4 Q-32 23 -19 43 Q-5 66 33 63 Q63 58 64 32 Q65 10 47 7 Q29 4 22 17 Q16 27 27 33 Q34 36 37 28 Q42 20 47 30 Q48 40 33 44 Q13 50 5 33 Q-1 20 6 5Z", c);
  gleam(tail, "M-16 41 Q1 59 22 55 M52 15 Q58 20 57 29");
  const fin = hinge("fin", 16, -11, -40);
  shape(fin, "M-3 -6 Q12 -28 29 -34 Q50 -41 56 -33 Q61 -26 42 -17 Q62 -20 64 -13 Q64 -6 42 2 Q58 0 56 8 Q48 21 17 17Z", a);
  detail(fin, "M5 0 Q28 -18 47 -29 M9 6 Q29 -7 53 -12 M13 11 Q32 4 47 6", shade, 1.4);
  shape(root, "M-27 -49 Q-7 -62 10 -42 Q34 -17 35 4 Q35 28 18 38 Q-7 54 -31 40 Q-51 23 -48 2 Q-45 -18 -39 -36Z", c);
  mark(root, "M-35 -42 Q-47 -20 -47 3 Q-47 29 -30 39 Q-14 50 4 44 Q-12 33 -11 16 Q-17 -8 -18 -35Z", a);
  detail(root, "M-45 -4 Q-33 3 -17 2 M-46 12 Q-34 17 -11 13 M-40 25 Q-25 30 -9 24 M-30 37 Q-14 39 -4 34", shade, 1.75);
  spots(r, root, [[0,-19,0.58,29],[17,-1,0.52,5],[11,15,0.44,12]], light);
  const g = group(root, -35, -68);
  shape(g, "M-29 -22 Q-33 -35 -22 -38 Q-21 -52 -12 -51 Q-6 -50 -2 -42 Q20 -52 23 -40 Q24 -31 30 -30 Q39 -28 36 -14Z", a);
  shape(g, "M-32 -19 Q-16 -37 10 -34 Q43 -32 47 -8 Q50 10 28 25 Q7 40 -18 24 Q-35 16 -45 22 Q-65 29 -72 14 Q-78 1 -66 -4 Q-49 -2 -42 -13Z", c);
  gleam(g, "M-11 -24 Q0 -30 13 -25 M-62 5 q6 -4 12 -3");
  egg(g, -65, 10, 6.4, 5, shade, false);
  face(g, [[-25,-9,0.9],[5,-13,0.65]], [[13,10,17,9]], [-57,18,0.69]);
}

function bugLegs(r, positions) {
  const { hinge, detail, shape, shade, a } = r;
  for (const [i, [x, y, rest]] of positions.entries()) {
    const leg = hinge(`leg${i}`, x, y, (i % 2 ? 1 : -1) * 28, rest, r.root, 14);
    shape(leg, "M-5 -2 Q0 -8 5 -2 Q2 15 9 22 Q13 27 7 31 Q-3 32 -7 23 Q-11 14 -5 -2Z", i % 2 ? a : shade, 1.6);
    detail(leg, "M-5 26 l5 -2", shade, 1.4);
  }
}

function bugs(r, kind) {
  const { root, c, a, shade, light, shape, mark, egg, detail, gleam, face, hinge, group } = r;
  const bee = kind === "bee";
  const ladybug = kind === "ladybug";
  const dragonfly = kind === "dragonfly";
  const firefly = kind === "firefly";
  const ant = kind === "ant";
  const caterpillar = kind === "caterpillar";
  const snail = kind === "snail";
  if (ant) bugLegs(r, [[-39,12,19],[-22,12,7],[-6,13,-6],[-30,18,10],[-12,18,-3],[7,16,-18]]);
  else if (caterpillar) bugLegs(r, [[-52,18,0],[-31,18,0],[-10,18,0],[11,18,0],[32,18,0],[53,18,0]]);
  else if (!snail && !dragonfly) bugLegs(r, [[-29,18,0],[-8,18,0],[13,18,0],[34,18,0]]);
  if (snail) {
    shape(root, "M-94 12 Q-82 -9 -64 -1 Q-49 18 -34 21 Q-10 18 12 25 Q50 33 73 29 Q91 16 101 19 Q112 22 102 33 Q83 64 41 64 Q9 64 -16 58 Q-42 55 -67 59 Q-103 63 -105 39 Q-107 25 -94 12Z", c);
    mark(root, "M-103 40 Q-86 51 -61 47 Q-37 43 -14 45 Q26 55 57 49 Q82 48 99 37 Q86 61 41 63 Q9 63 -16 57 Q-42 54 -67 58 Q-96 57 -103 40Z", light);
    const shell = hinge("shell", 10, -21, 12, 0, root, -6);
    shape(shell, "M-55 18 Q-71 -17 -48 -45 Q-24 -71 15 -66 Q46 -63 62 -39 Q85 -9 66 21 Q52 46 15 49 Q-28 59 -55 18Z", a);
    mark(shell, "M-49 -24 Q-35 -53 -9 -55 Q18 -64 40 -46 Q51 -36 56 -17 Q41 -43 14 -43 Q-18 -43 -28 -22 Q-38 -1 -22 16 Q-7 32 14 22 Q35 13 25 -3 Q19 -11 7 -5 Q2 0 8 5 Q-8 3 -6 -7 Q-2 -23 16 -22 Q35 -21 41 -4 Q48 15 29 31 Q2 45 -24 33 Q-58 17 -49 -24Z", "#f3bc9e");
    detail(shell, "M-45 -30 Q-22 -57 11 -49 Q41 -43 46 -17 Q52 12 25 26 Q3 39 -18 20 Q-35 4 -26 -18 Q-18 -34 4 -34 Q29 -33 31 -12 Q33 7 16 12 Q-1 16 -8 3 Q-15 -9 -4 -17 Q8 -21 15 -13", "#996950", 3.15, 0.88);
    gleam(shell, "M-41 -36 Q-24 -53 -6 -53 M-35 29 Q-28 37 -18 40");
  } else if (caterpillar) {
    const segments = [[82,18,21,22],[62,9,25,29],[38,2,28,33],[10,0,30,36],[-19,-2,33,38]];
    segments.forEach(([x,y,rx,ry], i) => {
      const g = hinge(`segment${i}`, x, y + 21, (i % 2 ? 1 : -1) * (10 + i * 3), 0, root, 5);
      egg(g, 0, -21, rx, ry, i % 2 ? a : c);
      egg(g, 4, -18, rx * 0.53, ry * 0.35, light, false);
      gleam(g, "M-9 -39 Q-4 -43 2 -42");
    });
  } else if (ant) {
    const abdomen = hinge("abdomen", 31, -4, -19, 0, root, 7);
    shape(abdomen, "M-11 7 Q-12 -18 8 -27 Q36 -46 64 -30 Q88 -14 74 11 Q64 38 30 43 Q-2 45 -11 7Z", a);
    gleam(abdomen, "M18 -24 Q41 -36 59 -23");
    detail(abdomen, "M18 -23 Q5 -9 11 12 M39 -29 Q25 -7 31 18", shade, 2.25);
    egg(root, 19, 8, 23, 21, c);
    egg(root, -13, 4, 30, 29, c);
  } else {
    const long = dragonfly ? 104 : firefly ? 72 : 77;
    if (!ladybug) {
      const wingCount = dragonfly ? 4 : 2;
      for (let i = 0; i < wingCount; i++) {
        const angle = dragonfly ? -53 + 34 * i : -4 + 49 * i;
        const wing = hinge(`wing${i}`, 13 + (i % 2) * 17, -10, i % 2 ? 47 : -42, angle);
        const s = dragonfly ? 1.24 : 0.9;
        const g = group(wing, 0, 0, 0, s);
        shape(g, "M-2 7 Q-22 -15 -21 -48 Q-21 -76 -5 -83 Q7 -87 14 -74 Q33 -44 10 -10Z", i % 2 ? "#e1edf1" : "#d0e5e9", 1.85);
        detail(g, "M1 -2 Q6 -32 -7 -74 M3 -33 Q14 -42 17 -53 M1 -39 Q-12 -45 -17 -59", "#8fadb9", 1.55, 0.73);
        gleam(g, "M-13 -47 Q-16 -63 -8 -73");
      }
    }
    const body = hinge("abdomen", 15, 4, dragonfly ? -20 : -12, 0, root, 8);
    const d = dragonfly
      ? "M-39 -12 Q-6 -25 13 -10 Q47 -10 72 -5 Q104 -3 106 7 Q108 18 73 21 Q37 27 10 23 Q-21 32 -36 22 Q-52 6 -39 -12Z"
      : `M-44 -10 Q-32 -38 10 -36 Q49 -39 ${long - 3} -15 Q${long + 12} 4 ${long - 3} 29 Q50 55 16 51 Q-18 54 -39 32 Q-57 16 -44 -10Z`;
    shape(body, d, c);
    if (ladybug) {
      mark(body, "M-39 7 Q-38 -29 -5 -35 Q42 -39 66 -21 Q88 -4 79 19 Q70 38 46 46 Q13 55 -11 46 Q-38 38 -44 22Z", a);
      detail(body, "M-24 17 Q11 13 41 30 Q55 38 62 38", shade, 2.2);
      const shell = hinge("shell", 1, -12, 22, 0, body);
      shape(shell, "M-25 -4 Q-16 -25 11 -23 Q47 -25 68 -3 Q80 10 68 23 Q62 30 50 34 Q40 17 18 14 Q0 16 -15 8Z", a, 1.9);
      for (const [g,x,y,radius] of [[shell,-6,-8,7],[shell,24,-11,8],[shell,50,-1,7],[body,22,33,8],[body,47,36,5],[body,2,29,6]]) egg(g,x,y,radius,radius * 0.86,c,false);
      gleam(shell, "M1 -16 Q11 -20 19 -18");
    } else if (bee) {
      mark(body, "M-15 -31 Q-4 -36 10 -35 Q-8 -11 -7 11 Q-6 32 3 50 Q-8 49 -20 43 Q-34 3 -15 -31Z M25 -35 Q40 -34 49 -29 Q30 -8 31 11 Q30 32 39 49 Q28 53 17 50 Q3 7 25 -35Z M62 -23 Q70 -18 75 -12 Q69 2 69 16 Q70 24 72 29 Q65 37 57 41 Q45 13 62 -23Z", a);
      gleam(body, "M9 -27 Q17 -29 22 -28 M48 -25 l10 5");
    } else if (firefly) {
      egg(body, 47, 19, 31, 26, a);
      const glow = r.radial([[0,"#fff5ac",0.97],[0.44,"#ffed98",0.78],[0.72,"#ffe78b",0.25],[1,"#ffe78b",0]],
        { cx: 0.5, cy: 0.5, fx: 0.5, fy: 0.5, r: 0.5 });
      r.oval(body, 49, 17, 54, 45, glow);
      gleam(body, "M33 10 Q42 1 55 4");
      detail(body, "M4 -28 Q-14 -5 -2 18 M20 -27 Q9 -10 16 1", shade, 2.1);
    } else {
      for (const [x,y,h] of [[20,-8,28],[40,-7,28],[60,-5,25],[78,-3,21],[93,1,15]]) {
        detail(body, `M${x} ${y} q-6 8 -1 ${h}`, a, 3.05, 0.82);
      }
      gleam(body, "M16 -4 Q48 0 75 0");
    }
  }
  const g = group(root, snail ? -66 : caterpillar ? -62 : -48, snail ? 6 : -14);
  for (const [name,x,angle,length] of [
    ["antennaFar",-26,-31, snail ? 44 : 35],
    ["antenna",-2,21, snail ? 58 : ant ? 49 : 44],
  ]) {
    const stalk = hinge(name, x, -24, name === "antenna" ? 21 : -24, angle, g);
    const color = snail || caterpillar ? c : shade;
    const d = ant
      ? `M-1 -29 Q-1 -38 -17 ${-length + 10} Q-23 ${-length} -15 ${-length} Q11 ${-length + 8} 7 -28 L5 5 L-3 6Z`
      : `M-4 8 Q-7 -11 -4 ${-length + 10} Q-17 ${-length + 6} -13 ${-length - 5} Q-8 ${-length - 14} 2 ${-length - 9} Q15 ${-length - 3} 11 ${-length + 5} Q10 ${-length + 9} 4 ${-length + 10} Q2 -9 5 8Z`;
    shape(stalk, d, color, 1.85);
    if (snail) r.eye(stalk, -2, -length + 2, 0.58);
    else if (!ant) egg(stalk, -1, -length, 5.1, 5.1, light, false);
  }
  shape(g, "M-44 -15 Q-36 -37 -6 -36 Q24 -36 37 -14 Q49 9 32 28 Q11 49 -19 41 Q-49 33 -52 11 Q-56 -1 -44 -15Z", ladybug ? c : snail || caterpillar ? c : light);
  if (dragonfly) {
    egg(g, -33, -4, 18, 24, a, false);
    egg(g, -1, -9, 18, 25, a, false);
  }
  gleam(g, "M-36 -19 Q-22 -31 -11 -30");
  face(g, snail ? [] : [[-30,-5,dragonfly ? 0.96 : 0.87],[1,-9,dragonfly ? 0.93 : 0.72]],
    [[-40,15,12,7],[14,11,15,9]], [-21,24,0.96]);
}

const SPECIES = {
  goat: ["#dbc7aa", "#967665", quadruped],
  rooster: ["#da986b", "#71948c", landBird],
  hen: ["#f3dcc0", "#dca587", landBird],
  donkey: ["#aaa0a4", "#746267", quadruped],
  turkey: ["#b3866f", "#dba675", landBird],
  goose: ["#f3e9d7", "#edd0ab", waterBird],
  giraffe: ["#e8bb72", "#b47a54", tallMammal],
  zebra: ["#f4e9d8", "#655b63", quadruped],
  tiger: ["#eaab6b", "#7a5748", quadruped],
  panda: ["#f4ecdf", "#63565c", bearLike],
  kangaroo: ["#cf9b73", "#edbe98", littleMammal],
  penguin: ["#6b7c93", "#f3ede7", waterBird],
  polarbear: ["#e9edf1", "#e4cfd0", bearLike],
  hippo: ["#a6a1bf", "#c6abc2", chunky],
  crocodile: ["#87b187", "#c5ce90", reptile],
  snake: ["#a2b984", "#e5d396", reptile],
  fox: ["#dd926b", "#f7e2c4", quadruped],
  deer: ["#ce9b74", "#896957", quadruped],
  squirrel: ["#d79a70", "#b67660", littleMammal],
  hedgehog: ["#e1b394", "#9d735e", littleMammal],
  mouse: ["#bab0bc", "#e7abb3", littleMammal],
  raccoon: ["#a59ba2", "#6e6470", quadruped],
  koala: ["#a5a7b5", "#e7c7c8", bearLike],
  sloth: ["#bb9885", "#8e6b62", bearLike],
  rhino: ["#a2a9b9", "#c4b6ba", chunky],
  camel: ["#d9ac79", "#a67d5f", tallMammal],
  shark: ["#eac572", "#fff0d3", swimmer],
  octopus: ["#ca9cbf", "#e5afbd", softSea],
  crab: ["#dd907f", "#efb095", shellSea],
  turtle: ["#91ba9c", "#a4a978", shellSea],
  starfish: ["#ebaa91", "#f3c2a5", softSea],
  dolphin: ["#86afcc", "#d8e9ed", swimmer],
  jellyfish: ["#b3abd4", "#e3b5d1", softSea],
  seahorse: ["#e2b084", "#edca9d", seahorse],
  seal: ["#a2afbd", "#d5dde3", swimmer],
  bee: ["#e9c374", "#796268", bugs],
  ladybug: ["#755d65", "#db8f8b", bugs],
  ant: ["#b78978", "#a5766c", bugs],
  caterpillar: ["#a5bd85", "#c6cd92", bugs],
  snail: ["#a7b990", "#d79b87", bugs],
  dragonfly: ["#85b8b2", "#91a6c4", bugs],
  firefly: ["#887b94", "#e2c98a", bugs],
  parrot: ["#8db392", "#e1a782", landBird],
  swan: ["#f3efea", "#e0dce5", waterBird],
  flamingo: ["#e9a9ae", "#d990a1", waterBird],
  peacock: ["#87acc1", "#88aa94", landBird],
  eagle: ["#a9816c", "#f5e6ce", landBird],
  dinosaur: ["#8cb49c", "#bbca88", reptile],
  unicorn: ["#ede2ee", "#c5a3cf", quadruped],
  dragon: ["#aba6d3", "#e1aebf", reptile],
};

const asNumber = (value, fallback) => {
  if (typeof value === "string" && value.trim()) value = Number(value);
  return Number.isFinite(value) ? value : fallback;
};

export function install(kit, registry) {
  const { el, layers, tf, clamp, envAt, actors, hex } = kit;
  const color = (value, fallback) => typeof value === "string" &&
    (/^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value) || globalThis.CSS?.supports("color", value)) ? hex(value) : fallback;
  for (const [kind, [primary, secondary, build]] of Object.entries(SPECIES)) {
    registry[kind] = (spec = {}, layer = "mid") => {
      spec = spec ?? {};
      const variant = kind === "shark" && Object.hasOwn(SHARK_SIZES, spec.size) ? spec.size : "baby";
      const [size, base, accent] = kind === "shark" ? SHARK_SIZES[variant] : [1, primary, secondary];
      const root = el("g", {}, Object.hasOwn(layers, layer) ? layers[layer] : layer);
      const art = size === 1 ? root : el("g", { transform: tf(0, 0, size) }, root);
      const rig = makeBrush(kit, art, color(spec.color, base), color(spec.color2, accent));
      build(rig, kind, variant);
      const state = { x: 0, y: 0, s: 1, rot: 0, flap: 0, mouth: 0, opacity: 1, hop: 0 };
      let flip = false;
      let lastFlap, lastHop, lastMouth, lastTransform, lastOpacity;
      const actor = {
        kind, name: spec.name ?? kind, root, parts: rig.parts,
        set(p = {}) {
          if (p) {
            for (const key of Object.keys(state)) state[key] = asNumber(p[key], state[key]);
            if (p.flip != null) flip = Boolean(p.flip);
          }
          return actor.draw();
        },
        draw() {
          const { x, y, s, rot, opacity } = state;
          const transform = tf(x, asNumber(y - state.hop * s, y), s, rot, flip);
          if (transform !== lastTransform) root.setAttribute("transform", transform);
          const alpha = clamp(opacity);
          if (alpha !== lastOpacity) root.setAttribute("opacity", alpha);
          const flap = clamp(state.flap), hop = clamp(state.hop / 44), mouth = clamp(state.mouth);
          if (flap !== lastFlap || hop !== lastHop) {
            for (const move of rig.moving) move(flap, hop);
          }
          if (mouth !== lastMouth) rig.speak(mouth);
          lastFlap = flap;
          lastHop = hop;
          lastMouth = mouth;
          lastOpacity = alpha;
          lastTransform = transform;
          return actor;
        },
        sing(t, gain = 1) {
          return actor.set({ mouth: clamp(envAt(clamp(asNumber(t, 0), 0, kit.D)) * 1.3 * asNumber(gain, 1)) });
        },
      };
      actors.push(actor);
      return actor.draw();
    };
  }
}
