import { blend, cycle, limbs, mix, motions, motionNames, neutral, sampleMotion, smooth, gaitFoot, unit, waveMotion } from "./motion.js";

const angleDelta = (a, b) => ((b - a + 540) % 360) - 180;
const heading = { front: 0, right: 90, left: -90, back: 180, three_quarter: 45, three_quarter_right: 45,
  three_quarter_left: -45, side: 90, side_right: 90, side_left: -90 };
const toAngle = (face) => {
  const a = heading[face] ?? face;
  if (!Number.isFinite(a)) throw new Error("Unknown facing: " + face);
  return a;
};
const interval = (a, b) => {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) throw new Error("Expected t0 < t1 in seconds");
};
const travelAngle = (dx, dy) => Math.atan2(dx, dy) * 180 / Math.PI;
const facingFor = (dx, dy) => Math.abs(dx) > 4 * Math.abs(dy)
  ? 90 * Math.sign(dx) : travelAngle(dx, dy);
const lastBefore = (events, t) => events.findLast(({ start }) => start <= t);
const stopAngle = (path) => path.options.faceOnStop === false
  ? path.segments.at(-1).face : toAngle(path.options.faceOnStop === true ? "front" : path.options.faceOnStop ?? "front");

function route(points, options, scale, ground, sizing) {
  let distance = 0;
  const vertices = points.map(([t, x, y], i) => {
    if (![t, x].every(Number.isFinite) || (y != null && !Number.isFinite(y))) throw new Error("Invalid path coordinate");
    if (i) interval(points[i - 1][0], t);
    const prev = points[i - 1];
    if (prev) distance += Math.hypot(x - prev[1], (y ?? ground(x)) - (prev[2] ?? ground(prev[1])));
    return { t, x, y: y ?? ground(x), distance };
  });
  if (vertices.length < 2) throw new Error("path expects at least two timed waypoints");
  const first = vertices[0], last = vertices.at(-1);
  const segments = vertices.slice(1).map((b, i) => {
    const a = vertices[i], dx = b.x - a.x, dy = b.y - a.y;
    const speed = (b.distance - a.distance) / (b.t - a.t) / scale;
    const name = options.gait && options.gait !== "auto" ? options.gait : speed > (options.runAt ?? 187 * sizing.stride / sizing.period) ? "run" : "walk";
    if (!motions[name]?.stride) throw new Error("Not a locomotion gait: " + name);
    let face = options.face == null ? facingFor(dx, dy) : toAngle(options.face);
    if (options.stage && options.face == null && Math.abs(dx) > .48 * Math.abs(dy)) {
      face = Math.sign(dx) * Math.min(127, Math.abs(face));
    }
    return { a, b, face, name };
  });
  let phases = 0;
  segments.forEach((segment) => {
    segment.phase = phases;
    const { a, b, name } = segment;
    phases += (b.distance - a.distance) / (motions[name].stride * scale * sizing.stride);
    segment.endPhase = phases;
  });
  const atPhase = (p) => {
    const segment = segments.find(({ endPhase }) => p <= endPhase) ?? segments.at(-1);
    return interpolate(segment, unit((p - segment.phase) / (segment.endPhase - segment.phase || 1)), ground);
  };
  return { first, last, segments, atPhase, start: first.t, end: last.t, options, ground, sizing };
}

function interpolate({ a, b }, p, ground) {
  const x = mix(a.x, b.x, p);
  return { x, floor: ground(x) + mix(a.y - ground(a.x), b.y - ground(b.x), p) };
}

function feetFor(path, point, phase, name, scale, amount) {
  const gait = motions[name];
  return Object.fromEntries(limbs.map((side, index) => {
    const offset = index * 0.5;
    const step = Math.floor(phase + offset) - offset, p = cycle(phase + offset);
    const sample = gaitFoot(name, p);
    const anchor = path.atPhase(step + gait.stance / 2);
    const next = path.atPhase(step + gait.stance / 2 + 1);
    const { travel, height } = sample;
    const passing = unit((p - gait.stance) / (1 - gait.stance));
    const extra = (path.options.clearance ?? 0) * Math.sin(Math.PI * passing) ** 2;
    const lift = (height + extra) * scale * amount * path.sizing.lift;
    const x = mix(point.x, mix(anchor.x, next.x, travel), amount);
    const floor = mix(point.floor, mix(anchor.floor, next.floor, travel), amount);
    // The floor offset of a stage waypoint represents screen depth.
    // On a planted step, keep that offset at the anchor for the whole stance.
    const depthChange = (next.floor - path.ground(next.x)) - (anchor.floor - path.ground(anchor.x));
    const surface = p <= gait.stance && Math.abs(depthChange) > 1e-6
      ? floor : point.floor + path.ground(x) - path.ground(point.x);
    const lane = (path.options.footDepth ?? 0) * (index - .5) * scale * amount;
    return [side, { x, floor: floor + lane, lift: sample.stance ? 0 : Math.max(lift, floor - surface),
      stance: sample.stance && amount > .94, pitch: sample.pitch * amount, phase: p, gait: name, step, useTerrain: true }];
  }));
}

function movingAt(path, t, scale, ground) {
  const { first, last, segments, options } = path;
  const segment = segments.find(({ b }) => t <= b.t) ?? segments.at(-1);
  const { a, b, name, face } = segment, gait = motions[name];
  const duration = b.t - a.t, local = t - a.t;
  const entering = a === first ? Math.min(0.20, duration * 0.3) : 0;
  const leaving = b === last ? Math.min(0.22, duration * 0.3) : 0;
  const easedDistance = local < entering ? local ** 2 / (2 * entering)
    : local > duration - leaving ? duration - (entering + leaving) / 2 - (duration - local) ** 2 / (2 * leaving)
    : local - entering / 2;
  const p = unit(easedDistance / (duration - (entering + leaving) / 2));
  const point = interpolate(segment, p, ground);
  const phase = mix(segment.phase, segment.endPhase, p);
  const amount = smooth((t - first.t) / 0.20) * smooth((last.t - t) / 0.22);
  const prev = segments[segments.indexOf(segment) - 1];
  const yaw = prev ? prev.face + angleDelta(prev.face, face) * smooth((t - a.t) / 0.22) : face;
  const feet = feetFor(path, point, phase, name, scale, amount);
  const air = gait.stance < 0.5 && limbs.every((side) => !feet[side].stance);
  const sample = sampleMotion(name, phase);
  const previousPose = prev && prev.name !== name ? sampleMotion(prev.name, phase) : sample;
  const pose = blend(neutral, blend(previousPose, sample, smooth(local / 0.24)), amount);
  if (air) {
    const flight = unit((cycle(2 * phase) / 2 - gait.stance) / (0.5 - gait.stance));
    pose.lift += 4 * (name === "run" ? 17 : 9) * flight * (1 - flight) * amount;
  }
  if (path.sizing.lift !== 1) {
    pose.pelvisY *= path.sizing.lift;
    pose.lift *= path.sizing.lift;
  }
  const terrainReach = 18 * scale * amount;
  const hipFloor = point.floor + (ground(point.x - terrainReach) + ground(point.x + terrainReach) - 2 * ground(point.x)) * 0.28;
  return { ...point, hipFloor, yaw, pose, feet, gait: name, gaitPhase: phase, gaitWeight: amount, moveId: options.group,
    stagePath: options.stage,
    transition: amount < 0.94 || (!!prev && t - a.t < 0.22) };
}

function clipWeight(clip, t) {
  const fade = clip.options.mix ?? 0.24;
  if (!fade) return 1;
  return smooth((t - clip.start) / fade) * (motions[clip.name].retain ? 1 : smooth((clip.end - t) / fade));
}

function actionSample(clip, t, side = false, sizing = { period: 1, lift: 1 }) {
  const { name, start, end, options } = clip;
  const motion = motions[name], u = unit((t - start) / (end - start));
  const phase = motion.period ? (t - start) * (options.rate ?? 1) / (motion.period * (motion.stride ? sizing.period : 1)) + (options.phase ?? 0) : u;
  const pose = name === "wave" ? waveMotion(t - start, end - start, options.rate, options.phase)
    : sampleMotion(name, phase, options.fromFloor, options.floorStyle, options.fromSeated);
  if (options.mirror) {
    for (const key of ["arms", "legs"]) [pose[key].left, pose[key].right] = [pose[key].right, pose[key].left];
    for (const key of ["roll", "tilt", "yaw", "pelvisX"]) pose[key] *= -1;
  }
  if (motion.flight) {
    const [a, b, h] = motion.flight, q = unit((u - a) / (b - a));
    pose.lift = 4 * h * q * (1 - q);
    if (u >= a && u <= b) pose.pelvisY = 0;
  }
  if (motion.stride) pose.pelvisY *= sizing.lift;
  if (motion.stride) for (const [i, key] of limbs.entries()) {
    const p = cycle(phase + i * 0.5), swing = unit((p - motion.stance) / (1 - motion.stance));
    Object.assign(pose.legs[key], { flex: 21 * Math.cos(Math.PI * 2 * p), knee: 56 * Math.sin(Math.PI * swing) ** 2,
      spread: 0, ankle: gaitFoot(name, p).pitch });
  }
  return pose;
}

export function direct({ layers, el, W, H }) {
  const tracks = new Map(), boats = [], items = new Map(), contacts = [];
  const rings = [], depthActors = new Set(), babyPlays = new Map();
  const flat = () => 0;
  let ground = flat, hasGround = false;
  let groupId = 0;
  const atGround = (x) => ground(x);
  const setGround = (fn) => {
    if (typeof fn !== "function") throw new Error("setGround expects (x) => y");
    ground = fn;
    hasGround = true;
  };

  function attach(actor, rig) {
    const clips = [], turns = [], moves = [], looks = [], seats = [];
    let base;
    const initial = () => base ?? rig.base();
    const scale = () => initial().s * rig.scale;
    const sizing = rig.gaitSizing ?? { stride: 1, lift: 1, period: 1 };
    const track = { seal() { base = rig.base(); }, sample, rig, interaction: false, ringAnchors: [],
      get active() { return !!(clips.length || moves.length || turns.length || looks.length || seats.length || this.interaction); } };
    tracks.set(actor, track);

    function sample(t) {
      const b = initial(), sc = scale();
      const state = { x: b.x, floor: hasGround ? ground(b.x) : b.y + rig.sole * sc, y: b.y,
        yaw: b.flip ? -0.01 : 0, pose: sampleMotion("idle", t / motions.idle.period),
        contacts: [], scale: sc, hasGround, ground: atGround };
      const anchor = track.rowAnchor;
      if (anchor && t >= anchor.start) Object.assign(state, { x: anchor.x, floor: anchor.y, groupPlacement: true });
      const released = track.ringAnchors.findLast((entry) => entry.stop <= t);
      if (released) {
        const [x, floor] = released.point(released.stop);
        Object.assign(state, { x, floor, yaw: released.face(released.stop), groupPlacement: true });
      }
      const initialYaw = state.yaw;
      const routes = released ? moves.filter(({ end }) => end > released.stop) : moves;
      const upcoming = routes.find(({ start, end }) => t >= start - 0.34 && t <= end + 0.36);
      const move = upcoming ?? lastBefore(routes, t);
      const headings = [...clips.filter(({ options }) => options.face != null && !options.layer)
        .map(({ start, options }) => ({ start, yaw: toAngle(options.face) })), ...turns]
        .sort((a, b) => a.start - b.start);
      const turn = lastBefore(headings, t);
      let turnActive = false;
      const turnAngle = (event, start, local) => start + angleDelta(start, event.yaw) * smooth((local - event.start) / 0.34);
      const faceBefore = (time) => {
        const before = headings.findLast(({ start }) => start < time);
        const previous = routes.findLast(({ end }) => end <= time);
        if (before && (!previous || before.start >= previous.end)) {
          return time >= before.start + 0.34 ? before.yaw : turnAngle(before, faceBefore(before.start), time);
        }
        if (!previous) return initialYaw;
        const from = previous.segments.at(-1).face;
        return turnAngle({ start: previous.end, yaw: stopAngle(previous) }, from, time);
      };
      if (move) {
        if (t >= move.start && t <= move.end) Object.assign(state, movingAt(move, t, sc, atGround));
        else {
          const entering = t < move.start, at = entering ? move.first : move.last;
          const from = entering ? faceBefore(move.start - 0.34) : move.segments.at(-1).face;
          const to = entering ? move.segments[0].face : stopAngle(move);
          const u = entering ? (t - move.start + 0.34) / 0.34 : (t - move.end) / 0.34;
          Object.assign(state, { x: at.x, floor: at.y, yaw: from + angleDelta(from, to) * smooth(u) });
          turnActive = u > 0 && u < 1;
        }
      }
      if (turn && (!move || turn.start >= move.end || t < move.start - 0.34)) {
        state.yaw = turnAngle(turn, faceBefore(turn.start), t);
        turnActive = t < turn.start + 0.34;
      }
      const seat = lastBefore(seats, t);
      const entry = lastBefore(clips.filter((c) => !c.options.layer), t);
      const overlays = clips.filter((c) => c.options.layer && c.start <= t && t <= c.end);
      const applyClip = (clip) => {
        const motion = motions[clip.name];
        if (t > clip.end && !motion.retain) return;
        const weight = clipWeight(clip, t), pose = actionSample(clip, t, !!state.gait, sizing);
        if (clip.name === "wave") {
          for (const side of limbs) {
            for (const key of Object.keys(pose.arms[side]).filter((axis) => axis.startsWith("wave"))) {
              state.pose.arms[side][key] = pose.arms[side][key];
            }
          }
          state.pose.tilt += pose.tilt;
          return;
        }
        if (clip.options.layer === "upper") {
          for (const key of ["legs", "pelvisX", "pelvisY", "pelvisForward", "lift", "recline", "brace", "matFeet", "skirt"]) delete pose[key];
        }
        state.pose = blend(state.pose, pose, weight);
        if (motion.contact) {
          const u = unit((t - clip.start) / (clip.end - clip.start));
          let contact = weight;
          if (motion.contact === "mouth" && clip.name !== "brush_teeth") {
            const phase = cycle((t - clip.start) * (clip.options.rate ?? 1) / motion.period);
            contact *= smooth((phase - 0.12) / 0.28) * smooth((0.87 - phase) / 0.23);
          } else if (motion.touch) contact *= smooth((u - 0.02) / 0.17) * smooth((1 - u) / 0.23);
          else if (!motion.period) contact *= smooth((u - 0.04) / 0.23) * smooth((0.96 - u) / 0.26);
          const required = motion.touch && u >= 0.20 && u <= 0.76;
          state.contacts.push({ kind: motion.contact, weight: contact, required, mirror: !!clip.options.mirror });
        }
        if (motion.gesture && weight > 0.5) state.gesture = clip.options.mirror ? "right" : "left";
        if (motion.stride && !state.gait) {
          const phase = cycle((t - clip.start) * (clip.options.rate ?? 1) / (motion.period * sizing.period) + (clip.options.phase ?? 0));
          state.preview = { phase, weight, motion, name: clip.name, sizing };
        }
        if (motion.spin && t < clip.end && !clip.options.lockView) {
          state.yaw += 360 * smooth((t - clip.start) / (clip.end - clip.start));
          turnActive = true;
        }
        if (motion.flight && t <= clip.end) {
          const [a, b, height] = motion.flight;
          state.jump = { from: mix(clip.start, clip.end, a), to: mix(clip.start, clip.end, b), height: height * sc };
          state.pose.lift = pose.lift;
        }
      };
      if (entry) {
        const previous = clips.filter((c) => !c.options.layer && c.start < entry.start).at(-1);
        if (previous && t < entry.start + (entry.options.mix ?? 0.24)) {
          const old = motions[previous.name];
          const p = old.retain || t < previous.end ? actionSample(previous, Math.min(t, previous.end), false, sizing) : neutral;
          state.pose = blend(state.pose, p, old.retain ? 1 : clipWeight(previous, t));
        }
        applyClip(entry);
        if (t <= entry.end || motions[entry.name].retain) {
          state.action = entry.name;
          state.fromFloor = entry.options.fromFloor;
          state.floorStyle = entry.options.floorStyle;
          state.fromSeated = entry.options.fromSeated;
          state.actionProgress = unit((t - entry.start) / (entry.end - entry.start));
        }
      }
      overlays.forEach(applyClip);
      if (seat && (!entry || entry.name !== "stand_up" || entry.start < seat.start ||
          (seat.chair?.seatPoint && t <= entry.end))) {
        if (seat.chair?.inside) {
          state.vehicle = seat.chair;
          const point = seat.chair.seats(seat.count)[seat.index];
          const p = { x: point.x, y: point.y - seat.raise };
          const u = smooth((t - seat.start) / (seat.end - seat.start));
          const worldX = state.x;
          const worldFloor = state.floor;
          const worldHip = worldFloor - rig.sole * sc;
          const [startX, startY] = seat.chair.localPoint(worldX, worldHip);
          Object.assign(state, { x: p.x, floor: p.y + (rig.sole - 46) * sc, feet: null, y: p.y,
            scale: seat.scale == null ? sc : seat.scale * rig.scale });
          state.x = mix(startX, p.x, u);
          state.y = mix(startY, p.y, u);
          if (u < 1) {
            state.boarding = { worldX, worldY: worldHip, seatX: p.x, seatY: p.y, amount: u };
            if (seat.stepDown) {
              const q = unit((t - seat.start) / (seat.end - seat.start));
              const [dockX, dockY] = seat.chair.localPoint(worldX, worldFloor);
              const landing = 43;
              state.boarding = null;
              state.pose = blend(neutral, state.pose, smooth((q - 0.47) / 0.53));
              state.pose.pelvisForward = 0;
              state.x = mix(dockX, p.x, smooth((q - 0.12) / 0.76));
              const transfer = 0.28 * smooth(q / 0.50) + 0.72 * smooth((q - 0.43) / 0.57);
              state.y = mix(startY, p.y, transfer);
              state.pose.pitch += 12 * Math.sin(Math.PI * q);
              state.boardingTurn = 40 * smooth((q - 0.06) / 0.26) * (1 - smooth((q - 0.46) / 0.36));
              if (q < 0.88) {
                const step = (start, end, from, to) => {
                  const phase = unit((q - start) / (end - start));
                  return { x: mix(dockX + from * sc, p.x + to * sc, smooth(phase)),
                    floor: mix(dockY, landing, smooth(phase)), lift: 19 * sc * Math.sin(Math.PI * phase),
                    stance: phase === 0 || phase === 1 };
                };
                const release = smooth((q - 0.66) / 0.22);
                state.feet = { left: { ...step(0, 0.48, 8, 42), release },
                  right: { ...step(0.33, 0.79, -9, 12), release } };
              }
            }
          }
          const row = seat.chair.strokeAt?.(t, seat.index);
          if (row) {
            state.row = row;
            state.pose = blend(state.pose, sampleMotion("row", row.phase), u);
            state.pose.nod += 4 * Math.sin(2 * Math.PI * (row.phase - 0.12));
          }
          const direction = row?.dir ?? seat.chair.bow ?? 1;
          state.yaw += angleDelta(state.yaw, direction * 90) * u;
          if (state.boardingTurn) {
            state.yaw -= direction * state.boardingTurn;
            turnActive = true;
          }
        } else if (seat.chair !== "ground") {
          const { seatPoint, floorPoint } = seat.chair;
          const rising = state.action === "stand_up";
          const weight = rising ? 1 - smooth(state.actionProgress) : smooth((t - seat.start) / (seat.end - seat.start));
          const forwardSign = Math.sign(Math.sin(state.yaw * Math.PI / 180));
          const hipX = forwardSign && !floorPoint ? seatPoint.x - 9 * sc * forwardSign : seatPoint.x;
          state.x = mix(state.x, hipX, weight);
          state.floor = mix(state.floor, floorPoint?.y ?? state.floor, weight);
          state.hipFloor = state.floor;
          const seatDrop = rig.seatDrop ?? 17;
          state.chair = seatPoint;
          state.chairPlacement = { weight, hipX, hipY: seatPoint.y - seatDrop * sc };
          state.pose.pelvisY = (state.chairPlacement.hipY - state.floor + rig.sole * sc) / sc * weight;
          state.pose.pelvisForward = 0;
          state.feet = null;
        }
      }
      if (!state.vehicle) state.y = (state.hipFloor ?? state.floor) - rig.sole * sc;
      if (state.vehicle) {
        state.pose.pelvisForward = 0;
        state.pose.pelvisY = 0;
      }
      state.turning = turnActive;
      return state;
    }

    Object.assign(actor, {
      act(name, start, end, options = {}) {
        interval(start, end);
        if (!Object.hasOwn(motions, name)) throw new Error("Unknown action: " + name);
        clips.push({ name, start, end, options });
        clips.sort((a, b) => a.start - b.start);
        return actor;
      },
      turn(face, start) {
        if (!Number.isFinite(start)) throw new Error("turn expects a time in seconds");
        turns.push({ yaw: toAngle(face), start });
        turns.sort((a, b) => a.start - b.start);
        return actor;
      },
      path(points, options = {}) {
        moves.push(route(points, options, scale(), atGround, sizing));
        moves.sort((a, b) => a.start - b.start);
        return actor;
      },
      walkTo(x, y, start, end, options = {}) {
        const prior = moves.findLast((move) => move.end <= start), b = initial();
        const anchor = track.rowAnchor;
        const released = track.ringAnchors.findLast((entry) => entry.stop <= start && entry.stop >= (prior?.end ?? -Infinity));
        const from = options.from ?? released?.point(released.stop) ?? [prior?.last.x ?? anchor?.x ?? b.x,
          prior?.last.y ?? anchor?.y ?? (hasGround ? ground(b.x) : b.y + rig.sole * scale())];
        return actor.path([[start, ...from], [end, x, y]], options);
      },
      lookAt(target, start, end) {
        interval(start, end);
        looks.push({ target, start, end });
        return actor;
      },
      stagePoint() { return rig.stagePoint(); },
      sitOn(chair = "ground", start = 0, options = {}) {
        chair ??= "ground";
        if (chair !== "ground" && !chair?.seatPoint && !chair?.inside) throw new Error('sitOn expects K.chair(), a vehicle or "ground"');
        const floorStyle = options.pose ?? "sit";
        if (chair === "ground" && !["sit", "kneel"].includes(floorStyle)) {
          throw new Error('Ground pose must be "sit" or "kneel"');
        }
        const duration = options.duration ?? 0.64;
        const previous = [...clips].reverse().find((clip) => clip.start < start && motions[clip.name].retain);
        const fromSeated = chair === "ground" && floorStyle === "kneel" && previous?.options.floorStyle === "sit";
        interval(start, start + duration);
        if (chair?.inside) {
          if (!chair.seats(options.count ?? 1)[options.index ?? 0]) throw new Error("Seat index is outside this vehicle");
          chair.registerSeat?.(actor, options.paddleSide);
        }
        seats.push({ chair, start, end: start + duration, index: options.index ?? 0, count: options.count ?? 1,
          scale: options.scale, stepDown: options.stepDown, raise: options.raise ?? 0 });
        seats.sort((a, b) => a.start - b.start);
        return actor.act(chair === "ground" ? "sit_ground" : "sit_chair", start, start + duration,
          { face: options.face ?? chair.face ?? (chair === "ground" ? undefined : "three_quarter"),
            floorStyle: chair === "ground" ? floorStyle : undefined, fromSeated, mix: 0.2 });
      },
      standUp(start, { duration = 0.72 } = {}) {
        const previous = [...clips].reverse().find((clip) => clip.start < start && motions[clip.name].retain);
        return actor.act("stand_up", start, start + duration, {
          fromFloor: ["sit_ground", "wake_up"].includes(previous?.name), floorStyle: previous?.options.floorStyle,
        });
      },
      lieDown(start, { duration = 0.85, face = "right" } = {}) {
        return actor.act("lie_down", start, start + duration, { face });
      },
      wake(start, { duration = 0.88 } = {}) { return actor.act("wake_up", start, start + duration); },
      pickUp(prop, t) {
        event(prop, { actor, time: t, kind: "pickup" });
        return actor.act("pick_up", t - 0.55, t + 0.4, { layer: "interaction" });
      },
      give(prop, other, t) {
        if (!tracks.has(other)) throw new Error("give expects a bitmap actor");
        tracks.get(other).interaction = true;
        event(prop, { actor, other, time: t, kind: "give" });
        return actor.act("give", t - 0.48, t + 0.4, { layer: "upper" });
      },
    });
    if (rig.baby) actor.playAt = (x, y, start, end, { style = "clap", to = [x, y], rate = 1.7 } = {}) => {
      interval(start, end);
      if (!["sit", "clap", "crawl"].includes(style)) throw new Error("playAt expects sit, clap or crawl");
      const entries = babyPlays.get(actor) ?? [];
      entries.push({ x, y, start, end, style, to, rate });
      entries.sort((a, b) => a.start - b.start);
      babyPlays.set(actor, entries);
      depthActors.add(actor);
      return actor;
    };
    track.looks = looks;
  }

  function itemData(prop) {
    if (!prop?.g) throw new Error("Expected a prop made by K.prop() or K.paddle()");
    if (!items.has(prop)) items.set(prop, { prop, events: [], placement: null });
    return items.get(prop);
  }
  function event(prop, event) {
    const data = itemData(prop);
    data.events.push(event);
    data.events.sort((a, b) => a.time - b.time);
  }
  function place(prop, { x, y, s = 1, layer = "mid", floating = false }) {
    itemData(prop).placement = { x, y, s, layer, floating };
    return prop;
  }

  function holdHands(a, b, start, end, options = {}) {
    interval(start, end);
    if (![a, b].every((actor) => tracks.has(actor))) throw new Error("holdHands expects bitmap actors");
    for (const actor of [a, b]) tracks.get(actor).interaction = true;
    contacts.push({ a, b, start, end, kind: options.walk ? "walk" : "hands" });
  }

  function talk(a, b, start, end) {
    interval(start, end);
    contacts.push({ a, b, start, end, kind: "talk" });
    a.lookAt(b, start, end);
    b.lookAt(a, start, end);
  }

  function formation(kids, shape, options = {}) {
    const { t0 = 0, t1 = t0 + 4, x = 0, y = ground(x), spacing = 170, radius = 185, depthRatio = 0.43,
      phase = 0, gait = "walk", dir = 1 } = options;
    const id = ++groupId;
    kids.forEach((kid, i) => {
      if (shape === "line") {
        const points = options.path ?? [[t0, x, y], [t1, x + 360 * dir, y]];
        kid.path(points.map(([t, px, py]) => [t, px - dir * i * spacing, py]), { gait, group: id });
      } else if (shape === "circle") {
        const points = Array.from({ length: 17 }, (_, j) => {
          const a = 2 * Math.PI * (phase + i / kids.length + dir * j / 16);
          return [mix(t0, t1, j / 16), x + radius * Math.cos(a), y + radius * depthRatio * Math.sin(a)];
        });
        kid.path(points, { gait, faceOnStop: options.faceOnStop ?? false });
        if (options.dance) kid.act(options.dance, t0, t1, { layer: "upper" });
      } else throw new Error("formation expects line or circle");
    });
    return kids;
  }

  function groupMembers(cast) {
    const members = [...cast];
    if (!members.length || new Set(members).size !== members.length || members.some((actor) => {
      const track = tracks.get(actor);
      return !track || track.rig.baby;
    })) throw new Error("A formation needs distinct standing bitmap actors");
    return members;
  }

  function row(cast, { x = W / 2, y = ground(x), spacing = 0, layout = "side_by_side", dir = 1,
    face = "front", start = 0 } = {}) {
    const members = groupMembers(cast);
    if (!["side_by_side", "line"].includes(layout)) throw new Error("row expects side_by_side or line");
    const widths = members.map((actor) => tracks.get(actor).rig.bodyWidth());
    const offsets = [0];
    for (let i = 1; i < members.length; i++) {
      offsets.push(offsets.at(-1) + Math.max(spacing, (widths[i - 1] + widths[i]) * .5 + 18));
    }
    const point = (i, cx = x, cy = y) => [cx + (offsets[i] - offsets.at(-1) / 2) * (layout === "line" ? -dir : 1), cy];
    members.forEach((actor, i) => {
      actor.turn(face, start);
      const [px, py] = point(i);
      tracks.get(actor).rowAnchor = { x: px, y: py, start };
      depthActors.add(actor);
    });
    const group = ++groupId;
    return { point, walkTo(cx, cy, t0, t1, options = {}) {
      members.forEach((actor, i) => actor.walkTo(...point(i, cx, cy), t0, t1,
        { gait: "walk", group, faceOnStop: face, stage: true, ...options }));
      x = cx;
      y = cy;
      return this;
    } };
  }

  function ring(cast, { cx = W / 2, cy = H * .73, r = 0, depthRatio = .56, phase = 0,
    holdHands: linked = false, start = 0 } = {}) {
    const members = groupMembers(cast), n = members.length;
    if (n < 3 || !(depthRatio > 0) || r < 0) throw new Error("ring needs three or more actors and a positive depth ratio");
    const widths = members.map((actor) => tracks.get(actor).rig.bodyWidth());
    const radius = Math.max(r, (Math.max(...widths) + 14) / (2 * Math.sin(Math.PI / n)));
    const dances = [];
    let stop = Infinity;
    const angleAt = (i, t) => {
      const rotation = dances.reduce((a, dance) => a + (dance.style === "circle_walk" ?
        dance.turns * smooth((t - dance.start) / (dance.end - dance.start)) : 0), 0);
      return 2 * Math.PI * (phase + i / n + rotation);
    };
    const point = (i, t = start) => {
      const theta = angleAt(i, t);
      return [cx + radius * Math.cos(theta), cy + radius * depthRatio * Math.sin(theta)];
    };
    // Y is a compressed projection of stage depth. Use the uncompressed radial
    // angle for facing, with diagonal members on three-quarter artwork.
    const face = (i, t = start) => travelAngle(-Math.cos(angleAt(i, t)), -Math.sin(angleAt(i, t)));
    for (const [i, actor] of members.entries()) {
      const track = tracks.get(actor);
      track.interaction = true;
      track.ringAnchors.push({ get stop() { return stop; }, point: (t) => point(i, t), face: (t) => face(i, t) });
      depthActors.add(actor);
    }
    rings.push({ members, point, face, dances, linked, cx, start, get stop() { return stop; } });
    return { point, face, radius,
      dance(t0, t1, { style = "circle_walk", turns = 1 / n, rate = 1.6 } = {}) {
        interval(t0, t1);
        if (!["circle_walk", "sway", "jump"].includes(style) || !(rate > 0) || !Number.isFinite(turns) ||
            t0 < start || t1 > stop || dances.some((clip) => t0 < clip.end && t1 > clip.start)) {
          throw new Error("Expected a non-overlapping circle_walk, sway or jump within the ring interval");
        }
        dances.push({ start: t0, end: t1, style, turns, rate });
        return this;
      },
      release(t) {
        if (!(t > start) || dances.some(({ end }) => end > t)) throw new Error("Release the ring after dancing");
        stop = t;
        return this;
      },
    };
  }

  function ringPose(state, ring, i, t) {
    const [x, floor] = ring.point(i, t), yaw = ring.face(i, t);
    const dance = ring.dances.find(({ start, end }) => t >= start && t < end);
    const pose = blend(neutral, sampleMotion("idle", t), .25);
    const elapsed = dance ? t - dance.start : 0;
    const amount = dance ? smooth(elapsed / .26) * smooth((dance.end - t) / .30) : 0;
    const phase = elapsed * (dance?.rate ?? 0);
    const beat = Math.sin(Math.PI * 2 * phase);
    pose.roll = (dance?.style === "sway" ? 9 : 4) * beat * amount;
    pose.tilt = -pose.roll * .55;
    pose.skirt = 5 * beat * amount;
    pose.pelvisY = dance?.style === "circle_walk" ? (2 + 1.5 * Math.sin(Math.PI * 4 * phase)) * amount : 0;
    const feet = {};
    if (dance?.style === "jump") {
      const u = unit((cycle(phase) - .18) / .57);
      pose.lift = 4 * 25 * u * (1 - u) * amount;
      pose.pelvisY = 7 * amount * (1 - Math.sin(Math.PI * u));
    }
    if (dance?.style === "circle_walk") {
      for (const [j, limb] of limbs.entries()) {
        const offset = j * .5, step = Math.floor(phase + offset) - offset, p = cycle(phase + offset);
        const swing = unit((p - .60) / .40);
        const point = (at) => ring.point(i, Math.max(dance.start, Math.min(dance.end, dance.start + at / dance.rate)));
        const [ax, ay] = point(step + .30), [bx, by] = point(step + 1.30);
        feet[limb] = { x: mix(x, mix(ax, bx, smooth(swing)), amount),
          floor: mix(floor, mix(ay, by, smooth(swing)), amount),
          lift: 10 * Math.sin(Math.PI * swing) * state.scale * amount, stance: p <= .60 && amount > .99, step };
      }
    }
    return { x, floor, hipFloor: floor, yaw, pose, feet, ring: true, groupPlacement: true,
      hands: [], gait: null, transition: false };
  }

  function ringHands(ring, states, t) {
    if (!ring.linked) return;
    const { members, start, stop } = ring;
    const weight = (start > 0 ? smooth((t - start) / .27) : 1) * smooth((stop - t) / .26);
    const sockets = members.map((actor, i) => {
      const state = states.get(actor);
      const before = states.get(members[(i + members.length - 1) % members.length]);
      const after = states.get(members[(i + 1) % members.length]);
      return tracks.get(actor).rig.handSockets(before.x <= after.x ? ["left", "right"] : ["right", "left"], state.yaw);
    });
    members.forEach((actor, i) => {
      const j = (i + 1) % members.length;
      const a = sockets[i][1], b = sockets[j][0];
      const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
      const fraction = a.reach / (a.reach + b.reach);
      const reach = Math.min(a.reach, b.reach) * .91;
      const dip = Math.min(67, Math.sqrt(Math.max(0, reach ** 2 - (distance * .5) ** 2)));
      const midpoint = [mix(a.x, b.x, fraction), mix(a.y, b.y, fraction)];
      const normal = distance > .01 ? [-dy / distance, dx / distance] : [0, 1];
      const outward = Math.abs(dy) > Math.abs(dx) ? (midpoint[0] - ring.cx) * normal[0] : normal[1];
      const side = outward < 0 ? -1 : 1;
      const x = midpoint[0] + normal[0] * dip * side, y = midpoint[1] + normal[1] * dip * side;
      const id = `${actor.name}/${members[j].name}`;
      for (const [member, shoulder] of [[actor, a], [members[j], b]]) {
        states.get(member).hands.push({ x, y, key: shoulder.key, weight, link: id });
      }
    });
  }

  const stateAt = (actor, t) => tracks.get(actor)?.sample(t) ?? null;
  function evaluate(t) {
    boats.forEach((boat) => boat.evaluate?.(t));
    const states = new Map([...tracks].filter(([, track]) => track.active).map(([a, track]) => [a, track.sample(t)]));
    const activeRings = rings.filter(({ start, stop }) => t >= start && t < stop);
    for (const group of activeRings) group.members.forEach((actor, i) => {
      const state = states.get(actor), form = ringPose(state, group, i, t);
      Object.assign(state, form, { y: form.floor - tracks.get(actor).rig.sole * state.scale });
    });
    for (const [actor, state] of states) {
      for (const { target, start, end } of tracks.get(actor).looks) {
        if (t < start || t > end) continue;
        const other = typeof target === "number" ? { x: target } : states.get(target) ?? stateAt(target, t);
        if (!other) continue;
        const dir = Math.sign(other.x - state.x);
        const weight = smooth((t - start) / 0.22) * smooth((end - t) / 0.22);
        const facing = state.gait ? state.yaw : state.yaw + angleDelta(state.yaw, dir * 67) * weight;
        state.pose.yaw += angleDelta(facing, dir * 83) * weight * 0.62;
        state.yaw = facing;
      }
    }
    for (const { a, b, start, end, kind } of contacts) {
      if (kind === "talk" || t < start || t > end) continue;
      const aState = states.get(a) ?? stateAt(a, t), bState = states.get(b) ?? stateAt(b, t);
      const weight = smooth((t - start) / 0.24) * smooth((end - t) / 0.24);
      const x = (aState.x + bState.x) / 2, y = (aState.y + bState.y) / 2 - 27 * (aState.scale + bState.scale) / 2;
      for (const [actor, state, other] of [[a, aState, bState], [b, bState, aState]]) {
        const direction = Math.sign(other.x - state.x);
        if (kind === "hands" && !state.gait) state.yaw += angleDelta(state.yaw, direction * 67) * weight;
        (state.hands ??= []).push({ x, y, weight, toward: direction });
        states.set(actor, state);
      }
    }
    for (const { placement, events } of items.values()) {
      const next = events.find((e) => Math.abs(t - e.time) <= 0.28);
      if (!next) continue;
      const a = states.get(next.actor) ?? stateAt(next.actor, t);
      if (next.kind === "pickup" && placement) {
        const weight = smooth(1 - Math.abs(t - next.time) / 0.28);
        const low = unit((placement.y - a.y) / (90 * a.scale));
        a.pose.pitch = mix(a.pose.pitch, 67, low * weight);
        a.pose.pelvisY = mix(a.pose.pelvisY, 82, low * weight);
        a.hands = [{ ...placement, toward: Math.sign(placement.x - a.x), weight }];
      } else if (next.other) {
        const b = states.get(next.other) ?? stateAt(next.other, t);
        const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2 - 48 * Math.min(a.scale, b.scale);
        const weight = smooth(1 - Math.abs(t - next.time) / 0.28);
        a.hands = [{ x, y, weight, toward: Math.sign(b.x - a.x) }];
        b.hands = [{ x, y, weight, toward: Math.sign(a.x - b.x) }];
        states.set(next.other, b);
      }
      states.set(next.actor, a);
    }
    for (const [actor, state] of states) tracks.get(actor).rig.apply(state);
    for (const group of activeRings) {
      ringHands(group, states, t);
      if (group.linked) for (const actor of group.members) tracks.get(actor).rig.apply(states.get(actor));
    }
    for (const [baby, entries] of babyPlays) {
      const play = lastBefore(entries, t) ?? entries[0];
      const u = smooth((t - play.start) / (play.end - play.start));
      const action = t < play.start || t >= play.end ? "sit" : play.style;
      tracks.get(baby).rig.playBaby(action, (t - play.start) * play.rate,
        mix(play.x, play.to[0], u), mix(play.y, play.to[1], u), play.to[0] < play.x);
    }

    for (const { prop, placement, events } of items.values()) {
      const last = events.findLast(({ time }) => time <= t);
      const owner = last?.other ?? last?.actor;
      if (owner) {
        const move = events.find((e) => e.kind === "give" && Math.abs(t - e.time) <= 0.28);
        const other = move && (move.actor === owner ? move.other : move.actor);
        const direction = other ? Math.sign(states.get(other).x - states.get(owner).x) : null;
        tracks.get(owner).rig.attachProp(prop.g, direction);
        prop.g.removeAttribute("transform");
      } else if (placement) {
        layers[placement.layer].appendChild(prop.g);
        prop.g.setAttribute("transform", `translate(${placement.x} ${placement.y}) scale(${placement.s})`);
      } else prop.g.remove();
    }
  }

  return { attach, evaluate,
    after(t) {
      boats.forEach((boat) => boat.after?.(t));
      for (const track of tracks.values()) if (track.active) track.rig.refresh();
      const ordered = [...depthActors].map((actor) => [actor.root, tracks.get(actor).rig.depth()]);
      for (const layer of Object.values(layers)) {
        const here = ordered.filter(([node]) => node.parentNode === layer).sort((a, b) => a[1] - b[1]);
        const slots = [...layer.children].filter((node) => here.some(([actor]) => actor === node));
        if (slots.every((node, i) => node === here[i][0])) continue;
        // Replace only managed actor slots, leaving scenery and props in place.
        const markers = slots.map((node) => {
          const marker = node.ownerDocument.createComment("depth");
          node.replaceWith(marker);
          return marker;
        });
        markers.forEach((marker, i) => marker.replaceWith(here[i][0]));
      }
    },
    seal() { tracks.forEach((track) => track.seal()); },
    boat(entry) { boats.push(entry); }, boats, tracks, items, contacts, groundAt: atGround,
    get hasGround() { return hasGround; },
    api: { motionNames: [...motionNames], setGround, groundAt: atGround, holdHands, talk, formation, ring, row, place,
      terrain(points, color = "#9cc78e", layer = "back") {
        if (points.length < 2 || points.some(([x, y], i) => !Number.isFinite(y) || !Number.isFinite(x) || (i && x < points[i - 1][0])))
          throw new Error("terrain expects at least two points sorted by x");
        setGround((x) => {
          const i = points.findIndex(([px]) => x < px);
          if (i === 0) return points[0][1];
          if (i < 0) return points.at(-1)[1];
          const [a, b] = [points[i - 1], points[i]];
          return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
        });
        return el("path", { d: `M${points.map((p) => p.join(" ")).join("L")} V${2 * H} H${points[0][0]}Z`, fill: color }, layers[layer]);
      },
    },
  };
}
