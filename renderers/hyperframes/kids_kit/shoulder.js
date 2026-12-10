import { meshAxis, paintMesh, paintSurface } from "./paint_mesh.js";

const turn = Math.PI / 180;
const ease = (value) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const columns = meshAxis(18), rows = meshAxis(22);
export const makeShoulders = (parent) => paintSurface(parent, "shoulders");

export function drawShoulders(surface, image, sprite, joints) {
  const offsets = joints.map(({ angle, a }) => {
    const d = ((angle - a.upperRest + 540) % 360) - 180;
    const raised = ease((Math.abs(d) - 12) / 100);
    return { x: a.pivot[0], y: a.pivot[1], raised, dx: -Math.sin(angle * turn) * raised };
  });
  if (!image?.naturalWidth || !offsets.some(({ raised }) => raised > .001)) {
    surface.layer.setAttribute("display", "none");
    return false;
  }
  const pose = offsets.flatMap(({ raised, dx }) => [raised, dx]);
  if (!surface.pose?.every((value, i) => value === pose[i])) {
    surface.pose = pose;
    const center = sprite.x + sprite.width / 2, width = sprite.width / 2;
    paintMesh(surface, image, columns, rows, (u, v) => {
      const x = sprite.x + sprite.width * u, y = sprite.y + sprite.height * v;
      let dx = 0, dy = 0;
      for (const joint of offsets) {
        const side = Math.sign(joint.x - center) || 1;
        const outside = ease((x - center) * side / Math.max(12, width * .76));
        const height = y - joint.y;
        const shoulder = (1 - ease(Math.abs(height + 3) / 27)) * outside;
        const armpit = (1 - ease(Math.abs(height - 24) / 37)) * outside;
        dx += shoulder * joint.dx * 4 + armpit * (joint.dx * 5 - side * joint.raised * 3);
        dy -= shoulder * joint.raised * 4 + armpit * joint.raised * 10;
      }
      return [x + dx, y + dy];
    });
  }
  surface.layer.removeAttribute("display");
  return true;
}
