const rigDirectory = new URL("./rig/", import.meta.url);
const SIDES = ["L", "R"];
const MOUTHS = ["closed", "small", "open", "wide", "o"];
const turn = Math.PI / 180;
const cycle = (phase) => ((phase % 1) + 1) % 1;
const hash = (name) => Array.from(String(name)).reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
const genderOf = (gender) => ({ girl: "female", boy: "male", female: "female", male: "male" })[gender];
const move = (node, transform) => node.setAttribute("transform", transform);
const show = (node, visible) => node.setAttribute("visibility", visible ? "visible" : "hidden");
const rotate = ([x, y], angle) => {
  const c = Math.cos(angle * turn), s = Math.sin(angle * turn);
  return [x * c - y * s, x * s + y * c];
};

async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + " HTTP " + response.status);
  return response.json();
}

export async function loadRigs() {
  const { looks } = await read(new URL("index.json", rigDirectory));
  const rigs = await Promise.all(looks.map((look) => read(new URL(look.id + "/rig.json", rigDirectory))));
  return { looks, rigs };
}

// Project the target into the two-bone workspace. The bend sign selects
// the elbow branch; angles use SVG's clockwise rotation from straight down.
function solve(arm, x, y, bend) {
  const [sx, sy] = arm.pivot, dx = x - sx, dy = y - sy;
  const { upper, lower } = arm;
  const hypo = Math.hypot(dx, dy);
  const d = Math.max(Math.abs(upper - lower) + 0.02, Math.min(upper + lower - 0.02, hypo));
  const direction = hypo > 1e-5 ? Math.atan2(-dx, dy) : 0;
  const acos = (v) => Math.acos(Math.max(-1, Math.min(1, v)));
  const shoulder = direction - bend * acos((upper * upper + d * d - lower * lower) / (2 * upper * d));
  const elbow = bend * (Math.PI - acos((upper * upper + lower * lower - d * d) / (2 * upper * lower)));
  return { a: shoulder / turn, b: elbow / turn, point: [sx - d * Math.sin(direction), sy + d * Math.cos(direction)], miss: Math.abs(hypo - d) };
}

const rest = { armL: 12, armR: -12, legL: 0, legR: 0, head: 0, lean: 0, hop: 0, wristL: 0, wristR: 0, kneeL: 0, kneeR: 0 };

function walkPose(phase) {
  const stride = Math.cos(phase * Math.PI * 2);
  return {
    armL: 22 + 20 * stride, armR: -22 + 20 * stride,
    elbowL: 18 + 6 * stride, elbowR: 18 - 6 * stride,
    head: 1.5 * stride, lean: 1 + 1.5 * stride,
    hop: 4 * Math.sin(phase * Math.PI * 2) ** 2,
  };
}

function strokeMotion(p, clamp) {
  const ease = (a, b) => { const k = clamp((p - a) / (b - a)); return k * k * (3 - 2 * k); };
  const drive = ease(0.12, 0.48);
  return { ease, drive, travel: drive - ease(0.61, 1),
    lift: 0.68 * (1 - ease(0, 0.12)) + ease(0.48, 0.71) - 0.32 * ease(0.87, 1) };
}

export function install(kit, registry) {
  const { el, defs, layers, actors, kidPoses, envAt, wordAt, clamp, lerp, tf, paddleProp } = kit;
  const { looks, rigs } = kit.rigData;
  const byId = new Map(rigs.map((rig) => [rig.id, rig]));
  const kids = looks.filter((look) => (look.kind ?? "kid") === "kid");
  const people = looks.filter((look) => look.kind && look.kind !== "kid");
  const pending = new Map();
  let clipId = 0;

  // Reserve explicit looks first. Stable name ordering makes assignments
  // independent of the order in which a scene constructs its actors.
  const assigned = new Map();
  const reserved = new Set();
  const castKids = Object.entries(kit.cast).filter(([, c]) => c.type === "kid").sort(([a], [b]) => a.localeCompare(b, "en"));
  for (const [name, c] of castKids) {
    if (c.look) {
      if (!kids.some(({ id }) => id === c.look)) throw new Error("Unknown child look: " + c.look);
      assigned.set(name, c.look);
      reserved.add(c.look);
    }
  }
  for (const [name, c] of castKids) {
    if (assigned.has(name)) continue;
    const gender = genderOf(c.gender);
    const preferred = kids.filter((look) => look.gender === gender);
    const pool = preferred.filter((look) => !reserved.has(look.id));
    const available = kids.filter((look) => !reserved.has(look.id));
    const candidates = pool.length ? pool : available.length ? available : preferred.length ? preferred : kids;
    if (!candidates.length) throw new Error("No child looks registered");
    const id = candidates[hash(name) % candidates.length].id;
    assigned.set(name, id);
    reserved.add(id);
  }

  function image(sprite, rig, parent) {
    const href = new URL(rig.id + "/" + sprite.file, rigDirectory).href;
    if (!pending.has(href)) {
      const loader = new Image();
      loader.src = href;
      pending.set(href, loader.decode().catch((error) => { throw new Error("Cannot decode " + href, { cause: error }); }));
    }
    return el("image", { href, x: sprite.x, y: sprite.y, width: sprite.width, height: sprite.height }, parent);
  }

  registry.looks = () => looks.map((look) => ({ ...look }));
  registry.ready = () => Promise.all(pending.values());
  registry.roles = [...new Set(people.flatMap(({ id, role }) => [role, id]))];
  registry.person = (role, spec, layer) => {
    const candidates = people.filter((look) => look.role === role || look.id === role);
    if (!candidates.length) return undefined;
    const gender = genderOf(spec.gender);
    const look = spec.look
      ? candidates.find(({ id }) => id === spec.look)
      : candidates.find(({ gender: candidate }) => candidate === gender)
        ?? candidates.find(({ id }) => id === role) ?? candidates[0];
    if (!look) throw new Error("Unknown look " + spec.look + " for person role " + role);
    return registry.kid({ ...spec, look: look.id, name: spec.name ?? role }, layer);
  };
  registry.kid = (spec = {}, layer = "mid") => {
    if (spec.look && !byId.has(spec.look)) throw new Error("Unknown kid look: " + spec.look);
    const name = spec.name ?? "kid";
    const gender = genderOf(spec.gender);
    const preferred = kids.filter((look) => look.gender === gender);
    const candidates = preferred.length ? preferred : kids;
    const rig = byId.get(spec.look || assigned.get(name) || candidates[hash(name) % candidates.length]?.id);
    if (!rig) throw new Error("No child looks registered");
    const z = rig.height / (rig.assemblyHeight ?? 450);
    const root = el("g", { "data-look": rig.id, "data-kid": name }, layers[layer] || layers.mid);
    const st = { ...rest, x: 0, y: 0, s: 1, rot: 0, flip: false, sit: false,
      mouth: 0, blink: 0, opacity: 1, expr: spec.expr, elbowL: null, elbowR: null };

    function assemble(data, figure) {
      const sprite = (key, parent) => image(data.sprites[key], rig, parent);
      const back = data.sprites.back && el("g", {}, figure);
      if (back) sprite("back", back);
      const legs = el("g", {}, figure);
      if (data.sprites.pelvis) sprite("pelvis", legs);
      const torso = el("g", {}, figure);
      const backHair = data.sprites.backHair && el("g", {}, torso);
      if (backHair) sprite("backHair", backHair);
      const rearArms = (data.armLayers || data.farSide) && el("g", {}, torso);
      const bodyNode = el("g", {}, torso);
      sprite("torso", bodyNode);
      const nearLegs = data.farSide && el("g", {}, torso);
      const arms = {}, leg = {};
      for (const side of SIDES) {
        const a = data.arms[side];
        const split = data.armLayers === "shoulders_behind";
        const behind = split || data.armLayers === "behind" || side === data.farSide;
        const upper = el("g", {}, behind ? rearArms : torso);
        const fore = el("g", {}, split ? torso : upper);
        const wrist = el("g", {}, fore);
        const hand = sprite("hand" + side, wrist);
        const grip = sprite("grip" + side, wrist);
        const point = sprite("point" + side, wrist);
        const prop = el("g", { transform: "translate(0 4)" }, wrist);
        const foreArt = sprite("fore" + side, fore);
        const upperArt = sprite("upper" + side, upper);
        arms[side] = { ...a, upperNode: upper, fore, wrist, hand, grip, point, prop,
          split, foreArt, upperArt, bend: side === "L" ? -1 : 1 };
        const thigh = el("g", {}, nearLegs && side !== data.farSide ? nearLegs : legs);
        const shin = el("g", {}, thigh);
        const shinArt = sprite("shin" + side, shin);
        const thighArt = data.sprites["thigh" + side] && sprite("thigh" + side, thigh);
        const shoe = data.sprites["shin" + side];
        leg[side] = { ...data.legs[side], lower: Math.max(1, shoe.y + shoe.height - 19),
          thigh, shin, thighArt, shinArt };
      }
      const headNode = el("g", {}, torso);
      sprite("head", headNode);
      const lid = sprite("blink", headNode);
      const mouths = Object.fromEntries(MOUTHS.map((key) => [key, sprite(key, headNode)]));
      return { data, figure, back, backHair, legs, torso, bodyNode, arms, leg, headNode, lid, mouths };
    }

    const isBaby = rig.kind === "baby" && rig.crawl;
    const standing = assemble(rig, isBaby ? el("g", {}, root) : root);
    const crawling = isBaby && assemble(rig.crawl, el("g", {}, root));
    const held = {};
    let active = standing, arms = standing.arms;
    let posture = spec.posture === "crawl" ? "crawl" : "sit";
    let crawlPhase = 0, crawlAmount = 0, crawlMirror = false;
    if (crawling) {
      crawling.figure.setAttribute("display", "none");
      move(crawling.figure, "scale(" + (rig.crawl.scale ?? 1) + ")");
    }
    function activate(next) {
      if (next === active) return;
      active.figure.setAttribute("display", "none");
      next.figure.removeAttribute("display");
      active = next;
      arms = active.arms;
      for (const side of SIDES) {
        for (const handle of held[side] ?? []) arms[side].prop.appendChild(handle);
        arms[side].held = !!held[side]?.length;
      }
    }
    function crawlStride(side) {
      const sign = (side === "L") !== crawlMirror ? 1 : -1;
      return Math.sin(2 * Math.PI * crawlPhase) * sign * crawlAmount;
    }
    const mouthOffset = (hash(name) % 79) / 1000;
    const blinkOffset = (hash(name) % 3389) / 1000;
    let boat, paddle, rowing, walking, legacy, breath = 0, face, lip, pointing, aim = {}, poseBend = {};

    function pictureTransform() {
      return tf(st.x, st.y - st.hop * st.s, st.s * z, st.rot, st.flip);
    }

    function rowPart() {
      if (paddle) return paddle;
      const over = el("g", { "data-paddle": name }, boat?.rowing || root.parentNode);
      const animated = el("g", {}, over);
      const id = "kid-water-" + (++clipId);
      const clip = el("clipPath", { id, clipPathUnits: "userSpaceOnUse" }, defs);
      const limit = el("path", {}, clip);
      const clipped = el("g", { "clip-path": "url(#" + id + ")" }, animated);
      const oar = paddleProp(146, legacy?.item.color, true);
      clipped.appendChild(oar.g);
      const palms = Object.fromEntries(SIDES.map((side) => {
        const g = el("g", {}, animated);
        image(rig.sprites["grip" + side], rig, g);
        return [side, g];
      }));
      const splash = el("g", { fill: "none", stroke: "#f0ffff", "stroke-width": 2.8, "stroke-linecap": "round" }, animated);
      const wake = el("path", {}, splash);
      const drops = [2.5, 1.7, 1.9].map((r) => el("circle", { r, fill: "#e1fcff", stroke: "none" }, splash));
      paddle = { over, animated, limit, oar, palms, splash, wake, drops };
      return paddle;
    }

    function armAngles(side, target) {
      const a = arms[side];
      if (!target && active === crawling) {
        const [ex, ey] = rotate([0, a.upper], a.upperRest);
        const [wx, wy] = rotate([0, a.lower], a.upperRest + a.foreRest);
        const stride = crawlStride(side);
        return solve(a, a.pivot[0] + ex + wx + 14 * stride,
          a.pivot[1] + ey + wy - 9 * Math.max(0, stride), Math.sign(a.foreRest) || a.bend);
      }
      return target ? solve(target.pivot ? { ...a, pivot: target.pivot } : a, target.x, target.y, target.bend ?? a.bend)
        : { a: st["arm" + side], b: (st["elbow" + side] ?? poseBend[side] ?? 8) * a.bend };
    }

    function drawArm(side, target, row) {
      const a = arms[side];
      const angles = armAngles(side, target);
      if (!a.split) {
        if (row && a.upperNode.firstChild !== a.upperArt) a.upperNode.insertBefore(a.upperArt, a.fore);
        if (!row && a.upperNode.lastChild !== a.upperArt) a.upperNode.appendChild(a.upperArt);
      }
      if (row && a.fore.firstChild !== a.foreArt) a.fore.insertBefore(a.foreArt, a.wrist);
      if (!row && a.fore.lastChild !== a.foreArt) a.fore.appendChild(a.foreArt);
      const upper = "translate(" + (target?.pivot ?? a.pivot).join(" ") + ") rotate(" + angles.a + ")";
      move(a.upperNode, upper);
      move(a.fore, (a.split ? upper + " " : "") + "translate(0 " + a.upper + ") rotate(" + angles.b + ")");
      const wrist = row ? row.angle - angles.a - angles.b
        : target?.handAngle == null ? st["wrist" + side] : target.handAngle - angles.a - angles.b;
      const planted = active === crawling && !target ? a.upperRest + a.foreRest - angles.a - angles.b : 0;
      const wristArt = !row && !a.held && side !== pointing ? a.handRest ?? 0 : 0;
      move(a.wrist, "translate(0 " + a.lower + ") rotate(" + (wrist + planted + wristArt) + ")");
      show(a.hand, !a.held && !row && side !== pointing);
      show(a.point, !a.held && !row && side === pointing);
      show(a.grip, !!a.held && !row);
      show(a.prop, !row);
      return angles;
    }

    function drawLeg(side) {
      const l = active.leg[side], sign = side === "L" ? 1 : -1;
      const motion = active.data.legMotion ?? 1;
      const stride = active === crawling ? -crawlStride(side) : 0;
      let angle = l.upperRest + st["leg" + side] * motion + (st.sit ? sign * 24 : 0) + 15 * stride;
      let bend = l.foreRest + st["knee" + side] * motion - (st.sit ? sign * 26 : 0) - 16 * Math.max(0, stride);
      let thighScale = 1, shinScale = 1;
      if (st.sit && !boat && active !== crawling) {
        // 正面坐姿（坐在凳子、地上、船沿外）：大腿朝镜头伸出所以透视缩短，膝盖就在臀部下方，小腿自然垂下。
        angle = l.upperRest + sign * 6 + st["leg" + side] * motion;
        bend = l.foreRest - sign * 4 + st["knee" + side] * motion;
        thighScale = 0.34;
      }
      if (walking && !st.sit) {
        const direction = walking.mirror ? -1 : 1;
        const p = cycle(walking.phase + ((side === "R") !== walking.mirror ? 0.5 : 0));
        const swing = clamp((p - 0.54) / 0.46);
        const stance = clamp(p / 0.54);
        const step = 1 - 2 * stance + 2 * swing * swing * (3 - 2 * swing);
        const lift = Math.sin(Math.PI * swing) ** 2;
        const span = Math.min(19, l.upper * 0.34);
        const [x, y] = l.pivot;
        // In a frontal walk the raised leg shortens in projection. Keep
        // planted feet level without pushing the knees out to either side.
        thighScale -= 0.085 * lift * walking.amount;
        shinScale -= 0.24 * lift * walking.amount;
        const projected = { pivot: l.pivot, upper: l.upper * thighScale, lower: l.lower * shinScale };
        const target = solve(projected, x + (-sign * 8 + direction * span * step) * walking.amount,
          y + l.upper + l.lower - 5 + st.hop - 27 * lift * walking.amount, direction);
        angle = lerp(angle, target.a + st["leg" + side] * motion, walking.amount * motion);
        bend = lerp(bend, target.b + st["knee" + side] * motion, walking.amount * motion);
      }
      move(l.thigh, "translate(" + l.pivot.join(" ") + ") rotate(" + angle + ")");
      move(l.shin, "translate(0 " + l.upper * thighScale + ") rotate(" + bend + ")");
      if (l.thighArt) move(l.thighArt, "scale(1 " + thighScale + ")");
      move(l.shinArt, "scale(1 " + shinScale + ")");
    }

    function sideStroke({ sign, mirror, direction, travel, lift, amount, upperHand, lowerHand, shoulderY,
      worldPoint, surface, worldScale }) {
      // Project the far shoulder toward the collar as the torso turns. Keep
      // the high elbow below the hair and the low elbow clear of the shirt.
      const finish = (2 * travel - 1) * amount;
      const top = { x: sign * 71 + mirror * direction * 13 * finish,
        y: shoulderY - 9 - 9 * lift, pivot: [sign * 10, arms[upperHand].pivot[1] - 3], bend: -sign };
      const angle = sign * (21 - 5 * lift) - mirror * direction * 17 * finish;
      const ux = Math.sin(angle * turn), uy = Math.cos(angle * turn);
      const [sx, sy] = arms[lowerHand].pivot;
      const pivot = [sx * 0.78 + sign * 3, sy + 5];
      const dx = top.x - pivot[0], dy = top.y - pivot[1];
      const along = dx * ux + dy * uy;
      const reach = arms[lowerHand].upper + arms[lowerHand].lower - 4;
      const maxGap = -along + Math.sqrt(Math.max(0, reach ** 2 - (dx * uy - dy * ux) ** 2));
      const gap = Math.min(maxGap, lerp(72 - 7 * travel, 46, lift));
      const bottom = { x: top.x + ux * gap, y: top.y + uy * gap, pivot, bend: -sign };
      const [x, y] = worldPoint(top.x, top.y);
      const [xNext, yNext] = worldPoint(top.x + ux, top.y + uy);
      const depth = lerp(94, -120, lift) * worldScale;
      const guess = (surface(x) + depth - y) / (yNext - y);
      const length = (surface(x + guess * (xNext - x)) + depth - y) / (yNext - y);
      return { top, bottom, ux, uy, gap, tip: Math.max(gap + 48, length) };
    }

    function rowGeometry() {
      const { phase: p, side, options } = rowing;
      const r = rowPart(), direction = options.dir === -1 ? -1 : 1;
      const mirror = st.flip ? -1 : 1;
      const sign = (side === "L" ? -1 : 1) * mirror;
      const upperHand = sign > 0 ? "L" : "R", lowerHand = sign > 0 ? "R" : "L";
      const { ease, drive, travel, lift } = strokeMotion(p, clamp);
      const foreshorten = lift * clamp(1 - Math.abs(1 - 2 * travel) * 1.5);
      const amount = clamp(options.amt ?? 1);
      const boatRot = boat?.rotation() ?? 0;
      const scale = st.s * z;
      const worldScale = scale * (boat?.scale() ?? 1);
      const worldTurn = boatRot + st.rot + mirror * st.lean;
      const level = options.waterY ?? boat?.waterOffset ?? 65;
      const foreground = boat?.foreground;
      const worldPoint = (x, y) => {
        const [tx, ty] = rotate([x, y], st.lean);
        const [dx, dy] = rotate([tx * mirror * scale, (ty + breath) * scale], st.rot);
        const bx = st.x + dx, by = st.y - st.hop * st.s + dy;
        if (foreground) return boat.worldPoint(bx, by);
        return rotate([bx, by], boatRot);
      };
      const surface = foreground ? foreground.surface : () => level;
      const shoulderY = (arms.L.pivot[1] + arms.R.pivot[1]) / 2;
      const geometry = options.outboard
        ? sideStroke({ sign, mirror, direction, travel, lift, amount, upperHand, lowerHand, shoulderY,
          worldPoint, surface, worldScale })
        : centeredStroke();
      const { top, bottom, ux, uy, gap, tip } = geometry;
      const shaftAngle = Math.atan2(-ux, uy) / turn;

      function centeredStroke() {
        const top = {
          x: sign * 10 + mirror * direction * lerp(-12, 12, travel) * amount,
          y: shoulderY + 5 + 4 * lift - 16 * foreshorten,
        };
        const [worldX, worldY] = worldPoint(top.x, top.y);
        // The blade sweeps aft below the waterline, then feathers toward the
        // camera as it returns. The shortened projection keeps it above the rim.
        const dx = direction * lerp(195, -195, travel) * lerp(1, 0.61, lift) * worldScale * amount;
        const depth = lerp(99, -135, lift) * worldScale;
        const dy = Math.max(52 * worldScale, surface(worldX + dx) - worldY + depth);
        const [localX, localY] = rotate([dx, dy], -worldTurn);
        const length = Math.hypot(localX, localY);
        const ux = localX * mirror / length, uy = localY / length;
        const gap = lerp(68, 48, lift) - 7 * foreshorten;
        const bottom = { x: top.x + ux * gap, y: top.y + uy * gap };

        // Adjust the handle as a unit, so short arms still share one shaft axis.
        for (let i = 0; i < 8; i++) {
          for (const [key, point] of [[upperHand, top], [lowerHand, bottom]]) {
            const [sx, sy] = arms[key].pivot;
            const minY = sy + Math.sqrt(Math.max(0, 48 ** 2 - (point.x - sx) ** 2));
            if (point.y < minY && Math.hypot(point.x - sx, point.y - sy) < 48) {
              const shift = minY - point.y;
              top.y += shift;
              bottom.y += shift;
            }
            const reachable = solve(arms[key], point.x, point.y, arms[key].bend);
            const dx = reachable.point[0] - point.x, dy = reachable.point[1] - point.y;
            top.x += dx; top.y += dy;
            bottom.x += dx; bottom.y += dy;
          }
        }
        return { top, bottom, ux, uy, gap, tip: Math.max(gap + 31, length / worldScale) };
      }
      // Foreshortening must leave a section of shaft below the lower fist.
      const bladeScale = Math.min(lerp(0.86, 0.54, lift), (tip - gap - 12) / 115);
      move(r.over, pictureTransform());
      move(r.animated, "translate(0 " + breath + ") rotate(" + st.lean + ")");
      r.over.setAttribute("opacity", st.opacity);
      move(r.oar.g, "translate(" + top.x + " " + top.y + ") rotate(" + shaftAngle + ") scale(" +
        lerp(0.80, 0.46, lift) + " 1)");
      const bladeBase = tip - (r.oar.len + 85) * bladeScale;
      move(r.oar.blade, "translate(0 " + bladeBase + ") scale(1 " + bladeScale + ")");
      r.oar.shaft.setAttribute("height", bladeBase + (r.oar.len + 5) * bladeScale + 7);
      r.oar.g.setAttribute("data-tip", tip);

      // Find the shaft's actual crossing of the water curve. For mounted
      // foreground water the opaque sheet provides the final occlusion.
      const at = (d) => worldPoint(top.x + ux * d, top.y + uy * d);
      const distanceFromWater = ([x, y]) => y - surface(x);
      let lo = 0, hi = Math.max(tip, (level + 800) / Math.max(0.1, worldScale));
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        if (distanceFromWater(at(mid)) < 0) lo = mid;
        else hi = mid;
      }
      const intersection = (lo + hi) / 2;
      const [wx, wy] = at(intersection);
      const slope = Math.tan(worldTurn * turn);
      const cx = top.x + ux * intersection, cy = top.y + uy * intersection;
      const cut = (x) => cy - (x - cx) * mirror * slope;
      r.limit.setAttribute("d", foreground ? "M-800 -1000 H800 V1000 L-800 1000Z"
        : "M-800 -1000 H800 V" + cut(800) + " L-800 " + cut(-800) + "Z");

      const fx = foreground?.effects ?? r.animated;
      if (r.splash.parentNode !== fx) fx.appendChild(r.splash);
      move(r.splash, foreground ? "translate(" + wx + " " + wy + ") scale(" + worldScale + ")"
        : "translate(" + cx + " " + cy + ") rotate(" + (-mirror * worldTurn) + ")");
      const immersed = clamp((distanceFromWater(at(tip)) + 4) / 15);
      const wash = immersed * (0.38 + 0.62 * Math.sin(Math.PI * drive));
      const spray = ((ease(0.05, 0.13) - ease(0.15, 0.29)) +
        0.8 * (ease(0.48, 0.56) - ease(0.58, 0.73))) * (options.outboard ? immersed : 1);
      r.splash.setAttribute("opacity", st.opacity);
      r.wake.setAttribute("opacity", wash);
      r.wake.setAttribute("d", "M-33 4 Q-3 -7 28 3 M-24 12 Q-2 6 17 10");
      r.drops.forEach((drop, i) => {
        move(drop, "translate(" + (direction * (9 - i * 11 - 15 * drive)) + " " +
          (-5 - (8 + i * 3) * spray) + ")");
        drop.setAttribute("opacity", spray);
      });
      const targets = { [upperHand]: top, [lowerHand]: bottom };
      return { r, angle: shaftAngle, targets };
    }

    function draw() {
      const { data, back, backHair, legs, torso, bodyNode, headNode, lid, mouths } = active;
      move(root, pictureTransform());
      root.setAttribute("opacity", st.opacity);
      const body = "translate(0 " + breath + ") rotate(" + st.lean + ")";
      move(torso, body);
      if (back) move(back, body);
      if (active === crawling) move(legs, body);
      const outboard = rowing?.options.outboard;
      const sideSign = (rowing?.side === "L" ? -1 : 1) * (st.flip ? -1 : 1);
      const [hx, hy] = data.headPivot;
      move(bodyNode, outboard ? `translate(${-sideSign * 2} 0) scale(0.73 1)` : "");
      const headScale = data.headScale ? " scale(" + data.headScale + ")" : "";
      const head = `translate(${hx - (outboard ? sideSign * 5 : 0)} ${hy}) rotate(${st.head - st.lean * 0.31})` + headScale;
      move(headNode, head);
      if (backHair) move(backHair, head);
      show(legs, !(boat && st.sit));
      const row = rowing ? rowGeometry() : null;
      const arm = arms[outboard && sideSign > 0 ? "L" : "R"];
      const topArm = arm.split ? arm.fore : arm.upperNode;
      if (topArm.parentNode === torso && headNode.previousSibling !== topArm) torso.insertBefore(topArm, headNode);
      if (paddle) {
        show(paddle.over, !!row);
        show(paddle.splash, !!row);
      }
      for (const side of SIDES) {
        const angles = drawArm(side, row?.targets[side] ?? aim[side], row);
        if (row) {
          // The overlaid gripping hand shares the exact IK wrist location,
          // placing the paddle between the original arm and the knuckles.
          move(row.r.palms[side], "translate(" + angles.point.join(" ") + ") rotate(" + row.angle + ") translate(0 -4)");
          row.r.palms[side].setAttribute("data-miss", angles.miss.toFixed(3));
        }
        drawLeg(side);
      }
      const mood = st.expr ?? face;
      const shape = lip ?? (st.mouth > 0.82 ? "wide" : st.mouth > 0.45 ? "open" : st.mouth > 0.065 ? "small"
        : mood === "surprised" ? "o" : mood === "excited" || mood === "happy" ? "small" : "closed");
      for (const key of MOUTHS) show(mouths[key], key === shape);
      const blink = mood === "sleepy" || st.blink > 0.52 ? 1 : 0;
      lid.setAttribute("opacity", blink);
      return actor;
    }

    const actor = {
      kind: isBaby || rig.kind === "adult" || rig.kind === "elder" ? "person" : "kid",
      name, look: rig.id, spec, root,
      get headNode() { return active.headNode; },
      get bodyNode() { return active.bodyNode; },
      g: root,
      set(values = {}) {
        if (isBaby && (values.posture === "sit" || values.posture === "crawl")) {
          posture = values.posture;
          actor.pose(posture, crawlPhase, crawlAmount, crawlMirror);
        }
        for (const [key, value] of Object.entries(values)) {
          if (!Object.hasOwn(st, key)) continue;
          if (key === "expr" || key === "flip" || key === "sit" || (value === null && key.startsWith("elbow"))) st[key] = value;
          else if (Number.isFinite(value)) st[key] = value;
        }
        if (Object.hasOwn(values, "mouth")) lip = null;
        return draw();
      },
      pose(action, phase = 0, amount = 1, mirror = false) {
        if (isBaby) {
          const useCrawl = action === "walk" || action === "crawl"
            || (posture === "crawl" && (action === "idle" || action === "sway"));
          activate(useCrawl ? crawling : standing);
          st.sit = false;  // Both baby plates already depict their resting posture.
          if (useCrawl) {
            crawlPhase = cycle(phase);
            crawlAmount = amount;
            crawlMirror = mirror;
            Object.assign(st, rest, { head: 2 * crawlStride("L"), lean: 1.4 * crawlStride("R") });
            breath = -1.3 * Math.abs(crawlStride("L"));
            face = pointing = rowing = walking = undefined;
            aim = {};
            return draw();
          }
          if (action === "sit") action = "idle";
        }
        if (!Object.hasOwn(kidPoses, action)) throw new Error("Unknown kid pose: " + action);
        rowing = null;
        aim = {};
        face = action === "sleep" ? "sleepy" : undefined;
        pointing = action === "point" && amount > 0.35 ? (mirror ? "L" : "R") : undefined;
        const p = cycle(phase), t = p * Math.PI * 2;
        walking = action === "walk" ? { phase: p, amount, mirror } : null;
        const w = Math.sin(t), c = Math.cos(t), follow = Math.sin(t - 0.44);
        const values = { ...rest, ...(action === "walk" ? walkPose(p) : kidPoses[action](w, c, p)) };
        for (const side of SIDES) {
          const sign = side === "L" ? 1 : -1;
          if (action !== "walk") values["elbow" + side] = (values["elbow" + side] ?? 9) + sign * 4.5 * follow;
          if (action === "wave" || action === "wave2") {
            if (action === "wave2" || sign < 0) {
              values["arm" + side] = sign * (75 + 5 * w);
              values["elbow" + side] = -(78 + sign * 22 * follow);
              values["wrist" + side] = sign * 9 * Math.sin(t - 0.7);
            }
          }
        }
        values.head += -1.8 * follow;
        if (action === "jump" || action === "cheer") values.hop *= Math.abs(Math.sin(Math.PI * p));
        if (mirror) {
          for (const key of ["arm", "leg", "knee", "wrist", "elbow"]) {
            const sign = key === "elbow" ? 1 : -1;
            [values[key + "L"], values[key + "R"]] = [sign * values[key + "R"], sign * values[key + "L"]];
          }
          values.head *= -1;
          values.lean *= -1;
        }
        breath = (action === "sleep" ? 3.2 : 1.9) * c * amount;
        for (const key of Object.keys(rest)) st[key] = lerp(rest[key], values[key], amount);
        for (const side of SIDES) poseBend[side] = lerp(8, values["elbow" + side], amount);
        if (active.data.sourceRest && action === "idle") {
          for (const side of SIDES) {
            st["arm" + side] = arms[side].upperRest + (st["arm" + side] - rest["arm" + side]) * 0.35;
            poseBend[side] = arms[side].foreRest / arms[side].bend;
          }
        }
        if (action === "clap" && amount > 0) {
          const gap = 17 + 38 * ((1 - c) / 2) ** 1.5;
          for (const side of SIDES) {
            const sign = side === "L" ? -1 : 1;
            aim[side] = { x: sign * gap, y: arms[side].pivot[1] + 34 + 5 * follow,
              bend: arms[side].bend, handAngle: sign * (121 - 21 * c) };
          }
        }
        if (action === "think" && amount > 0) {
          const side = mirror ? "L" : "R";
          aim[side] = { x: mirror ? -20 : 20, y: rig.headPivot[1] + 5 + 3 * follow, bend: arms[side].bend };
        }
        if (action === "row" && boat) return actor.paddle(p, legacy?.side ?? (mirror ? "L" : "R"), { amt: amount });
        return draw();
      },
      reach(side, x, y) {
        if (!SIDES.includes(side)) throw new Error("reach expects L or R");
        if (x == null || y == null) delete aim[side];
        else aim[side] = { x, y };
        return draw();
      },
      sing(t, gain = 1) {
        // Time-only trailing window carries a short sound over the next frame
        // and makes random-order seeks identical to sequential rendering.
        const q = Math.floor((t + mouthOffset) * 25) / 25 - mouthOffset;
        const energy = Math.max(envAt(q) * 0.96, envAt(q - 0.027) * 0.89, envAt(q - 0.055) * 0.65) * gain;
        const word = wordAt(q);
        const rounded = /^(row|boat|go|oh|you|oo|through)/i.test(word?.text ?? "");
        lip = energy < 0.09 ? "closed" : energy < 0.26 ? "small" : rounded ? "o" : energy > 0.65 ? "wide" : "open";
        return draw();
      },
      autoBlink(t) {
        const p = ((t + blinkOffset) % 3.4 + 3.4) % 3.4;
        st.blink = p < 0.12 ? Math.sin(Math.PI * p / 0.12) : 0;
        return draw();
      },
      hold(item, side = "R", p = {}) {
        side = SIDES.includes(side) ? side : "R";
        const a = arms[side];
        const handle = el("g", { transform: tf(p.x ?? 0, p.y ?? 0, p.s ?? 1, p.rot ?? 0) }, a.prop);
        handle.appendChild(item.g || item.root || item);
        if (isBaby) (held[side] ??= []).push(handle);
        a.held = true;
        if (item.kind === "paddle") legacy = { side, item };
        return draw();
      },
      paddle(phase = 0, side = "R", options = {}) {
        const p = cycle(phase);
        if (active === crawling) activate(standing);
        walking = null;
        const sign = (options.dir === -1 ? -1 : 1) * (st.flip ? -1 : 1);
        const rock = Math.cos((p - 0.07) * Math.PI * 2);
        const amount = clamp(options.amt ?? 1);
        st.lean = sign * (2 + 14 * rock) * amount;
        st.head = sign * (6 * Math.cos((p - 0.14) * Math.PI * 2) - 1) * amount;
        if (options.outboard) {
          const { travel, lift } = strokeMotion(p, clamp);
          const turnToSide = (side === "L" ? -1 : 1) * (st.flip ? -1 : 1);
          st.lean = (sign * lerp(7, -4, travel) + turnToSide * (3 + travel)) * amount;
          st.head = (-turnToSide * (3 + 6 * travel) + sign * (4 - 5 * lift)) * amount;
        }
        st.hop = 0;
        breath = Math.sin(p * Math.PI * 2) * 1.2 * amount;
        rowing = { phase: p, side, options };
        return draw();
      },
      mountBoat(value) {
        boat = value;
        if (paddle) boat.rowing.appendChild(paddle.over);
      },
      box() { return root.getBBox(); },
    };
    actors.push(actor);
    if (isBaby || rig.sourceRest) return actor.pose(isBaby ? posture : "idle", 0, 0);
    return draw();
  };
}
