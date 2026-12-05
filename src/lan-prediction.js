import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { armTravelRate, RING } from './physics.js';

export const SNAPSHOT_INTERVAL = 32;
export const INPUT_INTERVAL = 25;
const LIMIT = RING - 0.23;
const basis = (yaw, pitch) => new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ'));

export function predictArm(points, arm, fighter, input, serverInput) {
  if (fighter.phase !== 'ready' || fighter.special || !input || !serverInput || arm.grip || arm.planted) return arm.extension;
  const index = arm.side < 0 ? 0 : 1;
  const extending = input.held[index];
  const change = extending === serverInput.held[index] ? 0
    : 0.07 * armTravelRate(fighter.stats, extending, arm.impactLevel);
  const extension = MathUtils.clamp(arm.extension + change, 0, 1);
  const difference = (angle, previous) => MathUtils.clamp(MathUtils.euclideanModulo(angle - previous + Math.PI, Math.PI * 2) - Math.PI, -0.40, 0.40);
  const rotation = basis(serverInput.yaw + difference(input.yaw, serverInput.yaw), serverInput.pitch + difference(input.pitch, serverInput.pitch))
    .multiply(basis(serverInput.yaw, serverInput.pitch).invert());
  const forward = new Vector3(0, 0, -1).applyQuaternion(basis(input.yaw, input.pitch));
  const shoulder = arm.anchor.clone().applyQuaternion(fighter.body.rotation()).add(fighter.body.translation());
  points.forEach((point, index) => {
    const fraction = (index + 1) / points.length;
    point.sub(shoulder).applyQuaternion(rotation).add(shoulder)
      .addScaledVector(forward, fraction * (extension - arm.extension) * 1.85 * fighter.stats.reach);
    point.x = MathUtils.clamp(point.x, -LIMIT, LIMIT);
    point.z = MathUtils.clamp(point.z, -LIMIT, LIMIT);
    point.y = Math.max(index === points.length - 1 ? 0.285 * fighter.stats.armWidth * arm.fistScale : 0.12, point.y);
  });
  return extension;
}
