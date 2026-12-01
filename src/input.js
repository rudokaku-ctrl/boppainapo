export const GAME_KEYS = new Set(['KeyA', 'KeyD', 'Space']);

export function readControls(keys, buttons, jump, yaw, pitch) {
  return {
    held: [keys.has('KeyA') || buttons[0], keys.has('KeyD') || buttons[1]],
    jump, yaw, pitch,
  };
}
