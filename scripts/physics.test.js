import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3, Quaternion } from 'three';
import { armTip, fighterPosition, newMatch, preparePhysics, RING, shoulderPosition, STEP } from '../src/physics.js';

await preparePhysics();

const input = () => ({ z: 0, yaw: 0, pitch: 0, held: [false, false], jump: false });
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

test('a light player hit stays in first person and a hard hit can rebound off the wall', () => {
  for (const [speed, guarded] of [[4, false], [14, true], [14, false]]) {
    const match = newMatch(seeded());
    const [player, cpu] = match.fighters;
    const state = input();
    try {
      player.body.setTranslation({ x: 0, y: 0.86, z: 5 }, true);
      cpu.body.setTranslation({ x: 0, y: 0.86, z: 3 }, true);
      for (const fighter of match.fighters) {
        for (const arm of fighter.arms) {
          const shoulder = shoulderPosition(fighter, arm);
          for (const [i, part] of arm.links.entries()) {
            const t = i + 1;
            const width = guarded ? -0.035 : 0.09;
            part.link.setTranslation(shoulder.clone().add(
              new Vector3(arm.side * t * width, -0.11, (fighter.id === 0 ? -1 : 1) * t * 0.17)), true);
          }
        }
      }
      const arm = cpu.arms[0];
      const shoulder = shoulderPosition(cpu, arm);
      const target = new Vector3(0, 1.50, 4.26);
      for (const [i, part] of arm.links.entries()) {
        part.link.setTranslation(shoulder.clone().lerp(target, (i + 1) / arm.links.length), true);
      }
      armTip(arm).link.setLinvel({ x: 0, y: 0, z: speed }, true);
      const hit = match.step(state, false).find(report => report.type === 'hit' && report.defender === 0);
      assert.ok(hit);
      assert.equal(Boolean(hit.blocked), guarded);
      assert.equal(hit.launched, speed > 4 && !guarded);
      if (!hit.launched) {
        assert.equal(player.phase, 'ready');
        assert.ok(player.body.linvel().z > 0);
        continue;
      }
      assert.ok(player.body.linvel().z > 5 && player.body.linvel().y > 2);
      const phases = new Set();
      let rebounded = false;
      for (let frame = 0; frame < 300; frame++) {
        match.step({ ...state, jump: true, z: 1, held: [true, true] }, false);
        phases.add(player.phase);
        if (player.phase !== 'ready') {
          assert.equal(player.arms[0].extension, 0);
          assert.ok(player.immuneUntil > 0.9);
          rebounded ||= player.body.linvel().z < -0.4;
        } else if (phases.has('recover')) break;
        const at = fighterPosition(player);
        assert.ok(Math.abs(at.z) < RING && at.y > 0.1);
      }
      assert.ok(rebounded);
      assert.deepEqual([...phases], ['launch', 'recover', 'ready']);
    } finally {
      match.free();
    }
  }
});

test('1v1 contact produces guards, damage, both KO outcomes and fresh HP', () => {
  for (const playerFights of [false, true]) {
    const match = newMatch(seeded());
    const state = input();
    const reports = new Set();
    const launches = new Set();
    const recovered = new Set();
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
        match.step(state).forEach(report => {
          reports.add(report.type);
          if (!report.launched) return;
          const fighter = match.fighters[report.defender];
          launches.add(fighter.id);
          assert.equal(fighter.phase, 'launch');
          assert.ok(fighter.body.linvel().y > 2, 'launch applies an upward impulse');
          const { x, y, z } = fighter.body.angvel();
          assert.ok(Math.hypot(x, y, z) > 1, 'off-center impact spins the body');
          assert.equal(fighter.grounded, false);
        });
        for (const fighter of match.fighters) {
          if (launches.has(fighter.id) && fighter.phase === 'ready') recovered.add(fighter.id);
          const at = fighterPosition(fighter);
          assert.ok(Math.abs(at.x) <= RING + 0.12 && Math.abs(at.z) <= RING + 0.12 && at.y > 0.1);
        }
      }
      assert.equal(match.winner, playerFights ? 0 : 1);
      assert.equal(match.fighters[1 - match.winner].hp, 0);
      assert.ok(reports.has('guard') && reports.has('hit'));
      if (playerFights) {
        assert.ok(launches.has(1));
        assert.ok(recovered.has(1));
      }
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
