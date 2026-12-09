function shoreline(K) {
  K.sky("#a1cdda", "#f9e8c7");
  const sun = K.el("g", {}, K.layers.back);
  const glow = K.el("radialGradient", { id: "morning-glow" }, K.defs);
  K.el("stop", { offset: 0.37, "stop-color": "#fff4cb", "stop-opacity": 0.9 }, glow);
  K.el("stop", { offset: 1, "stop-color": "#fff4cb", "stop-opacity": 0 }, glow);
  K.el("circle", { cx: 259, cy: 279, r: 205, fill: "url(#morning-glow)" }, sun);
  K.el("circle", { cx: 259, cy: 279, r: 66, fill: "#ffefc2" }, sun);
  const clouds = [[175, 468, 0.92], [766, 251, 1.46], [948, 384, 0.72], [423, 429, 0.45]]
    .map(([x, y, s]) => ({ x, cloud: K.cloud(x, y, s, "back", "#fff7e7") }));
  const hills = K.el("g", {}, K.layers.back);
  const ridges = [
    ["M-340 779 Q-143 625 -41 614 Q99 605 246 484 Q313 439 430 579 Q554 707 774 552 Q892 442 1044 530 Q1194 616 1420 589 V1050 H-340Z", "#86adac", "#d2ded4"],
    ["M-340 834 Q-135 694 46 661 T377 702 Q474 740 646 632 Q790 543 907 655 T1420 666 V1050 H-340Z", "#82aaa0", "#b4cbb1"],
    ["M-340 890 Q-129 795 120 790 Q284 795 440 744 Q609 692 785 777 Q1002 859 1420 733 V1080 H-340Z", "#9abc8d", "#d0d8a5"],
    ["M-340 963 Q-170 899 88 911 Q335 945 513 851 Q665 790 887 856 Q1079 920 1420 845 V1090 H-340Z", "#adca8c", "#dde0a9"],
  ];
  ridges.forEach(([d, dark, light]) => K.el("path", { d, fill: K.grad([dark, light]) }, hills));
  const groves = [
    [39, 980, 1.28, "#628c64"], [194, 927, 0.91, "#87ac73"], [332, 856, 0.42, "#a1b781"],
    [653, 840, 0.53, "#94ad76"], [772, 908, 0.70, "#80a674"], [923, 968, 1.20, "#68976d"],
    [1105, 962, 1.38, "#5c8863"], [1305, 938, 0.94, "#87ac73"],
  ].sort((a, b) => a[1] - b[1]).map(([x, y, s, leaf]) => ({ x, y, s, g: K.tree(x, y, s, "back", leaf) }));
  const cottage = K.el("g", {}, K.layers.back);
  K.el("path", { d: "M-49 3 L-47 -51 L-12 -81 L31 -52 V3Z", fill: "#f4dfb3", stroke: "#a08a69", "stroke-width": 2 }, cottage);
  K.el("path", { d: "M-54 -48 L-13 -89 L31 -82 L73 -46 H24 L-13 -77 L-43 -45Z", fill: "#bd825e", stroke: "#9c735b", "stroke-width": 2 }, cottage);
  K.el("path", { d: "M29 -48 H65 V3 H29Z", fill: "#dec296", stroke: "#a08a69", "stroke-width": 2 }, cottage);
  K.el("path", { d: "M-17 3 V-25 H-2 V3 M42 -30 H53 V-18 H42Z M-38 -35 H-28 V-23 H-38Z", fill: "#876d57" }, cottage);
  const verge = K.el("g", {}, K.layers.back);
  const rand = K.rng(39);
  for (let i = 0; i < 116; i++) {
    const x = -90 + rand() * 1330, y = 867 + rand() * 158;
    const h = 4 + rand() * 12;
    K.el("path", { d: "M-3 0 Q-5 -5 -9 -9 M0 0 Q1 -8 3 -12 M3 0 Q6 -6 10 -8",
      transform: `translate(${x} ${y}) scale(${h / 12})`, fill: "none", stroke: "#71915c", "stroke-width": 1.6, opacity: 0.55 }, verge);
    if (i % 3 === 0) K.el("circle", { cx: x + 2, cy: y - h, r: 2 + rand() * 3,
      fill: i % 2 ? "#f1d983" : "#f6e9ce", opacity: 0.86 }, verge);
  }

  return (t) => {
    hills.setAttribute("transform", `translate(${-7 * t} 0)`);
    groves.forEach(({ g, x, y, s }) => g.setAttribute("transform", `translate(${x - 23 * t} ${y}) scale(${s})`));
    cottage.setAttribute("transform", `translate(${551 - 16 * t} 813)`);
    verge.setAttribute("transform", `translate(${-24 * t} 0)`);
    clouds.forEach(({ x, cloud }, i) => cloud.set({ x: x - t * (5 - i) }));
  };
}

function nearWater(K, near) {
  const glints = K.el("g", { fill: "none", "stroke-linecap": "round" }, near.effects);
  const rand = K.rng(23);
  const ripples = Array.from({ length: 62 }, (_, i) => {
    const y = 1380 + rand() * 565;
    const x = -180 + rand() * 1440;
    const w = (24 + rand() * 145) * (0.68 + (y - 1380) / 710);
    const light = i % 3 !== 0;
    const path = K.el("path", { d: `M${-w} 0 Q${-w * 0.26} ${-w * 0.08} ${w * 0.4} -2 T${w} 0
        M${-w * 0.42} 10 Q0 ${6 - w * 0.012} ${w * 0.56} 8`,
      stroke: light ? "#e3efdb" : "#457e84", "stroke-width": (1.7 + rand() * 2.8).toFixed(1) }, glints);
    return { x, y, path, light };
  });
  const reflection = Array.from({ length: 14 }, (_, i) => {
    const w = 24 + rand() * 95;
    return { w, x: 405 + rand() * 490, y: i * 10,
      line: K.el("path", { fill: "none", stroke: "#b7825b", "stroke-width": 6 - 0.17 * i,
        "stroke-linecap": "round", opacity: 0.29 * (1 - i / 15) }, near.effects) };
  });
  const lilies = [[112, 1524, 1], [67, 1547, 0.71], [975, 1517, 0.84], [1043, 1542, 0.66]]
    .map(([x, y, s], i) => {
      const g = K.el("g", {}, near.effects);
      K.el("ellipse", { cx: 0, cy: 7, rx: 44, ry: 14, fill: "none", stroke: "#d5efdc", "stroke-width": 2.4, opacity: 0.65 }, g);
      K.el("path", { d: "M0 0 L33 -8 C25 -25 -34 -21 -39 0 C-41 17 15 23 34 9Z",
        fill: K.grad(["#9dbf86", "#537f63"]), stroke: "#527d64", "stroke-width": 1.7 }, g);
      K.el("path", { d: "M-27 -1 Q-10 -7 0 0 L-17 9 M0 0 L-10 -10", fill: "none", stroke: "#b4c99a", opacity: 0.7 }, g);
      if (i === 0 || i === 2) K.el("path", { d: "M-16 1 Q-25 -8 -24 -23 Q-14 -22 -7 -13 Q-7 -27 2 -35 Q8 -26 8 -13 Q17 -23 23 -22 Q20 -3 7 2Z",
        fill: K.grad(["#fff1d8", "#d99091"]), stroke: "#ae7884", "stroke-width": 1.4 }, g);
      return { x, y, s, g };
    });
  const duckClip = K.el("clipPath", { id: "duck-waterline" }, K.defs);
  const duckLimit = K.el("rect", { x: 0, y: 0, width: K.W }, duckClip);
  const duckGroup = K.el("g", { "clip-path": "url(#duck-waterline)" }, near.effects);
  const duck = K.actor("duck", "front");
  duckGroup.appendChild(duck.root);
  const duckWake = K.el("path", { fill: "none", stroke: "#dceee1", "stroke-width": 2.9,
    "stroke-linecap": "round", opacity: 0.74 }, near.effects);
  return (t, boatX) => {
    ripples.forEach(({ x, y, path, light }, i) => {
      const xx = ((x + 180 - t * (18 + (y - 1380) / 20)) % 1440 + 1440) % 1440 - 180;
      path.setAttribute("transform", `translate(${xx} ${y + 3 * Math.sin(t * 1.1 + i)})`);
      path.setAttribute("opacity", (light ? 0.30 : 0.15) + 0.1 * Math.sin(t * 2 + i));
    });
    reflection.forEach(({ w, x, y, line }, i) => {
      const xx = x + boatX - 528 + 17 * Math.sin(t * 2 + i * 1.54);
      const yy = near.surface(xx) + 7 + y;
      line.setAttribute("d", `M${xx - w} ${yy} q${w} -5 ${w * 2} 2`);
    });
    lilies.forEach(({ x, y, s, g }, i) => g.setAttribute("transform",
      `translate(${x - 3 * t} ${y + 3 * Math.sin(t * 2 + i)}) scale(${s})`));
    const dx = 166 + 43 * t, dy = 1479 + 4 * Math.sin(t * 2.2);
    duck.set({ x: dx, y: dy - 11, s: 0.36, flip: true, flap: 0.18 + 0.13 * Math.sin(t * 4) });
    duckLimit.setAttribute("height", dy + 3);
    duckWake.setAttribute("transform", `translate(${dx} ${dy})`);
    duckWake.setAttribute("d", "M-99 7 Q-49 -6 7 3 M-81 15 Q-39 7 -13 14 M-5 11 Q19 9 34 4");
  };
}

export default function build(K) {
  const driftBank = shoreline(K);
  const river = K.water(1017, "#91c4c8");
  const canoe = K.boat(529, 1357, 832, "#c88951");
  const wash = K.el("linearGradient", { id: "near-river", gradientUnits: "userSpaceOnUse",
    x1: 0, y1: 1362, x2: 0, y2: K.H }, K.defs);
  [[0, "#96c5c6"], [0.38, "#81b6bd"], [1, "#6a9fab"]].forEach(([offset, color]) =>
    K.el("stop", { offset, "stop-color": color }, wash));
  const near = river.foreground(1362, "mid", "url(#near-river)");
  canoe.floatOn(near, 0.42);
  const kids = [
    { id: "mia", x: -301, y: -66, side: "L", offset: 0 },
    { id: "leo", x: -36, y: -61, side: "R", offset: -0.16 },
    { id: "zoe", x: 274, y: -66, side: "R", offset: 0.05 },
  ].map(({ id, x, y, side, offset }, i) => ({
    kid: canoe.seat(K.actor(id), i, 3, 1.19).set({ x, y }), side, offset,
  }));
  const animateWater = nearWater(K, near);
  const foam = { fill: "none", stroke: "#edffff", "stroke-linecap": "round" };
  const bowWave = K.el("path", { ...foam, "stroke-width": 3.5 }, near.effects);
  const wake = Array.from({ length: 4 }, () => K.el("path", { ...foam, "stroke-width": 3 }, near.effects));
  const rushes = [K.reeds(18, 1550, 0.63), K.reeds(1076, 1568, 0.74)];
  return (t) => {
    const phase = (Math.max(0, K.beatIndex(t)) + K.beatPhase(t)) / 2;
    const x = 528 + 4.5 * t - 0.52 * Math.sin(phase * Math.PI * 2);
    driftBank(t);
    river.set({ t, speed: -0.48, amp: 6 });
    near.set({ t, speed: -0.64, amp: 5 });
    canoe.set({ x, rot: 0.78 * Math.sin(phase * Math.PI * 2 - 0.7) });
    kids.forEach(({ kid, side, offset }) => kid.paddle(phase + offset, side, { dir: 1, outboard: true }).sing(t).autoBlink(t));
    animateWater(t, x);
    rushes[0].setAttribute("transform", `translate(${18 - 2 * t} 1550) rotate(${Math.sin(t * 1.1) * 3}) scale(.63)`);
    rushes[1].setAttribute("transform", `translate(${1076 - 2 * t} 1568) rotate(${Math.sin(t * 1.2 + 1) * 3}) scale(.74)`);

    const bow = x + 367, bowY = near.surface(bow);
    bowWave.setAttribute("transform", `translate(${bow} ${bowY})`);
    bowWave.setAttribute("d", "M-38 4 Q-7 -6 29 0 T91 14 M-26 13 Q12 5 56 18");
    bowWave.setAttribute("opacity", 0.73 + 0.11 * Math.cos(phase * Math.PI * 2));
    wake.forEach((line, i) => {
      const age = (t * 0.78 + i / wake.length) % 1;
      const tail = x - 368 - 114 * age;
      const spread = 19 + 55 * age;
      line.setAttribute("transform", `translate(${tail} ${near.surface(tail) + 9 + age * 43})`);
      line.setAttribute("d", `M${-spread} 8 Q-8 -6 ${spread} 1 M${-spread * 0.62} 18 Q7 7 ${spread * 0.53} 13`);
      line.setAttribute("opacity", Math.sin(Math.PI * age) * 0.71);
    });
  };
}
