import { MathUtils, Quaternion, Vector3 } from 'three';
import { CHARACTERS } from './characters.js';
import { playKnockout } from './knockout.js';
import { clampViewPitch } from './input.js';
import { techniqueGaugeMax } from './techniques.js';
import { predictArm, SNAPSHOT_INTERVAL } from './lan-prediction.js';

export const LAN_VERSION = 26;
export const LAN_PORT = 4173;
export const LAN_HOST = 'boppainapo.local';
export const LAN_PUBLIC_ORIGIN = 'https://rudokaku-ctrl.github.io';
export const validRoomCode = code => typeof code === 'string' && /^[0-9]{4}$/.test(code);
export const findCharacter = id => CHARACTERS.find(character => character.id === id);
export const idleInput = (yaw = 0) => ({ yaw, pitch: 0, held: [false, false], special: false });
export const cleanInput = input => Number.isFinite(input.yaw) && Number.isFinite(input.pitch)
  && Array.isArray(input.held) && typeof input.held[0] === 'boolean' && typeof input.held[1] === 'boolean'
  && (input.special === undefined || typeof input.special === 'boolean')
  && (input.cancelDash === undefined || typeof input.cancelDash === 'boolean')
  ? { yaw: Math.atan2(Math.sin(input.yaw), Math.cos(input.yaw)), pitch: clampViewPitch(input.pitch),
      held: input.held.slice(0, 2), special: input.special === true, cancelDash: input.cancelDash === true } : null;

export const traceLanInput = (sequence, input) => sequence % 15 === 0 || input.special;

const vector = value => new Vector3(value.x, value.y, value.z);
const quaternion = value => Array.isArray(value) ? new Quaternion().fromArray(value) : new Quaternion(value.x, value.y, value.z, value.w);
const round = number => Math.round(number * 10000) / 10000;
const xyz = value => [round(value.x), round(value.y), round(value.z)];

export function snapshot(match) {
  return { time: match.time, winner: match.winner, timeStop: match.timeStop, fighters: match.fighters.map((fighter, i) => {
    const { hp, grounded, yaw, bodyYaw, pitch, phase, wobble, landing, leaves, tilt, knockback, special, dash } = fighter;
    return { hp, invulnerable: fighter.invulnerable, grounded, yaw, bodyYaw, pitch, phase, guardStunned: fighter.guardStunned, guardHits: fighter.guardHits,
      guardBreak: fighter.guardBreak, clinch: fighter.clinch, clinchBlend: round(fighter.clinchBlend),
      wallArmBlend: round(fighter.wallArmBlend),
      wobble, landing, leaves: xyz(leaves), tilt: xyz(tilt),
      timeLocked: Boolean(fighter.timeLocked), frozenAt: fighter.frozenAt ?? null,
      torso: xyz(fighter.body.translation()), rotation: quaternion(fighter.body.rotation()).toArray().map(round), velocity: xyz(fighter.body.linvel()),
      knockback: knockback && { large: knockback.large, guarded: knockback.guarded, origin: xyz(knockback.origin) }, charge: match.gauges[i].charge,
      special: special && { id: special.id, name: special.name, phase: special.phase, since: special.since,
        cancelled: Boolean(special.cancelled) },
      dash: dash && { phase: dash.phase, since: dash.since, direction: xyz(dash.direction), strength: dash.strength },
      arms: fighter.arms.map(arm => ({ extension: arm.extension, planted: arm.planted, phase: arm.phase, fistScale: arm.fistScale,
        dashAttack: arm.dashAttack ?? null, reachScale: round(arm.reachScale), untangling: arm.untangling,
        impactLevel: arm.impactLevel, impactChangedAt: arm.impactChangedAt,
        floorContactEnabled: arm.floorContactEnabled, wantsGrip: arm.wantsGrip, grip: Boolean(arm.grip),
        links: arm.links.map(part => xyz(part.link.translation())) })),
    };
  }) };
}

export function createReplica(characters) {
  const gauges = characters.map(({ special }) => ({ charge: 0, max: techniqueGaugeMax(special), selected: null }));
  const positions = [];
  const fighters = characters.map((character, id) => {
    const stats = character.stats;
    const position = new Vector3(), rotation = new Quaternion(), velocity = new Vector3();
    const links = [[], []];
    positions.push({ position, rotation, velocity, links, corrections: [] });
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
  const frames = [];
  let lastRender, displayTime;
  function push(state, now, reset = false, controls) {
    if (!reset && state.time <= (frames.at(-1)?.state.time ?? -Infinity)) return;
    if (reset) {
      frames.length = 0;
      lastRender = displayTime = undefined;
      for (const target of positions) target.corrections.length = 0;
    }
    frames.push({ state, now, controls });
    if (frames.length > 8) frames.shift();
  }
  function render(now, seat = -1, input) {
    const latest = frames.at(-1);
    const { state } = latest;
    const dt = lastRender === undefined ? 0 : Math.max(0, now - lastRender);
    if (frames.length === 1) displayTime = state.time;
    else {
      displayTime = Math.max(frames[0].state.time, displayTime ?? frames[0].state.time);
      const targetTime = state.time + Math.min(now - latest.now, 90) / 1000 - SNAPSHOT_INTERVAL * 0.0015;
      const speed = MathUtils.clamp(1 + (targetTime - (displayTime ?? targetTime)) * 12, 0.8, 1.2);
      displayTime = Math.min(state.time + 0.018, (displayTime ?? targetTime) + dt * speed / 1000);
    }
    const index = frames.findIndex(frame => frame.state.time > displayTime);
    const after = index < 0 ? latest : frames[index];
    const before = index < 0 ? frames.at(-2) : frames[index - 1];
    const smooth = before && after.state.time !== before.state.time;
    const alpha = smooth ? MathUtils.clamp((displayTime - before.state.time) / (after.state.time - before.state.time), 0, 1.6) : 1;
    const ease = lastRender === undefined ? 1 : 1 - Math.exp(-dt / 27);
    lastRender = now;
    match.time = state.time;
    match.winner = state.winner;
    match.timeStop = state.timeStop;
    for (const [id, buffered] of after.state.fighters.entries()) {
      const confirmed = state.fighters[id];
      const freezeChanged = confirmed.frozenAt !== buffered.frozenAt;
      const next = freezeChanged ? confirmed : buffered;
      const { torso, rotation, velocity, arms, charge: _charge, leaves, tilt, knockback: bufferedKnockback, ...properties } = next;
      const knockback = confirmed.knockback?.guarded || bufferedKnockback?.guarded ? confirmed.knockback : bufferedKnockback;
      const fighter = fighters[id];
      const prior = before?.state.fighters[id] ?? next;
      const target = positions[id];
      // A teleport is an authored discontinuity; skip interpolation across it.
      const warped = next.special?.phase === 'warp' && prior.special?.phase !== 'warp';
      const snap = confirmed.special?.phase === 'warp';
      const freezeEdge = prior.frozenAt !== next.frozenAt;
      const mix = warped || freezeEdge || freezeChanged ? 1 : alpha;
      if ((snap || confirmed.timeLocked) && id === seat) target.corrections.length = 0;
      Object.assign(fighter, properties, { hp: confirmed.hp, invulnerable: confirmed.invulnerable, phase: confirmed.phase, special: confirmed.special,
        timeLocked: confirmed.timeLocked, frozenAt: confirmed.frozenAt, guardStunned: confirmed.guardStunned, dash: confirmed.dash,
        guardHits: confirmed.guardHits, guardBreak: confirmed.guardBreak, clinch: confirmed.clinch,
        clinchBlend: Math.max(confirmed.clinchBlend ?? 0, MathUtils.lerp(prior.clinchBlend ?? 0, next.clinchBlend ?? 0, Math.min(1, mix))),
        wallArmBlend: Math.max(confirmed.wallArmBlend ?? 0, MathUtils.lerp(prior.wallArmBlend ?? 0, next.wallArmBlend ?? 0, Math.min(1, mix))),
        knockback: knockback && { ...knockback, origin: new Vector3(...knockback.origin) } });
      fighter.leaves.fromArray(leaves);
      fighter.tilt.fromArray(tilt);
      target.position.fromArray(prior.torso).lerp(new Vector3(...torso), mix);
      target.rotation.copy(quaternion(prior.rotation)).slerp(quaternion(rotation), Math.min(1, mix));
      target.velocity.fromArray(velocity);
      gauges[id].charge = confirmed.charge;
      gauges[id].selected = confirmed.charge === gauges[id].max ? fighter.character.special : null;
      for (const [i, arm] of arms.entries()) {
        const { links, ...state } = arm;
        const visualArm = fighter.arms[i];
        const prevArm = prior.arms[i];
        Object.assign(visualArm, state, {
          dashAttack: confirmed.arms[i].dashAttack,
          untangling: id === seat ? confirmed.arms[i].untangling : state.untangling,
          reachScale: MathUtils.lerp(prevArm.reachScale, state.reachScale, Math.min(1, mix)),
          extension: prevArm.extension + (state.extension - prevArm.extension) * Math.min(1, mix),
          fistScale: MathUtils.lerp(prevArm.fistScale, state.fistScale, Math.min(1, mix)),
        });
        const points = target.links[i];
        links.forEach((link, j) => points[j].fromArray(prevArm.links[j]).lerp(new Vector3(...link), mix));
        if (id !== seat || snap || confirmed.timeLocked) continue;
        const predicted = points.map(point => point.clone());
        const extension = predictArm(predicted, visualArm, fighter, input, after.controls?.[id]);
        const correction = target.corrections[i] ??= { offsets: points.map(() => new Vector3()), extension: 0 };
        const blend = warped || !before ? 1 : ease;
        correction.extension += (extension - visualArm.extension - correction.extension) * blend;
        visualArm.extension = MathUtils.clamp(visualArm.extension + correction.extension, 0, 1);
        points.forEach((point, j) => point.add(correction.offsets[j].lerp(predicted[j].sub(point), blend)));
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
