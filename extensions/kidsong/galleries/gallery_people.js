// 1920×1920 人物图鉴：全部 16 个 K.person 角色，无文字。
export default function build(K) {
  K.sky("#e4eef2", "#f7f1e7");
  const roles = [
    ["mom", "wave"], ["dad", "sway"], ["grandma", "clap"], ["grandpa", "think"],
    ["teacher", "point"], ["farmer", "walk"], ["chef", "idle"], ["doctor", "sway"],
    ["firefighter", "cheer"], ["police", "idle"], ["builder", "wave"], ["astronaut", "wave2"],
    ["princess", "dance"], ["prince", "idle"], ["pirate", "point"], ["baby", "wave"],
  ];
  const paper = ["#fff5e9", "#f2f7f2", "#faf0f2", "#eef4f8"];
  const cast = roles.map(([role], i) => {
    const col = i % 4, row = Math.floor(i / 4), x = 250 + col * 472, y = 314 + row * 470;
    K.el("rect", { x: x - 218, y: 30 + row * 470, width: 436, height: 446, rx: 28, fill: paper[(row + col) % paper.length] }, K.layers.back);
    K.el("ellipse", { cx: x, cy: y + 145, rx: role === "baby" ? 73 : 58, ry: 9, fill: "#886c61", opacity: 0.10 }, K.layers.back);
    const spec = role === "baby" ? { pacifier: true, rattle: true } : {};
    const person = K.person(role, spec).set({ x, y: y + (role === "baby" ? 91 : role === "chef" ? 13 : 0),
      s: role === "baby" ? 1.03 : role === "chef" ? 0.51 : 0.56 });
    if (role === "teacher") {
      const book = K.el("g");
      K.el("rect", { x: -35, y: -22, width: 67, height: 91, rx: 7, fill: "#d4a676", ...K.stroke }, book);
      K.el("path", { d: "M-27 -20 L-27 63 Q-14 66 33 62 L33 -19 Z", fill: "#e4b98b", stroke: "#987459", "stroke-width": 2 }, book);
      K.el("path", { d: "M-20 63 Q2 55 29 57 L29 64 Q0 66 -20 68 Z", fill: "#fff0d7" }, book);
      K.el("path", { d: "M4 10 q-14 -10 -23 -5 v20 q12 -4 23 5 q11 -9 23 -5 v-20 q-9 -5 -23 5 Z", fill: "#fff0d7", stroke: "#a47c59", "stroke-width": 1.8 }, book);
      person.hold(book, "L", { x: -4, y: 5, s: 1.19, rot: -17 });
    }
    return person;
  });
  return (t) => cast.forEach((person, i) => {
    const [, pose] = roles[i];
    const ph = (0.87 * t + i * 0.115) % 1;
    person.pose(pose, ph, [3, 8, 11].includes(i) ? 0.73 : 1, i === 3 || i === 14)
      .set({ mouth: 0.69 * Math.max(0, Math.sin(t * 5 + i)) }).autoBlink(t);
  });
}
