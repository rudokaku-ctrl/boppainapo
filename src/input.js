export const GAME_KEYS = new Set(['KeyA', 'KeyD', 'Space']);
const MAX_UPWARD_PITCH = Math.PI / 6;
export const clampViewPitch = pitch => Math.max(-Math.PI / 2, Math.min(MAX_UPWARD_PITCH, pitch));

export function readControls(keys, buttons, yaw, pitch) {
  return {
    held: [keys.has('KeyA') || buttons[0], keys.has('KeyD') || buttons[1]],
    yaw, pitch,
  };
}
