import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { fighterPosition, RING } from './physics.js';
import { clampViewPitch } from './input.js';
import { firstPersonPosition } from './aim.js';

const UP = new Vector3(0, 1, 0);
const VIEW_EDGE = RING - 0.32;
const TARGET_HEIGHT = new Vector3(0, 0.46, 0);
const FIRST_PERSON_FOV = 74;
export const SCENE_FOV = 63;

export function updateViewFov(camera, firstPersonWeight = 0) {
  const fov = SCENE_FOV + (FIRST_PERSON_FOV - SCENE_FOV) * firstPersonWeight;
  if (camera.fov === fov) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

function keepInside(position) {
  position.x = Math.max(-VIEW_EDGE, Math.min(VIEW_EDGE, position.x));
  position.z = Math.max(-VIEW_EDGE, Math.min(VIEW_EDGE, position.z));
  position.y = Math.max(0.35, Math.min(5.45, position.y));
  return position;
}

function pickOffset(player, opponent, yaw) {
  const behind = new Vector3(0, 0, 1).applyAxisAngle(UP, yaw);
  const opponentDirection = opponent.clone().sub(player).setY(0).normalize();
  let bestScore = -Infinity;
  let bestOffset;
  // Prefer a rear angle, but use a side of the ring when there is a wall behind the player.
  for (const angle of [0.34, -0.34, 0.96, -0.96, 1.64, -1.64, Math.PI]) {
    const direction = behind.clone().applyAxisAngle(UP, angle);
    const candidate = keepInside(player.clone().addScaledVector(direction, 4.1).add(new Vector3(0, 2.25, 0)));
    const offset = candidate.clone().sub(player).setY(0);
    const distance = offset.length();
    const facingOpponent = opponentDirection.dot(offset.clone().normalize());
    const span = player.clone().sub(candidate).angleTo(opponent.clone().sub(candidate));
    const score = distance - 0.32 * Math.abs(angle) - 1.6 * Math.max(0, facingOpponent) - 1.4 * span;
    if (score > bestScore) {
      bestScore = score;
      bestOffset = offset;
    }
  }
  return bestOffset.setY(2.25);
}

export function createCombatCamera() {
  const firstRotation = new Quaternion();
  const chaseRotation = new Quaternion();
  const chase = new Vector3();
  const focus = new Vector3();
  const aim = new Matrix4();
  let offset;
  let progress = 0;

  function chaseTarget(player, cpu) {
    // Weight the two viewing directions so the closer fighter cannot push the other out of frame.
    const toPlayer = player.clone().add(TARGET_HEIGHT).sub(chase).normalize();
    const toCpu = cpu.clone().add(TARGET_HEIGHT).sub(chase).normalize();
    return toPlayer.multiplyScalar(0.57).addScaledVector(toCpu, 0.43).normalize().multiplyScalar(5).add(chase);
  }

  function update(camera, player, cpu, input, dt, time, shake) {
    const playerPosition = fighterPosition(player);
    const cpuPosition = cpu ? fighterPosition(cpu) : playerPosition;
    const knockback = player.knockback;
    const chasing = player.phase === 'launch' && knockback?.large;
    if (chasing && !offset) {
      offset = pickOffset(playerPosition, cpuPosition, input.yaw);
      chase.copy(keepInside(playerPosition.clone().add(offset)));
      focus.copy(chaseTarget(playerPosition, cpuPosition));
    }
    progress = chasing ? Math.min(1, progress + dt / 0.22) : Math.max(0, progress - dt / 0.36);
    const blend = progress * progress * (3 - 2 * progress);
    updateViewFov(camera, 1 - blend);
    const bump = knockback?.large === false ? 0 : shake * (1 - blend) * 0.043;
    firstPersonPosition(playerPosition, player.stats?.size[1] ?? 1, RING, camera.position);
    camera.position.x += Math.sin(time * 88) * bump;
    camera.position.y += Math.cos(time * 71) * bump;
    keepInside(camera.position);
    const pitch = clampViewPitch(input.pitch + Math.sin(time * 63) * bump);
    firstRotation.setFromEuler(new Euler(pitch, input.yaw,
      Math.sin(time * 91) * bump, 'YXZ'));
    camera.quaternion.copy(firstRotation);
    if (blend > 0) {
      const desired = playerPosition.clone().add(offset);
      if (knockback) {
        const travel = playerPosition.distanceTo(knockback.origin);
        const margin = Math.min(0.9, travel * 0.27);
        desired.addScaledVector(offset, margin / 4.1);
      }
      keepInside(desired);
      // Keep some camera distance after a wall rebound, even if the chase reaches the boundary.
      if (Math.hypot(desired.x - playerPosition.x, desired.z - playerPosition.z) < 1.45) {
        desired.x += Math.sign(-playerPosition.x || 1) * 1.65;
        desired.z += Math.sign(-playerPosition.z || 1) * 1.65;
        keepInside(desired);
      }
      chase.lerp(desired, 1 - Math.exp(-dt * 3.5));
      focus.lerp(chaseTarget(playerPosition, cpuPosition), 1 - Math.exp(-dt * 7));
      chaseRotation.setFromRotationMatrix(aim.lookAt(chase, focus, UP));
      camera.position.lerp(chase, blend);
      camera.quaternion.slerp(chaseRotation, blend);
    } else if (!chasing) {
      offset = undefined;
    }
    return blend;
  }

  return {
    update,
    reset() { progress = 0; offset = undefined; },
  };
}
