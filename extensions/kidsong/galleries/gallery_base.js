// 1920×1920 角色图鉴，供 shot.py 按时间抽帧检查。
export default function build(K) {
  K.sky("#bfe9ff", "#f4fbff");
  K.ground(1431, "#d5edba", "back");
  const looks = [
    { skin: "ivory", hair: "ponytail", hairColor: "#4f302a", top: "jacket", pattern: "flowers",
      shirt: "#8f9ec2", dress: true, socks: "striped", shoes: "#674857" },
    { skin: "peach", hair: "baby", top: "hoodie", pattern: "dots", bib: true,
      shirt: "#d8a268", pants: "#888b71", shoes: "#586e68" },
    { skin: "warm", hair: "pigtails", hairColor: "#47302c", top: "tee", pattern: "dots",
      shirt: "#cf897d", dress: true, shoes: "#8d594e" },
    { skin: "honey", hair: "bun", hairColor: "#352522", top: "striped",
      shirt: "#80a29c", pants: "#817669", shoes: "#79617e" },
    { skin: "brown", hair: "curly", hairColor: "#3c2723", top: "hoodie",
      shirt: "#a28cb4", pants: "#677a91", shoes: "#725650" },
    { skin: "peach", hair: "spiky", hairColor: "#594135", top: "tee", pattern: "stripes",
      shirt: "#b7a05d", pants: "#6d849c", shoes: "#66554d" },
  ];
  const poses = ["wave", "clap", "cheer", "dance", "sway", "point"];
  const kids = looks.map((look, i) => {
    const x = 150 + 324 * i - (i === 5 ? 32 : 0);
    return K.kid({ ...look, name: "k" + i }).set({ x, y: 415, s: 0.84 });
  });

  const boat = K.boat(565, 964, 735, "#ff9a5b");
  const rowers = [looks[1], looks[0], looks[2]].map((look, i) => {
    const kid = K.kid({ ...look, name: "r" + i });
    boat.seat(kid, i, 3, 0.75);
    return kid.hold(K.paddle(219), i === 0 ? "L" : "R", { rot: i === 0 ? 16 : -16 });
  });
  const restPoses = ["sleep", "think", "jump"];
  const restLooks = [
    { ...looks[3], hair: "long" },
    { ...looks[4], hair: "bald" },
    { ...looks[5], hair: "short" },
  ];
  const rest = restLooks.map((look, i) => {
    const x = 1215 + i * 260;
    return K.kid({ ...look, name: restPoses[i] }).set({ x, y: 925, s: 0.72 });
  });

  const expressions = ["happy", "surprised", "sleepy", "sad", "excited"];
  const swatches = ["#ffefcc", "#dbebff", "#e9e1fb", "#dcebf0", "#ffe0d9"];
  expressions.forEach((expr, i) => {
    const x = 252 + i * 354;
    K.el("ellipse", { cx: x, cy: 1237, rx: 128, ry: 113, fill: swatches[i] }, K.layers.back);
    const frame = K.el("svg", { x: x - 144, y: 1120, width: 288, height: 240,
      viewBox: "-144 -343 288 240" }, K.layers.mid);
    K.kid({ skin: "peach", hair: "baby", shirt: "#91a9ba", name: expr }, frame)
      .set({ expr, head: i === 2 ? 10 : i === 3 ? -8 : 0 });
  });

  const kinds = [
    "duck", "fish", "frog", "bird", "butterfly", "bunny", "cat", "dog", "bear", "sheep",
    "pig", "cow", "horse", "chick", "owl", "monkey", "elephant", "lion", "spider", "whale",
  ];
  const animals = kinds.map((kind, i) => {
    const x = 104 + (i % 10) * 190, y = i < 10 ? 1558 : 1767;
    return K.animal(kind, { name: kind }, "front").set({ x, y, s: 0.66 });
  });
  return (t) => {
    const ph = (t * 0.9) % 1;
    kids.forEach((kid, i) => kid.pose(poses[i], ph).set({ mouth: 0.20 + 0.63 * Math.abs(Math.sin(t * 5 + i)) }));
    rowers.forEach((kid, i) => kid.pose("row", ph, 1, i === 0).set({ mouth: 0.52 }));
    boat.set({ rot: Math.sin(t * 2) * 2 });
    rest.forEach((kid, i) => kid.pose(restPoses[i], ph).set({ mouth: i === 2 ? 0.83 : 0 }));
    animals.forEach((animal, i) => {
      const flap = Math.abs(Math.sin(t * 4 + i));
      animal.set({ flap, hop: 7 * flap, mouth: 0.8 * Math.abs(Math.sin(t * 5 + i)) });
    });
  };
}
