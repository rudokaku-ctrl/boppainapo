import { Quaternion, Vector3 } from 'three';
import { CHARACTERS } from './characters.js';
import { playKnockout } from './knockout.js';
import { clampViewPitch } from './input.js';
import { GAUGE_MAX } from './techniques.js';

export const LAN_VERSION = 6;
export const LAN_PORT = 4173;
export const LAN_HOST = 'boppainapo.local';
export const LAN_PUBLIC_ORIGIN = 'https://rudokaku-ctrl.github.io';
export const validRoomCode = code => typeof code === 'string' && /^[0-9]{4}$/.test(code);
export const findCharacter = id => CHARACTERS.find(character => character.id === id);
export const idleInput = (yaw = 0) => ({ yaw, pitch: 0, held: [false, false], special: false });
export const cleanInput = input => Number.isFinite(input.yaw) && Number.isFinite(input.pitch)
  && Array.isArray(input.held) && typeof input.held[0] === 'boolean' && typeof input.held[1] === 'boolean'
  && (input.special === undefined || typeof input.special === 'boolean')
  ? { yaw: Math.atan2(Math.sin(input.yaw), Math.cos(input.yaw)), pitch: clampViewPitch(input.pitch),
      held: input.held.slice(0, 2), special: input.special === true } : null;

export const traceLanInput = (sequence, input) => sequence % 15 === 0 || input.special;

const vector = value => new Vector3(value.x, value.y, value.z);
const quaternion = value => Array.isArray(value) ? new Quaternion().fromArray(value) : new Quaternion(value.x, value.y, value.z, value.w);
const round = number => Math.round(number * 10000) / 10000;
const xyz = value => [round(value.x), round(value.y), round(value.z)];

export function snapshot(match) {
  return { time: match.time, winner: match.winner, fighters: match.fighters.map((fighter, i) => {
    const { hp, grounded, yaw, bodyYaw, pitch, phase, wobble, landing, leaves, tilt, knockback, special } = fighter;
    return { hp, grounded, yaw, bodyYaw, pitch, phase, wobble, landing, leaves: xyz(leaves), tilt: xyz(tilt),
      torso: xyz(fighter.body.translation()), rotation: quaternion(fighter.body.rotation()).toArray().map(round), velocity: xyz(fighter.body.linvel()),
      knockback: knockback && { large: knockback.large, origin: xyz(knockback.origin) }, charge: match.gauges[i].charge,
      special: special && { id: special.id, name: special.name, phase: special.phase, since: special.since },
      arms: fighter.arms.map(arm => ({ extension: arm.extension, planted: arm.planted, phase: arm.phase, fistScale: arm.fistScale,
        wantsGrip: arm.wantsGrip, grip: Boolean(arm.grip), links: arm.links.map(part => xyz(part.link.translation())) })),
    };
  }) };
}

export function createReplica(characters) {
  const gauges = characters.map(() => ({ charge: 0, selected: null }));
  const positions = [];
  const fighters = characters.map((character, id) => {
    const stats = character.stats;
    const position = new Vector3(), rotation = new Quaternion(), velocity = new Vector3();
    const links = [[], []];
    positions.push({ position, rotation, velocity, links });
    const arms = [-1, 1].map((side, index) => ({ side, anchor: new Vector3(side * 0.5 * stats.size[0], 0.64 * stats.size[1], -0.20 * stats.size[2]),
      links: Array.from({ length: 6 }, () => {
        const link = new Vector3();
        links[index].push(link);
        return { link: { translation: () => link } };
      }) }));
    return { id, character, stats, arms, leaves: new Vector3(), tilt: new Vector3(),
      body: { translation: () => position, rotation: () => rotation, linvel: () => velocity } };
  });
  const match = { fighters, gauges, time: 0, winner: null, specialIntro: null, practice: false };
  let before, after;
  function push(state, now, reset = false) {
    if (!reset && after && state.time <= after.state.time) return;
    before = reset ? null : after;
    after = { state, now };
  }
  function render(now) {
    const { state } = after;
    const alpha = before ? Math.min(1, Math.max(0, (now - after.now) / Math.max(25, (state.time - before.state.time) * 1000))) : 1;
    match.time = state.time;
    match.winner = state.winner;
    for (const [id, next] of state.fighters.entries()) {
      const { torso, rotation, velocity, arms, charge, leaves, tilt, knockback, ...properties } = next;
      const fighter = fighters[id];
      const prior = before?.state.fighters[id] ?? next;
      const target = positions[id];
      // A teleport is an authored discontinuity; skip interpolation across it.
      const mix = next.special?.phase === 'warp' && prior.special?.phase !== 'warp' ? 1 : alpha;
      Object.assign(fighter, properties, { knockback: knockback && { large: knockback.large, origin: new Vector3(...knockback.origin) } });
      fighter.leaves.fromArray(leaves);
      fighter.tilt.fromArray(tilt);
      target.position.fromArray(prior.torso).lerp(new Vector3(...torso), mix);
      target.rotation.copy(quaternion(prior.rotation)).slerp(quaternion(rotation), mix);
      target.velocity.fromArray(velocity);
      gauges[id].charge = charge;
      gauges[id].selected = charge === GAUGE_MAX ? fighter.character.special : null;
      for (const [i, arm] of arms.entries()) {
        const { links, ...state } = arm;
        Object.assign(fighter.arms[i], state);
        links.forEach((link, j) => target.links[i][j].fromArray(prior.arms[i].links[j]).lerp(new Vector3(...link), mix));
      }
    }
    return match;
  }
  return { match, push, render };
}

export function encodeReplay(replay) {
  return { hit: replay.hit, frames: replay.frames.map(frame => frame.map(pose => ({ ...pose,
    position: xyz(pose.position), rotation: pose.rotation.toArray().map(round), leaves: xyz(pose.leaves),
    arms: pose.arms.map(arm => arm.map(xyz)),
  }))) };
}

export function decodeReport(event) {
  return { ...event, point: event.point && vector(event.point), direction: event.direction && vector(event.direction),
    flightDirection: event.flightDirection && vector(event.flightDirection) };
}

export function decodeReplay({ hit, frames }) {
  return playKnockout(decodeReport(hit), frames.map(frame => frame.map(pose => ({ ...pose,
    position: new Vector3(...pose.position), rotation: quaternion(pose.rotation), leaves: new Vector3(...pose.leaves),
    arms: pose.arms.map(arm => arm.map(p => new Vector3(...p))),
  }))));
}
