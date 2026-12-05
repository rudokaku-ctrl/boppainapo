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
      return { poses, shot, hit, side, direction, alternate, time, elapsed, effectDt, rebegun, title: elapsed >= titleAt,
        complete: elapsed >= titleAt + TITLE_HOLD };
    },
  };
}

export function frameKnockoutCamera(camera, frame) {
  const victim = frame.poses[frame.hit.defender].position;
  const attacker = frame.poses[frame.hit.attacker].position;
  const close = frame.shot === 1;
  const focus = victim.clone().lerp(attacker, close ? 0.24 : 0.5).addScaledVector(UP, 0.52);
  const side = close ? frame.alternate : frame.side.clone().addScaledVector(frame.direction, -0.12).normalize();
  const subjects = frame.poses.flatMap(pose => [
    { point: pose.position.clone().addScaledVector(UP, 0.48), radius: 1.02 },
    ...(pose.arms ?? []).flatMap(arm => arm.map(point => ({ point, radius: 0.30 }))),
  ]);
  frameRingShot(camera, { focus, side, subjects, preferredDistance: close ? 3.35 : 4.35,
    preferredPitch: close ? 0.34 : 0.43, fov: close ? 52 : 55 });
}

export function frameRingShot(camera, { focus, side, subjects, preferredDistance, preferredPitch, fov, shake = 0 }) {
  const limit = RING - 0.28;
  focus.x = MathUtils.clamp(focus.x, -limit, limit);
  focus.z = MathUtils.clamp(focus.z, -limit, limit);
  const offset = focus.clone().addScaledVector(side, preferredDistance);
  offset.set(MathUtils.clamp(offset.x, -limit, limit), focus.y, MathUtils.clamp(offset.z, -limit, limit)).sub(focus);
  // Turn inward smoothly when the preferred shot points into a corner.
  const inward = new Vector3(-focus.x, 0, -focus.z).normalize();
  const turnInward = 1 - MathUtils.smoothstep(offset.length(), 0.50, 2.30);
  if (turnInward > 0) {
    const base = offset.lengthSq() > 1e-6 ? offset.normalize() : offset.copy(side);
    const angle = Math.atan2(base.z * inward.x - base.x * inward.z, base.dot(inward));
    base.applyAxisAngle(UP, angle * turnInward);
  }
  offset.normalize();

  const aspect = Math.max(0.2, camera.aspect);
  const vertical = Math.min(Math.tan(MathUtils.degToRad(fov / 2)), 1 / aspect);
  camera.fov = MathUtils.radToDeg(2 * Math.atan(vertical));
  const right = new Vector3().crossVectors(UP, offset).normalize();
  const bounds = subjects.map(({ point, radius }) => ({ point: point.clone().sub(focus), radius }));
  const available = Math.min(...['x', 'z'].map(axis => Math.abs(offset[axis]) > 1e-6
    ? (Math.sign(offset[axis]) * limit - focus[axis]) / offset[axis] : Infinity));
  const direction = new Vector3();
  const viewUp = new Vector3();
  function fit(pitch) {
    direction.copy(offset).multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch));
    viewUp.crossVectors(direction, right);
    let distance = preferredDistance / Math.cos(preferredPitch);
    for (const { point, radius } of bounds) {
      const width = (Math.abs(point.dot(right)) + radius) / (vertical * aspect * 0.91);
      const height = (Math.abs(point.dot(viewUp)) + radius) / (vertical * 0.91);
      distance = Math.max(distance, point.dot(direction) + radius + Math.max(width, height));
    }
    return distance;
  }
  let pitch = preferredPitch;
  let distance = fit(pitch);
  if (distance * Math.cos(pitch) > available) {
    let low = pitch, high = Math.PI / 2;
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2;
      if (fit(middle) * Math.cos(middle) > available) low = middle;
      else high = middle;
    }
    pitch = high;
    distance = fit(pitch);
  }
  camera.position.copy(focus).addScaledVector(direction, distance).addScaledVector(UP, shake);
  camera.lookAt(focus);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
