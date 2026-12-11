import { MathUtils, Vector3 } from 'three';
import { armTravelRate, RING } from './physics.js';

export const SNAPSHOT_INTERVAL = 32;
export const INPUT_INTERVAL = 25;
const LIMIT = RING - 0.23;

export function predictArm(points, arm, fighter, input, serverInput) {
  if (fighter.phase !== 'ready' || fighter.guardStunned || fighter.special || !input || !serverInput
    || arm.grip || arm.planted || arm.untangling || arm.dashAttack === 'return'
    || ((fighter.clinchBlend > 0 || fighter.wallArmBlend > 0) && !arm.dashAttack)) {
    return arm.extension;
  }
  const index = arm.side < 0 ? 0 : 1;
  const extending = input.held[index];
  const change = extending === serverInput.held[index] ? 0
    : 0.07 * armTravelRate(fighter.stats, extending, arm.impactLevel);
  const extension = MathUtils.clamp(arm.extension + change, 0, 1);
  if (extension === arm.extension) return extension;
  // Predict reach along the confirmed arm axis. Only the host steers its angle.
  const shoulder = arm.anchor.clone().applyQuaternion(fighter.body.rotation()).add(fighter.body.translation());
  const forward = new Vector3().subVectors(points.at(-1), shoulder).normalize();
  points.forEach((point, index) => {
    const fraction = (index + 1) / points.length;
    point.addScaledVector(forward, fraction * (extension - arm.extension) * 1.85 * fighter.stats.reach * arm.reachScale);
    point.x = MathUtils.clamp(point.x, -LIMIT, LIMIT);
    point.z = MathUtils.clamp(point.z, -LIMIT, LIMIT);
    if (arm.floorContactEnabled) {
      point.y = Math.max(index === points.length - 1 ? 0.285 * fighter.stats.armWidth * arm.fistScale : 0.12, point.y);
    }
  });
  return extension;
}
