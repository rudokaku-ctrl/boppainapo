export const DASH_PRESS_WINDOW = 0.09;
export const DASH_RELEASE_WINDOW = 0.10;
export const DASH_MIN_EXTENSION = 0.58;

// A late second press still works as an attack, but cannot arm a dash.
export function updateDashGesture(fighter, held, time, available) {
  const input = Number(held[0]) + 2 * Number(held[1]);
  const gesture = fighter.dashGesture;
  if (!available) {
    fighter.dashGesture = { phase: input ? 'single' : 'idle' };
    return 0;
  }
  if (!input) {
    fighter.dashGesture = { phase: 'idle' };
    if (gesture.phase === 'both') return Math.min(fighter.arms[0].extension, fighter.arms[1].extension);
    if (gesture.phase === 'release' && time <= gesture.until) return gesture.extension;
    return 0;
  }
  switch (gesture.phase) {
    case 'idle':
      if (!fighter.arms.every(arm => arm.extension === 0 && !arm.grip)) break;
      fighter.dashGesture = input === 3 ? { phase: 'both' }
        : { phase: 'single', input, until: time + DASH_PRESS_WINDOW };
      return 0;
    case 'single':
      if (input === 3 && time <= gesture.until && fighter.arms.every(arm => arm.extension < DASH_MIN_EXTENSION)) {
        fighter.dashGesture = { phase: 'both' };
      }
      else if (input !== gesture.input) fighter.dashGesture = { phase: 'single' };
      return 0;
    case 'both':
      if (input !== 3) fighter.dashGesture = { phase: 'release', input,
        extension: Math.min(fighter.arms[0].extension, fighter.arms[1].extension), until: time + DASH_RELEASE_WINDOW };
      return 0;
    case 'release':
      if (input === gesture.input && time <= gesture.until) return 0;
      break;
  }
  fighter.dashGesture = { phase: 'single' };
  return 0;
}
