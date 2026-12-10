import { gaitSizing, gaitFoot, waveGesture } from "./motion.js";
import { drawLegSkin, drawLimbSkin, legTexture, limbTexture, makeLegSkin } from "./leg_skin.js";
import { paintSurface } from "./paint_mesh.js";
import { drawShoulders, makeShoulders } from "./shoulder.js";
import { drawKnee, makeKnee, readKneeStrip } from "./knee.js";
import { createRestBlend } from "./rest_blend.js";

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

function viewData(view) {
  if (!view.arms.near) return view;
  const pairs = [["L", "near", "Near"], ["R", "far", "Far"]];
  const limbs = (kind) => Object.fromEntries(pairs.map(([side, key]) => [side, view[kind][key]]));
  const sprites = { ...view.sprites };
  const motionPaint = { ...view.motionPaint };
  for (const [side, , suffix] of pairs) {
    for (const key of ["upper", "fore", "hand", "grip", "point", "thigh", "shin", "pigtail", "foot", "shinOnly", "thighFlex"]) {
      sprites[key + side] = sprites[key + suffix];
      if (motionPaint[key + suffix]) motionPaint[key + side] = motionPaint[key + suffix];
    }
  }
  return { ...view, arms: limbs("arms"), legs: limbs("legs"), sprites, motionPaint, farSide: "R" };
}

function angleViews(yaw) {
  const a = ((yaw + 180) % 360 + 360) % 360 - 180;
  const abs = Math.abs(a), direction = a < 0 ? -1 : 1;
  const stops = [[0, "front"], [45, "three_quarter"], [90, "side"], [180, "back"]];
  const i = Math.max(1, stops.findIndex(([at]) => at >= abs));
  const [[lo, start], [hi, end]] = [stops[i - 1], stops[i]];
  const p = (abs - lo) / (hi - lo);
  return [[start, direction, 1 - p], [end, direction, p]].filter((part) => part[2] > 0.0001);
}

const anglesByView = { front: 0, three_quarter: 0.69, side: 1, back: 0 };
const anatomicalKey = (view, side) => (view === "front" ? side === "right" : side === "left") ? "L" : "R";
const fade = (p) => {
  const u = Math.min(1, Math.max(0, p));
  return u * u * (3 - 2 * u);
};

function boneSole(sprites, side) {
  const shoe = sprites["shin" + side];
  return [shoe.x + shoe.width * 0.51, shoe.y + shoe.height - 1];
}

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
function solve(arm, x, y, bend, maxBend = 179.9) {
  const [sx, sy] = arm.pivot, dx = x - sx, dy = y - sy;
  const { upper, lower } = arm;
  const hypo = Math.hypot(dx, dy);
  const min = Math.sqrt(upper ** 2 + lower ** 2 + 2 * upper * lower * Math.cos(maxBend * turn));
  const d = Math.max(min, Math.abs(upper - lower) + 0.02, Math.min(upper + lower - 0.02, hypo));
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
  const { el, defs, layers, actors, kidPoses, envAt, wordAt, clamp, lerp, tf, paddleProp, director } = kit;
  const { looks, rigs } = kit.rigData;
  const byId = new Map(rigs.map((rig) => [rig.id, rig]));
  const kids = looks.filter((look) => (look.kind ?? "kid") === "kid");
  const people = looks.filter((look) => look.kind && look.kind !== "kid");
  const pending = new Map();
  const loaders = new Map(), kneeStrips = new Map(), legTextures = new Map(), armTextures = new Map();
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
      loaders.set(href, loader);
      pending.set(href, loader.decode().catch((error) => { throw new Error("Cannot decode " + href, { cause: error }); }));
    }
    return el("image", { href, x: sprite.x, y: sprite.y, width: sprite.width, height: sprite.height }, parent);
  }

  function kneeStrip(art, sprite) {
    if (!art) return;
    const href = art.getAttribute("href");
    if (!kneeStrips.has(href)) {
      const loader = loaders.get(href);
      if (!loader.naturalWidth) return;
      kneeStrips.set(href, readKneeStrip(loader, sprite));
    }
    return kneeStrips.get(href);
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
    root.style.isolation = "isolate";
    const st = { ...rest, x: 0, y: 0, s: 1, rot: 0, flip: false, sit: false,
      mouth: 0, blink: 0, opacity: 1, expr: spec.expr, elbowL: null, elbowR: null };

    function assemble(data, figure, view = "front", direction = 1) {
      const sprite = (key, parent, part = key) => {
        if (!data.sprites[key]) return null;
        const base = data.sprites[key];
        const file = data.motionPaint?.[key];
        const node = image(file ? { ...base, file } : base, rig, parent);
        node.dataset.rigPart = part;
        return node;
      };
      const back = data.sprites.back && el("g", {}, figure);
      if (back) sprite("back", back);
      const legs = el("g", {}, figure);
      const pelvis = sprite("pelvis", legs);
      const torso = el("g", {}, figure);
      const backHair = data.sprites.backHair && el("g", {}, torso);
      if (backHair) sprite("backHair", backHair);
      const rearArms = (data.armLayers || data.farSide) && el("g", {}, torso);
      const bodyNode = el("g", {}, torso);
      const bodyArt = sprite("torso", bodyNode);
      const shoulders = !isBaby && bodyArt && makeShoulders(bodyNode);
      const order = data.layerOrder ?? [];
      const nearOnTop = view !== "front" && order.indexOf("shinNear") > order.indexOf("torso");
      const nearLegs = view !== "front" && el("g", {}, nearOnTop ? torso : legs);
      const farLegs = nearLegs && el("g", {}, legs);
      if (farLegs && !nearOnTop) legs.insertBefore(farLegs, nearLegs);
      const arms = {}, leg = {};
      for (const side of SIDES) {
        const a = data.arms[side];
        const split = data.armLayers === "shoulders_behind";
        const behind = split || data.armLayers === "behind" || side === data.farSide;
        const upper = el("g", {}, behind ? rearArms : torso);
        const fore = el("g", {}, split ? torso : upper);
        const wrist = el("g", {}, fore);
        const hand = sprite("hand" + side, wrist);
        const flatHand = sprite("hand" + side + "_flat", wrist, "hand" + side);
        const grip = sprite("grip" + side, wrist);
        const point = sprite("point" + side, wrist);
        const prop = el("g", { transform: "translate(0 4)" }, wrist);
        const foreArt = sprite("fore" + side, fore);
        const upperArt = sprite("upper" + side, upper);
        const raisedUpper = sprite("upper" + side + "_raised", upper, "upper" + side);
        const raisedFore = rig.motion?.raisedFore ? sprite("fore" + side + "_raised", fore, "fore" + side) : null;
        if (raisedFore) show(raisedFore, false);
        arms[side] = { ...a, upperNode: upper, fore, wrist, hand, flatHand, grip, point, prop,
          split, foreArt, upperArt, raisedUpper, raisedFore,
          skin: !isBaby && upperArt && foreArt ? paintSurface(upper, "arm") : null,
          bend: side === "L" ? -1 : 1 };
        const thigh = el("g", {}, nearLegs ? (side === "R" ? farLegs : nearLegs) : legs);
        const shin = el("g", {}, thigh);
        const shinArt = sprite("shin" + side, shin);
        const thighPaint = el("g", {}, thigh);
        const thighArt = sprite("thigh" + side, thighPaint);
        const shinOnly = sprite("shinOnly" + side, shin, "shin" + side);
        const thighFlex = sprite("thighFlex" + side, thighPaint, "thigh" + side);
        const shoe = data.sprites["shin" + side];
        const skin = thighArt && data.legMotion !== 0 ? makeLegSkin(thigh) : null;
        const clipIdForKnee = "kid-knee-" + ++clipId;
        const kneeClip = el("clipPath", { id: clipIdForKnee }, defs);
        el("rect", { x: -130, y: -140, width: 260, height: 140 + data.legs[side].upper + 7 }, kneeClip);
        const kneeBridge = shinOnly && thighArt && data.legMotion !== 0
          ? makeKnee(el, defs, "kid-bridge-" + clipIdForKnee, thigh) : null;
        const hipCut = kneeBridge && el("path", {}, el("clipPath", { id: clipIdForKnee + "-hip" }, defs));
        leg[side] = { ...data.legs[side], lower: Math.max(1, shoe.y + shoe.height - 19), sole: boneSole(data.sprites, side),
          thigh, shin, thighArt, shinArt, shinOnly, thighFlex, kneeClip: "url(#" + clipIdForKnee + ")",
          kneeBridge, thighPaint, hipCut, skin, hipClip: `url(#${clipIdForKnee}-hip)`,
          shoe: ["side", "three_quarter"].includes(view) ? footArt(shoe, side, shin) : null };
      }
      const skirt = movable("skirt", torso);
      const sittingSkirt = movable("skirtSit", torso, "skirt");
      const capeBehind = order.indexOf("cape") < order.findIndex((key) => /^(shin|thigh)/.test(key));
      const cape = movable("cape", capeBehind ? figure : torso);
      if (cape && capeBehind) figure.insertBefore(cape.node, legs);
      const headNode = el("g", {}, torso);
      const tails = SIDES.map((side) => movable("pigtail" + side, headNode));
      const headKey = direction < 0 ? "leftHead" : "rightHead";
      const headArt = sprite(data.sprites[headKey] ? headKey : "head", headNode, "head");
      const lid = sprite("blink", headNode);
      const mouths = Object.fromEntries(MOUTHS.map((key) => [key, sprite(key, headNode)]));
      if (view !== "front") {
        const suffix = (side) => view === "back" ? side : side === "L" ? "Near" : "Far";
        const nodes = [[bodyNode, "torso"], [skirt?.node, "skirt"], [sittingSkirt?.node, "skirt"], [capeBehind ? null : cape?.node, "cape"], [headNode, "head"]];
        if (nearOnTop) nodes.push([nearLegs, "shinNear"]);
        for (const side of SIDES) {
          const item = arms[side].upperNode;
          if (item.parentNode === torso) nodes.push([item, "hand" + suffix(side)]);
        }
        nodes.filter(([node]) => node).sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1]))
          .forEach(([node]) => torso.appendChild(node));
        tails.map((tail, i) => [tail, "pigtail" + suffix(SIDES[i])]).filter(([tail]) => tail)
          .sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1]))
          .forEach(([tail]) => headNode.insertBefore(tail.node, headArt));
      }
      for (const arm of Object.values(arms)) {
        const upper = arm.split ? arm.fore : arm.upperNode;
        arm.layerSlot = document.createComment("arm");
        upper.parentNode.insertBefore(arm.layerSlot, upper);
      }
      return { data, figure, back, backHair, legs, pelvis, torso, bodyNode, bodyArt, shoulders, arms, leg, headNode, lid, mouths,
        skirt, sittingSkirt, cape, capeBehind, tails, view, nearOnTop: nearOnTop ? nearLegs : null };

      function movable(key, parent, part = key) {
        if (!data.sprites[key]) return null;
        const node = el("g", {}, parent);
        sprite(key, node, part);
        return { node, pivot: data.sprites[key].pivot ?? [0, 0] };
      }

      function footArt(art, side, shin) {
        const foot = data.sprites["foot" + side];
        if (foot) {
          const [heel, toe] = foot.soleAxis;
          const node = el("g", { display: "none" }, shin);
          sprite("foot" + side, node);
          return { node, ankle: foot.pivot, independent: true, heel, toe,
            outsole: [lerp(heel[0], toe[0], 0.43), lerp(heel[1], toe[1], 0.43)],
            baked: Math.atan2(toe[1] - heel[1], toe[0] - heel[0]) / turn };
        }
        const ankle = [art.x + art.width * 0.25, art.y + art.height * 0.62];
        const outsole = [art.x + art.width * 0.51, art.y + art.height - (side === "L" ? 3.5 : 7.5)];
        const baked = side === "L" ? 5 : view === "side" ? -20 : -15;
        const clip = (y, h) => {
          const id = "kid-ankle-" + ++clipId;
          const path = el("clipPath", { id }, defs);
          el("rect", { x: art.x - 2, y, width: art.width + 4, height: h }, path);
          return "url(#" + id + ")";
        };
        const top = clip(art.y - 2, ankle[1] - art.y + 5);
        const node = el("g", { display: "none" }, shin);
        const shoe = image(art, rig, node);
        shoe.setAttribute("clip-path", clip(ankle[1] - 7, art.y + art.height - ankle[1] + 9));
        return { node, top, ankle, outsole, baked };
      }
    }

    const isBaby = rig.kind === "baby" && rig.crawl;
    const standing = assemble(rig, el("g", { "data-view": "front" }, root));
    const crawling = isBaby && assemble(rig.crawl, el("g", {}, root));
    const profiles = new Map([["front:1", standing]]);
    const posed = new Map();
    for (const [name, view] of Object.entries(rig.views ?? {})) {
      if (view.poseOnly) {
        const figure = el("g", { display: "none", "data-pose-view": name }, root);
        const parts = Object.fromEntries(view.layerOrder.map((key) => {
          const node = el("g", {}, figure);
          const art = image(view.sprites[key], rig, node);
          art.dataset.rigPart = key;
          return [key, node];
        }));
        const full = name === "sit_up" && view.sprites.full ? image(view.sprites.full, rig, figure) : null;
        if (full) show(full, false);
        posed.set(name, { figure, parts, view, full });
        continue;
      }
      for (const dir of name === "back" ? [1] : [1, -1]) {
        const figure = el("g", { display: "none", "data-view": name }, root);
        profiles.set(name + ":" + dir, assemble(viewData(view), figure, name, dir));
      }
    }
    const floorArt = posed.get("sit_up");
    let restBlend;
    if (floorArt?.full && profiles.has("three_quarter:1")) {
      floorArt.quarterHeads = new Map([1, -1].map((dir) => {
        const source = profiles.get("three_quarter:" + dir).headNode;
        const node = source.cloneNode(true);
        show(node, false);
        floorArt.figure.appendChild(node);
        const clonedParts = node.querySelectorAll("*");
        const pairedParts = Array.from(source.querySelectorAll("*"), (part, i) => [part, clonedParts[i]]);
        return [dir, { node, pairedParts }];
      }));
    }
    const home = root.parentNode;
    const homeSlot = el("g", { "data-actor-anchor": name });
    home.insertBefore(homeSlot, root);
    const held = {};
    let active = standing, arms = standing.arms;
    let posture = spec.posture === "crawl" ? "crawl" : "sit";
    let crawlPhase = 0, crawlAmount = 0, crawlMirror = false;
    if (crawling) {
      crawling.figure.setAttribute("display", "none");
      move(crawling.figure, "scale(" + (rig.crawl.scale ?? 1) + ")");
    }
    function activate(next, hidePrevious = true) {
      if (next === active) return;
      if (hidePrevious) active.figure.setAttribute("display", "none");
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
    let directed, projected, rowState, soles = {}, propSide = null;
    let postureArt = null;

    function pictureTransform() {
      return tf(st.x, st.y - st.hop * st.s, st.s * z, st.rot, st.flip);
    }

    function rowPart() {
      if (paddle) return paddle;
      const over = el("g", { "data-paddle": name }, boat?.paddleLayer?.(actor) ?? boat?.rowing ?? root.parentNode);
      const animated = el("g", {}, over);
      const id = "kid-water-" + (++clipId);
      const clip = el("clipPath", { id, clipPathUnits: "userSpaceOnUse" }, defs);
      const limit = el("path", {}, clip);
      const clipped = el("g", { "clip-path": "url(#" + id + ")" }, animated);
      const oar = paddleProp(146, legacy?.item.color, true);
      clipped.appendChild(oar.g);
      const palms = Object.fromEntries(SIDES.map((side) => {
        const g = el("g", {}, animated);
        return [side, g];
      }));
      const splash = el("g", { fill: "none", stroke: "#f0ffff", "stroke-width": 2.8, "stroke-linecap": "round" }, animated);
      const wake = el("path", {}, splash);
      const drops = [2.5, 1.7, 1.9].map((r) => el("circle", { r, fill: "#e1fcff", stroke: "none" }, splash));
      paddle = { over, animated, limit, oar, palms, splash, wake, drops, profile: null };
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
      if (projected && !target) return projected.arms[side];
      if (projected && target?.weight != null) {
        const angles = projected.arms[side];
        const [ex, ey] = rotate([0, a.upper], angles.a);
        const [wx, wy] = rotate([0, a.lower], angles.a + angles.b);
        target = { ...target, x: lerp(a.pivot[0] + ex + wx, target.x, target.weight),
          y: lerp(a.pivot[1] + ey + wy, target.y, target.weight) };
      }
      const extension = target?.extension ?? 1;
      return target ? solve({ ...a, pivot: target.pivot ?? a.pivot, upper: a.upper * extension, lower: a.lower * extension },
        target.x, target.y, target.bend ?? a.bend)
        : { a: st["arm" + side], b: (st["elbow" + side] ?? poseBend[side] ?? 8) * a.bend };
    }

    function drawArm(side, target, row) {
      const a = arms[side];
      const angles = armAngles(side, target);
      const presentHand = row || (projected && target && target.weight > 0.45);
      const raised = !!(!a.skin && projected && a.raisedUpper && Math.abs(angles.a) > (rig.motion?.raisedFrom ?? 111));
      const upperArt = raised ? a.raisedUpper : a.upperArt;
      const foreArt = raised && a.raisedFore ? a.raisedFore : a.foreArt;
      if (a.raisedFore) {
        show(a.foreArt, foreArt === a.foreArt);
        show(a.raisedFore, foreArt === a.raisedFore);
      }
      if (a.raisedUpper) {
        show(a.upperArt, !raised);
        show(a.raisedUpper, raised);
      }
      if (!a.split) {
        if (presentHand && a.upperNode.firstChild !== upperArt) a.upperNode.insertBefore(upperArt, a.fore);
        if (!presentHand && a.upperNode.lastChild !== upperArt) a.upperNode.appendChild(upperArt);
      }
      if (presentHand && a.fore.firstChild !== foreArt) a.fore.insertBefore(foreArt, a.wrist);
      if (!presentHand && a.fore.lastChild !== foreArt) a.fore.appendChild(foreArt);
      const render = !target && projected?.arms[side];
      const upperScale = render?.upperScale ?? target?.extension ?? 1;
      const foreScale = render?.foreScale ?? target?.extension ?? 1;
      const humerus = a.upper * upperScale, forearm = a.lower * foreScale;
      const upper = "translate(" + (target?.pivot ?? a.pivot).join(" ") + ") rotate(" + angles.a + ")";
      move(a.upperNode, upper);
      move(a.fore, (a.split ? upper + " " : "") + "translate(0 " + humerus + ") rotate(" + angles.b + ")");
      move(upperArt, `scale(1 ${upperScale})`);
      move(foreArt, `scale(1 ${foreScale})`);
      const twist = render?.twist ?? (target ? 0 : projected?.arms[side].twist ?? 0);
      if (a.skin && st.opacity > 0) {
        const u = loaders.get(upperArt.getAttribute("href")), v = loaders.get(foreArt.getAttribute("href"));
        if (u?.naturalWidth && v?.naturalWidth) {
          if (!armTextures.has(u)) {
            const upper = active.data.sprites["upper" + side], fore = active.data.sprites["fore" + side];
            const puff = ["anan", "princess", "lily", "xinxin"].includes(rig.id);
            const guard = ["astronaut", "firefighter"].includes(rig.id);
            const band = puff ? 5 : guard ? 7 : 8;
            armTextures.set(u, limbTexture(u, upper, v, fore, a.upper, null, { band, cleanArm: true }));
          }
          const shoulder = fade((Math.abs(((angles.a - a.upperRest + 540) % 360) - 180) - 8) / 105);
          const outside = Math.sign(a.pivot[0] - (arms.L.pivot[0] + arms.R.pivot[0]) / 2);
          drawLimbSkin(a.skin, armTextures.get(u), angles.b, upperScale, foreScale,
            { shoulder, shoulderSide: outside, twist });
          show(upperArt, false);
          show(foreArt, false);
          if (upperArt.parentNode === a.skin.layer.parentNode && a.skin.layer.nextSibling !== a.fore &&
              a.fore.parentNode === a.upperNode) {
            a.upperNode.insertBefore(a.skin.layer, a.fore);
          }
        }
      }
      let wrist = row ? row.angle - angles.a - angles.b
        : target?.handAngle == null ? (projected?.arms[side].wrist ?? st["wrist" + side]) : target.handAngle - angles.a - angles.b;
      if (target?.handAngle != null && target.weight != null) {
        const start = projected?.arms[side].wrist ?? st["wrist" + side];
        wrist = start + (((wrist - start + 540) % 360) - 180) * target.weight;
      }
      const planted = active === crawling && !target ? a.upperRest + a.foreRest - angles.a - angles.b : 0;
      const wristArt = !row && !a.held && side !== pointing && target?.handAngle == null ? a.handRest ?? 0 : 0;
      move(a.wrist, "translate(0 " + forearm + ") rotate(" + (wrist + planted + wristArt) + ") scale(" + (1 - .17 * Math.abs(twist)) + " 1)");
      const gripping = (a.held && !row) || (propSide === side && projected && !row);
      const flat = !!(a.flatHand && target?.flat);
      if (a.hand) show(a.hand, !flat && !gripping && !row && (side !== pointing || !a.point));
      if (a.flatHand) show(a.flatHand, flat && !gripping && !row);
      if (a.point) show(a.point, !gripping && !row && side === pointing);
      if (a.grip) show(a.grip, gripping);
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
      const guided = projected?.legs[side];
      if (guided) {
        ({ angle, bend, thighScale, shinScale } = guided);
      } else if (st.sit && !boat && active !== crawling) {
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
      const splitShoe = !!(guided && l.shoe?.independent);
      if (l.shoe?.independent) show(l.shinArt, !splitShoe);
      if (l.shinOnly) show(l.shinOnly, splitShoe);
      if (l.thighFlex) {
        show(l.thighFlex, splitShoe);
        show(l.thighArt, !splitShoe);
      }
      if (l.thighArt) {
        move(l.thighArt, "scale(1 " + thighScale + ")");
        if (guided && l.shoe && Math.abs(bend) > 42) l.thighArt.setAttribute("clip-path", l.kneeClip);
        else l.thighArt.removeAttribute("clip-path");
      }
      move(l.shinArt, "scale(1 " + shinScale + ")");
      if (splitShoe) {
        if (l.shinOnly) move(l.shinOnly, `scale(1 ${shinScale})`);
        if (l.thighFlex) move(l.thighFlex, `scale(1 ${thighScale})`);
      }
      const [kx, ky] = rotate([0, l.upper * thighScale], angle);
      let [fx, fy] = rotate([l.sole[0], l.sole[1] * shinScale], angle + bend);
      if (splitShoe) {
        const { node, ankle, outsole } = l.shoe;
        const [ax, ay] = [ankle[0], ankle[1] * shinScale];
        const pitch = guided.shoeAngle ?? angle + bend + l.footRest + guided.ankle;
        node.removeAttribute("display");
        move(node, `translate(${ax} ${ay}) rotate(${pitch - angle - bend})`);
        const [x, y] = rotate([ax, ay], angle + bend);
        const [dx, dy] = rotate([guided.foot?.contactX ?? outsole[0], guided.foot?.contactY ?? outsole[1]], pitch);
        fx = x + dx;
        fy = y + dy;
      } else if (l.shoe && !l.shoe.independent) {
        const pitch = guided?.shoeAngle;
        const { node, top, ankle, outsole } = l.shoe;
        if (pitch == null) {
          node.setAttribute("display", "none");
          l.shinArt.removeAttribute("clip-path");
        } else {
          l.shinArt.setAttribute("clip-path", top);
          node.removeAttribute("display");
          move(node, `rotate(${pitch - angle - bend} ${ankle.join(" ")})`);
          const [x, y] = rotate(ankle, angle + bend);
          const [dx, dy] = rotate([(guided.foot.contactX ?? outsole[0]) - ankle[0], outsole[1] - ankle[1]], pitch);
          fx = x + dx;
          fy = y + dy;
        }
      }
      if (l.shoe?.independent && !splitShoe) l.shoe.node.setAttribute("display", "none");
      const skinUpper = l.thighFlex ?? l.thighArt;
      const skinLower = splitShoe ? l.shinOnly : l.shinArt;
      let painted = false;
      if (st.opacity > 0 && l.skin && guided && skinUpper && skinLower && (splitShoe || !l.shoe)) {
        const upperHref = skinUpper.getAttribute("href"), lowerHref = skinLower.getAttribute("href");
        const a = loaders.get(upperHref), b = loaders.get(lowerHref);
        if (a.naturalWidth && b.naturalWidth) {
          const key = upperHref + "|" + lowerHref;
          if (!legTextures.has(key)) {
            const upper = active.data.sprites[(l.thighFlex ? "thighFlex" : "thigh") + side];
            const lower = active.data.sprites[(splitShoe ? "shinOnly" : "shin") + side];
            const guard = rig.id === "astronaut" || rig.id === "firefighter";
            legTextures.set(key, legTexture(a, upper, b, lower, l.upper,
              splitShoe ? l.shoe.ankle : null, { guard, band: guard ? 6 : 9 }));
          }
          const roll = splitShoe ? Math.abs((guided.shoeAngle ?? angle + bend) - angle - bend - l.footRest) : 0;
          const cuffExtension = 3.6 * fade((roll - 12) / 26);
          drawLegSkin(l.skin, legTextures.get(key), bend, thighScale, shinScale,
            Math.abs(angle) > 38 || !!active.skirt, cuffExtension);
          for (const art of [l.thighArt, l.thighFlex, l.shinArt, l.shinOnly]) if (art) show(art, false);
          if (splitShoe && l.thigh.lastElementChild !== l.shin) l.thigh.append(l.shin);
          painted = true;
        }
      }
      if (!painted) {
        l.skin?.layer.setAttribute("display", "none");
        if (l.thighArt && !l.thighFlex) show(l.thighArt, true);
        if (!l.shoe?.independent) show(l.shinArt, true);
      }
      if (l.kneeBridge) {
        const upper = l.thighFlex ?? l.thighArt;
        if (l.thighFlex) l.thighFlex.removeAttribute("clip-path");
        l.shinOnly.removeAttribute("clip-path");
        const upperSprite = active.data.sprites[(l.thighFlex ? "thighFlex" : "thigh") + side];
        const lowerSprite = active.data.sprites["shinOnly" + side];
        const floorBend = directed?.floorStyle && directed.pose.pelvisY > 27;
        const bridge = !painted && splitShoe && (Math.abs(bend) > 40 || floorBend);
        drawKnee(l.kneeBridge, upper, l.shinOnly, bridge ? kneeStrip(upper, upperSprite) : null,
          bridge ? kneeStrip(l.shinOnly, lowerSprite) : null, l.upper, thighScale, shinScale, bend);
        const turnIn = !painted && splitShoe ? fade((Math.abs(angle) - 51) / 30) : 0;
        const hip = turnIn > 0 && kneeStrip(upper, upperSprite)?.(17);
        if (hip) {
          const { left, right } = hip;
          const center = (left + right) / 2, cap = (right - left) / 2;
          const y = 18 * thighScale, inset = cap * (.27 + .20 * turnIn);
          const crown = lerp(-26, -8, turnIn) * thighScale;
          l.hipCut.setAttribute("d", `M -320 320 V ${y + 1} H ${left} Q ${left + inset} ${crown} ${center} ${crown}`
            + ` Q ${right - inset} ${crown} ${right} ${y + 1} H 320 V 320 Z`);
          l.thighPaint.setAttribute("clip-path", l.hipClip);
        } else l.thighPaint.removeAttribute("clip-path");
      }
      soles[side] = { x: l.pivot[0] + kx + fx, y: l.pivot[1] + ky + fy,
        stance: !!guided?.foot?.stance, grounded: guided?.foot?.grounded,
        step: guided?.foot?.step, preview: guided?.foot?.preview, expected: guided?.foot?.floor, knee: guided?.knee,
        shoeAngle: guided?.shoeAngle, phase: guided?.foot?.phase, lift: guided?.foot?.lift,
        rollPoint: guided?.foot?.rollPoint, rollOffset: guided?.foot?.rollOffset ?? 0, hip: l.pivot, joint: [l.pivot[0] + kx, l.pivot[1] + ky],
        anklePoint: (() => {
          const [ax, ay] = splitShoe ? l.shoe.ankle : [0, l.lower];
          const [x, y] = rotate([ax, ay * shinScale], angle + bend);
          return [l.pivot[0] + kx + x, l.pivot[1] + ky + y];
        })(), hipAngle: -angle, ankleAngle: (guided?.shoeAngle ?? 0) - angle - bend,
        kneeLimit: l.shoe ? guided?.foot?.kneeLimit : undefined };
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
      const mirror = projected?.mirror ?? (st.flip ? -1 : 1);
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
      const geometry = options.canoe ? canoeStroke() : options.outboard
        ? sideStroke({ sign, mirror, direction, travel, lift, amount, upperHand, lowerHand, shoulderY,
          worldPoint, surface, worldScale })
        : centeredStroke();
      const { top, bottom, ux, uy, gap, tip } = geometry;
      const shaftAngle = Math.atan2(-ux, uy) / turn;

      function canoeStroke() {
        const angle = lerp(32, -42, travel) - 17 * lift * (1 - 2 * travel);
        const ux = mirror * direction * Math.sin(angle * turn), uy = Math.cos(angle * turn);
        const top = { x: lerp(28, 48, travel), y: shoulderY - 7 - 9 * lift, bend: -1 };
        const gap = lerp(60, 49, lift);
        const bottom = { x: top.x + gap * ux, y: top.y + gap * uy, bend: -1 };
        // Translate both grips together when either wrist reaches its limit.
        for (let i = 0; i < 7; i++) {
          for (const [key, grip] of [[upperHand, top], [lowerHand, bottom]]) {
            const { point } = solve(arms[key], grip.x, grip.y, -1);
            const dx = point[0] - grip.x, dy = point[1] - grip.y;
            top.x += dx; top.y += dy;
            bottom.x += dx; bottom.y += dy;
          }
        }
        const [x, y] = worldPoint(top.x, top.y);
        const [xx, yy] = worldPoint(top.x + ux, top.y + uy);
        const depth = lerp(60, -11, lift) * worldScale;
        const estimate = (surface(x) + depth - y) / (yy - y);
        const tip = (surface(x + estimate * (xx - x)) + depth - y) / (yy - y);
        return { top, bottom, ux, uy, gap, tip: Math.max(gap + 45, tip) };
      }

      function centeredStroke() {
        const profile = projected && active.view === "side";
        const shoulderX = (arms.L.pivot[0] + arms.R.pivot[0]) / 2;
        const top = {
          x: profile ? shoulderX + lerp(40, 23, travel) : sign * 10 + mirror * direction * lerp(-12, 12, travel) * amount,
          y: shoulderY + (profile ? 29 : 5) + 4 * lift - (profile ? 5 : 16) * foreshorten,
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
        const gap = (profile ? lerp(55, 43, lift) : lerp(68, 48, lift)) - 7 * foreshorten;
        const bottom = { x: top.x + ux * gap, y: top.y + uy * gap };
        if (profile) {
          top.bend = -1;
          bottom.bend = -1;
        }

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
      const bladeScale = Math.min(options.canoe ? lerp(0.83, 0.72, lift) : lerp(0.86, 0.54, lift), (tip - gap - 12) / 115);
      if (r.profile !== active) {
        for (const key of SIDES) {
          r.palms[key].replaceChildren();
          const art = active.data.sprites["grip" + key];
          if (art) image(art, rig, r.palms[key]);
        }
        r.profile = active;
      }
      if (options.canoe) for (const key of SIDES) {
        const hand = r.palms[key].firstElementChild;
        if (hand) move(hand, `translate(0 4) rotate(${key === upperHand ? 10 : -14}) scale(0.93 1.04) translate(0 -4)`);
      }
      move(r.over, tf(st.x, st.y - st.hop * st.s, st.s * z, st.rot, mirror < 0));
      move(r.animated, "translate(0 " + breath + ") rotate(" + st.lean + ")");
      r.over.setAttribute("opacity", st.opacity);
      r.oar.handle.setAttribute("x", options.canoe ? -27 : -17);
      r.oar.handle.setAttribute("width", options.canoe ? 54 : 34);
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
      const blade = at(tip);
      rowState = { dir: direction, drive: p > 0.15 && p < 0.47, immersed: immersed > 0.65, phase: p,
        bladeX: blade[0], boatX: boat?.worldPoint(0, 0)[0] ?? 0, depth: distanceFromWater(blade),
        outside: boat?.paddleOutside?.(actor, r.over), canoe: options.canoe };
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

    function drawOne() {
      const { data, back, backHair, legs, torso, bodyNode, headNode, lid, mouths } = active;
      move(root, pictureTransform());
      root.setAttribute("opacity", st.opacity);
      const body = "translate(0 " + breath + ") rotate(" + st.lean + ")" +
        (projected ? ` scale(1 ${projected.spineScale})` : "");
      move(torso, body);
      if (active.nearOnTop) move(active.nearOnTop,
        `scale(1 ${1 / (projected?.spineScale ?? 1)}) rotate(${-st.lean}) translate(0 ${-breath})`);
      if (back) move(back, body);
      if (active === crawling) move(legs, body);
      const outboard = rowing?.options.outboard;
      const sideSign = (rowing?.side === "L" ? -1 : 1) * (st.flip ? -1 : 1);
      const [hx, hy] = data.headPivot;
      move(bodyNode, outboard ? `translate(${-sideSign * 2} 0) scale(0.73 1)` : "");
      const headScale = data.headScale ? " scale(" + data.headScale + ")" : "";
      const head = `translate(${hx + (projected?.headX ?? 0) - (outboard ? sideSign * 5 : 0)} ${hy + (projected?.headY ?? 0)})`
        + (projected?.align ? ` scale(1 ${lerp(1, 1 / projected.spineScale, projected.align)})` : "")
        + ` rotate(${st.head - st.lean * 0.31})`
        + headScale + (projected?.headAspect ? ` scale(1 ${projected.headAspect})` : "");
      move(headNode, head);
      if (backHair) move(backHair, head);
      show(legs, !(boat && st.sit && !directed));
      const swing = (part, angle) => {
        if (part) move(part.node, `rotate(${angle} ${part.pivot.join(" ")})`);
      };
      active.tails.forEach((part, i) => {
        if (!part) return;
        const tidySeam = projected && ["side", "three_quarter"].includes(active.view) && i === 0 ? "translate(3 1) " : "";
        move(part.node, tidySeam + `rotate(${(projected?.hair ?? 0) * (i ? -0.55 : 0.43)} ${part.pivot.join(" ")})`);
      });
      const floorPose = directed?.floorStyle && (directed.action === "sit_ground" || directed.fromFloor);
      if (active.pelvis) {
        const seating = floorPose ? fade((directed.pose.pelvisY - 19) / 51) : directed?.chairPlacement?.weight ?? 0;
        const squeeze = active.view === "side" || active.view === "three_quarter" ? seating : 0;
        move(active.pelvis, `rotate(${st.lean * squeeze}) scale(${1 - .27 * squeeze} ${1 - .64 * squeeze})`);
      }
      const room = floorPose ? (directed.floor - st.y) / directed.scale : Infinity;
      const drapeSkirt = (part, sprite, cancelLean) => {
        const [x, y] = part.pivot;
        const length = Math.max(1, sprite.y + sprite.height - y);
        const drape = Math.min(1, Math.max(.12, (room - y) / length));
        const counter = cancelLean ? -st.lean : -st.lean * (1 - drape);
        const spine = cancelLean ? projected?.spineScale ?? 1 : 1;
        const stretch = sprite.width > 190 ? 1 + .2 * (projected?.align ?? 0) : 1;
        move(part.node, `translate(${x} ${y}) rotate(${counter}) scale(${stretch} ${drape / spine}) translate(${-x} ${-y})`);
      };
      swing(active.skirt, projected?.skirt ?? 0);
      if (active.skirt && !active.sittingSkirt && floorPose) {
        drapeSkirt(active.skirt, data.sprites.skirt, false);
      }
      if (active.cape) {
        const drift = Math.max(-9, Math.min(9, (projected?.hair ?? 0) * .65 - st.lean * .18));
        move(active.cape.node, (active.capeBehind ? body + " " : "") +
          `rotate(${drift} ${active.cape.pivot.join(" ")})`);
      }
      if (active.sittingSkirt) {
        const legs = directed?.pose.legs;
        const fold = floorPose ? 1 - fade((directed.floor - st.y) / directed.scale / sole) : 0;
        const sitting = legs && (Math.min(legs.left.flex, legs.right.flex) >= 45 || fold > .38);
        show(active.skirt.node, !sitting);
        show(active.sittingSkirt.node, sitting);
        if (floorPose) drapeSkirt(active.sittingSkirt, data.sprites.skirtSit, true);
        else move(active.sittingSkirt.node, `scale(1 ${1 / (projected?.spineScale ?? 1)}) rotate(${-st.lean})`);
      }
      const row = rowing ? rowGeometry() : null;
      if (projected) {
        for (const side of SIDES) {
          const arm = arms[side];
          const node = arm.split ? arm.fore : arm.upperNode;
          const waveBehind = active.view === "front" && rig.motion?.waveBehindTorso && directed?.action === "wave";
          const handsInFront = waveBehind || active.view === "back" &&
            ["clap", "think", "reach", "point"].includes(directed?.action);
          if (handsInFront && node.parentNode === torso) torso.insertBefore(node, bodyNode);
          else if (projected.targets[side]?.overHead && (side !== data.farSide || projected.targets[side].kind === "head")) {
            torso.appendChild(node);
          }
          else if (arm.layerSlot.nextSibling !== node) arm.layerSlot.parentNode.insertBefore(node, arm.layerSlot.nextSibling);
        }
      } else {
        const arm = arms[outboard && sideSign > 0 ? "L" : "R"];
        const topArm = arm.split ? arm.fore : arm.upperNode;
        if (topArm.parentNode === torso && headNode.previousSibling !== topArm) torso.insertBefore(topArm, headNode);
      }
      if (paddle) {
        show(paddle.over, !!row);
        show(paddle.splash, !!row);
      }
      const shoulderJoints = [];
      for (const side of SIDES) {
        const angles = drawArm(side, row?.targets[side] ?? aim[side] ?? projected?.targets[side], row);
        shoulderJoints.push({ angle: angles.a, a: arms[side] });
        if (row) {
          // The overlaid gripping hand shares the exact IK wrist location,
          // placing the paddle between the original arm and the knuckles.
          move(row.r.palms[side], "translate(" + angles.point.join(" ") + ") rotate(" + row.angle + ") translate(0 -4)");
          row.r.palms[side].setAttribute("data-miss", angles.miss.toFixed(3));
        }
        drawLeg(side);
      }
      if (active.shoulders && st.opacity > 0) {
        const source = loaders.get(active.bodyArt.getAttribute("href"));
        const changed = drawShoulders(active.shoulders, source, data.sprites.torso, shoulderJoints);
        show(active.bodyArt, !changed);
      }
      const mood = st.expr ?? face;
      const shape = lip ?? (st.mouth > 0.82 ? "wide" : st.mouth > 0.45 ? "open" : st.mouth > 0.065 ? "small"
        : mood === "surprised" ? "o" : mood === "excited" || mood === "happy" ? "small" : "closed");
      for (const key of MOUTHS) if (mouths[key]) show(mouths[key], key === shape);
      const blink = mood === "sleepy" || st.blink > 0.52 || (directed?.pose.eyes ?? 0) > 0.52 ? 1 : 0;
      if (lid) lid.setAttribute("opacity", blink);
      return actor;
    }

    function project(profile, mirror) {
      const { pose, feet, scale, contacts, hands } = directed;
      const profileName = profile.view, f = anglesByView[profileName], spread = Math.sqrt(1 - f ** 2);
      const roll = profileName === "back" ? -pose.roll : pose.roll;
      const down = directed.action === "touch_knees" || directed.action === "touch_toes";
      const fit = rig.motion?.fitContacts;
      const recline = directed.action === "swim" ? 0 : pose.recline;
      const rest = restPlacement(profile.view);
      const alignment = rest?.alignment ?? 0;
      const restHead = rest?.point(rest.view.headPivot);
      const [headPivotX, headPivotY] = profile.data.headPivot;
      const headRadius = restHead && Math.hypot(...restHead);
      const stretchedSpine = headRadius ? Math.max(.62, Math.min(1.57,
        Math.sqrt(Math.max(0, headRadius ** 2 - headPivotX ** 2)) / Math.max(1, -headPivotY))) : 1;
      const headLean = restHead && (Math.atan2(restHead[0], -restHead[1]) -
        Math.atan2(headPivotX, -headPivotY * stretchedSpine)) / turn;
      const lean = lerp(roll * mirror + pose.pitch * (down && f > 0 ? Math.max(0.86, f) : f) + recline,
        headLean ?? 0, alignment);
      const spineScale = lerp(1 - (down && f === 0 ? 0.43 : 0.66) * (1 - f * 0.7) * Math.sin(pose.pitch * turn) ** 2,
        stretchedSpine, alignment);
      const headAspect = f === 0 ? 0.33 + 0.67 / spineScale : 1;
      const headX = (pose.yaw * 0.17 * mirror + pose.nod * 0.43 * f) * (1 - alignment);
      const headY = (pose.nod * (0.16 * f + 0.26 * spread) + pose.pitch * (1 - f) * 0.5) * (1 - alignment);
      const head = lerp(pose.tilt * mirror + pose.nod * f + Math.sin(pose.yaw * turn) * 3,
        -lean * .69, alignment);
      const arms = {}, legs = {}, targets = {};
      let pelvisDrop = 0;
      for (const anatomical of ["left", "right"]) {
        const key = anatomicalKey(profileName, anatomical);
        const outward = profileName === "front" || profileName === "back" ? (key === "L" ? 1 : -1)
          : (anatomical === "left" ? -1 : 1);
        const a = pose.arms[anatomical], l = pose.legs[anatomical], bone = profile.leg[key];
        let armA = a.spread * outward * spread - a.flex * f;
        let armB = -a.elbow * (outward * spread * (1 - 2 * fade((a.spread - 30) / 34)) + f * (1 - spread * 0.5));
        let wrist = a.wrist * outward;
        const delta = (from, to) => ((to - from + 540) % 360) - 180;
        if (a.overhead > 0) {
          const raised = Math.atan2(outward * (.56 + .31 * f) * spread - f * 1.20, -.94) / turn;
          armA += delta(armA, raised) * a.overhead;
          armB = lerp(armB, Math.sign(raised) * 15, a.overhead);
        }
        if (a.waveLift > 0) {
          const elevation = a.waveElevation * turn;
          const upperX = outward * spread * Math.cos(elevation) - f * 1.13;
          const foreX = outward * spread * a.waveSweep - f * (.44 + .48 * a.waveSweep);
          const raised = Math.atan2(upperX, -Math.sin(elevation)) / turn;
          const fore = Math.atan2(foreX, -1) / turn;
          armA += delta(armA, raised) * a.waveLift;
          armB = lerp(armB, delta(raised, fore), a.waveBend);
          wrist += a.waveWrist * (raised > 0 ? 1 : -1) * a.waveBend;
        }
        arms[key] = { a: armA, b: armB, wrist, twist: a.waveTwist * a.waveBend,
          upperScale: 1 - 0.19 * (1 - f) * Math.sin(a.flex * turn) ** 2,
          foreScale: 1 - 0.17 * (1 - f) * Math.sin((a.flex + a.elbow) * turn) ** 2 };
        let thighScale = Math.max(0.34, 1 - (1 - f) * 0.68 * Math.sin(l.flex * turn) ** 2);
        let shinScale = Math.max(0.60, 1 - (1 - f) * 0.32 * Math.sin((l.knee - l.flex) * turn) ** 2);
        const restBias = 1 - f * clamp((Math.abs(l.flex) + l.knee) / 42);
        let angle = bone.upperRest * restBias + l.spread * outward * spread - l.flex * f;
        let bend = bone.foreRest * restBias + l.knee * f - l.spread * outward * spread * 0.25 + l.ankle * 0.30 * f;
        let foot = feet?.[anatomical];
        const baseSpread = profileName === "front" || profileName === "back" ? (key === "L" ? -25 : 25)
          : (anatomical === "left" ? 1 : -1) * (down ? 23 : 7);
        if (directed.preview) {
          const { phase, weight, motion, name, sizing } = directed.preview;
          const p = cycle(phase + (anatomical === "right" ? 0.5 : 0));
          const sample = gaitFoot(name, p);
          const stride = f * motion.stride * (motion.stance / 2 - p + sample.travel) * weight * sizing.stride;
          foot = { x: directed.x + (bone.pivot[0] + stride) * scale * mirror, floor: directed.floor, useTerrain: true,
            lift: sample.height * scale * weight * sizing.lift, stance: sample.stance, pitch: sample.pitch * weight,
            phase: p, step: 0, gait: name, preview: true };
        }
        const floorSeat = directed.action === "sit_ground" || directed.fromFloor || pose.matFeet > 0.001;
        const quiet = (fit || f === 0) && !directed.chair && !floorSeat && !down && !directed.gait && !directed.preview
          && (!directed.action || ["idle", "wave", "nod"].includes(directed.action))
          && Math.abs(pose.pelvisY) < 7 && Math.abs(pose.pitch) < 12 && !directed.vehicle;
        if (quiet && !foot && f > .3 && directed.hasGround) {
          const rest = (leg) => {
            const [kx, ky] = rotate([0, leg.upper], leg.upperRest);
            const [fx, fy] = rotate(leg.shoe?.ankle ?? leg.sole, leg.upperRest + leg.foreRest);
            const [sx, sy] = leg.shoe?.independent ? leg.shoe.outsole : [0, 0];
            return [leg.pivot[0] + kx + fx + sx, leg.pivot[1] + ky + fy + sy];
          };
          const [rx, ry] = rest(bone);
          const depth = ry - Math.max(...Object.values(profile.leg).map((l) => rest(l)[1]));
          const x = directed.x + rx * scale * mirror;
          foot = { x, floor: directed.floor + depth * scale + directed.ground(x) - directed.ground(directed.x),
            lift: 0, stance: false, grounded: true };
        }
        if (!foot && !directed.chair && !floorSeat && directed.hasGround && !directed.vehicle && !st.sit && Math.abs(pose.recline) < 12 && pose.lift < 0.1
          && !["climb", "ride", "sit_ground", "sit_chair", "sleep", "swim", "row", "lie_down", "wake_up"].includes(directed.action)) {
          const offset = ["sit_chair", "stand_up"].includes(directed.action) ? 36 * f * clamp(pose.pelvisY / 56) : 0;
          const x = directed.x + (baseSpread + offset) * scale * mirror;
          foot = { x, floor: directed.floor + directed.ground(x) - directed.ground(directed.x), lift: 0, stance: false, grounded: true };
        }
        const chair = directed.chairPlacement;
        if (!foot && chair) {
          const shortThigh = Math.min(...Object.values(profile.leg).map((leg) => leg.upper));
          const chairDepth = rig.id === "nurse" && profileName === "side" ? 5 * (anatomical === "left" ? -1 : 1) : 0;
          const ahead = shortThigh * .89 * f + bone.pivot[0] + chairDepth;
          const restAhead = bone.pivot[0] + rotate([0, bone.upper], bone.upperRest)[0];
          foot = { x: st.x + lerp(restAhead, ahead, chair.weight) * scale * mirror, floor: directed.floor,
            lift: 0, stance: false, grounded: true };
        }
        if (!foot && floorSeat && f > 0.3) {
          const near = anatomical === "left";
          const crouch = clamp((pose.pelvisY - 10) / 101);
          const reach = bone.upper + Math.hypot(...(bone.shoe?.ankle ?? bone.sole));
          const extended = (bone.pivot[0] + reach * .96) * f;
          const distance = lerp((baseSpread * .65 + (near ? 66 : 61) * crouch) * f, extended, pose.matFeet);
          foot = { x: st.x + distance * scale * mirror, floor: directed.floor, lift: 0,
            pitch: directed.floorStyle ? -25 * pose.matFeet : 0, stance: false, grounded: true, mat: true };
        }
        if (rest && !directed.vehicle) {
          const [heelX, heelY] = rest.point(rest.view.contacts.heels);
          const startX = foot ? (foot.x - st.x) * mirror / scale : bone.pivot[0] + bone.upper * .90 + bone.lower;
          const startY = foot?.floor ?? directed.floor;
          const longSkirt = !profile.data.sprites["thigh" + key];
          const skirt = profile.data.sprites.skirtSit;
          const extent = skirt ? skirt.x + skirt.width - 31 : heelX;
          const targetX = longSkirt ? Math.min(extent, heelX) : heelX;
          foot = { ...foot, x: st.x + lerp(startX, targetX - (key === "R" ? 8 : 0), alignment) * scale * mirror,
            floor: lerp(startY, st.y + heelY * scale, alignment * (longSkirt ? .34 : 1)), lift: 0,
            pitch: lerp(foot?.pitch ?? 0, rest.name === "lie" ? 7 : longSkirt ? -8 : -56, alignment),
            stance: false, grounded: false, mat: true };
        }
        let shoeAngle;
        let knee = l.knee;
        if (foot) {
          const lateral = (directed.ring || foot.gait) && feet?.[anatomical] ? bone.pivot[0] * scale * mirror
            : feet ? (anatomical === "left" ? 7 : -7) * scale : 0;
          const worldX = foot.x + lateral;
          const floor = foot.floor + (foot.useTerrain ? directed.ground(worldX) - directed.ground(foot.x) : 0);
          foot = { ...foot, floor };
          let x = (worldX - st.x) * mirror / scale;
          if (foot.gait && f === 0) x = (foot.x - directed.x) * mirror / scale + bone.pivot[0];
          const y = (floor - foot.lift - st.y + st.hop * st.s) / scale;
          let end = [bone.sole[0], bone.sole[1] * shinScale], target = [x, y];
          if (bone.shoe && (foot.useTerrain || foot.grounded || foot.mat || directed.ring)) {
            const { ankle, outsole, baked } = bone.shoe;
            const slope = foot.mat ? 0 : Math.atan2(directed.ground(worldX + 4) - directed.ground(worldX - 4), 8) / turn;
            const pitch = foot.pitch ?? -Math.min(12, foot.lift / scale * 0.18);
            shoeAngle = Math.max(-22, Math.min(22, slope)) * mirror + pitch - baked;
            const { independent, toe } = bone.shoe;
            const alongSole = clamp(.43 + pitch / 31);
            const endpoint = pitch < -.01 ? bone.shoe.heel : pitch > .01 ? toe : outsole;
            const contactX = independent && foot.gait ? endpoint[0]
              : independent && fit ? lerp(bone.shoe.heel[0], toe[0], alongSole)
              : outsole[0] + (pitch > 0 ? 0.72 : 0.56) * pitch;
            const contactY = independent && foot.gait ? endpoint[1]
              : independent && fit ? lerp(bone.shoe.heel[1], toe[1], alongSole) : outsole[1];
            const center = independent ? [contactX, contactY] : [contactX - ankle[0], contactY - ankle[1]];
            const [dx, dy] = rotate(center, shoeAngle);
            end = independent ? [ankle[0], ankle[1] * shinScale] : ankle;
            if (foot.gait && independent) {
              foot.rollOffset = rotate([contactX - outsole[0], contactY - outsole[1]], -baked)[0];
              x += foot.rollOffset;
              foot.rollPoint = pitch < -.01 ? "heel" : pitch > .01 ? "toe" : "sole";
            }
            target = [x - dx, y - dy];
            foot.contactX = contactX;
            foot.contactY = contactY;
            const [toeX, toeY] = independent ? rotate([toe[0], toe[1] - 13], shoeAngle)
              : [bone.sole[0] + 19 - ankle[0], outsole[1] - ankle[1] - 14];
            foot.toe = [x - dx + toeX, y - dy + toeY];
          }
          if (down && f === 0) {
            // Front-on flexion shortens the projected thigh. Keep the shins
            // under the knees instead of bending the knee joints sideways.
            const length = y - bone.pivot[1];
            const shinRoom = fit ? bone.sole[1] * .88 : 59;
            thighScale = Math.max(0.08, clamp((length - shinRoom) / bone.upper));
            shinScale = Math.max(0.50, clamp((length - bone.upper * thighScale) / bone.sole[1]));
            end = [bone.sole[0], bone.sole[1] * shinScale];
          }
          if (foot.gait || (quiet && f === 0 && !directed.ring)) {
            const [px, py] = bone.pivot;
            if (f === 0) {
              // Sagittal flexion shortens the projection without bending the knee sideways.
              const ankleX = px - (st.x - directed.x) * mirror / scale;
              angle = Math.atan2(px - ankleX, y - py) / turn;
              bend = 0;
              thighScale = shinScale = Math.max(.42, Math.hypot(ankleX - px, y - py) / (bone.upper + bone.sole[1]));
              knee = 0;
            } else {
              const { gait, phase, stance } = foot;
              const { swing } = gaitFoot(gait, phase);
              const walking = gait === "walk" || gait === "hold_hands_walk";
              const reach = Math.hypot(target[0] - px, target[1] - py);
              const upper = bone.upper, lower = Math.hypot(...end);
              const limit = gait === "run" ? (stance ? 28 : 82) : stance ? 15 : gait === "march" ? 75 : 60;
              const stanceBend = walking && stance ? 3 + 8 * Math.sin(Math.PI * phase / .65) ** 2 : 0;
              const desired = walking && !stance ? 58 * Math.sin(Math.PI * swing ** .77) ** 2 : stanceBend;
              const span = (degrees) => Math.sqrt(upper ** 2 + lower ** 2 + 2 * upper * lower * Math.cos(degrees * turn));
              const spanAt = (factor, degrees) => {
                const u = upper * factor, v = Math.hypot(end[0], end[1] * factor);
                return Math.sqrt(u * u + v * v + 2 * u * v * Math.cos(degrees * turn));
              };
              const bendLimit = span(desired) < reach ? desired : span(limit) > reach ? limit : null;
              let fit = 1;
              if (bendLimit !== null) {
                let lo = .05, hi = Math.max(2, reach / Math.max(1, lower + upper) * 2);
                for (let i = 0; i < 17; i++) {
                  fit = (lo + hi) / 2;
                  if (spanAt(fit, bendLimit) < reach + .025) lo = fit;
                  else hi = fit;
                }
              }
              thighScale *= fit;
              shinScale *= fit;
              end = [end[0], end[1] * fit];
              const aim = solve({ pivot: bone.pivot, upper: upper * fit, lower: Math.hypot(...end) }, ...target, 1, limit);
              angle = aim.a;
              bend = aim.b - Math.atan2(-end[0], end[1]) / turn;
              knee = aim.b;
            }
          } else if (chair && bone.shoe?.independent) {
            const { ankle } = bone.shoe;
            const shortThigh = Math.min(...Object.values(profile.leg).map((leg) => leg.upper));
            // Share the horizontal reach across both legs. The lower legs then
            // descend from their respective knees without switching depth.
            const dx = lerp(rotate([0, bone.upper], bone.upperRest)[0], shortThigh * .89 * f, chair.weight);
            const seatRoom = (directed.floor - chair.hipY) / scale - bone.pivot[1] - bone.shoe.outsole[1];
            const seatedKnee = Math.max(8, Math.min(bone.upper * .44, seatRoom - ankle[1]));
            const dy = lerp(rotate([0, bone.upper], bone.upperRest)[1], seatedKnee, chair.weight);
            angle = Math.atan2(-dx, dy) / turn;
            thighScale = Math.hypot(dx, dy) / bone.upper;
            const shinX = target[0] - bone.pivot[0] - dx, shinY = target[1] - bone.pivot[1] - dy;
            shinScale = Math.max(.25, Math.sqrt(Math.max(0, shinX ** 2 + shinY ** 2 - ankle[0] ** 2)) / ankle[1]);
            const shinAngle = (Math.atan2(-shinX, shinY) - Math.atan2(-ankle[0], ankle[1] * shinScale)) / turn;
            bend = shinAngle - angle;
            knee = Math.max(0, Math.atan2(-shinX, shinY) / turn - angle);
          } else {
            let upper = bone.upper * thighScale;
            let lower = Math.hypot(...end);
            if (foot.mat && f > .3 && bone.shoe?.independent) {
              const reach = Math.hypot(target[0] - bone.pivot[0], target[1] - bone.pivot[1]);
              const min = Math.sqrt(upper ** 2 + lower ** 2 + 2 * upper * lower * Math.cos(112 * turn));
              const compression = Math.max(.71, Math.min(1, reach / min));
              thighScale *= compression;
              shinScale *= compression;
              end = [end[0], end[1] * compression];
              upper *= compression;
              lower = Math.hypot(...end);
            }
            if (foot.useTerrain || foot.grounded || directed.ring) {
              // Keep planted targets inside the two-bone workspace, including on
              // the downhill side of a slope. Ignore unreachable jumps in the path.
              const span = upper + lower - 0.5, dx = target[0] - bone.pivot[0];
              if (Math.abs(dx) < span) {
                const maxY = Math.sqrt(span ** 2 - dx ** 2);
                pelvisDrop = Math.max(pelvisDrop, target[1] - bone.pivot[1] - maxY);
              }
            }
            if (f > 0.3 && foot.straighten) {
              const reach = Math.hypot(target[0] - bone.pivot[0], target[1] - bone.pivot[1]);
              const limit = (foot.kneeLimit ?? 3) * turn;
              const extendedUpper = Math.sqrt(Math.max(0, reach ** 2 - (lower * Math.sin(limit)) ** 2)) - lower * Math.cos(limit);
              const shortened = Math.min(upper, Math.max(0.60 * bone.upper, extendedUpper));
              upper = lerp(upper, shortened, foot.kneeLimit ? 1 : foot.straighten);
              thighScale = upper / bone.upper;
            }
            const runningSwing = (directed.gait ?? directed.preview?.name) === "run" && !foot.stance && foot.lift > 12 * scale;
            const kneeLimit = directed.ring ? 57 : runningSwing ? 110 : foot.mat ? 118 : fit && f > .3 ? 149 : 179.9;
            if (directed.ring) {
              // A low side step shortens the projected thigh before it folds.
              // Preserve ankle contact without showing the rolled knee at full depth.
              const reach = Math.hypot(target[0] - bone.pivot[0], target[1] - bone.pivot[1]);
              const limit = kneeLimit * turn;
              const projectedUpper = Math.sqrt(Math.max(0, reach ** 2 - (lower * Math.sin(limit)) ** 2)) - lower * Math.cos(limit);
              upper = Math.min(upper, Math.max(bone.upper * .53, projectedUpper));
              thighScale = upper / bone.upper;
            }
            if ((fit || foot.mat) && f > .3 && foot.grounded) {
              const minSpan = Math.sqrt(upper ** 2 + lower ** 2 + 2 * upper * lower * Math.cos(kneeLimit * turn));
              const dy = target[1] - bone.pivot[1];
              if (Math.hypot(target[0] - bone.pivot[0], dy) < minSpan) {
                const shift = bone.pivot[0] + Math.sqrt(Math.max(0, minSpan ** 2 - dy ** 2)) - target[0];
                target[0] += shift;
                if (foot.toe) foot.toe[0] += shift;
              }
            }
            const aim = solve({ pivot: bone.pivot, upper, lower }, ...target,
              f > 0.3 ? 1 : -outward, kneeLimit);
            angle = lerp(aim.a, angle, foot.release ?? 0);
            bend = lerp(aim.b - Math.atan2(-end[0], end[1]) / turn, bend, foot.release ?? 0);
            knee = f > 0.3 ? aim.b : Math.abs(aim.b);
          }
        }
        if (bone.shoe?.independent && f > .3 && directed.floorStyle === "kneel") {
          const phase = directed.fromFloor ? 1 - directed.actionProgress : directed.actionProgress;
          const fold = fade((phase - .34) / .66);
          const floorY = (directed.floor - st.y) / scale;
          const endY = floorY - bone.pivot[1] - 14;
          const endX = bone.upper * (.10 + f * .14);
          angle = lerp(angle, Math.atan2(-endX, endY) / turn, fold);
          thighScale = lerp(thighScale, Math.hypot(endX, endY) / bone.upper, fold);
          bend = lerp(bend, 86 - angle, fold);
          shoeAngle = lerp(shoeAngle ?? angle + bend, -40, fold);
          knee = lerp(knee, 86 - angle, fold);
          if (fold > .15) foot = undefined;
        }
        const ankle = bone.ankleRange ? Math.max(bone.ankleRange[0], Math.min(bone.ankleRange[1], l.ankle)) : l.ankle;
        legs[key] = { angle, bend, knee, thighScale, shinScale, foot, shoeAngle, ankle };

        for (const { kind, weight, required, mirror: swapped } of contacts) {
          const aSide = swapped ? "right" : "left";
          if (["chin", "mouth"].includes(kind) && anatomical !== aSide) continue;
          const [sx, sy] = profile.arms[key].pivot;
          const [hx, hy] = profile.data.headPivot;
          const sign = profileName === "front" ? Math.sign(sx) : key === "L" ? 1 : -1;
          const mouth = profile.data.sprites.closed;
          const crown = profile.data.sprites.head;
          const onHead = (x, y) => {
            const [dx, dy] = rotate([x, y * headAspect], head - lean * 0.31);
            return [hx + headX + dx, hy + headY + dy];
          };
          const locations = {
            head: onHead(sign * (43 - 15 * f) + 26 * f,
              crown.y + (profileName === "front" ? rig.motion?.headReach ?? 51 : 48)),
            shoulders: [sx - sign * 8, sy + 6],
            chin: onHead(12 + 32 * f, -2),
            mouth: mouth && onHead(mouth.x + mouth.width * 0.5, mouth.y + mouth.height * 0.55),
            clap: [hx + sign * (14 + 20 * Math.abs(Math.sin(a.spread * 0.042))) + 40 * f, sy + 33],
            wash: [hx + sign * 6 + 44 * f + 8 * Math.sin(a.elbow * 0.19), sy + 62 + sign * 4],
          };
          if (kind === "knees" || kind === "toes") {
            const [kx, ky] = rotate([0, bone.upper * thighScale], angle);
            const toe = kind === "toes" ? rotate([bone.sole[0] + 14 * f, bone.sole[1] * shinScale - 11], angle + bend) : [0, -4];
            const goal = kind === "toes" && foot
              ? foot.toe ?? [(foot.x - st.x) * mirror / scale + 20 * f, (foot.floor - st.y) / scale - 17]
              : [bone.pivot[0] + kx + toe[0], bone.pivot[1] + ky + toe[1]];
            const [x, y] = rotate([goal[0], goal[1] - breath], -lean);
            locations[kind] = [x, y / spineScale];
            if (fit && kind === "knees") {
              const approach = [sx - x, sy - y / spineScale];
              const distance = Math.hypot(...approach);
              const pad = Math.min(6, bone.upper * .08);
              if (distance > pad) locations[kind] = [x + approach[0] * pad / distance,
                y / spineScale + approach[1] * pad / distance];
            }
          }
          if (locations[kind]) {
            const point = locations[kind];
            const handAngles = { head: -sign * 156, shoulders: sign * 117, chin: -126, mouth: profileName === "front" ? 146 : -147,
              knees: -lean * 0.65, toes: -lean * 0.78, clap: sign * 105, wash: sign * 92 };
            const flat = weight > 0.60 && kind === "head" && profile.data.sprites["hand" + key + "_flat"];
            let handAngle = handAngles[kind] + (flat ? (key === "L" ? 90 : -90) : 0);
            const art = profile.data.sprites["hand" + key];
            const palm = flat?.contact ?? [profileName === "front" ? -sign * 6 : 0, kind === "head" ? 23 : kind === "toes" ? 24 : 20];
            const tip = flat ? [Math.sign(palm[0]) * 30, 0] : [art.x + art.width * 0.5, art.y + art.height * 0.82];
            if (fit && (kind === "knees" || kind === "toes")) {
              // Align the palm along the line of reach. The hand then meets
              // the knee or shoe without paying for a bent-back wrist.
              const approach = Math.atan2(sx - point[0], point[1] - sy);
              handAngle = (approach - Math.atan2(-palm[0], palm[1])) / turn;
            }
            const [dx, dy] = rotate(palm, handAngle);
            const farReach = f > 0.45 && key === profile.data.farSide && (kind === "knees" || kind === "toes");
            let pivot = kind === "head" ? [sx, sy - 8 * weight] : farReach ? [sx + 12 * weight, sy + 7 * weight] : undefined;
            let extension = 1 + (kind === "head" ? 0.21 : farReach ? 0.36 : kind === "toes" || kind === "knees" ? 0.17 : 0) * weight;
            if (fit && (kind === "knees" || kind === "toes")) {
              const arm = profile.arms[key];
              const vx = point[0] - dx - sx, vy = point[1] - dy - sy;
              const distance = Math.hypot(vx, vy);
              const span = arm.upper + arm.lower;
              const offset = Math.min(span * .24, Math.max(0, distance - span * 1.10)) * weight;
              if (distance > 0 && offset > 0) pivot = [sx + vx / distance * offset, sy + vy / distance * offset];
              else pivot = undefined;
              extension = Math.min(1.42, Math.max(1, (distance - offset + .6) / span));
            }
            targets[key] = { x: point[0] - dx, y: point[1] - dy, point, palm, tip, kind, weight, required, pivot, flat,
              extension,
              bend: kind === "head" && rig.motion?.headReach ? -profile.arms[key].bend
                : kind === "head" || kind === "shoulders" ? profile.arms[key].bend
                : f > 0.45 ? -1 : profile.arms[key].bend,
              overHead: weight > 0.30, handAngle };
          }
        }
        const restHand = rest?.view.contacts[key === "L" ? "handNear" : "handFar"];
        if (restHand && alignment > .001 || (key === "L" || directed.floorStyle && f > .3) && pose.brace > .001) {
          const floorY = (directed.floor - st.y) / scale;
          const [handX, handY] = restHand ? rest.point(restHand) : [0, 0];
          const [x, y] = rotate([lerp(key === "L" ? -76 : -60, handX, restHand ? alignment : 0),
            lerp(floorY - 3, handY, restHand ? alignment : 0) - breath], -lean);
          const handAngle = -90 - lean;
          const [dx, dy] = rotate([0, 15], handAngle);
          const arm = profile.arms[key];
          const reach = Math.hypot(x - dx - arm.pivot[0], y / spineScale - dy - arm.pivot[1]);
          const extension = lerp(1, Math.max(1, Math.min(1.32, reach / (arm.upper + arm.lower))), alignment);
          targets[key] = { x: x - dx, y: y / spineScale - dy, weight: Math.max(pose.brace, restHand ? alignment : 0), bend: -1,
            extension,
            overHead: true, handAngle };
        }
        for (const hand of hands ?? []) {
          if (key !== (hand.key ?? handKey(profile, mirror, hand.toward))) continue;
          const x = (hand.x - st.x) * mirror / scale;
          const y = (hand.y - st.y + st.hop * st.s) / scale;
          const [localX, localY] = rotate([x, y - breath], -lean);
          if (hand.link) {
            const arm = profile.arms[key], art = profile.data.sprites["hand" + key];
            const point = [localX, localY / spineScale];
            const [dx, dy] = point.map((value, i) => value - arm.pivot[i]);
            const palm = [art.x + art.width * .50, art.y + art.height * .72];
            const handAngle = (Math.atan2(-dx, dy) - Math.atan2(-palm[0], palm[1])) / turn;
            const [px, py] = rotate(palm, handAngle);
            const span = arm.upper + arm.lower;
            const extension = Math.max(1, Math.min(1.17, (Math.hypot(dx - px, dy - py) + 1) / span));
            targets[key] = { x: point[0] - px, y: point[1] - py, point, palm, tip: palm,
              weight: hand.weight, bend: dx > 0 ? -1 : 1, handAngle, extension, kind: "ring hand", link: hand.link };
            continue;
          }
          targets[key] = { x: localX, y: localY / spineScale, weight: hand.weight, bend: f > 0.45 ? -1 : profile.arms[key].bend };
        }
      }
      const phase = directed.gaitPhase ?? directed.preview?.phase ?? 0;
      const amplitude = directed.gaitWeight ?? directed.preview?.weight ?? 0;
      const hemSwing = (rig.motion?.skirtSwing ?? 0) * amplitude * Math.sin(phase * 2 * Math.PI);
      const skirt = pose.skirt - 0.48 * Math.max(0, lean - 16) + hemSwing - (rig.motion?.skirtDrape ?? 0) * lean;
      return { arms, legs, targets, lean, mirror, spineScale, pelvisDrop, headX, headY, head, headAspect, align: alignment,
        hair: pose.hair + pose.nod * 0.10, skirt };
    }

    function handKey(profile, mirror, toward) {
      if (profile.view === "side" || profile.view === "three_quarter") return "L";
      return (toward ?? 1) * mirror >= 0 ? "R" : "L";
    }

    function restPlacement(profileView) {
      const rotateBack = -directed.pose.recline;
      const action = directed.action;
      const floor = (directed.floor - st.y) / directed.scale;
      const mat = directed.floorStyle && directed.pose.matFeet;
      const seat = mat > .64 && posed.get("sit_up");
      if (seat?.full && ["side", "three_quarter"].includes(profileView)) {
        const { view } = seat;
        const { full } = view.sprites;
        const y = floor - (full.y + full.height - 2);
        const width = Math.min(.97, Math.max(.72, (view.placement?.heelTarget ?? 148) / view.contacts.heels[0])) *
          (profileView === "three_quarter" ? .88 : 1);
        const mix = mat > .76 ? fade(1 - Math.sqrt((1 - mat) / .24)) : 0;
        return { ...seat, name: "sit_up", width, y, shift: 0, fullSeat: true, mix,
          visible: mix >= .5, alignment: fade((mat - .64) / .32), point: ([x, py]) => [x * width, py + y] };
      }
      if (profileView !== "side" || !["lie_down", "sleep", "wake_up"].includes(action)) return null;
      const name = rotateBack > 60 ? "lie" : action === "wake_up" && rotateBack > 12 && rotateBack < 44 ? "sit_up" : null;
      const art = posed.get(name);
      if (!art) return null;
      const { view } = art;
      const [heelX, heelY] = view.contacts.heels;
      const shift = view.placement?.shift ?? (name === "sit_up" ? -14 : 0);
      const y = floor - heelY - 4;
      const width = ((view.placement?.heelTarget ?? 118) - shift) / heelX;
      const mix = name === "lie" ? fade((rotateBack - 71) / 10)
        : fade(Math.min((rotateBack - 17) / 8, (38 - rotateBack) / 8));
      const alignment = name === "lie" ? fade((rotateBack - 60) / 16)
        : fade(Math.min((rotateBack - 12) / 9, (44 - rotateBack) / 10));
      return { ...art, name, shift, y, width, visible: mix >= .5, mix, alignment, point: ([x, py]) => [x * width + shift, py + y] };
    }

    function drawRestArt(mirror) {
      const art = restPlacement(active.view);
      if (!art?.mix) return;
      const { figure, parts, view, full, quarterHeads, width, y, shift } = art;
      if (art.fullSeat) {
        const quarterHead = active.view === "three_quarter" && quarterHeads?.get(mirror);
        show(parts.torso, !!quarterHead);
        show(parts.upperArm, !!quarterHead);
        show(parts.head, false);
        show(full, !quarterHead);
        if (quarterHeads) for (const head of quarterHeads.values()) show(head.node, head === quarterHead);
        if (quarterHead) {
          move(parts.torso, "");
          move(parts.upperArm, `translate(${view.armPivot.join(" ")})`);
          move(quarterHead.node, `translate(${view.headPivot.join(" ")}) scale(${1 / width} 1)`);
          for (const [source, part] of quarterHead.pairedParts) {
            for (const attribute of ["transform", "visibility", "opacity"]) {
              if (source.hasAttribute(attribute)) part.setAttribute(attribute, source.getAttribute(attribute));
              else part.removeAttribute(attribute);
            }
          }
        }
        move(figure, `translate(0 ${y}) scale(${width * mirror} 1)`);
        postureArt = { ...art, renderedHead: quarterHead?.node ?? full, renderedBody: quarterHead ? parts.torso : full };
        presentRestArt();
        return;
      }
      if (full) show(full, false);
      if (art.quarterHeads) for (const head of art.quarterHeads.values()) show(head.node, false);
      for (const part of Object.values(parts)) show(part, true);
      const settle = directed.action === "sleep" ? Math.sin(directed.actionProgress * 2 * Math.PI) : 0;
      const rocker = art.name === "lie" ? 0.6 * settle : 0;
      move(figure, `translate(${shift * mirror} ${y}) scale(${width * mirror} 1)`);
      const [hx, hy] = view.headPivot;
      const [ax, ay] = view.armPivot;
      move(parts.head, `translate(${hx} ${hy + rocker * 0.7}) rotate(${rocker})`);
      move(parts.upperArm, `translate(${ax} ${ay}) rotate(${-rocker})`);
      move(parts.torso, `scale(1 ${1 + 0.003 * settle})`);
      postureArt = art;
      presentRestArt();

      function presentRestArt() {
        figure.removeAttribute("display");
        figure.toggleAttribute("data-rest-dominant", art.visible);
        if (art.mix < 1) {
          restBlend ??= createRestBlend(root, loaders, defs);
          const anchor = (node, point = [0, 0]) => new DOMPoint(...point).matrixTransform(node.getCTM());
          const { heels, hip = [0, 0], handNear, handFar } = view.contacts;
          const heel = soles.L;
          const jointPairs = [[anchor(active.figure), anchor(figure, hip)],
            [anchor(active.headNode), anchor(figure, view.headPivot)],
            [anchor(active.arms.L.upperNode), anchor(figure, view.armPivot)],
            [anchor(active.figure, [heel.x, heel.y]), anchor(figure, heels)]];
          for (const [side, hand] of [["L", handNear], ["R", handFar]]) {
            if (hand) jointPairs.push([anchor(active.arms[side].wrist, [0, 15]), anchor(figure, hand)]);
          }
          if (restBlend.draw(active.figure, figure, art.mix, jointPairs)) {
            show(art.visible ? figure : active.figure, false);
            (art.visible ? active.figure : figure).setAttribute("display", "none");
            return;
          }
        }
        active.figure.setAttribute("display", "none");
      }
    }

    function draw() {
      if (postureArt) {
        postureArt.figure.setAttribute("display", "none");
        postureArt.figure.removeAttribute("data-rest-dominant");
        postureArt.figure.removeAttribute("visibility");
        active.figure.removeAttribute("visibility");
        restBlend?.hide();
        postureArt = null;
        active.figure.removeAttribute("display");
      }
      if (!directed) return drawOne();
      const front = profiles.get("front:1");
      const yaw = directed.ring && Math.abs(directed.yaw) < 111
        ? Math.sign(directed.yaw) * Math.min(62, Math.abs(directed.yaw)) : directed.yaw;
      const available = angleViews(yaw).map(([name, dir, opacity]) => ({
        profile: profiles.get(name + ":" + (name === "back" ? 1 : dir)) ?? front,
        dir: name === "front" || name === "back" || !profiles.has(name + ":" + dir) ? 1 : dir,
        opacity,
      }));
      const main = available.reduce((a, b) => a.opacity > b.opacity ? a : b);
      const fitted = rig.motion?.fitContacts && !directed.vehicle;
      const dropLimit = directed.chairPlacement?.weight > .95 ? 0
        : fitted || directed.ring || directed.stagePath ? .35 * sole : rig.motion?.legLength ? .19 * sole : 25;
      let settle = Math.min(dropLimit, project(main.profile, main.dir).pelvisDrop) * directed.scale;
      st.y += settle;
      for (let pass = 0; (fitted || directed.ring || directed.stagePath) && pass < 2; pass++) {
        const drop = Math.min(dropLimit * directed.scale - settle,
          project(main.profile, main.dir).pelvisDrop * directed.scale);
        if (drop <= .01) break;
        settle += drop;
        st.y += drop;
      }
      for (const profile of profiles.values()) profile.figure.setAttribute("display", "none");
      if (crawling) crawling.figure.setAttribute("display", "none");
      activate(main.profile, false);
      active.figure.removeAttribute("display");
      active.figure.removeAttribute("opacity");
      const squash = !directed.ring && available[0].profile !== available.at(-1).profile ? 0.30 * (1 - main.opacity) : 0;
      move(active.figure, `scale(${(1 - squash) * main.dir} 1)`);
      projected = project(active, main.dir);
      st.lean = projected.lean;
      st.head = projected.head;
      pointing = directed.gesture ? anatomicalKey(active.view, directed.gesture) : undefined;
      drawOne();
      drawRestArt(main.dir);
      st.y -= settle;
      return actor;
    }

    const actor = {
      kind: isBaby || rig.kind === "adult" || rig.kind === "elder" ? "person" : "kid",
      name, look: rig.id, spec, root,
      get headNode() { return postureArt?.renderedHead ?? postureArt?.parts.head ?? active.headNode; },
      get bodyNode() { return postureArt?.renderedBody ?? postureArt?.parts.torso ?? active.bodyNode; },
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
        if (directed) {
          directed = projected = null;
          for (const profile of profiles.values()) profile.figure.setAttribute("display", "none");
          activate(standing);
          standing.figure.removeAttribute("display");
          standing.figure.removeAttribute("opacity");
          standing.figure.removeAttribute("transform");
        }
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
              const wave = waveGesture(p, 1);
              values["arm" + side] = lerp(rest["arm" + side], sign * (90 + wave.waveElevation), wave.waveLift);
              const fore = 180 - Math.atan(wave.waveSweep) / turn;
              values["elbow" + side] = lerp(8, -(fore - 90 - wave.waveElevation), wave.waveBend);
              values["wrist" + side] = sign * wave.waveWrist * wave.waveBend;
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
        (held[side] ??= []).push(handle);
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
        if (paddle) (boat?.paddleLayer?.(actor) ?? boat?.rowing ?? home).appendChild(paddle.over);
      },
      box() { return root.getBBox(); },
      legFrame() { return director?.tracks.get(actor)?.rig.snapshot(); },
      armFrame() {
        const point = (node, x = 0, y = 0) => {
          const p = new DOMPoint(x, y).matrixTransform(node.getCTM());
          return [p.x, p.y];
        };
        return { view: active.view, arms: Object.fromEntries(SIDES.map((side) => {
          const a = arms[side];
          return [side, { shoulder: point(a.upperNode), elbow: point(a.fore), wrist: point(a.wrist) }];
        })) };
      },
    };
    const sole = Math.max(...Object.values(standing.leg).map((l) => l.pivot[1] + l.upper + l.sole[1]));
    const bodyWidth = () => {
      const [left, right] = SIDES.map((key) => standing.arms[key].pivot[0]);
      return (Math.abs(left - right) + 28) * z * st.s;
    };
    let base, babyFloor;
    director?.attach(actor, {
      sole, scale: z, baby: !!isBaby, fitContacts: rig.motion?.fitContacts, gaitSizing: gaitSizing(rig.motion?.legLength
        ? Object.values(profiles.get("side:1")?.leg ?? standing.leg).reduce((sum, leg) =>
          sum + leg.upper + Math.hypot(...(leg.shoe?.ankle ?? leg.sole)), 0) / 2
        : undefined, rig.motion?.gait), base: () => { base = { ...st }; return base; },
      bodyWidth,
      depth: () => directed?.floor ?? babyFloor ?? st.y + sole * z * st.s,
      stagePoint: () => ({ x: st.x, y: directed?.floor ?? babyFloor ?? st.y + sole * z * st.s }),
      playBaby(action, phase, x, floor, flip) {
        for (const arm of Object.values(standing.arms)) {
          const node = arm.split ? arm.fore : arm.upperNode;
          if (arm.layerSlot.nextSibling !== node) arm.layerSlot.after(node);
        }
        actor.pose(action, phase, .92).set({ x, y: 0, flip });
        if (action === "clap") {
          const spread = 6 + 34 * (1 - Math.cos(phase * Math.PI * 2)) / 2;
          for (const key of SIDES) {
            const sign = key === "L" ? -1 : 1;
            const handAngle = sign * 94;
            const sprite = active.data.sprites["hand" + key];
            const [dx, dy] = rotate([sprite.x + sprite.width * .50, sprite.y + sprite.height * .69], handAngle);
            aim[key] = { x: sign * spread - dx, y: -112 - dy, bend: -sign, handAngle };
            const arm = active.arms[key];
            active.headNode.before(arm.split ? arm.fore : arm.upperNode);
          }
          draw();
        }
        const frame = home.getCTM().inverse();
        const parts = [...active.figure.querySelectorAll("image[data-rig-part]")]
          .filter((part) => !part.closest('[display="none"], [visibility="hidden"], [opacity="0"]'));
        const bottom = Math.max(...parts.map((part) => {
          const bounds = part.getBBox(), m = frame.multiply(part.getCTM());
          return m.f + Math.max(m.b * bounds.x, m.b * (bounds.x + bounds.width)) +
            Math.max(m.d * bounds.y, m.d * (bounds.y + bounds.height));
        }));
        actor.set({ y: floor - bottom });
        babyFloor = floor;
      },
      handSockets(order, yaw) {
        const frame = home.getCTM().inverse().multiply(active.torso.getCTM());
        const scale = Math.hypot(frame.a, frame.b);
        const sockets = SIDES.map((key) => {
          const arm = active.arms[key], sprite = active.data.sprites["hand" + key];
          const [x, y] = arm.pivot;
          return { key, x: frame.a * x + frame.c * y + frame.e, y: frame.b * x + frame.d * y + frame.f,
            reach: (1.09 * (arm.upper + arm.lower) + sprite.height * .55) * scale };
        }).sort((a, b) => a.x - b.x || (yaw < 0 ? -1 : 1) * a.key.localeCompare(b.key));
        return order.map((side) => sockets[side === "left" ? 0 : 1]);
      },
      apply(state) {
        directed = state;
        const p = state.pose, localScale = state.scale / z;
        if (boat !== state.vehicle) {
          actor.mountBoat(state.vehicle);
          if (boat) (boat.actorLayer?.(actor) ?? boat.inside).appendChild(root);
          else home.insertBefore(root, homeSlot.nextSibling);
        }
        Object.assign(st, base, {
          x: state.x + (p.pelvisX + p.pelvisForward * Math.sin(state.yaw * turn)) * state.scale,
          y: state.y + p.pelvisY * state.scale,
          s: localScale, hop: p.lift * z, flip: false, rot: base.rot + (state.action === "swim" ? p.recline : 0), sit: !!boat,
        });
        if (state.floorStyle && p.matFeet > 0) {
          const sprite = posed.get("sit_up")?.view.sprites.full;
          const hipHeight = sprite ? Math.max(12, sprite.y + sprite.height - 2) : 19;
          st.y = lerp(st.y, state.floor - hipHeight * state.scale, fade((p.matFeet - .25) / .75));
        }
        if (state.floorStyle === "kneel") {
          const phase = state.fromFloor ? 1 - state.actionProgress : state.actionProgress;
          const bones = profiles.get("side:1")?.leg ?? standing.leg;
          const height = Math.min(bones.L.upper, bones.R.upper) * .80 + 14;
          st.y = lerp(st.y, state.floor - height * state.scale, fade((phase - .40) / .60));
        }
        if (rig.motion?.frontToeRaise && Math.abs(state.yaw) < 22.5 && state.action === "touch_toes")
          st.y -= rig.motion.frontToeRaise * state.scale * Math.sin(Math.min(1, state.actionProgress / 0.24, (1 - state.actionProgress) / 0.28) * Math.PI / 2);
        propSide = null;
        aim = {};
        lip = undefined;
        breath = 0;
        rowState = null;
        rowing = state.row ? { phase: cycle(state.row.phase), side: "R", options: state.row } : null;
        draw();
      },
      refresh() {
        if (!directed?.vehicle) return;
        const boarding = directed.boarding;
        if (boarding) {
          const [x, y] = boat.localPoint(boarding.worldX, boarding.worldY);
          const localX = lerp(x, boarding.seatX, boarding.amount), localY = lerp(y, boarding.seatY, boarding.amount);
          st.x += localX - directed.x;
          st.y += localY - directed.y;
          directed.x = localX;
          directed.y = localY;
        }
        draw();
      },
      attachProp(node, direction) {
        propSide = handKey(active, projected?.mirror ?? 1, direction);
        arms[propSide].prop.appendChild(node);
        draw();
      },
      snapshot() {
        const defined = !!directed;
        const frame = home.getCTM()?.inverse(), rootMatrix = root.getCTM(), plateMatrix = active.figure.getCTM();
        const m = frame && rootMatrix ? frame.multiply(rootMatrix) : null;
        const local = frame && plateMatrix ? frame.multiply(plateMatrix) : null;
        const [x, y] = m ? [m.e, m.f] : [st.x, st.y - st.hop * st.s];
        const yaw = defined ? directed.yaw * (st.flip ? -1 : 1) : st.flip ? -0.01 : 0;
        const feet = Object.fromEntries(Object.entries(soles).map(([key, p]) => {
          const world = ([x, y]) => [local.a * x + local.c * y + local.e, local.b * x + local.d * y + local.f];
          return [key, local ? { ...p, x: world([p.x, p.y])[0], y: world([p.x, p.y])[1],
            anchorX: world([p.x - p.rollOffset, p.y])[0], hip: world(p.hip), joint: world(p.joint), anklePoint: world(p.anklePoint) } : p];
        }));
        const visiblePlates = [...profiles.values(), ...posed.values()].filter(({ figure }) => figure.getAttribute("display") !== "none"
          && Number(figure.getAttribute("opacity") ?? 1) > 0.01);
        const contacts = Object.entries(projected?.targets ?? {}).filter(([, goal]) => goal.kind && (goal.required || goal.weight > 0.97))
          .map(([key, goal]) => {
            const wrist = frame.multiply(arms[key].wrist.getCTM());
            const torso = frame.multiply(active.torso.getCTM());
            const target = new DOMPoint(...goal.point).matrixTransform(torso);
            const distance = (offset) => {
              const point = new DOMPoint(...offset).matrixTransform(wrist);
              return Math.hypot(point.x - target.x, point.y - target.y);
            };
            const palm = new DOMPoint(...goal.palm).matrixTransform(wrist);
            return { kind: goal.kind, key, link: goal.link, x: palm.x, y: palm.y,
              error: Math.min(distance(goal.palm), distance(goal.tip)) };
          });
        const partCounts = new Map(), overlappedParts = new Set();
        for (const node of root.querySelectorAll("[data-rig-part]")) {
          if (node.closest('[display="none"], [visibility="hidden"], [opacity="0"]')) continue;
          const part = node.dataset.rigPart;
          partCounts.set(part, (partCounts.get(part) ?? 0) + 1);
          if (partCounts.get(part) > 1 || node.closest('[opacity]:not([data-look]):not([opacity="1"])')) overlappedParts.add(part);
        }
        const fullPose = postureArt?.fullSeat;
        return { x, y, yaw, width: st.s * z, view: active.view, turning: directed?.turning || directed?.transition,
          gait: directed?.gait, moveId: directed?.moveId, feet: fullPose ? {} : feet, jump: directed?.jump,
          lateralViews: profiles.has("side:1") || profiles.has("three_quarter:1"),
          lift: directed?.jump ? directed.y + directed.pose.pelvisY * directed.scale - y : st.hop * st.s, directed: defined,
          action: directed?.action, vehicle: boat, sit: st.sit, row: rowState, contacts, visiblePlates: visiblePlates.length,
          groupPlacement: directed?.groupPlacement, floor: directed?.floor, coreWidth: bodyWidth(),
          seat: directed?.chair, chairPlacement: directed?.chairPlacement, progress: directed?.actionProgress,
          requiredContacts: directed?.contacts.filter(({ required }) => required).map(({ kind }) => kind),
          overlappedParts: [...overlappedParts], poseView: postureArt?.figure.dataset.poseView,
          rigidAngle: m ? Math.atan2(-m.c, m.d) / turn : st.rot,
          visible: st.opacity > 0.18 && root.isConnected };
      },
    });
    actors.push(actor);
    if (isBaby || rig.sourceRest) return actor.pose(isBaby ? posture : "idle", 0, 0);
    return draw();
  };
}
