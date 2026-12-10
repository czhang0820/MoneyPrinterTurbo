// Anatomical left/right. Flexion is forward at the shoulder and hip, inward
// at the elbow and backward at the knee. Abduction is away from the body.
// Offsets are in rig units, angles in degrees. Pose data contains no SVG keys.
export const limbs = ["left", "right"];
export const mix = (a, b, t) => a + (b - a) * t;
export const unit = (n) => Math.max(0, Math.min(1, n));
export const smooth = (n) => unit(n) ** 2 * (3 - 2 * unit(n));
export const cycle = (n) => ((n % 1) + 1) % 1;
const mirror = (part) => Object.fromEntries(limbs.map((side) => [side, part]));
const arm = (flex = 0, spread = 12, elbow = 8, wrist = 0) => ({ flex, spread, elbow, wrist,
  waveLift: 0, waveBend: 0, waveElevation: 0, waveSweep: 0, waveWrist: 0, waveTwist: 0, overhead: 0 });
const leg = (flex = 0, spread = 0, knee = 0, ankle = 0) => ({ flex, spread, knee, ankle });
const upper = (left, right = left) => ({ arms: { left, right } });
const lower = (left, right = left) => ({ legs: { left, right } });
const both = (a, l, body = {}) => ({ arms: mirror(a), legs: mirror(l), ...body });
export const neutral = {
  arms: mirror(arm()), legs: mirror(leg()), pitch: 0, roll: 0, nod: 0, yaw: 0, tilt: 0,
  pelvisX: 0, pelvisY: 0, pelvisForward: 0, lift: 0, hair: 0, skirt: 0, recline: 0, brace: 0, matFeet: 0, eyes: 0,
};

export function blend(a, b, amount) {
  return Object.fromEntries(Object.keys(neutral).map((key) => {
    if (!Object.hasOwn(b, key)) return [key, a[key]];
    if (key !== "arms" && key !== "legs") return [key, mix(a[key], b[key], amount)];
    return [key, Object.fromEntries(limbs.map((side) => [side, {
      ...a[key][side], ...Object.fromEntries(Object.entries(b[key][side] ?? {})
        .map(([axis, value]) => [axis, mix(a[key][side][axis], value, amount)])),
    }]))];
  }));
}

const loop = (period, frames) => ({ period, frames });
const once = (frames, extra) => ({ frames, ...extra });
const gait = (period, stride, stance, footLift, hip, armSwing, lean) => ({
  period, stride, stance, footLift,
  frames: [
    [0, { ...upper(arm(-armSwing, 10, 18), arm(armSwing, 10, 28)), pitch: lean, pelvisY: hip }],
    [0.22, { ...upper(arm(-armSwing * 0.4, 12, 20), arm(armSwing * 0.4, 12, 28)), pitch: lean + 2, pelvisY: 0 }],
    [0.5, { ...upper(arm(armSwing, 10, 28), arm(-armSwing, 10, 18)), pitch: lean, pelvisY: hip }],
    [0.72, { ...upper(arm(armSwing * 0.4, 12, 28), arm(-armSwing * 0.4, 12, 20)), pitch: lean + 2, pelvisY: 0 }],
    [1, { ...upper(arm(-armSwing, 10, 18), arm(armSwing, 10, 28)), pitch: lean, pelvisY: hip }],
  ],
});
const walk = { period: 1, stride: 157, stance: 0.62, footLift: 11 };
const run = { period: 0.69, stride: 225, stance: 0.39, footLift: 31 };
// The authored motions use a 150-unit effective leg. Longer legs take
// longer steps and a slower period following the pendulum length ratio.
export function gaitSizing(length = 150, { stride = 1, lift = 1 } = {}) {
  const ratio = Math.max(0.55, Math.min(1.65, length / 150));
  return { stride: ratio * stride, lift: ratio * lift, period: Math.sqrt(ratio) };
}

const stepKeys = (keys, t) => {
  const i = Math.max(1, keys.findIndex(([at]) => at >= t));
  const [[start, a], [end, b]] = [keys[i - 1], keys[i]];
  return mix(a, b, smooth((t - start) / (end - start)));
};

export function stridePose(name, progress) {
  const running = name === "run";
  const p = cycle(progress), step = cycle(2 * p);
  const arms = Object.fromEntries(limbs.map((side, i) => {
    const a = 2 * Math.PI * (p + i * 0.5);
    return [side, arm(-(running ? 38 : 24) * Math.cos(a - 0.22), running ? 7 : 9,
      running ? 90 + 9 * Math.cos(a - 0.48) : 15 + 5 * Math.cos(a - 0.48),
      (running ? 5 : 7) * Math.sin(a - 0.48))];
  }));
  return { ...neutral, ...lower(leg(), leg()), arms, pitch: running ? 10 : 3,
    pelvisY: stepKeys(running ? [[0, 1], [0.26, 5], [0.70, -3], [1, 1]]
      : [[0, 0], [0.23, 1.8], [0.62, -2.2], [1, 0]], step) };
}

export function swingFoot(name, progress) {
  const p = unit(progress);
  const slide = smooth(p);
  return [name === "walk" || name === "hold_hands_walk" ? slide ** 1.14 : slide, motions[name].footLift * stepKeys([[0, 0], [.38, 1], [.65, .73], [1, 0]], p)];
}

export function gaitFoot(name, phase) {
  const { stance } = motions[name];
  const swing = unit((phase - stance) / (1 - stance));
  const [travel, height] = swingFoot(name, swing);
  const pitch = name === "tiptoe" ? 20 - 7 * Math.sin(Math.PI * swing)
    : stepKeys([[0, -9], [.10, 0], [stance - .13, 0], [stance, 20],
      [stance + (1 - stance) * .37, 3], [.96, -9], [1, -9]], phase);
  return { travel, height, pitch, stance: phase <= stance, swing };
}
const squat = both(arm(31, 19, 20), leg(28, 10, 58), { pelvisY: 32, pitch: 14, nod: 5 });
const chair = both(arm(20, 10, 19), leg(83, 4, 83), { pelvisY: 67, pelvisForward: -20, pitch: 5 });
const kneel = { ...both(arm(36, 8, 23), leg(4, 4, 107)), pitch: 22, pelvisY: 72, pelvisForward: 10 };
const seated = both(arm(34, 9, 31), leg(97, 6, 29), { pelvisY: 131, pitch: 10, nod: 4, matFeet: 1 });
const floorRest = { ...seated, ...upper(arm(-28, 9, 14), arm(-18, 8, 12)),
  pitch: 0, nod: 0, recline: -24, brace: 1 };
const braced = { ...seated, ...upper(arm(-28, 9, 34), arm(48, 13, 52)), pitch: 0,
  recline: -43, nod: 9, brace: 1 };
const loweringHead = { ...braced, recline: -69, nod: 15, brace: 0.86 };
const lying = { ...seated, ...upper(arm(65, 8, 113), arm(79, 13, 104)), pitch: 0,
  recline: -86, nod: -15, tilt: -8, eyes: 1 };
const gather = { ...seated, ...lower(leg(99, 8, 118), leg(93, 7, 117)), pitch: 35, pelvisForward: 13, matFeet: 0 };
const reach = upper(arm(76, -12, 27), arm(4, 12, 11));
export function waveGesture(elapsed, duration, rate = 1, phase = 0) {
  const ramp = Math.min(.30, duration * .42);
  const remaining = duration - elapsed;
  const waveLift = smooth(elapsed / ramp) * smooth(remaining / ramp);
  const waveBend = smooth((elapsed - .035) / (ramp - .035 * Math.min(1, ramp / .08)))
    * smooth((remaining - .025) / (ramp - .025 * Math.min(1, ramp / .08)));
  const t = 2 * Math.PI * ((elapsed - ramp) * rate / .62 + phase);
  return { waveLift, waveBend, waveElevation: 26 + 4 * Math.sin(t - .48),
    waveSweep: .08 + .30 * Math.sin(t), waveWrist: 12 * Math.sin(t - .54),
    waveTwist: .47 + .43 * Math.sin(t - .86) };
}

export function waveMotion(elapsed, duration, rate, phase) {
  const wave = waveGesture(elapsed, duration, rate, phase);
  return { ...neutral, ...upper({ ...arm(), ...wave }, arm()), tilt: -2 * wave.waveLift };
}
const clap = (spread, elbow) => upper(arm(62, spread, elbow), arm(62, spread, elbow));
const dance = (period, left, right) => loop(period, [
  [0, { ...left, roll: -6, pelvisX: -8, pelvisY: 5 }], [0.25, { ...left, roll: 0, pelvisY: 0 }],
  [0.5, { ...right, roll: 6, pelvisX: 8, pelvisY: 5 }], [0.75, { ...right, roll: 0, pelvisY: 0 }],
  [1, { ...left, roll: -6, pelvisX: -8, pelvisY: 5 }],
]);
const touch = (contact, pose) => once([[0, {}], [0.19, pose], [0.77, pose], [1, {}]], { contact, touch: true });
const faceRoutine = (period, a, b, contact) => ({ ...loop(period, [[0, a], [0.5, b], [1, a]]), contact });

export const motions = {
  idle: loop(3.2, [[0, {}], [0.46, { pelvisY: 2, nod: 1, tilt: -1 }], [1, {}]]),
  nod: once([[0, {}], [0.22, { nod: -6 }], [0.55, { nod: 29, pitch: 4 }], [0.78, { nod: -5 }], [1, {}]]),
  shake: once([[0, {}], [0.23, { yaw: 23, tilt: -5 }], [0.52, { yaw: -26, tilt: 5 }], [0.78, { yaw: 17, tilt: -4 }], [1, {}]]),
  think: once([[0, {}], [0.27, { ...upper(arm(35, 8, 105), arm()), tilt: -11, nod: 9 }],
    [0.73, { ...upper(arm(42, 8, 105), arm()), tilt: -8, yaw: 9 }], [1, {}]], { contact: "chin" }),
  bow: once([[0, {}], [0.18, { nod: -6 }], [0.51, { pitch:  40, nod: 25, pelvisY: 8, ...upper(arm(-11, 10, 4)) }],
    [0.72, { pitch: 33, nod: 19, pelvisY: 6 }], [1, {}]]),
  walk,
  run,
  skip: gait(0.89, 144, 0.44, 28, 4, 38, 5),
  tiptoe: gait(1.06, 99, 0.66, 10, 2, 14, 4),
  march: gait(1.05, 112, 0.60, 23, 3, 36, 1),
  jump: once([[0, {}], [0.22, squat], [0.30, both(arm(105, 35, 20), leg(-5, 10, 14))],
    [0.57, both(arm(117, 41, 35), leg(12, 13, 36), { nod: -6 })],
    [0.82, both(arm(40, 25, 25), leg(10, 12, 20))], [0.9, squat], [1, {}]], { flight: [0.30, 0.82, 108] }),
  spin: once([[0, {}], [0.16, { ...upper(arm(12, 29, 44)), roll: -6 }], [0.73, { ...upper(arm(18, 54, 30)), skirt: 12 }],
    [0.9, { ...upper(arm(8, 22, 15)), roll: 4, skirt: -6 }], [1, {}]], { spin: true }),
  wave: once([[0, {}], [1, {}]]),
  reach: once([[0, {}], [.30, reach], [.73, reach], [1, {}]]),
  raise: once([[0, {}], [.24, upper({ ...arm(40, 62, 45), overhead: .26 })],
    [.48, upper({ ...arm(32, 95, 20), overhead: 1 })],
    [.72, upper({ ...arm(32, 93, 22), overhead: 1 })], [1, {}]]),
  clap: { ...loop(0.59, [[0, clap(25, 57)], [0.54, clap(-12, 65)], [0.64, clap(-12, 65)], [1, clap(25, 57)]]), contact: "clap" },
  point: once([[0, {}], [0.35, { ...upper(arm(75, 75, 8), arm()), yaw: 12 }],
    [0.76, { ...upper(arm(81, 79, 4), arm()), yaw: 16 }], [1, {}]], { gesture: "point" }),
  cheer: loop(0.92, [[0, both(arm(23, 38, 110), leg(12, 8, 21), { pelvisY: 10 })],
    [0.38, { ...upper(arm(110, 139, 18)), nod: -9, pelvisY: 0 }],
    [0.66, { ...upper(arm(92, 121, 26)), nod: -4 }], [1, both(arm(23, 38, 110), leg(12, 8, 21), { pelvisY: 10 })]]),
  dance1: dance(1.05, upper(arm(75, 104, 50), arm(5, 29, 55)), upper(arm(5, 29, 55), arm(75, 104, 50))),
  dance2: dance(0.84, upper(arm(101, 124, 32), arm(74, 58, 64)), upper(arm(74, 58, 64), arm(101, 124, 32))),
  dance3: dance(1.24, both(arm(32, 52, 31), leg(8, 14, 27)), both(arm(48, 82, 52), leg(-4, 18, 16))),
  touch_head: touch("head", { ...upper(arm(104, 106, 26)), nod: 22 }),
  touch_shoulders: touch("shoulders", upper(arm(12, 61, 119))),
  touch_knees: touch("knees", { ...squat, pelvisY: 45, pelvisForward: -9, pitch: 75, nod: 14, ...upper(arm(38, 14, 9)) }),
  touch_toes: touch("toes", { ...squat, pelvisY: 86, pelvisForward: -32, pitch: 91, nod: 16, ...upper(arm(54, 10, 5)) }),
  sit_ground: once([[0, {}], [.32, squat],
    [.61, { ...kneel, pelvisY: 75, matFeet: .34, pelvisForward: -6 }], [1, floorRest]], { retain: true }),
  sit_chair: once([[0, {}], [0.54, { ...squat, pelvisForward: -20 }], [1, chair]], { retain: true }),
  stand_up: once([[0, chair], [0.48, { ...squat, pelvisY: 29, pitch: 32 }], [1, {}]], { retain: true }),
  lie_down: once([[0, seated], [0.24, { ...seated, brace: 0.85 }], [0.53, braced],
    [0.81, loweringHead], [1, lying]], { retain: true }),
  sleep: { ...loop(1.85, [[0, { ...lying, eyes: 1 }], [0.48, { ...lying, eyes: 1, pitch: 2.2 }], [1, { ...lying, eyes: 1 }]]), retain: true },
  wake_up: once([[0, { ...lying, eyes: 1 }], [0.21, loweringHead], [0.54, { ...braced, recline: -28 }],
    [0.80, { ...seated, brace: 0.81, pitch: 3 }], [1, seated]], { retain: true }),
  eat: faceRoutine(1.3, upper(arm(40, 13, 61), arm()), upper(arm(65, 10, 111), arm()), "mouth"),
  drink: faceRoutine(1.72, upper(arm(42, 13, 52), arm()), { ...upper(arm(80, 8, 111), arm()), nod: -10 }, "mouth"),
  brush_teeth: faceRoutine(0.36, upper(arm(66, 13, 114), arm()), upper(arm(68, 14, 105), arm()), "mouth"),
  wash_hands: faceRoutine(0.49, upper(arm(38, -9, 56), arm(40, -13, 63)), upper(arm(41, -12, 67), arm(37, -8, 52)), "wash"),
  swim: dance(1.15, { ...upper(arm(156, 73, 32), arm(11, 26, 43)), recline: -73 }, { ...upper(arm(11, 26, 43), arm(156, 73, 32)), recline: -73 }),
  climb: dance(1.15, { ...upper(arm(147, 59, 23), arm(69, 25, 87)), ...lower(leg(60, 8, 91), leg()) },
    { ...upper(arm(69, 25, 87), arm(147, 59, 23)), ...lower(leg(), leg(60, 8, 91)) }),
  ride: loop(0.95, [[0, { ...chair, pitch: 15, ...upper(arm(55, 18, 42)), ...lower(leg(70, 8, 82), leg(92, 8, 118)) }],
    [0.5, { ...chair, pitch: 15, ...upper(arm(55, 18, 42)), ...lower(leg(92, 8, 118), leg(70, 8, 82)) }],
    [1, { ...chair, pitch: 15, ...upper(arm(55, 18, 42)), ...lower(leg(70, 8, 82), leg(92, 8, 118)) }]]),
  row: loop(1.28, [[0, { ...chair, ...upper(arm(71, 22, 33)), pitch: 13 }],
    [0.46, { ...chair, ...upper(arm(35, 17, 78)), pitch: -9 }],
    [0.72, { ...chair, ...upper(arm(57, 28, 64)), pitch: 3 }], [1, { ...chair, ...upper(arm(71, 22, 33)), pitch: 13 }]]),
  hug: once([[0, {}], [0.28, upper(arm(65, 61, 33))], [0.55, { ...upper(arm(73, 8, 68)), pitch: 8 }],
    [0.83, { ...upper(arm(73, 8, 68)), pitch: 8 }], [1, {}]]),
  hold_hands_walk: { ...gait(1.06, 131, 0.65, 10, 2, 16, 3), contact: "partner" },
  pick_up: once([[0, {}], [0.28, squat], [0.58, { ...squat, ...reach, pitch: 35 }], [1, reach]]),
  give: once([[0, {}], [0.21, upper(arm(31, 14, 63), arm())], [0.63, reach], [1, {}]]),
};

export const motionNames = Object.keys(motions);

export function sampleMotion(name, progress, fromFloor = false, floorStyle, fromSeated) {
  if (name === "wave") return waveMotion(progress, 1);
  const folded = floorStyle === "kneel" && (fromFloor || name === "sit_ground");
  const { frames, period } = folded ? (fromSeated ? seatedToKnees : foldToKnees)
    : fromFloor ? (floorStyle === "sit" ? riseFromSeated : riseFromFloor) : motions[name];
  const p = period ? cycle(progress) : unit(folded && fromFloor ? 1 - progress : progress);
  let pose;
  if (frames) {
    const i = frames.findIndex(([time]) => time >= p);
    const [start, a] = frames[Math.max(0, i - 1)];
    const [end, b] = frames[Math.max(0, i)];
    pose = blend(blend(neutral, a, 1), blend(neutral, b, 1), end === start ? 0 : smooth((p - start) / (end - start)));
  } else pose = stridePose(name, p);
  const delayed = Math.sin(2 * Math.PI * (p - 0.09));
  pose.hair += (period ? 1.5 : 3 * Math.sin(Math.PI * p)) * delayed + pose.roll * 0.4;
  pose.skirt += (period ? 1.4 : 2.5 * Math.sin(Math.PI * p)) * delayed;
  if (period && name !== "idle") pose.tilt += delayed * 1.3;
  return pose;
}

export const riseFromFloor = once([[0, seated], [0.24, gather], [0.47, kneel], [0.70, squat], [1, {}]]);
const riseFromSeated = once([[0, floorRest], [.34, gather], [.56, kneel], [.78, squat], [1, {}]]);
const foldToKnees = once([[0, {}], [.42, squat], [1, { ...kneel, pitch: 6, pelvisY: 85 }]]);
const seatedToKnees = once([[0, floorRest], [.42, gather], [1, { ...kneel, pitch: 6, pelvisY: 85 }]]);
