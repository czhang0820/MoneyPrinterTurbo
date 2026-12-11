// 模板：两人从码头上船 → 同船划桨顺流前进（船、桨、入座、划桨全部由工具包解算；前景水面遮住船底）
export default function build(K) {
  const { W, H } = K, dockY = H * 0.629, x = 610, width = 840;
  K.sky("#b6dbdf", "#f8edcb");
  K.cloud(822, 333, 1.28); K.cloud(280, 463, 0.85); K.cloud(1320, 390, 1.2);
  K.hills(H * 0.658, ["#bacb9f", "#91bb9e"]);
  K.tree(70, 1150, 1.66, "back", "#7f9f76"); K.tree(1200, 1182, 1.28, "back", "#8db590");
  const river = K.water(H * 0.635, "#8fbfc2", "back");
  K.setGround(() => dockY);                         // 码头面高度 = 角色脚底
  K.el("path", { d: `M-1080 ${dockY - 20} L806 ${dockY - 20} L789 ${dockY + 58} H-1080Z`,
    fill: K.grad(["#dbbc96", "#ac8165"]), stroke: "#876751", "stroke-width": 4 }, K.layers.mid);
  const boat = K.boat(x, 1385, width, "#d59c5c");
  const near = river.foreground(H * 0.735, "mid", K.grad(["#9bc7c2", "#76a9b1"]));
  boat.floatOn(near, 0.30, { speed: 0.61, amp: 4 });
  const a = K.actor("mei").set({ x: 172, s: 1.64 });
  const b = K.actor("kai").set({ x: 542, s: 1.64 });
  a.walkTo(311, dockY, 0.3, 1.2, { gait: "walk", faceOnStop: false });
  b.walkTo(752, dockY, 0.2, 1.2, { gait: "walk", faceOnStop: false });
  boat.seat(a, 0, { at: 1.25, count: 2, duration: 1.4, stepDown: true, paddleSide: "near", raise: 41 });
  boat.seat(b, 1, { at: 1.30, count: 2, duration: 1.4, stepDown: true, paddleSide: "far", raise: 41 });
  boat.row(2.8, 9.8, { canoe: true, period: 1.55, speed: 90, sync: false, offset: 0.48 }); // 每桨对准 row 的词：period = 两次 row 的间隔；speed 不要超过 ~100（镜头跟船走太远会露出前景水面的边）
  K.reeds(63, H * 0.809, 0.91);
  // 已经在船上的段落：去掉码头和 walkTo/stepDown，直接 boat.seat(kid, i, {at: 0, count: 2, duration: 0.01, paddleSide})
  K.checkFraming({ minHeight: 0.35, ignore: (t) => t >= 1.25, });
  return (t) => {
    const [boatX] = boat.worldPoint(0, 0);
    K.camera({ x: (boatX - x) / 0.75 });  // 镜头跟船：船在 mid 层，视差系数 0.75，所以除以 0.75 才能让船留在画面中间
    river.set({ t, speed: 0.44, amp: 6 });
    a.sing(t).autoBlink(t);
    b.sing(t).autoBlink(t + 0.35);
  };
}
