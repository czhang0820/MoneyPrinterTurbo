// 模板：两人走进画面 → 转正面 → 跟着歌词挥手、点头（中景，草地小坡）
export default function build(K) {
  const { W, H } = K, floor = H * 0.70;
  K.sky("#b4d9da", "#fff0cf");
  K.sun(W * 0.78, H * 0.17, W * 0.064);
  const clouds = [[W * 0.22, H * 0.22, 1.06], [W * 0.62, H * 0.27, 0.72]].map(([x, y, s]) => ({ x, y, c: K.cloud(x, y, s) }));
  K.hills(H * 0.65, ["#cbd995", "#a2c591"]);
  K.terrain([[-W, floor], [W * 0.30, floor], [W * 0.80, floor - 40], [2 * W, floor - 40]], "#d9bd99");
  K.tree(W * 0.93, floor - 40, 2.0, "back", "#7ea687");
  K.tree(W * 0.04, floor - 80, 1.1, "back", "#a0b583");
  for (let i = 0; i < 6; i++) K.flower(23 + i * 204, floor + 40 + (i % 2) * 48, 0.36 + (i % 3) * 0.1, "#ef9b9b", "front");
  const a = K.actor("mei").set({ x: 150, s: 1.5 });     // 段首 0.3 秒内主角就在画面里
  const b = K.actor("kai").set({ x: -40, s: 1.5 });
  a.walkTo(W * 0.66, null, 0.10, 2.20, { gait: "walk", faceOnStop: false });   // y:null = 该处地面
  b.walkTo(W * 0.30, null, 0.10, 2.40, { gait: "walk", faceOnStop: false });   // 两人横向间距 ≥ 260×s
  a.turn("front", 2.35); b.turn("front", 2.55);
  a.act("wave", 2.9, 5.6);                       // 挥手卡在唱到 hello / wave 的词上
  b.act("wave", 3.1, 5.6, { mirror: true });
  a.act("nod", 5.8, 6.8); b.act("nod", 5.9, 6.9);
  K.checkFraming({ minHeight: 0.35, allowExit: (t) => t < 0.6 });
  return (t) => {
    clouds.forEach(({ x, y, c }, i) => c.set({ x: x + 12 * t * (i + 1), y }));   // K.cloud 返回 {g, set}
    a.sing(t).autoBlink(t);
    b.sing(t).autoBlink(t + 0.4);
  };
}
