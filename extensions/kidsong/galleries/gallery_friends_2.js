// 1920×1920 · 飞行与航海、儿歌道具、食物和玩具。用 shot.py 抽帧。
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
    [52, [592, 592, 592], ["#e6e7f3", "#f3e4da", "#deebed"]],
    [516, [592, 592, 592], ["#e0ece8", "#f1e5d7", "#f5e5e5"]],
    [980, [438, 438, 438, 438], ["#f1e5dc", "#f7ebd4", "#f5e1df", "#e2ebe7"]],
    [1444, [341, 427, 616, 344], ["#ebdfef", "#e5eaf1", "#ede6dc", "#e3eaef"]],
  ]) {
    let x = 48;
    widths.forEach((w, i) => { card(x, y, w, colors[i]); x += w + 24; });
  }

  const rocket = K.friend("rocket").set({ x: 344, y: 246, s: 0.93 });
  const hotairballoon = K.friend("hotairballoon").set({ x: 960, y: 265, s: 0.77 });
  const sailboat = K.friend("sailboat").set({ x: 1576, y: 267, s: 0.86 });
  shadow(355, 869, 147, 12);
  const teapot = K.friend("teapot").set({ x: 358, y: 751, s: 1.09 });
  shadow(960, 897, 116);
  const clock = K.friend("clock").set({ x: 960, y: 726, s: 0.88 });
  shadow(1576, 851, 170);
  const cake = K.friend("cake", { candles: 5 }).set({ x: 1576, y: 729, s: 1.23 });
  shadow(267, 1336, 119, 10);
  const apple = K.friend("apple").set({ x: 267, y: 1205, s: 1.16 });
  shadow(729, 1336, 121, 10);
  const banana = K.friend("banana").set({ x: 729, y: 1200, s: 1.16 });
  shadow(1191, 1336, 93, 10);
  const strawberry = K.friend("strawberry").set({ x: 1191, y: 1193, s: 1.18 });
  shadow(1653, 1336, 105, 10);
  const ball = K.friend("ball").set({ x: 1653, y: 1227, s: 1.15 });
  const balloon = K.friend("balloon", { color: "#c7a2c0" }).set({ x: 218, y: 1828, s: 1.34 });
  const book = K.friend("book").set({ x: 628, y: 1655, s: 1.04 });
  shadow(1173, 1805, 262);
  const bed = K.friend("bed").set({ x: 1174, y: 1656, s: 0.95 });
  const web = K.friend("spider_web").set({ x: 1679, y: 1658, s: 1.06 });

  const pulse = (t, offset = 0) => (1 + Math.sin(t * 7.1 + offset)) / 2;
  const blink = (t, at) => Math.max(0, 1 - Math.abs(t - at) / 0.10);
  return (t) => {
    rocket.set({ t, flame: 0.66 + 0.34 * pulse(t), rot: 7 + 4 * Math.sin(t * 2), hop: 10 * pulse(t, 3), mouth: pulse(t, 3) });
    hotairballoon.set({ x: 960 + 12 * Math.sin(t * 2.4), hop: 7 * pulse(t, 1), rot: Math.sin(t * 2) * 3,
      mouth: pulse(t, 2), blink: blink(t, 0.3) });
    sailboat.set({ rot: 3.8 * Math.sin(t * 2.6), hop: 6 * pulse(t, 4), mouth: pulse(t, 5) });
    teapot.set({ t, tip: K.span(t, 0.37, 1.6), steam: 0.93, mouth: pulse(t, 4), blink: blink(t, 1.7) });
    clock.set({ swing: Math.sin(t * 5.6) * 14, hour: 10, minute: 5 + t * 6, mouth: pulse(t, 5), blink: blink(t, 1) });
    cake.set({ t, flame: (0.9 + 0.1 * pulse(t, 3)) * (1 - K.span(t, 1.48, 1.69)), expr: "excited", mouth: pulse(t, 1) });
    apple.set({ rot: 5 * Math.sin(t * 3), mouth: pulse(t, 1), blink: blink(t, 0.3) });
    banana.set({ rot: 3 * Math.sin(t * 3 + 2), mouth: pulse(t, 3), blink: blink(t, 1.7) });
    strawberry.set({ hop: 5 * pulse(t, 4), mouth: pulse(t, 4), blink: blink(t, 1) });
    ball.set({ rot: 12 * Math.sin(t * 3), hop: 20 * pulse(t, 5), mouth: pulse(t, 2), expr: "surprised" });
    balloon.set({ rot: 7 * Math.sin(t * 2.7), hop: 8 * pulse(t, 1), mouth: pulse(t, 5) });
    book.set({ rot: 3 * Math.sin(t * 2.4), mouth: pulse(t, 3), blink: blink(t, 1) });
    bed.set({ expr: t < 0.7 ? "happy" : "sleepy", blink: blink(t, 1.7) });
    web.set({ rot: 4 * Math.sin(t * 2.4), mouth: pulse(t, 2), blink: blink(t, 0.3) });
  };
}
