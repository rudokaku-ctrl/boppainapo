import { Euler, Vector3 } from 'three';
import { clampViewPitch } from './input.js';

export function firstPersonPosition(position, height, ring, target = new Vector3()) {
  const limit = ring - 0.32;
  return target.set(position.x, position.y + 1.045 * height, position.z)
    .clamp({ x: -limit, y: 0.35, z: -limit }, { x: limit, y: 5.45, z: limit });
}

// The center ray of a symmetric perspective camera is independent of FOV and aspect ratio.
export function centerAimDirection(yaw, pitch) {
  return new Vector3(0, 0, -1).applyEuler(new Euler(clampViewPitch(pitch), yaw, 0, 'YXZ'));
}

export function directionToAim(origin, point, forward, minDistance = 0.36) {
  const direction = point.clone().sub(origin);
  return direction.lengthSq() < minDistance ** 2 || direction.dot(forward) <= 0
    ? forward.clone() : direction.normalize();
}
