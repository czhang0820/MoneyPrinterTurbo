export default function build(K) {
  K.sky("#7fd0ff", "#e9f8ff");
  const sun = K.sun(860, 260, 90);
  const clouds = [K.cloud(200, 300, 1), K.cloud(700, 480, 0.8), K.cloud(1100, 220, 1.1)];
  K.hills(900, ["#9be38a", "#74cf63"]);
  K.tree(120, 900, 0.9);
  K.tree(980, 880, 0.7);
  const water = K.water(1050, "#48b6ff");
  const boat = K.boat(540, 1180, 700, "#ff8c42");
  const kids = [K.actor("mia"), K.actor("leo"), K.actor("zoe")];
  kids.forEach((k, i) => { boat.seat(k, i, 3, 0.8); k.hold(K.paddle(300), i === 0 ? "L" : "R", { rot: i === 0 ? 30 : -30 }); });
  const duck = K.actor("duck", "front");
  const fish = K.actor("fish");
  K.reeds(80, 1400, 1.1); K.reeds(1010, 1420, 1);
  const notes = K.notes(880, 900, { n: 4 });
  const stroke = (t) => { const i = Math.max(0, K.beatIndex(t)); return ((i % 2) + K.beatPhase(t)) / 2; };
  return (t) => {
    sun.set({ spin: t * 10 });
    clouds.forEach((c, i) => c.set({ x: ((200 + i * 450 + t * (20 + i * 8)) % 1500) - 200 }));
    water.set({ t, speed: 1 });
    const bx = 540 + Math.sin(t * 0.4) * 30;
    boat.set({ x: bx, y: water.surface(bx, t) + 140, rot: Math.sin(t * 1.8) * 3 });
    kids.forEach((k, i) => { k.pose("row", stroke(t), 1, i === 0); k.sing(t); k.autoBlink(t); });
    duck.set({ x: 120 + t * 12, y: water.surface(120, t) + 330, s: 0.6, flap: Math.abs(Math.sin(t * 3)) });
    fish.set({ x: 900 - t * 15, y: 1560 + Math.sin(t * 2) * 30, s: 0.6, flap: Math.abs(Math.sin(t * 5)), flip: false });
    notes(t);
  };
}
