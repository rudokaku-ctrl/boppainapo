export const GAME_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space']);

export function readControls(keys, buttons, jump, yaw, pitch) {
  return {
    z: Number(keys.has('KeyW')) - Number(keys.has('KeyS')),
    held: [keys.has('KeyA') || buttons[0], keys.has('KeyD') || buttons[1]],
    jump, yaw, pitch,
  };
}
