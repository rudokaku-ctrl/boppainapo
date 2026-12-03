import { MathUtils, Vector3 } from 'three';
import { RING } from './physics.js';
import { frameRingShot } from './knockout.js';

export const SET_CELEBRATION_DURATION = 0.94;
const POP_AT = 0.24;
const edge = RING - 0.24;
const colors = {
  'yellow-piner': { flesh: [0xffdf56, 0xffa62e], leaf: 0x60be49, juice: 0xffbc40 },
  'green-pple': { flesh: [0x83da54, 0xc8ed76], leaf: 0x168555, juice: 0xb8f362 },
  'red-palun': { flesh: [0xf85245, 0xa82943], leaf: 0x626077, juice: 0xffab5a },
  'black-papo': { flesh: [0x352040, 0x7540a6], leaf: 0x451580, juice: 0xb76eff },
  'white-nappoi': { flesh: [0xfff9e9, 0xffde86], leaf: 0xcbafff, juice: 0xffedb5 },
};

export function createSetCelebration(replayFrame, fighters, final) {
  const { attacker: winner, defender: loser } = replayFrame.hit;
  const palette = colors[fighters[loser].character.id];
  const victim = replayFrame.poses[loser].position;
  const hero = replayFrame.poses[winner].position;
  const origin = new Vector3(victim.x, MathUtils.clamp(victim.y + 0.12, 0.42, 2.0), victim.z);
  const away = Math.atan2(origin.z - hero.z, origin.x - hero.x);
  const radial = new Vector3(Math.cos(away), 0, Math.sin(away));
  // A fixed pattern and shared timeline produce the same burst on both LAN peers.
  const particles = Array.from({ length: final ? 36 : 26 }, (_, i) => {
    const kind = i % 6 === 0 ? 'leaf' : i % 2 ? 'juice' : 'flesh';
    const angle = away + ((i * 0.618034) % 1 - 0.5) * Math.PI * 1.36;
    const speed = 0.75 + (i % 7) * 0.17 + (final ? 0.18 : 0);
    const velocity = new Vector3(Math.cos(angle) * speed, 1.25 + (i % 5) * 0.31, Math.sin(angle) * speed);
    const offset = new Vector3(Math.cos(i * 2.4) * 0.21, (i % 5 - 2) * 0.09 + (kind === 'leaf' ? 0.17 : 0), Math.sin(i * 2.4) * 0.21);
    offset.addScaledVector(radial, 0.10);
    return { kind, offset, velocity, color: kind === 'juice' ? palette.juice : kind === 'leaf' ? palette.leaf : palette.flesh[(i >> 1) % 2],
      size: kind === 'juice' ? 0.042 + (i % 3) * 0.011 : 0.084 + (i % 5) * 0.019, life: 0.56 + (i % 4) * 0.04 };
  });
  let elapsed = 0;
  return {
    finish: replayFrame,
    pose: { ...replayFrame, rebegun: false, effectDt: 0 },
    advance(delta) {
      const before = elapsed;
      elapsed = Math.min(SET_CELEBRATION_DURATION, elapsed + delta);
      const age = elapsed - POP_AT;
      return { loser, winner, origin, particles, juice: palette.juice, age, elapsed, hidden: age >= 0,
        pop: before < POP_AT && age >= 0 && age < 0.21,
        squash: MathUtils.smoothstep(elapsed, 0, POP_AT), complete: elapsed >= SET_CELEBRATION_DURATION };
    },
  };
}

export function setParticlePosition(target, origin, particle, age) {
  target.copy(origin).add(particle.offset).addScaledVector(particle.velocity, age);
  target.y -= 4.4 * age * age;
  target.x = MathUtils.clamp(target.x, -edge, edge);
  target.z = MathUtils.clamp(target.z, -edge, edge);
  target.y = Math.max(particle.size, target.y);
  return target;
}

export function frameSetCamera(camera, replayFrame, burst) {
  const winner = replayFrame.poses[burst.winner].position;
  const fromBurst = winner.clone().sub(burst.origin).setY(0);
  const separation = fromBurst.length();
  const move = MathUtils.smoothstep(burst.elapsed, 0, 0.31);
  const focus = burst.origin.clone();
  focus.y += 0.25 - 0.15 * move;
  const subjects = [{ point: focus.clone(), radius: 0.92 }];
  const side = replayFrame.alternate;
  if (separation < 1.85) {
    focus.addScaledVector(fromBurst, 0.20);
    subjects.push({ point: winner.clone().add(new Vector3(0, 0.54, 0)), radius: 0.62 });
  }
  // The replay shows the whole fight; the fruit shot frames the burst itself.
  frameRingShot(camera, { focus, side, subjects, preferredDistance: 3.25 - 0.35 * move, preferredPitch: 0.38, fov: 43,
    shake: burst.age >= 0 ? Math.sin(burst.age * 48) * 0.045 * Math.exp(-burst.age * 18) : 0,
  });
}
