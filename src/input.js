export const GAME_KEYS = new Set(['KeyA', 'KeyD', 'Space']);
export const clampViewPitch = pitch => Math.max(-Math.PI / 2, Math.min(1.10, pitch));

export function readControls(keys, buttons, yaw, pitch) {
  return {
    held: [keys.has('KeyA') || buttons[0], keys.has('KeyD') || buttons[1]],
    yaw, pitch,
  };
}
