// 模板：走到椅子坐下 → 起身走到垫子 → 躺下睡觉 → 醒来坐起（坐、躺、起身都由工具包解算）
export default function build(K) {
  const { W, H } = K, y = H * 0.68;
  K.sky("#c6cde2", "#fde5d0");
  K.ground(y, "#c3a78e", "back");
  K.el("rect", { x: 92, y: 307, width: 295, height: 405, rx: 140, fill: "#846f87" }, K.layers.back);
  K.el("rect", { x: 107, y: 322, width: 265, height: 375, rx: 127, fill: K.grad(["#68769a", "#9e93ac"]) }, K.layers.back);
  const moon = K.el("path", { d: "M38 -58 A67 67 0 1 0 59 55 A64 64 0 0 1 38 -58Z", fill: "#fff1c6" }, K.layers.back);
  const mat = y - 58;
  K.el("rect", { x: 284, y: mat, width: 728, height: 114, rx: 35, fill: "#b994a0", stroke: "#927686", "stroke-width": 4 }, K.layers.back);
  K.el("rect", { x: 279, y: mat - 19, width: 218, height: 54, rx: 25, fill: "#ebc7a4", stroke: "#bc9374", "stroke-width": 3 }, K.layers.back);
  const chair = K.chair(201, y - 139, 1.6, "#b78567");          // seatY = 座面高度，按角色膝高调 s
  const a = K.actor("mei").set({ x: 155, s: 1.64 });
  a.walkTo(222, y, 0.38, 1.17, { gait: "walk", faceOnStop: "front" });
  a.turn("right", 1.28).sitOn(chair, 1.64, { face: "right", duration: 0.76 });
  a.standUp(2.69, { duration: 0.67 });
  a.walkTo(666, mat + 12, 3.37, 4.55, { from: [chair.seatPoint.x, y], gait: "walk", faceOnStop: false });
  a.sitOn("ground", 4.58, { duration: 0.91 }).lieDown(5.5, { duration: 1.05, face: "right" });
  a.act("sleep", 6.55, 7.4, { mix: 0.08 }).wake(7.4, { duration: 1.02 });
  a.standUp(8.43, { duration: 1.09 }).turn("three_quarter", 9.52);
  K.checkFraming({ minHeight: 0.35, ignore: (t) => t >= 1.64 && t < 3.36 || t >= 4.58 && t < 9.47 });
  return (t) => {
    moon.setAttribute("transform", `translate(228 ${494 + 6 * Math.sin(t * 1.3)})`);
    a.autoBlink(t);
  };
}
