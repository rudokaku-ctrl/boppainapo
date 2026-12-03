import { MathUtils, Quaternion, Vector3 } from 'three';
import { fighterPosition, fighterRotation, RING, STEP } from './physics.js';

const CAPTURE_INTERVAL = 2 * STEP;
const IMPACT_HOLD = 0.15;
const TITLE_HOLD = 0.83;
const vector = ({ x, y, z }) => new Vector3(x, y, z);
const UP = new Vector3(0, 1, 0);

function captureFighterPose(fighter) {
  return {
    position: fighterPosition(fighter), rotation: fighterRotation(fighter),
    leaves: fighter.leaves.clone(), grounded: fighter.grounded, wobble: fighter.wobble, landing: fighter.landing,
    arms: fighter.arms.map(arm => arm.links.map(part => vector(part.link.translation()))),
  };
}

function blendPose(a, b, weight) {
  return {
    position: a.position.clone().lerp(b.position, weight), rotation: new Quaternion().slerpQuaternions(a.rotation, b.rotation, weight),
    leaves: a.leaves.clone().lerp(b.leaves, weight), grounded: weight < 0.5 ? a.grounded : b.grounded,
    wobble: MathUtils.lerp(a.wobble, b.wobble, weight), landing: MathUtils.lerp(a.landing, b.landing, weight),
    arms: a.arms.map((arm, i) => arm.map((point, j) => point.clone().lerp(b.arms[i][j], weight))),
  };
}

export function createKnockoutReplay(match) {
  const hit = match.knockout;
  const frames = [match.fighters.map(captureFighterPose)];
  const count = hit.launched ? 43 : 31;
  for (let i = 0; i < count; i++) {
    match.advanceKnockout();
    match.advanceKnockout();
    frames.push(match.fighters.map(captureFighterPose));
  }
  return playKnockout(hit, frames);
}

export function playKnockout(hit, frames) {
  const count = frames.length - 1;
  const speed = hit.launched ? 0.44 : 0.52;
  const shotLength = IMPACT_HOLD + count * CAPTURE_INTERVAL / speed;
  const titleAt = shotLength * 2;
  const direction = (hit.flightDirection ?? hit.direction).clone().setY(0).normalize();
  if (direction.lengthSq() < 0.01) direction.copy(frames[0][hit.defender].position).sub(frames[0][hit.attacker].position).setY(0).normalize();
  if (direction.lengthSq() < 0.01) direction.set(0, 0, -1);
  const side = direction.clone().cross(UP);
  const center = frames[0][hit.defender].position.clone().lerp(frames[0][hit.attacker].position, 0.5);
  if (center.dot(side) > 0) side.negate();
  const victim = frames[0][hit.defender].position;
  const face = new Vector3(0, 0, -1).applyQuaternion(frames[0][hit.defender].rotation).setY(0).normalize();
  let alternate;
  let best = -Infinity;
  for (const angle of [-2.0, -1.1, 1.1, 2.0, Math.PI]) {
    const view = side.clone().applyAxisAngle(UP, angle);
    const edge = Math.max(Math.abs(victim.x + view.x * 3), Math.abs(victim.z + view.z * 3));
    const score = view.dot(face) * 0.72 - Math.max(0, edge - RING + 0.55) * 1.30;
    if (score <= best) continue;
    alternate = view;
    best = score;
  }
  let elapsed = 0;
  let currentShot = -1;
  let previousTime = 0;
  return {
    hit, frames, duration: titleAt + TITLE_HOLD, titleAt,
    advance(dt) {
      elapsed = Math.min(elapsed + Math.max(0, dt), titleAt + TITLE_HOLD);
      const shot = elapsed < shotLength ? 0 : 1;
      const rebegun = shot !== currentShot;
      const time = Math.min(count * CAPTURE_INTERVAL, Math.max(0, elapsed - shot * shotLength - IMPACT_HOLD) * speed);
      const index = Math.min(count - 1, Math.floor(time / CAPTURE_INTERVAL));
      const poses = frames[index].map((pose, i) => blendPose(pose, frames[index + 1][i], time / CAPTURE_INTERVAL - index));
      const effectDt = rebegun ? 0 : Math.max(0, time - previousTime);
      currentShot = shot;
      previousTime = time;
      return { poses, shot, hit, side, direction, alternate, time, effectDt, rebegun, title: elapsed >= titleAt,
        complete: elapsed >= titleAt + TITLE_HOLD };
    },
  };
}

export function frameKnockoutCamera(camera, frame) {
  const victim = frame.poses[frame.hit.defender].position.clone();
  const attacker = frame.poses[frame.hit.attacker].position.clone();
  const close = frame.shot === 1;
  const focus = victim.clone().lerp(attacker, close ? 0.17 : 0.47).addScaledVector(UP, 0.43);
  const side = close ? frame.alternate : frame.side.clone().addScaledVector(frame.direction, -0.12).normalize();

  camera.fov = close ? 52 : 55;
  camera.updateProjectionMatrix();
  const halfVertical = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const span = Math.hypot(victim.x - attacker.x, victim.z - attacker.z);
  const desired = Math.max(close ? 3.15 : 4.3, (close ? 1.08 + span * 0.14 : 1.42 + span * 0.52)
    / (halfVertical * Math.min(1.28, camera.aspect)));
  camera.position.copy(focus).addScaledVector(side, desired);
  const limit = RING - 0.28;
  camera.position.x = MathUtils.clamp(camera.position.x, -limit, limit);
  camera.position.z = MathUtils.clamp(camera.position.z, -limit, limit);
  camera.position.y += (close ? 1.18 : 2.10) + (desired - (close ? 3.15 : 4.3)) * 0.62;
  // A corner can shorten the horizontal shot. Raise the camera to preserve framing.
  camera.position.y += Math.max(0, desired - camera.position.distanceTo(focus)) * 0.82;
  camera.lookAt(focus);
}
