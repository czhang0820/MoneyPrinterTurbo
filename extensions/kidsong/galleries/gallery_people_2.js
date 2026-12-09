// 1920×1920 人物图鉴：小朋友套装、配饰、三种年龄和婴儿坐／爬，无文字。
export default function build(K) {
  K.sky("#e5f0f2", "#f6ede2");
  const looks = [
    [{ outfit: "raincoat", hair: "short" }, "walk"],
    [{ outfit: "pajamas", hair: "pigtails", shirt: "#b294c2" }, "sleep"],
    [{ outfit: "swimsuit", hair: "bun", skin: "honey", dress: true, shirt: "#da928c" }, "wave"],
    [{ outfit: "swimsuit", hair: "spiky", skin: "warm" }, "point"],
    [{ outfit: "winter", hair: "short" }, "cheer"],
    [{ outfit: "apron", hair: "ponytail", skin: "warm", hairclip: true, hairclipColor: "#dca15e" }, "sway"],
    [{ outfit: "costume_bunny", hair: "short" }, "dance"],
    [{ hair: "long", glasses: true, hairclip: true, backpack: true, backpackColor: "#d49c77", top: "jacket", shirt: "#8c9fbe", dress: true }, "point"],
    [{ age: "toddler", hair: "baby", skin: "ivory", shirt: "#d4a26c", bib: true, top: "hoodie", pattern: "dots" }, "clap"],
    [{ age: "kid", hair: "pigtails", skin: "honey", shirt: "#87a49d", pattern: "stripes", backpack: true }, "idle"],
    [{ age: "big", hair: "ponytail", skin: "warm", shirt: "#bc8393", dress: true, pattern: "flowers", glasses: true }, "wave2"],
    [{ person: "baby", posture: "crawl", pacifier: true, pacifierColor: "#c997af", skin: "warm", hair: "baby", shirt: "#91aaa1", pants: "#92a9a1" }, "crawl"],
  ];
  const paper = ["#fff5e6", "#f6eff8", "#eef6f3", "#f1f6fc"];
  const cast = looks.map(([spec], i) => {
    const col = i % 4, row = Math.floor(i / 4), x = 250 + col * 472, foot = 570 + row * 629;
    const baby = spec.person === "baby", scale = baby ? 1.15 : spec.outfit === "costume_bunny" || spec.outfit === "winter" ? 0.90 : 0.94;
    const soles = baby ? 51 : spec.age === "big" ? 191 : spec.age === "toddler" ? 107 : 147;
    K.el("rect", { x: x - 218, y: 32 + row * 629, width: 436, height: 597, rx: 32, fill: paper[(row + col) % 4] }, K.layers.back);
    K.el("ellipse", { cx: x, cy: foot + (baby ? 20 : 4), rx: 64, ry: 9, fill: "#8f6f62", opacity: 0.11 }, K.layers.back);
    const figure = baby ? K.person("baby", spec) : K.kid(spec);
    return figure.set({ x: x - (baby ? 48 : 0), y: foot - soles * scale, s: scale, flip: i === 7 });
  });
  return (t) => cast.forEach((figure, i) => {
    const [, pose] = looks[i];
    figure.pose(pose, (0.92 * t + i * 0.081) % 1, [4, 10].includes(i) ? 0.75 : 1)
      .set({ mouth: i === 1 ? 0 : 0.62 * Math.max(0, Math.sin(t * 5.6 + i)) }).autoBlink(t);
  });
}
