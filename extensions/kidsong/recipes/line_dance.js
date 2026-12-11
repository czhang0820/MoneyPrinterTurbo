// 模板：两人手拉手走过来、第三人挥手迎接 → 三人一起跳舞、跳起、欢呼（竖屏多人跳舞首选；4 人以上围圈 K.ring 在竖屏容易前后叠头）
export default function build(K) {
  const { W, H } = K, floor = H * 0.70;
  K.sky("#bce1e7", "#fff0ce");
  const sun = K.sun(W * 0.8, H * 0.16, W * 0.06);
  const clouds = [[W * 0.25, H * 0.2, 1.1], [W * 0.62, H * 0.26, 0.7]].map(([x, y, s]) => ({ x, y, c: K.cloud(x, y, s) }));
  K.hills(H * 0.62, ["#c8d4a2", "#a1bc8e"]);
  K.ground(floor, "#b9cf8f", "back");
  K.tree(W * 0.06, floor - 30, 1.5, "back", "#88aa78");
  K.tree(W * 0.95, floor - 40, 1.2, "back", "#89a67b");
  for (let i = 0; i < 6; i++) K.flower(40 + i * 200, floor + 90 + (i % 2) * 40, 0.42, "#e89988", "front");
  const cast = ["kai", "mei", "nini"].map((id) => K.actor(id).set({ s: 1.35 }));
  const [a, b, c] = cast;
  // 牵手只能两人一组（两人要互相转向）；同行牵手：holdHands(..., {walk:true}) + gait "hold_hands_walk"
  a.set({ x: W * 0.02 }); b.set({ x: W * 0.22 }); c.set({ x: W * 0.78 });
  K.holdHands(a, b, 0.2, 3.3, { walk: true });
  a.walkTo(W * 0.22, floor, 0.3, 3.0, { gait: "hold_hands_walk", faceOnStop: false });
  b.walkTo(W * 0.48, floor, 0.3, 3.0, { gait: "hold_hands_walk", faceOnStop: false });
  c.act("wave", 0.6, 2.8, { face: "three_quarter_left" });          // 第三人在原地招呼他们
  a.turn("front", 3.4); b.turn("front", 3.5); c.turn("front", 3.4);
  cast.forEach((k, i) => k.act("dance1", 3.9, 6.4, { phase: i * 0.12 }));   // 松手后各自跳，错一点相位更自然
  cast.forEach((k) => k.act("jump", 6.6, 7.8));                            // 一起跳，卡在重拍上
  cast.forEach((k, i) => k.act("cheer", 8.0, 9.6, { phase: i * 0.15 }));
  K.checkFraming({ minHeight: 0.3, allowExit: (t) => t < 0.6, ignore: (t) => t >= 6.6 && t < 7.8 });
  return (t) => {
    clouds.forEach(({ x, y, c }, i) => c.set({ x: x + 10 * t * (i + 1), y }));
    cast.forEach((k, i) => k.sing(t).autoBlink(t + i * 0.27));
  };
}
