const TURN = Math.PI * 2;

export function shortestArmTurn(from, to) {
  const delta = (to - from) % TURN;
  // Inputs separated by exactly a half turn always start in the positive direction.
  if (Math.abs(Math.abs(delta) - Math.PI) < 1e-10) return Math.PI;
  if (delta > Math.PI) return delta - TURN;
  if (delta < -Math.PI) return delta + TURN;
  return delta;
}

export function advanceArmAim(arm, targetYaw, targetPitch, maxStep, follow, deadZone) {
  const turn = shortestArmTurn(arm.aimYaw, targetYaw);
  const tilt = targetPitch - arm.aimPitch;
  const distance = Math.hypot(turn, tilt);
  if (distance <= deadZone) return;
  const step = Math.min((distance - deadZone) * follow, maxStep) / distance;
  arm.aimYaw = (arm.aimYaw + turn * step) % TURN;
  arm.aimPitch += tilt * step;
}
