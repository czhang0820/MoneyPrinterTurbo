// 1920×1920 · 天空、Humpty Dumpty 和交通工具。用 shot.py 抽帧。
export default function build(K) {
  K.sky("#ecf2f4", "#fbf5ec");
  const card = (x, y, width, color) => K.el("rect", {
    x, y, width, height: 424, rx: 37, fill: K.grad([color, "#fffaf3"]),
    stroke: "#fffaf4", "stroke-width": 2,
  }, K.layers.back);
  const shadow = (x, y, rx, ry = 12) => K.el("ellipse", {
    cx: x, cy: y, rx, ry, fill: "#957969", opacity: 0.10,
  }, K.layers.back);
  for (const [y, widths, colors] of [
    [52, [438, 438, 438, 438], ["#dce9f4", "#e9e2f2", "#f9ebd3", "#dae9f0"]],
    [516, [572, 638, 566], ["#e4ebe0", "#f2e4d7", "#e2efeb"]],
    [980, [892, 908], ["#f8e8ce", "#e4edeb"]],
    [1444, [624, 548, 604], ["#f4e4df", "#e6ecdc", "#ddeaf0"]],
  ]) {
    let x = 48;
    widths.forEach((w, i) => { card(x, y, w, colors[i]); x += w + 24; });
  }

  const star = K.friend("star", { color: "#f3ce76" }).set({ x: 267, y: 256, s: 1.64 });
  const moon = K.friend("moon", { nightcap: true }).set({ x: 729, y: 264, s: 1.34 });
  const sun = K.friend("sun").set({ x: 1191, y: 258, s: 1.06 });
  const cloud = K.friend("cloud").set({ x: 1653, y: 216, s: 1.12 });
  const rainbow = K.friend("rainbow").set({ x: 334, y: 733, s: 1.14 });
  shadow(927, 899, 218, 15);
  const wall = K.friend("wall").set({ x: 927, y: 721, s: 1.02 });
  const egg = K.friend("egg");
  shadow(1589, 855, 252);
  const car = K.friend("car", { color: "#9bc4b7" }).set({ x: 1590, y: 735, s: 1.08 });
  shadow(494, 1348, 389, 15);
  const bus = K.friend("bus", { riders: 6 }).set({ x: 494, y: 1175, s: 0.87 });
  shadow(1437, 1337, 386, 13);
  const train = K.friend("train", { cars: 2 }).set({ x: 1207, y: 1217, s: 0.65 });
  shadow(358, 1771, 273);
  const firetruck = K.friend("firetruck").set({ x: 360, y: 1652, s: 0.85 });
  shadow(969, 1815, 211);
  const tractor = K.friend("tractor").set({ x: 970, y: 1653, s: 0.97 });
  const airplane = K.friend("airplane").set({ x: 1570, y: 1645, s: 0.85 });

  const pulse = (t, offset = 0) => (1 + Math.sin(t * 7.1 + offset)) / 2;
  const blink = (t, at) => Math.max(0, 1 - Math.abs(t - at) / 0.10);
  return (t) => {
    star.set({ twinkle: 0.18 + 0.82 * pulse(t, 1), rot: 5 * Math.sin(t * 2.3), mouth: pulse(t, 3), blink: blink(t, 1) });
    moon.set({ expr: t < 0.7 ? "happy" : "sleepy", rot: 2 * Math.sin(t * 3), blink: blink(t, 1.7) });
    sun.set({ spin: t * 32, expr: "excited", mouth: pulse(t, 1), blink: blink(t, 0.3) });
    cloud.set({ rain: 0.57 + 0.43 * pulse(t), t, hop: 6 * pulse(t, 3), mouth: pulse(t, 1) });
    rainbow.set({ mouth: pulse(t, 4), blink: blink(t, 1.7) });
    const fall = K.span(t, 1.13, 1.85);
    egg.set({ x: 927 + 121 * fall, y: 721 - 69 + 132 * fall, sit: 1 - fall, fall, crack: fall,
      expr: fall > 0.12 ? "surprised" : "happy", mouth: fall > 0.12 ? 0.74 : pulse(t, 2) });
    wall.set({ expr: fall > 0.45 ? "sad" : "happy", blink: blink(t, 1) });
    car.set({ wheel: -t * 156, mouth: pulse(t, 5), hop: 4 * pulse(t, 0.4) });
    bus.set({ spin: -t * 180, doors: K.span(t, 0.45, 1.15) * (1 - K.span(t, 1.38, 2)),
      wipers: pulse(t, 2), horn: Math.max(0, 1 - Math.abs(t - 1.7) * 5), mouth: pulse(t, 3), blink: blink(t, 0.3) });
    train.set({ wheel: -t * 155, smoke: 1, t, mouth: pulse(t, 2), expr: "excited" });
    firetruck.set({ wheel: -t * 135, mouth: pulse(t, 4), hop: 3 * pulse(t, 5) });
    tractor.set({ spin: -t * 105, mouth: pulse(t, 2), blink: blink(t, 1.7) });
    airplane.set({ hop: 13 * pulse(t, 0.7), rot: -3 + 5 * Math.sin(t * 2.2), mouth: pulse(t, 5), blink: blink(t, 1) });
  };
}
