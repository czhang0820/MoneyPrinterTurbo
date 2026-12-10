const delta = (a, b) => Math.abs(((b - a + 540) % 360) - 180);
const direction = (dx, dy) => Math.atan2(dx, dy) * 180 / Math.PI;

export function physicsIssues(director, { before, now, after, t, dt }, note) {
  const stamp = `t=${t.toFixed(2)}s`;
  const report = (name, message) => note(`${stamp} ${name} ${message}`);
  const rowers = new Map(), teams = new Map(), ringGrips = new Map(), chairOwners = new Map();
  for (const [actor, state] of now) {
    if (!state.visible) continue;
    const name = `角色「${actor.name}」`;
    const l = before.get(actor), r = after.get(actor);
    if (state.visiblePlates > 1) report(name, "同一时刻多个视角叠加，请只显示一套位图");
    if (state.overlappedParts?.length) report(name, `位图部件叠加或半透明（${state.overlappedParts.join("、")}）`);
    if ((state.directed || state.vehicle) && state.action !== "swim" && delta(state.rigidAngle ?? 0, 0) > 25) {
      report(name, `整体刚体旋转 >25°（${state.rigidAngle.toFixed(1)}°），请从髋部和躯干分段运动`);
    }
    for (const kind of state.requiredContacts ?? []) {
      if (new Set(state.contacts.filter((contact) => contact.kind === kind).map(({ key }) => key)).size !== 2) {
        report(name, `${kind} 拍缺少双手接触测量`);
      }
    }
    for (const { kind, key, error, link, x, y } of state.contacts) {
      const limits = { head: 15, shoulders: 15, knees: 15, toes: 15, mouth: 22, wash: 24 };
      if (limits[kind] && error > limits[kind]) report(name, `${key} 手没碰到 ${kind}（差 ${error.toFixed(1)} px）`);
      if (link) {
        const pair = ringGrips.get(link) ?? [];
        pair.push({ x, y });
        ringGrips.set(link, pair);
      }
    }
    if (state.seat?.aligned && state.action === "sit_chair" && state.progress >= .99) {
      const previous = chairOwners.get(state.seat);
      if (previous) report(`${previous}、${name}`, "坐到了同一张椅子上");
      chairOwners.set(state.seat, name);
      if (Math.hypot(state.x - state.chairPlacement.hipX, state.y - state.chairPlacement.hipY) > 8)
        report(name, "臀部没有落在椅面上");
    }
    const dx = r.x - l.x, dy = r.y - l.y;
    if (state.gait && !state.turning && !state.vehicle && Math.abs(dx) > 3) {
      const heading = direction(dx, dy);
      if (state.lateralViews !== false && Math.abs(dx) > Math.abs(dy) * 0.70 &&
          (state.view === "front" || state.view === "back")) {
        report(name, "横向移动时正对或背对屏幕，请用侧面或 3/4 视角朝前走");
      }
      if (delta(state.yaw, heading) > 104) report(name, "正在倒着走，身体朝向和移动方向相反");
      if (state.moveId != null) {
        const team = teams.get(state.moveId) ?? [];
        team.push({ name, heading, yaw: state.yaw });
        teams.set(state.moveId, team);
      }
    }
    if (!state.vehicle && !state.turning) for (const [key, foot] of Object.entries(state.feet)) {
      if (state.directed && (foot.knee < -4 || foot.knee > 155)) report(name, `${key} 膝盖反折或弯曲过度`);
      if (foot.kneeLimit && foot.knee > foot.kneeLimit + 0.02) {
        report(name, `${key} 支撑膝弯 ${foot.knee.toFixed(1)}°，超过 ${foot.kneeLimit}°`);
      }
      if (foot.expected == null) continue;
      const wall = Math.max(7, state.width * 7);
      const gap = foot.y - foot.expected;
      if (gap > wall) report(name, `${key} 脚陷入地面，请让鞋底踩在地面高度`);
      if ((foot.stance || foot.grounded) && gap < -wall) report(name, `${key} 支撑脚悬空，请调整臀高或步幅`);
      const a = l.feet[key], b = r.feet[key];
      if (foot.preview || !foot.stance || !a?.stance || !b?.stance || a.step !== b.step || l.view !== r.view) continue;
      if (Math.hypot((a.anchorX ?? a.x) - (b.anchorX ?? b.x), a.y - b.y) > Math.max(5, dt * 70 * state.width)) {
        report(name, `${key} 支撑脚打滑，落地到抬脚之间请保持落脚点不变`);
      }
    }
    if (state.gait && !state.turning && ["side", "three_quarter"].includes(state.view)) {
      const overlaps = ({ feet: { L, R } }) => L && R && Math.abs(L.x - R.x) < 11 * state.width
        && Math.abs(L.y - R.y) < 8 * state.width;
      if (overlaps(l) && overlaps(state) && overlaps(r)) report(name, "两脚重叠，请分开落脚和抬脚轨迹");
    }
    if (state.jump && t > state.jump.from + dt && t < state.jump.to - dt) {
      const { from, to, height } = state.jump;
      const error = (sample, at) => {
        const p = (at - from) / (to - from);
        return Math.abs(sample.lift - 4 * height * p * (1 - p));
      };
      if (Math.max(error(l, t - dt), error(state, t), error(r, t + dt)) > Math.max(5, height * 0.09)) {
        report(name, "跳跃轨迹偏离抛物线，请保留起跳速度、重力弧线和落地缓冲");
      }
    }
    if (state.vehicle && !state.sit) report(name, "站在船里或车里，请先坐到座位上");
    if (state.vehicle && state.row) {
      if (state.row.canoe && !state.row.outside) report(name, "桨穿过船壳，检查桨在船舷外侧的图层");
      const group = rowers.get(state.vehicle) ?? [];
      group.push({ name, dir: state.row.dir });
      rowers.set(state.vehicle, group);
      if (state.directed && (state.lateralViews !== false && !["side", "three_quarter"].includes(state.view)
        || delta(state.yaw, state.row.dir * 90) > 45)) {
        report(name, "划船时请侧身就座，脸和身体朝船头");
      }
      if (l.row && r.row) {
        const boatDx = r.row.boatX - l.row.boatX;
        const bladeDx = r.row.bladeX - r.row.boatX - (l.row.bladeX - l.row.boatX);
        const travel = Math.abs(boatDx) > 2 ? Math.sign(boatDx) : state.vehicle.bow;
        if (Math.abs(boatDx) > 2 && state.row.dir !== travel
          || state.row.drive && state.row.immersed && l.row.drive && r.row.drive && bladeDx * travel > 4) {
          report(name, "划水方向与船前进方向不相反，请把入水桨叶从船头推向船尾");
        }
      }
    }
  }
  for (const [link, pair] of ringGrips) {
    if (pair.length !== 2) report(link, "牵手缺少一个相邻握点");
    else {
      const distance = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
      if (distance > 12) report(link, `相邻手掌没有牵住（差 ${distance.toFixed(1)} px）`);
    }
  }
  const formation = [...now].filter(([, state]) => state.visible && state.groupPlacement && !state.seat);
  formation.forEach(([actor, a], i) => {
    for (const [other, b] of formation.slice(i + 1)) {
      const width = (a.coreWidth + b.coreWidth) / 2;
      if (Math.hypot(a.x - b.x, (a.floor - b.floor) * 1.7) < width * .83)
        report(`「${actor.name}」和「${other.name}」`, "队形站位重叠，请拉开脚下距离");
    }
  });
  for (const group of rowers.values()) {
    if (new Set(group.map(({ dir }) => dir)).size > 1) report("同船角色", "有人反向划桨，请统一划水方向");
  }
  for (const group of teams.values()) {
    if (group.some((a) => group.some((b) => delta(a.heading, b.heading) > 120 || delta(a.yaw, b.yaw) > 120))) {
      report("队形", "齐步走有人反向，请统一行进和身体朝向");
    }
  }
  for (const { a, b, start, end, kind } of director.contacts) {
    if (kind === "walk" || t < start + 0.24 || t > end - 0.24) continue;
    const sa = now.get(a), sb = now.get(b);
    if (!sa?.visible || !sb?.visible || Math.abs(sb.x - sa.x) < 16) continue;
    const toward = Math.sign(sb.x - sa.x) * 90;
    if (delta(sa.yaw, toward) > 67 || delta(sb.yaw, -toward) > 67) {
      report(`「${a.name}」和「${b.name}」`, "对话或牵手时没有面对面，请分别转向对方");
    }
  }
  for (const { prop, placement, events } of director.items.values()) {
    if (!placement || placement.floating || events.some(({ time }) => time <= t) || !prop.g.isConnected || !director.hasGround) continue;
    const bounds = prop.g.getBBox();
    const gap = director.groundAt(placement.x) - (placement.y + (bounds.y + bounds.height) * placement.s);
    if (gap > 22) report("道具", "已脱手却悬空，请交给接收角色或放回地面");
  }
}

export function checkStrokes(director, sample, duration, note) {
  for (const { boat, programs, auditHull } of director.boats) {
    if (!auditHull) continue;
    for (const { t0, t1, period, dir } of programs) {
      const start = Math.max(0, t0), end = Math.min(duration, t1);
      if (end <= start) continue;
      const count = Math.ceil((end - start) / period * 12), rowers = new Map();
      let first, last, badDraft = 0;
      for (let i = 0; i <= count; i++) {
        const t = start + (end - start - 0.0001) * i / count;
        const states = sample(t);
        const [x] = boat.worldPoint(0, 0);
        first ??= x;
        last = x;
        if (boat.draftAt() < 0.23 || boat.draftAt() > 0.36) badDraft++;
        for (const [actor, { vehicle, row }] of states) {
          if (vehicle !== boat || !row) continue;
          rowers.set(actor, Math.max(rowers.get(actor) ?? -Infinity, row.depth));
        }
      }
      const stamp = `t=${start.toFixed(2)}–${end.toFixed(2)}s`;
      if (badDraft) note(`${stamp} 船没有正确吃水，${badDraft} 帧未遮住约 1/4 到 1/3 船壳`);
      if ((last - first) * dir < Math.min(26, 14 * (end - start))) note(`${stamp} 划桨期间船不前进`);
      for (const [actor, depth] of rowers) {
        if (depth < 4) note(`${stamp} 角色「${actor.name}」的桨叶从不入水`);
      }
    }
  }
}
