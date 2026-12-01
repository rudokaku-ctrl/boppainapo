import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3, Quaternion } from 'three';
import { armTip, fighterPosition, newMatch, preparePhysics, RING, STEP } from '../src/physics.js';

await preparePhysics();

const input = () => ({ x: 0, z: 0, yaw: 0, pitch: 0, held: [false, false] });
const pos = body => {
  const { x, y, z } = body.translation();
  return new Vector3(x, y, z);
};
const stepFor = (match, state, duration) => {
  for (let i = 0; i < duration / STEP; i++) match.step(state, false);
};
const seeded = () => {
  let seed = 1234;
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
};

test('left extension is independent, lags mouse aim, and retracts on release', () => {
  const match = newMatch(seeded());
  try {
    const player = match.fighters[0];
    const [left, right] = player.arms;
    const state = input();
    stepFor(match, state, 0.4);
    const guarded = pos(armTip(left).link).distanceTo(fighterPosition(player));
    state.held[0] = true;
    stepFor(match, state, 0.12);
    assert.ok(left.extension > 0 && left.extension < 1);
    assert.equal(right.extension, 0);
    stepFor(match, state, 0.60);
    const extended = pos(armTip(left).link);
    assert.ok(extended.distanceTo(fighterPosition(player)) > guarded + 1.30);
    state.yaw = 0.95;
    match.step(state, false);
    assert.ok(pos(armTip(left).link).distanceTo(extended) < 0.15);
    stepFor(match, state, 0.22);
    assert.ok(pos(armTip(left).link).distanceTo(extended) > 0.6);
    state.held[0] = false;
    stepFor(match, state, 0.8);
    assert.equal(left.extension, 0);
    assert.ok(pos(armTip(left).link).distanceTo(fighterPosition(player)) < guarded + 0.20);
  } finally {
    match.free();
  }
});

test('extended arms meet the ring wall while links stay attached during quick turns', () => {
  const match = newMatch(seeded());
  try {
    const state = input();
    const player = match.fighters[0];
    state.yaw = Math.PI / 2;
    state.z = 1;
    state.held.fill(true);
    stepFor(match, state, 3.6);
    assert.ok(fighterPosition(player).x < -RING + 1.7);
    const fist = armTip(player.arms[0]);
    assert.ok(pos(fist.link).x > -RING + 0.10);
    for (let frame = 0; frame < 360; frame++) {
      state.yaw = Math.PI / 2 + 1.3 * Math.sin(frame * 0.14);
      match.step(state, false);
      const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), player.bodyYaw);
      for (const arm of player.arms) {
        let previous = arm.anchor.clone().applyQuaternion(q).add(fighterPosition(player));
        for (const part of arm.links) {
          const at = pos(part.link);
          assert.ok(at.distanceTo(previous) < 0.82, 'rope constraint stays within its transient tolerance');
          previous = at;
        }
      }
    }
  } finally {
    match.free();
  }
});

test('1v1 contact produces guards, damage, both KO outcomes and fresh HP', () => {
  for (const playerFights of [false, true]) {
    const match = newMatch(seeded());
    const state = input();
    const reports = new Set();
    try {
      for (let frame = 0; frame < 120 * 35 && match.winner === null; frame++) {
        if (playerFights) {
          const [player, cpu] = match.fighters;
          const diff = fighterPosition(cpu).sub(fighterPosition(player));
          const range = diff.length();
          const time = frame / 120;
          const cycle = time % 0.85;
          const side = Math.floor(time / 0.85) % 2;
          state.z = range > 1.65 ? 1 : range < 1.15 ? -0.65 : 0;
          state.yaw = Math.atan2(-diff.x, -diff.z) + (side ? 1 : -1) * 0.42 * Math.cos(cycle * 7.4);
          state.held = [cycle < 0.60 && side === 0, cycle < 0.60 && side === 1];
        }
        match.step(state).forEach(report => reports.add(report.type));
      }
      assert.equal(match.winner, playerFights ? 0 : 1);
      assert.equal(match.fighters[1 - match.winner].hp, 0);
      assert.ok(reports.has('guard') && reports.has('hit'));
    } finally {
      match.free();
    }
  }
  const rematch = newMatch(seeded());
  try {
    assert.deepEqual(rematch.fighters.map(fighter => fighter.hp), [100, 100]);
    assert.equal(rematch.winner, null);
  } finally {
    rematch.free();
  }
});
