const CAMERA_IN = 0.28;
const CAMERA_OUT = 0.32;
const smooth = x => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export const SPECIAL_INTROS = {
  impact: { hold: 0.91, angle: 0.50, lift: 0.10, ink: 0x39132b, color: 0xffac37, light: 0xffdc80, notes: [116, 175, 349], wave: 'triangle' },
  ultra: { hold: 0.83, angle: -0.34, lift: 0.04, ink: 0x083855, color: 0x59f1d0, light: 0xd5ffff, notes: [207, 311, 623], wave: 'sine' },
  tackle: { hold: 0.90, angle: -0.62, lift: -0.29, ink: 0x371424, color: 0xff593c, light: 0xffaa74, notes: [76, 102, 153], wave: 'triangle' },
  teleport: { hold: 0.87, angle: 0.17, lift: 0.24, ink: 0x170d2e, color: 0xa47bff, light: 0xd4afff, notes: [294, 164, 440], wave: 'sine' },
  spin: { hold: 0.96, angle: -0.29, lift: 0.32, ink: 0x31275b, color: 0xffdc87, light: 0xfff4ca, notes: [262, 392, 659], wave: 'sine' },
};

export function createSpecialIntro(technique, yaw) {
  const style = SPECIAL_INTROS[technique.id];
  const cutEnd = CAMERA_IN + style.hold;
  const duration = cutEnd + CAMERA_OUT;
  let elapsed = 0;
  function frame() {
    const phase = elapsed < CAMERA_IN ? 'enter' : elapsed < cutEnd ? 'show' : 'return';
    const mix = phase === 'enter' ? smooth(elapsed / CAMERA_IN)
      : phase === 'return' ? 1 - smooth((elapsed - cutEnd) / CAMERA_OUT) : 1;
    const pose = Math.max(0, Math.min(1, (elapsed - CAMERA_IN) / style.hold));
    return { phase, mix, pose, elapsed, isolated: mix >= 0.74, complete: elapsed >= duration,
      title: mix >= 0.74 ? smooth((mix - 0.74) / 0.18) : 0,
      veil: smooth(1 - Math.abs(mix - 0.74) / 0.21) };
  }
  return { technique, yaw, style, duration, frame, advance(dt) {
    elapsed = Math.min(duration, elapsed + Math.max(0, dt));
    return frame();
  } };
}
