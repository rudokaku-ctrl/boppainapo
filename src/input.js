export const GAME_KEYS = new Set(['KeyA', 'KeyD']);

export function readControls(keys, buttons, yaw, pitch) {
  return {
    held: [keys.has('KeyA') || buttons[0], keys.has('KeyD') || buttons[1]],
    yaw, pitch,
  };
}
