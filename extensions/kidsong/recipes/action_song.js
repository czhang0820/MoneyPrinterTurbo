// 模板：两人并排跟唱做动作（Head Shoulders Knees and Toes 类；每个动作卡在对应歌词词上）
export default function build(K) {
  const { W, H } = K, floor = H * 0.70;
  K.sky("#e8d4bc", "#fff1d7");
  K.ground(floor, "#c4a997", "back");
  const win = K.el("g", {}, K.layers.back);
  K.el("rect", { x: 64, y: 380, width: 216, height: 428, rx: 108, fill: "#d3c3a9" }, win);
  K.el("rect", { x: 79, y: 395, width: 186, height: 398, rx: 93, fill: K.grad(["#c8dfe0", "#e7ede0"]) }, win);
  K.el("ellipse", { cx: 540, cy: floor + 20, rx: 420, ry: 70, fill: "#e5bdab", opacity: 0.57 }, K.layers.back);
  const cast = [K.actor("mei").set({ s: 1.6 }), K.actor("kai").set({ s: 1.6 })];
  K.row(cast, { x: W / 2, y: floor, layout: "side_by_side", face: "front", spacing: 420 }); // 头间距 ≥ 260×s
  const cues = [[0.3, "touch_head"], [2.3, "touch_shoulders"], [4.3, "touch_knees"], [6.3, "touch_toes"]]; // 词时间
  cues.forEach(([t0, name], i) => cast.forEach((k) => k.act(name, t0, cues[i + 1]?.[0] ?? 8.3, { mix: 0.2 })));
  // 摸膝、摸脚趾要转 3/4 侧身才看得清、手也够得着；两人背向转（弯腰时头不会撞在一起），唱完转回正面
  cast[0].turn("three_quarter_left", 4.1).turn("front", 8.2);   // 左边的人朝左
  cast[1].turn("three_quarter", 4.1).turn("front", 8.2);        // 右边的人朝右
  cast.forEach((k, i) => k.act("clap", 8.4, 9.6, { phase: i * 0.1 }));
  K.checkFraming({ minHeight: 0.35, ignore: (t) => t >= 4.3 && t < 8.4 });   // 弯腰摸膝/脚时身高变矮
  return (t) => cast.forEach((k, i) => k.sing(t).autoBlink(t + i * 0.3));
}
