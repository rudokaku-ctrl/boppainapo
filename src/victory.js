import { MathUtils, Quaternion, Vector3 } from 'three';
import { BODY_Y, RING } from './physics.js';

const TAU = Math.PI * 2;
const UP = new Vector3(0, 1, 0);
const smooth = MathUtils.smoothstep;
const point = (x, y, z) => new Vector3(x, y, z);
const heading = (x, z) => Math.atan2(-x, -z);

// Hand positions are relative to the hip-height root and are sampled into the existing arm meshes.
const dances = {
  'yellow-piner': { duration: 3.35, orbit: 0.76, distance: 4.2, color: 0xffc04c, beats: [0.72, 1.37, 1.99, 2.60],
    finish: [[-0.58, 0.36, -0.53], [0.78, 1.52, -0.12]], lift: 0.04, lean: 0.10,
    move(t) {
      const wave = Math.sin(t * TAU * 1.62);
      const step = Math.cos(t * TAU * 1.62);
      return { x: 0.31 * wave, y: 0.13 * Math.abs(step), yaw: 0.37 * wave, roll: 0.16 * wave,
        legs: [0.27 * step, -0.27 * step], hands: [[-0.90, 0.57 + wave * 0.66, -0.38], [0.90, 0.57 - wave * 0.66, -0.42]] };
    } },
  'green-pple': { duration: 4.05, orbit: -0.90, distance: 5.15, color: 0x99ea70, beats: [1.10, 1.91, 2.73],
    finish: [[-1.70, 0.53, -0.14], [1.62, 1.16, -0.52]], lift: 0.035, lean: 0.06,
    move(t, p) {
      const low = Math.sin(t * 3.9);
      return { x: 0.16 * low, y: 0.052 * low, yaw: TAU * smooth(p, 0.14, 0.86), roll: 0.08 * low, stretch: 0.064 * low,
        legs: [0.19 * low, -0.19 * low], bend: 0.23, hands: [[-1.45, 0.71 + 0.77 * Math.sin(t * 4 - 0.6), -0.28],
          [1.45, 0.76 + 0.77 * Math.sin(t * 4 + 1.6), -0.28]] };
    } },
  'red-palun': { duration: 3.85, orbit: 0.54, distance: 4.72, color: 0xff745c, beats: [0.99, 1.91, 2.85],
    finish: [[-0.75, 0.82, -0.65], [0.75, 0.82, -0.65]], lift: 0.05, lean: 0.12,
    move(t) {
      const wave = Math.sin(t * TAU * 0.54);
      const stomp = Math.abs(Math.cos(t * TAU * 0.54));
      return { x: 0.13 * wave, y: -0.19 * stomp ** 6, yaw: 0.26 * wave, roll: 0.14 * wave, stretch: -0.06 * stomp,
        legs: [0.31 * Math.max(0, wave), 0.31 * Math.max(0, -wave)], hands: [[-0.69, 0.53 - 0.32 * wave, -0.51], [0.69, 0.53 + 0.32 * wave, -0.51]] };
    } },
  'black-papo': { duration: 3.30, orbit: -0.59, distance: 4.04, color: 0xb983ff, beats: [0.65, 1.22, 1.84, 2.46],
    finish: [[-0.51, 0.30, -0.48], [0.36, 0.38, -1.00]], lift: -0.16, lean: -0.27,
    move(t) {
      const phase = t * 1.7;
      const step = (Math.floor(phase) + smooth(phase % 1, 0.10, 0.44)) * Math.PI / 2;
      const dash = Math.sin(step);
      return { x: 0.45 * dash, z: 0.15 * Math.cos(step), y: -0.13 + 0.057 * Math.cos(t * 12), yaw: 0.76 * dash,
        roll: -0.12 * dash, lean: -0.18, legs: [0.23 * dash, -0.23 * dash],
        hands: [[-0.42, 0.39 + 0.20 * dash, -0.56], [0.43, 0.49 - 0.20 * dash, -0.74]] };
    } },
  'white-nappoi': { duration: 4.12, orbit: 0.96, distance: 4.72, color: 0xffe7a3, beats: [0.92, 1.93, 2.96],
    finish: [[-0.77, 0.29, -0.34], [0.42, 1.48, -0.33]], lift: 0.06, lean: 0.04,
    move(t, p) {
      const bloom = Math.sin(t * 2.94 - 0.54) * 0.5 + 0.5;
      return { y: 0.055 + 0.039 * Math.sin(t * 4), yaw: TAU * smooth(p, 0.10, 0.89), roll: 0.065 * Math.sin(t * 3),
        legs: [0.07, -0.07], hands: [[-0.31 - 0.53 * bloom, 0.68 + 0.20 * bloom, -0.65 + 0.38 * bloom],
          [0.31 + 0.53 * bloom, 0.68 + 0.20 * bloom, -0.65 + 0.38 * bloom]] };
    } },
};

export function createVictory({ winner, scores, fighters, hit, poses, facing, reducedMotion = false, perspective = 0, timed = false }) {
  const win = fighters[winner];
  const loser = 1 - winner;
  const dance = dances[win.character.id];
  const impact = hit.point.clone();
  const down = poses[loser];
  const winnerPose = poses[winner];
  const stayInRing = (p, inset) => p.set(MathUtils.clamp(p.x, -RING + inset, RING - inset), p.y,
    MathUtils.clamp(p.z, -RING + inset, RING - inset));
  const origin = stayInRing(impact.clone().setY(BODY_Y * win.stats.size[1]), 1.52);
  const away = origin.clone().sub(down.position).setY(0);
  if (away.lengthSq() < 1.31 ** 2) {
    if (away.lengthSq() < 0.01) away.copy(facing);
    origin.copy(stayInRing(down.position.clone().add(away.setLength(1.31)).setY(origin.y), 1.52));
    if (Math.hypot(origin.x - down.position.x, origin.z - down.position.z) < 1.05) {
      origin.copy(stayInRing(down.position.clone().add(facing.clone().multiplyScalar(1.65)).setY(origin.y), 1.52));
    }
  }
  const front = facing.clone().setY(0).normalize();
  const preferred = front.clone();
  let room = -Infinity;
  for (const offset of [0, 0.57, -0.57, 1.1, -1.1, 1.75, -1.75, Math.PI]) {
    const option = preferred.clone().applyAxisAngle(UP, offset);
    const where = origin.clone().addScaledVector(option, 3.8);
    const edge = Math.max(Math.abs(where.x), Math.abs(where.z));
    const score = -Math.abs(offset) * 0.55 - Math.max(0, edge - RING + 0.5) * 1.8;
    if (score <= room) continue;
    room = score;
    front.copy(option);
  }
  const yaw = heading(front.x, front.z);
  const originalForward = point(0, 0, -1).applyQuaternion(winnerPose.rotation);
  const startYaw = heading(originalForward.x, originalForward.z);
  const fallen = down.position.clone().setY(0.59 * fighters[loser].stats.size[1]);
  const feet = point(0, -1, 0).applyQuaternion(down.rotation).setY(0);
  const downHeading = feet.lengthSq() > 0.14 ? heading(feet.x, feet.z) : yaw + Math.PI * 0.42;
  const floorRotation = new Quaternion().setFromAxisAngle(UP, downHeading)
    .multiply(new Quaternion().setFromAxisAngle(point(1, 0, 0), Math.PI / 2 - 0.08));
  const downRotation = down.rotation.clone().invert().premultiply(floorRotation);
  const floorArms = down.arms.map(arm => arm.map(p => stayInRing(p.clone().sub(down.position)
    .applyQuaternion(downRotation).add(fallen).setY(0.26), 0.26)));
  const result = winner === perspective ? 'YOU WIN' : 'YOU LOSE';
  const finalScores = [...scores];
  const duration = reducedMotion && !timed ? 0.85 : dance.duration;
  let elapsed = 0;

  return { winner, loser, impact, origin, scores: finalScores, result, duration, advance(dt) {
    const previous = elapsed;
    elapsed = Math.min(duration + 0.95, elapsed + Math.max(0, dt));
    const time = Math.min(elapsed, duration);
    const progress = time / duration;
    const settle = smooth(elapsed, 0, 0.45);
    const snap = smooth(progress, 0.80, 1);
    const pose = dance.move(time, progress);
    const motion = (reducedMotion ? 0 : 1) * settle * (1 - snap);
    const position = winnerPose.position.clone().lerp(origin, settle);
    position.add(point((pose.x ?? 0) * motion, (pose.y ?? 0) * motion + dance.lift * snap,
      (pose.z ?? 0) * motion).applyAxisAngle(UP, yaw));
    const turn = Math.atan2(Math.sin(pose.yaw ?? 0), Math.cos(pose.yaw ?? 0));
    const rotation = new Quaternion().setFromAxisAngle(UP, yaw + Math.atan2(Math.sin(startYaw - yaw), Math.cos(startYaw - yaw)) * (1 - settle)
      + turn * motion);
    const arms = pose.hands.map((hand, i) => point(...hand).lerp(point(...dance.finish[i]), snap));
    const winnerFrame = { ...winnerPose, position, rotation, grounded: true, wobble: 0, landing: 0,
      dance: { arms, entry: settle, lean: (pose.lean ?? 0) * motion + dance.lean * snap, roll: (pose.roll ?? 0) * motion,
        stretch: (pose.stretch ?? 0) * motion, legs: pose.legs.map(angle => angle * motion), bend: pose.bend ?? 0.14 } };
    const fall = smooth(elapsed, 0, 0.52);
    const loserFrame = { ...down, position: down.position.clone().lerp(fallen, fall), rotation: down.rotation.clone().slerp(floorRotation, fall),
      grounded: false, wobble: 0, landing: 0, leaves: down.leaves.clone().multiplyScalar(1 - fall),
      arms: down.arms.map((arm, i) => arm.map((p, j) => p.clone().lerp(floorArms[i][j], fall))) };
    const poses = winner === 0 ? [winnerFrame, loserFrame] : [loserFrame, winnerFrame];
    const impactAge = elapsed - duration;
    const beat = reducedMotion ? undefined : dance.beats.find(value => previous < value && elapsed >= value);
    const stomp = win.character.id === 'red-palun' && !reducedMotion
      ? dance.beats.reduce((total, at) => total + (elapsed >= at ? Math.sin((elapsed - at) * 44) * 0.08 * Math.exp(-18 * (elapsed - at)) : 0), 0) : 0;
    return { winner, loser, poses, elapsed, front, color: dance.color, distance: dance.distance,
      angle: reducedMotion ? 0 : dance.orbit * Math.sin(progress * Math.PI), zoom: smooth(progress, 0.72, 1),
      showResult: elapsed >= duration, actions: elapsed >= duration + 0.48, beat, resultBeat: previous < duration && elapsed >= duration,
      shake: stomp + (!reducedMotion && impactAge >= 0 ? Math.sin(impactAge * 60) * 0.10 * Math.exp(-13 * impactAge) : 0) };
  } };
}

export function frameVictoryCamera(camera, frame) {
  const hero = frame.poses[frame.winner].position;
  const down = frame.poses[frame.loser].position;
  const span = Math.hypot(hero.x - down.x, hero.z - down.z);
  const focus = hero.clone().lerp(down, MathUtils.lerp(0.39, 0.035, frame.zoom));
  focus.y = MathUtils.lerp(Math.max(hero.y, down.y) + 0.27, hero.y + 0.72, frame.zoom);
  const orbit = frame.front.clone().applyAxisAngle(UP, frame.angle * (1 - frame.zoom));
  const distance = MathUtils.lerp(Math.max(frame.distance + 0.62, 3.35 + span * 0.70), frame.distance * 0.96, frame.zoom)
    / Math.min(1, Math.max(0.45, camera.aspect / 1.15));
  camera.position.copy(focus).addScaledVector(orbit, distance);
  camera.position.y += MathUtils.lerp(1.95, 0.79, frame.zoom) + frame.shake;
  // Stay above the ropes whenever the KO is near a corner.
  const limit = RING + 0.22;
  camera.position.x = MathUtils.clamp(camera.position.x, -limit, limit);
  camera.position.z = MathUtils.clamp(camera.position.z, -limit, limit);
  camera.fov = MathUtils.lerp(55, 46, frame.zoom);
  camera.updateProjectionMatrix();
  camera.lookAt(focus);
}
