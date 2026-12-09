// K.person(role, spec, layer)：baby、mom、dad、grandma、grandpa、teacher、farmer、chef、doctor、
// firefighter、police、princess、prince、pirate、astronaut、builder。
// spec 可选 name、skin（与 K.kid 相同的色号或十六进制）、hair、hairColor、shirt、pants、shoes、
// hatColor（角色帽色）、accentColor（配饰色）、glasses/glassesColor、expr。
// baby 可选 posture="sit"（默认）或 "crawl"、pacifier、rattle；pacifierColor/rattleColor 可配色。
// 所有角色以臀部为原点。成人光头身高约 720，头身比约 1:3；帽饰有额外高度。
// set/pose/sing/autoBlink/hold 与 kid 相同。baby 支持 pose("sit")、pose("crawl")，walk 转为爬行。

const adult = { headX: 1.04, headY: 1.09, bodyX: 1.16, bodyY: 2.08, armX: 1.03, armY: 1.60,
  legX: 1.10, thighY: 2.05, shinY: 1.88, footY: 1.14 };
const infant = { headX: 0.86, headY: 0.81, bodyX: 0.79, bodyY: 0.66, armX: 0.75, armY: 0.59,
  legX: 0.90, thighY: 0.50, shinY: 0.55, footY: 0.72 };
const suited = { ...adult, bodyX: 1.25, armX: 1.13, legX: 1.23 };
const hems = { baby: 13, dad: 1, grandpa: 4, teacher: 14, farmer: 1, police: 10, prince: 11, pirate: 10, astronaut: 15, builder: 9 };

const looks = {
  baby: { hair: "bald", shirt: "#e2ba83", pants: "#d5a978", shoes: "#e8cfaa", accentColor: "#e9b189", top: "jacket", bib: true },
  mom: { hair: "ponytail", shirt: "#d48580", pants: "#b88e83", shoes: "#835d61", accentColor: "#e1a393", dress: true, top: "jacket", pattern: "flowers" },
  dad: { hair: "short", shirt: "#769c9e", pants: "#887a6c", shoes: "#71594c", accentColor: "#b7cac0", top: "polo" },
  grandma: { hair: "bun", hairColor: "#77707b", shirt: "#ac91ad", pants: "#8e7f88", shoes: "#71576d", accentColor: "#efd0b8", dress: true, top: "jacket", glasses: true },
  grandpa: { skin: "warm", hair: "short", hairColor: "#8b7e74", shirt: "#a6947b", pants: "#807264", shoes: "#665549", accentColor: "#e3c69c", top: "jacket", glasses: true },
  teacher: { hair: "bun", shirt: "#83a795", pants: "#7a889d", shoes: "#755967", accentColor: "#f0d1a2", top: "jacket", glasses: true, glassesColor: "#788980" },
  farmer: { skin: "honey", hair: "short", shirt: "#b67560", pants: "#627f97", shoes: "#795b49", hatColor: "#deaf69", accentColor: "#edc8a3", top: "coat", pattern: "stripes" },
  chef: { hair: "short", shirt: "#f3e6d8", pants: "#8b8593", shoes: "#675766", hatColor: "#fcf1df", accentColor: "#c87569", top: "coat" },
  doctor: { hair: "ponytail", shirt: "#f1ece1", pants: "#78a4a6", shoes: "#778d9e", accentColor: "#67a5a3", top: "coat" },
  firefighter: { hair: "short", shirt: "#bc6653", pants: "#ad6352", shoes: "#695554", hatColor: "#d36251", accentColor: "#f1d284", top: "coat" },
  police: { hair: "short", shirt: "#637d9e", pants: "#596d8c", shoes: "#65565e", hatColor: "#526d91", accentColor: "#edc78a", top: "coat" },
  princess: { hair: "long", shirt: "#cc92af", pants: "#ac849f", shoes: "#a36d8b", hatColor: "#efc779", accentColor: "#f6d9e5", top: "gown", dress: true },
  prince: { hair: "short", shirt: "#7993b9", pants: "#8b87a5", shoes: "#735a6c", hatColor: "#e4b96e", accentColor: "#f4d99c", top: "coat" },
  pirate: { skin: "warm", hair: "spiky", shirt: "#b8796c", pants: "#6d7486", shoes: "#725852", hatColor: "#685366", accentColor: "#edc393", top: "striped" },
  astronaut: { hair: "short", shirt: "#efe9df", pants: "#ddd6d2", shoes: "#9daeb7", hatColor: "#eae4da", accentColor: "#8daebc", top: "coat", backpack: true, backpackColor: "#a5b7bf" },
  builder: { skin: "honey", hair: "short", shirt: "#899eaa", pants: "#8a8277", shoes: "#705c53", hatColor: "#e9b157", accentColor: "#e6ad62", top: "coat" },
};

export function install(kit, registry) {
  const { el, tf, shade, mix, ink, wash, radial, contour, line, oval, dot, patch, kidHat, kid } = kit;
  const group = (g, x, y, s = 1, rot = 0) => el("g", { transform: tf(x, y, s, rot) }, g);
  const cloth = (g, d, color, width = 2.1) => contour(g, d, wash(color), ink(color), width);
  const shine = (g, d, color, width = 2) => line(g, d, shade(color, 0.5), width).setAttribute("opacity", 0.8);
  const badge = (g, x, y, s, color, symbol = "star") => {
    const b = group(g, x, y, s);
    cloth(b, "M-12 -11 Q0 -15 12 -11 L11 1 Q10 8 0 13 Q-10 8 -11 1 Z", color, 1.5);
    if (symbol === "star") {
      patch(b, "M0 -8 L2 -3 L8 -3 L4 1 L5 7 L0 4 L-5 7 L-4 1 L-8 -3 L-2 -3 Z", "#fff3d4");
    } else {
      patch(b, "M0 -8 Q2 -4 2 -1 Q5 -2 5 -5 Q9 1 5 5 Q0 10 -5 5 Q-9 1 -5 -4 Q-4 -1 -2 0 Q-2 -5 0 -8 Z", "#fff2cf");
    }
  };
  const buttons = (g, x, ys, color) => ys.forEach((y) => {
    oval(g, x, y, 3.4, 2.9, wash(color), true).setAttribute("stroke-width", 1.05);
    dot(g, x - 0.7, y - 0.6, 0.7, shade(color, 0.66));
  });
  const pocket = (g, x, y, color) => {
    const p = group(g, x, y);
    cloth(p, "M-13 -8 Q0 -10 13 -8 L12 6 Q7 14 -10 12 Q-14 6 -13 -8 Z", color, 1.5);
    shine(p, "M-10 -4 Q1 -6 10 -4", color, 1.5);
  };
  const ribbon = (g, x, y, size, color) => {
    const p = group(g, x, y, size);
    cloth(p, "M-1 -4 C-24 -17 -32 -11 -29 1 Q-27 12 -4 5 Q14 14 27 7 Q36 -3 26 -10 Q19 -14 -1 -4 Z", color, 1.9);
    oval(p, 0, 0, 6.5, 5.5, wash(shade(color, 0.18)), true).setAttribute("stroke-width", 1.25);
    line(p, "M-22 -5 L-8 -1 M8 0 L21 4", ink(color), 1.3).setAttribute("opacity", 0.64);
  };
  const collar = (g, color) => {
    cloth(g, "M-28 -111 Q-14 -103 -1 -102 L-14 -81 L-40 -99 Z M28 -111 Q15 -103 1 -102 L14 -81 L40 -99 Z", color, 1.55);
  };

  const bodies = {
    dad(g, { shirt, accentColor }) {
      collar(g, mix(shirt, accentColor, 0.45));
      cloth(g, "M-7 -104 L7 -104 L8 -62 Q0 -59 -7 -62 Z", shade(shirt, 0.10), 1.4);
      buttons(g, 0, [-95, -81, -67], "#f5e2c6");
    },
    mom(g, { accentColor }) {
      const pearl = wash(accentColor, 0.77, 0.18);
      line(g, "M-22 -105 Q0 -82 22 -105", ink(accentColor), 1.15);
      for (const [x, y] of [[-18, -101], [-12, -96], [-6, -93], [0, -92], [6, -93], [12, -96], [18, -101]]) oval(g, x, y, 2.8, 2.6, pearl);
    },
    grandma(g, { accentColor }) {
      const flower = group(g, 38, -67, 0.65, 13);
      for (let a = 0; a < 360; a += 72) el("ellipse", { cx: 0, cy: -7, rx: 5, ry: 7, transform: `rotate(${a})`, fill: wash(accentColor), stroke: ink(accentColor), "stroke-width": 1.3 }, flower);
      dot(flower, 0, 0, 4.5, "#ad8164");
    },
    grandpa(g, { shirt, accentColor, pants }) {
      collar(g, "#f6ead9");
      cloth(g, "M-56 -99 L-28 -106 Q-20 -84 0 -69 Q20 -84 28 -106 L56 -99 Q48 -70 64 -55 L65 5 Q14 21 -65 7 L-64 -55 Q-49 -70 -56 -99 Z", mix(shirt, pants, 0.28));
      for (const [x, y] of [[-31, -54], [0, -54], [31, -54], [-46, -21], [-15, -21], [15, -21], [46, -21]]) {
        patch(g, `M${x} ${y - 15} l10 15 -10 15 -10 -15 Z`, mix(shirt, accentColor, 0.47));
      }
      line(g, "M-57 -40 L57 -40 M-60 -9 L60 -9", shade(accentColor, 0.25), 1.35).setAttribute("opacity", 0.52);
      shine(g, "M-58 2 Q0 14 58 2", shirt);
    },
    teacher(g, { accentColor }) {
      const cord = ink(accentColor);
      line(g, "M-20 -101 Q-16 -66 0 -43 Q13 -66 20 -101", cord, 2.2);
      const id = group(g, 1, -40, 0.9, -7);
      cloth(id, "M-14 -8 Q0 -11 14 -8 L13 15 Q0 18 -14 15 Z", accentColor, 1.6);
      oval(id, -6, 2, 3.8, 4, "#f9e9d3");
      line(id, "M1 0 h8 M1 5 h7 M-9 10 h17", shade(accentColor, 0.56), 1.6);
    },
    farmer(g, { pants, accentColor }) {
      const d = "M-48 -104 L-31 -108 L-22 -76 Q0 -70 22 -76 L31 -108 L47 -104 L44 -67 Q47 -42 58 -23 L55 9 Q45 12 24 10 L5 9 Q0 7 -5 9 L-24 11 Q-43 15 -55 9 L-58 -23 Q-43 -50 -44 -66 Z";
      cloth(g, d, pants);
      shine(g, "M-42 -96 L-35 -74 M41 -99 L35 -74 M-51 -19 Q0 -11 50 -19", pants);
      pocket(g, 0, -37, shade(pants, 0.13));
      buttons(g, -34, [-70], accentColor);
      buttons(g, 34, [-70], accentColor);
      line(g, "M-48 -12 L-46 7 M48 -12 L46 7 M1 -9 L1 8", shade(pants, 0.48), 1.5).setAttribute("stroke-dasharray", "2 3");
    },
    chef(g, { shirt, accentColor }) {
      collar(g, shade(shirt, 0.25));
      line(g, "M-21 -87 Q-14 -78 1 -75 L26 -73 L26 -3", ink(shirt), 1.5).setAttribute("opacity", 0.63);
      for (const x of [-18, 17]) buttons(g, x, [-60, -43, -25], accentColor);
      ribbon(g, 0, -87, 0.85, accentColor);
      const apron = shade(shirt, 0.32);
      cloth(g, "M-59 -13 Q0 -4 59 -13 L64 29 Q0 41 -63 29 Z", apron, 1.8);
      line(g, "M-57 -7 Q0 2 55 -7", mix(apron, accentColor, 0.68), 2);
      pocket(g, 30, 13, shade(apron, 0.32));
    },
    doctor(g, { shirt, accentColor }) {
      cloth(g, "M-37 -103 L-19 -107 L0 -90 L19 -107 L36 -103 L29 -49 L-27 -44 Z", accentColor);
      for (const side of [-1, 1]) {
        const half = el("g", { transform: `scale(${side} 1)` }, g);
        cloth(half, "M23 -113 L43 -106 L39 -91 L48 -82 L10 -44 L16 -88 Z", shade(shirt, 0.29), 1.65);
      }
      line(g, "M0 -44 L-2 34", ink(shirt), 1.5).setAttribute("opacity", 0.54);
      pocket(g, 39, -45, shade(shirt, 0.45));
      line(g, "M33 -48 v-12 M39 -49 v-9", accentColor, 2.5);
      const tube = mix(accentColor, "#503c53", 0.43);
      line(g, "M-21 -102 C-43 -86 -33 -55 -17 -57 C-3 -59 -2 -74 -7 -83 M-17 -57 C-14 -39 14 -34 21 -63 Q29 -87 21 -103", tube, 3.6);
      oval(g, 19, -60, 6.3, 5.4, wash("#adbec0"), true).setAttribute("stroke-width", 1.3);
      dot(g, 18, -61, 2.7, "#f9ebd6");
    },
    firefighter(g, { shirt, accentColor }) {
      const strip = wash(accentColor, 0.45, 0.16);
      pocket(g, -40, -52, shade(shirt, 0.11));
      for (const y of [-26, 13]) {
        contour(g, `M-63 ${y} Q0 ${y + 10} 63 ${y} l0 7 Q0 ${y + 17} -63 ${y + 7} Z`, strip, ink(shirt), 1.3);
      }
      line(g, "M0 -99 L0 36", ink(shirt), 2.25);
      line(g, "M4 -97 L4 32", shade(shirt, 0.38), 1.55);
      badge(g, 37, -67, 0.77, accentColor, "flame");
    },
    police(g, { shirt, accentColor }) {
      collar(g, shade(shirt, 0.30));
      cloth(g, "M-5 -98 L5 -98 L7 -91 L4 -86 L9 -57 L0 -49 L-8 -57 L-4 -86 L-7 -91 Z", mix(shirt, "#383a5b", 0.42), 1.55);
      pocket(g, -37, -58, shade(shirt, 0.13));
      badge(g, 38, -66, 0.75, accentColor);
      buttons(g, 0, [-38, -23, -12], accentColor);
      cloth(g, "M-66 -4 Q0 10 66 -4 L65 5 Q0 19 -65 5 Z", mix(shirt, "#4e3d4b", 0.63), 1.65);
      cloth(g, "M-10 2 L10 2 L10 13 L-10 13 Z", accentColor, 1.5);
    },
    princess(g, { shirt, accentColor }) {
      cloth(g, "M-47 -98 Q-17 -102 0 -83 Q16 -102 47 -98 L45 -84 Q31 -69 0 -76 Q-29 -67 -44 -84 Z", accentColor);
      oval(g, 0, -80, 7, 6, wash(shade(shirt, 0.30)), true).setAttribute("stroke-width", 1.25);
      cloth(g, "M-55 -27 Q0 -15 55 -27 L57 -19 Q0 -1 -57 -19 Z", accentColor, 1.6);
    },
    prince(g, { shirt, accentColor }) {
      collar(g, shade(shirt, 0.38));
      cloth(g, "M-56 -95 L-41 -106 Q-5 -71 57 -27 L47 -12 Q-20 -62 -56 -95 Z", accentColor, 1.8);
      shine(g, "M-44 -96 Q-9 -63 47 -25", accentColor, 2);
      for (const x of [-54, 54]) {
        const shoulder = group(g, x, -97);
        cloth(shoulder, "M-13 -5 Q0 -12 13 -4 L12 4 Q0 0 -13 5 Z", accentColor, 1.55);
      }
      buttons(g, -11, [-54, -35, -17, 2, 13], accentColor);
      badge(g, 36, -75, 0.58, accentColor);
    },
    pirate(g, { shirt, accentColor, hatColor }) {
      const vest = mix(hatColor, shirt, 0.28);
      for (const side of [-1, 1]) {
        const p = el("g", { transform: `scale(${side} 1)` }, g);
        cloth(p, "M27 -109 L56 -104 Q72 -87 64 -56 L66 8 Q48 21 22 15 Q31 -4 27 -21 Q22 -52 27 -109 Z", vest);
        shine(p, "M30 -96 Q26 -60 31 -36 Q36 -10 28 9", accentColor, 1.8);
        buttons(p, 40, [-41, -22], accentColor);
      }
      cloth(g, "M-65 0 Q0 10 64 0 L66 12 Q18 25 -65 13 Z", shirt, 1.9);
      ribbon(g, 50, 14, 0.55, shirt);
    },
    astronaut(g, { shirt, accentColor }) {
      cloth(g, "M-46 -108 Q0 -116 46 -108 L44 -94 Q0 -87 -44 -94 Z", accentColor, 1.9);
      const panel = group(g, 0, -58);
      cloth(panel, "M-30 -18 Q0 -23 30 -18 L29 19 Q0 25 -30 18 Z", shade(accentColor, 0.29));
      cloth(panel, "M-23 -12 L6 -12 L5 0 L-23 0 Z", "#678a9b", 1.5);
      line(panel, "M-19 -6 l6 0 3 -3 4 6 3 -3 h5", "#d7e9df", 1.4);
      oval(panel, 18, -7, 4, 4, wash("#db8e7b"), true).setAttribute("stroke-width", 1.15);
      for (const [x, color] of [[-18, "#e0ae66"], [-6, "#d78b81"], [6, "#a7c3a7"], [18, "#ebddae"]]) dot(panel, x, 10, 3.6, color);
      cloth(g, "M-64 -4 Q0 8 64 -4 L64 8 Q0 20 -64 8 Z", accentColor, 1.55);
      shine(g, "M-57 2 Q0 13 57 2", shirt, 2.2);
    },
    builder(g, { shirt, accentColor }) {
      const tape = "#f4e3ae";
      for (const side of [-1, 1]) {
        const p = el("g", { transform: `scale(${side} 1)` }, g);
        cloth(p, "M21 -108 L48 -109 Q46 -81 63 -65 L65 8 Q50 16 15 15 L13 -48 Z", accentColor);
        cloth(p, "M30 -105 L40 -107 L30 12 L20 12 Z M17 -4 Q40 -2 64 -7 L65 1 Q39 7 17 3 Z", tape, 1.2);
        pocket(p, 49, -27, shade(accentColor, 0.19));
      }
      line(g, "M0 -89 L0 15", ink(shirt), 1.9);
    },
  };

  const heads = {
    grandma(g, { hairColor }) {
      const crease = mix(hairColor, "#dc9d81", 0.77);
      line(g, "M-76 -161 q-7 3 -9 5 m11 0 q-5 4 -6 8 M76 -161 q7 3 9 5 m-11 0 q5 4 6 8", crease, 1.3);
      for (const x of [-95, 95]) oval(g, x, -171, 5.2, 5.7, wash("#f7e4cf"), true).setAttribute("stroke-width", 1.4);
    },
    grandpa(g, { hairColor }) {
      const c = mix(hairColor, "#dbc2ad", 0.48);
      cloth(g, "M0 -144 Q-6 -154 -19 -147 Q-26 -142 -32 -142 Q-27 -133 -16 -135 Q-5 -135 0 -141 Q5 -135 16 -135 Q27 -133 32 -142 Q26 -142 19 -147 Q6 -154 0 -144 Z", c, 1.4);
      shine(g, "M-23 -142 Q-15 -142 -8 -146 M8 -146 Q15 -142 23 -142", c, 1.55);
      line(g, "M-79 -161 q-7 4 -9 7 M79 -161 q7 4 9 7", mix(c, "#b6755f", 0.52), 1.4);
    },
    farmer(g, { hatColor: c, accentColor }) {
      cloth(g, "M-138 -254 C-131 -277 -78 -278 -49 -279 Q31 -291 99 -278 C129 -277 146 -270 146 -258 C145 -238 72 -229 0 -230 C-69 -226 -144 -236 -138 -254 Z", shade(c, 0.18), 2.5);
      cloth(g, "M-76 -266 C-74 -302 -56 -332 -12 -336 C30 -340 64 -315 73 -276 Q8 -256 -76 -266 Z", c, 2.4);
      cloth(g, "M-75 -279 Q-8 -273 71 -289 L76 -273 Q2 -253 -76 -264 Z", mix(c, "#925f4d", 0.45), 1.7);
      const bow = group(g, -69, -273, 0.40, -18);
      ribbon(bow, 0, 0, 1, accentColor);
      shine(g, "M-128 -250 Q-102 -234 -29 -237 M21 -237 Q105 -240 135 -254 M-66 -295 Q-55 -326 -26 -330", c, 2.2);
      line(g, "M-121 -259 l8 4 m9 -9 l9 5 m9 -8 7 5 M85 -267 l8 5 m10 -5 8 4 m8 -4 8 4 M-57 -298 l4 5 m3 -13 4 5 m3 -13 5 5", mix(c, "#996e51", 0.52), 1.4);
    },
    chef(g, { hatColor: c }) {
      cloth(g, "M-75 -275 Q-84 -306 -78 -327 C-114 -337 -109 -390 -75 -398 Q-59 -404 -45 -399 C-28 -431 17 -435 40 -408 C60 -423 93 -406 99 -382 C124 -360 107 -329 83 -324 L77 -278 Z", c, 2.6);
      cloth(g, "M-79 -311 Q-2 -330 83 -309 L77 -273 Q0 -288 -76 -272 Z", shade(c, 0.20), 2.3);
      line(g, "M-66 -307 Q0 -320 70 -305 M-65 -282 Q-7 -294 67 -281", mix(c, "#be9d8e", 0.62), 1.55);
      line(g, "M-76 -389 Q-80 -369 -67 -353 M-42 -396 Q-57 -382 -47 -357 M16 -411 Q40 -394 41 -363 M84 -384 Q97 -368 92 -352", mix(c, "#b18f83", 0.45), 2.15);
      shine(g, "M-102 -367 Q-96 -389 -77 -393 M-24 -415 Q2 -427 19 -414 M59 -408 Q78 -408 88 -391", c, 3);
    },
    firefighter(g, { hatColor: c, accentColor }) {
      cloth(g, "M-104 -245 C-110 -272 -87 -329 -52 -338 Q0 -362 51 -333 C90 -316 113 -277 108 -246 Z", c, 2.6);
      cloth(g, "M-30 -336 Q-3 -356 30 -341 L41 -272 L-37 -270 Z", shade(c, 0.16), 1.85);
      cloth(g, "M-109 -262 Q0 -281 109 -262 L124 -245 Q124 -234 106 -236 Q15 -253 -101 -234 Q-124 -231 -122 -244 Z", mix(c, "#9b5050", 0.30), 2.5);
      shine(g, "M-112 -243 Q-28 -267 107 -244 M-85 -286 Q-79 -305 -56 -322", c, 2.7);
      badge(g, 0, -303, 1.58, accentColor, "flame");
    },
    police(g, { hatColor: c, accentColor }) {
      cloth(g, "M-102 -267 Q-124 -285 -116 -299 Q-92 -330 -18 -343 L20 -343 Q89 -331 117 -302 Q126 -286 104 -268 Z", c, 2.5);
      cloth(g, "M-92 -272 Q3 -299 92 -272 L94 -256 Q-2 -276 -94 -256 Z", shade(c, 0.12), 1.9);
      cloth(g, "M-95 -259 Q-8 -283 94 -260 Q91 -239 68 -236 Q18 -248 -65 -234 Q-87 -237 -95 -259 Z", mix(c, "#40384d", 0.54), 2.35);
      shine(g, "M-103 -295 Q-82 -318 -42 -326 M-68 -254 Q-2 -270 67 -254", c, 2.35);
      badge(g, 0, -309, 1.42, accentColor);
    },
    princess(g, { hatColor, accentColor }) {
      kidHat(g, "crown", hatColor);
      for (const x of [-98, 98]) oval(g, x, -176, 4.3, 5.9, wash(accentColor), true).setAttribute("stroke-width", 1.2);
    },
    prince(g, { hatColor: c, accentColor }) {
      const crown = group(g, 0, -307, 1, -3);
      cloth(crown, "M-61 -43 L-29 -25 L-11 -52 L0 -32 L14 -53 L31 -25 L62 -43 L51 3 Q0 15 -51 3 Z", c, 2.5);
      cloth(crown, "M-53 -8 Q0 3 54 -8 L51 4 Q0 16 -51 4 Z", shade(c, 0.25), 1.8);
      oval(crown, 0, -14, 8.6, 9, wash(mix(accentColor, "#bd7888", 0.62)), true).setAttribute("stroke-width", 1.5);
      shine(crown, "M-52 -32 L-43 -13 M-23 -25 L-14 -40 M37 -23 L53 -32", c, 2.4);
    },
    pirate(g, { hatColor: c, accentColor, shirt }) {
      cloth(g, "M-95 -257 Q-138 -265 -121 -298 Q-103 -318 -78 -291 Q-57 -303 -39 -325 Q-17 -359 1 -346 Q22 -366 45 -327 Q69 -302 88 -291 Q109 -314 124 -299 Q139 -281 120 -263 Q105 -253 78 -250 Q-2 -266 -95 -257 Z", c, 2.65);
      line(g, "M-117 -286 Q-108 -273 -84 -270 Q-15 -279 80 -268 Q112 -268 124 -282 M-68 -292 Q-44 -305 -30 -326", accentColor, 2.6);
      // 小星星罗盘用作船长徽记。
      oval(g, 0, -308, 18, 17, wash(accentColor), true).setAttribute("stroke-width", 1.55);
      patch(g, "M0 -322 l4 10 9 4 -9 3 -4 11 -3 -11 -10 -3 10 -4 Z", shade(c, 0.25));
      ribbon(g, 96, -252, 0.55, shirt);
      line(g, "M108 -179 q10 17 -2 20 q-11 0 -9 -9", accentColor, 3.5);
    },
    astronaut(g, { hatColor: c, accentColor }) {
      const shell = "M-122 -203 C-128 -268 -106 -321 -64 -340 Q-1 -367 62 -340 C108 -318 132 -271 123 -203 C119 -154 91 -119 53 -109 Q0 -95 -54 -108 C-93 -121 -118 -152 -122 -203 Z";
      const visor = "M-105 -206 C-109 -262 -86 -302 -52 -321 Q0 -347 53 -319 C90 -300 112 -260 107 -204 C102 -161 79 -132 45 -124 Q0 -113 -44 -124 C-78 -133 -101 -157 -105 -206 Z";
      contour(g, `${shell} ${visor}`, wash(c), ink(c), 2.65).setAttribute("fill-rule", "evenodd");
      patch(g, visor, radial([[0, "#dbf5ff", 0.02], [0.70, "#aee0fa", 0.07], [1, "#91c9de", 0.24]]));
      for (const x of [-115, 115]) {
        oval(g, x, -199, 11, 22, wash(accentColor), true).setAttribute("stroke-width", 1.7);
        oval(g, x, -201, 5.5, 12, wash(shade(accentColor, 0.35)));
      }
      line(g, "M-94 -264 Q-79 -305 -45 -318 M-94 -252 L-98 -238 M75 -152 Q91 -167 98 -188", "#fffaf2", 4.4).setAttribute("opacity", 0.74);
      cloth(g, "M-57 -118 Q-2 -105 55 -117 L54 -106 Q0 -94 -54 -106 Z", accentColor, 1.7);
    },
    builder(g, { hatColor: c }) {
      cloth(g, "M-102 -256 C-104 -304 -73 -333 -38 -338 Q-11 -350 25 -343 C63 -344 101 -309 104 -264 Z", c, 2.7);
      cloth(g, "M-34 -337 Q-9 -351 18 -343 Q36 -322 39 -268 L-27 -267 Q-28 -306 -34 -337 Z", shade(c, 0.18), 1.75);
      cloth(g, "M-103 -266 Q-38 -278 46 -270 Q98 -275 120 -267 Q132 -258 120 -250 Q89 -235 37 -246 Q-6 -251 -107 -242 Q-119 -250 -103 -266 Z", c, 2.4);
      shine(g, "M-90 -280 Q-83 -306 -54 -325 M-21 -333 Q1 -341 15 -333 M-97 -254 Q-17 -268 47 -256 Q92 -245 116 -257", c, 2.7);
    },
    baby(g, { pacifier, pacifierColor }) {
      if (!pacifier) return;
      const c = pacifierColor ?? "#a5baa7";
      cloth(g, "M-22 -137 C-24 -150 -8 -151 0 -144 C8 -151 23 -150 22 -137 Q21 -124 0 -125 Q-21 -124 -22 -137 Z", c, 1.85);
      dot(g, -14, -136, 2.1, shade(c, 0.62));
      dot(g, 14, -136, 2.1, shade(c, 0.62));
      oval(g, 0, -136, 7, 5.7, wash(shade(c, 0.26)), true).setAttribute("stroke-width", 1.35);
      el("ellipse", { cx: 0, cy: -126, rx: 9, ry: 7, fill: "none", stroke: ink(c), "stroke-width": 3 }, g);
      shine(g, "M-7 -124 Q-1 -118 6 -124", c, 1.55);
    },
  };

  const sleeves = {
    firefighter(upper, lower, side, { accentColor }) {
      cloth(lower, "M-17 25 Q0 29 16 24 L15 31 Q0 37 -16 32 Z", accentColor, 1.2);
    },
    astronaut(upper, lower, side, { accentColor }) {
      cloth(upper, "M-17 -1 Q0 -11 19 -3 L19 10 Q0 5 -17 12 Z", accentColor, 1.5);
      cloth(lower, "M-17 33 Q0 39 15 32 L15 39 Q0 45 -17 40 Z", accentColor, 1.4);
    },
  };

  function princessSkirt(g, { accentColor }) {
    line(g, "M-68 29 Q0 48 69 28 M-63 33 Q0 51 63 32", shade(accentColor, 0.28), 1.9);
    for (const [x, y] of [[-48, 12], [-28, 28], [0, 14], [28, 28], [49, 12]]) {
      patch(g, `M${x} ${y - 6} q2 5 6 6 q-5 2 -6 6 q-2 -5 -6 -6 q4 -2 6 -6 Z`, shade(accentColor, 0.3));
    }
  }

  function princessCap(g, { shirt, accentColor }) {
    cloth(g, "M-26 -2 C-30 -19 -15 -22 -4 -20 Q13 -24 24 -11 Q32 2 25 17 Q4 25 -24 17 Z", shirt);
    cloth(g, "M-25 13 Q-1 20 26 13 L25 19 Q2 27 -24 20 Z", accentColor, 1.35);
    shine(g, "M-16 -11 Q-9 -17 -1 -17 M4 -17 Q14 -18 19 -10", shirt, 1.5);
  }

  function babyRattle(color) {
    const rattle = el("g");
    cloth(rattle, "M-6 -37 Q0 -42 6 -37 L5 1 Q0 8 -5 1 Z", shade(color, 0.31), 1.9);
    oval(rattle, 0, -53, 22, 22, wash(color), true).setAttribute("stroke-width", 2.2);
    line(rattle, "M-20 -49 Q0 -40 21 -51", shade(color, 0.57), 3.8);
    shine(rattle, "M-13 -61 Q-9 -67 -2 -69", color, 2.7);
    for (const x of [-8, 4, 14]) dot(rattle, x, -54, 2.4, shade(color, 0.66));
    return rattle;
  }

  for (const [role, look] of Object.entries(looks)) {
    registry[role] = (spec = {}, layer = "mid") => {
      const baby = role === "baby";
      const hasSuit = role === "astronaut" || role === "firefighter";
      const princess = role === "princess";
      const person = kid({ name: role, ...look, ...spec }, layer, {
        kind: "person", baby, proportions: baby ? infant : hasSuit ? suited : adult, reach: baby ? 0.14 : 0.21,
        topHem: hems[role], decorateSkirt: princess ? princessSkirt : undefined,
        skirtTransform: princess ? "translate(0 11) scale(1.16 1.42)" : undefined,
        decorateCap: princess ? princessCap : undefined,
        boots: ["firefighter", "astronaut", "builder", "pirate"].includes(role),
        decorateBody: bodies[role], decorateHead: heads[role], decorateSleeve: sleeves[role],
      });
      if (baby && spec.rattle) person.hold(babyRattle(spec.rattleColor ?? "#db9d80"), "R", { y: 12, rot: -37 });
      return person;
    };
  }
}
