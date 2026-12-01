import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { armTip, fighterPosition, newMatch, preparePhysics, RING, shoulderPosition, STEP } from '../src/physics.js';

await preparePhysics();

const input = () => ({ yaw: 0, pitch: 0, held: [false, false] });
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
    const offset = new Vector3(-RING + 1.15, 0, -0.7);
    player.body.setTranslation(pos(player.body).add(offset), true);
    for (const arm of player.arms) {
      for (const part of arm.links) part.link.setTranslation(pos(part.link).add(offset), true);
    }
    state.held.fill(true);
    stepFor(match, state, 3.6);
    const fist = armTip(player.arms[0]);
    assert.ok(pos(fist.link).x > -RING + 0.10);
    for (let frame = 0; frame < 360; frame++) {
      state.yaw = Math.PI / 2 + 1.3 * Math.sin(frame * 0.14);
      match.step(state, false);
      for (const arm of player.arms) {
        let previous = shoulderPosition(player, arm);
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
        match.step({ ...state, held: [true, true] }, false);
        phases.add(player.phase);
        if (player.phase !== 'ready') {
          if (player.phase === 'launch') assert.equal(player.arms[0].extension, 0);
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

test('floor contact turns extension into a push and retraction into a pull', () => {
  const match = newMatch(seeded());
  try {
    const player = match.fighters[0];
    const state = input();
    stepFor(match, state, 0.5);
    const start = fighterPosition(player);
    state.held[1] = true;
    stepFor(match, state, 0.7);
    state.held[1] = false;
    stepFor(match, state, 0.6);
    assert.ok(fighterPosition(player).distanceTo(start) < 0.20);
    assert.ok(player.arms.every(arm => !arm.planted));

    state.pitch = -0.95;
    stepFor(match, state, 0.55);
    assert.equal(player.arms[1].planted, true);
    const beforePush = fighterPosition(player).z;
    state.held[1] = true;
    stepFor(match, state, 0.7);
    const afterPush = fighterPosition(player).z;
    assert.ok(afterPush > beforePush + 0.34, 'pushes backwards off a forward glove');
    state.held[1] = false;
    stepFor(match, state, 0.65);
    assert.ok(fighterPosition(player).z < afterPush - 0.16, 'pulls towards a forward glove');
  } finally {
    match.free();
  }
});

test('alternating forward floor pulls crawl, and both planted arms can lift the player', () => {
  const match = newMatch(seeded());
  try {
    const player = match.fighters[0];
    const state = input();
    stepFor(match, state, 0.5);
    const before = fighterPosition(player);
    for (const side of [0, 1, 0]) {
      state.pitch = -0.03;
      state.held[side] = true;
      stepFor(match, state, 0.28);
      state.pitch = -1.05;
      stepFor(match, state, 0.24);
      assert.ok(player.arms[side].planted);
      state.held[side] = false;
      stepFor(match, state, 0.30);
      state.pitch = 0;
      stepFor(match, state, 0.18);
    }
    assert.ok(fighterPosition(player).z < before.z - 0.38);
    state.pitch = -1.08;
    state.held.fill(true);
    let apex = 0;
    let doublePlant = false;
    for (let i = 0; i < 120; i++) {
      match.step(state, false);
      doublePlant ||= player.arms.every(arm => arm.planted);
      apex = Math.max(apex, fighterPosition(player).y);
    }
    assert.ok(doublePlant);
    assert.ok(apex > before.y + 0.43);
  } finally {
    match.free();
  }
});

test('CPU approaches on planted fists and can start a fight', () => {
  const match = newMatch(seeded());
  try {
    const [player, cpu] = match.fighters;
    const start = fighterPosition(cpu);
    const initialDistance = start.distanceTo(fighterPosition(player));
    let plantedBeforeAdvance = false;
    let contactAttack = false;
    for (let frame = 0; frame < 120 * 14; frame++) {
      const reports = match.step(input());
      if (cpu.arms.some(arm => arm.planted) && fighterPosition(cpu).distanceTo(start) < 0.5) plantedBeforeAdvance = true;
      contactAttack ||= reports.some(report => report.type === 'hit' && report.defender === 0);
      if (contactAttack) break;
    }
    assert.ok(plantedBeforeAdvance);
    assert.ok(fighterPosition(cpu).distanceTo(fighterPosition(player)) < initialDistance - 0.9);
    assert.ok(contactAttack);
  } finally {
    match.free();
  }
});

test('a real glove contact can end a round and a fresh round restores both fighters', () => {
  const match = newMatch(seeded());
  try {
    const [player, cpu] = match.fighters;
    player.body.setTranslation({ x: 0, y: 0.86, z: -3 }, true);
    cpu.body.setTranslation({ x: 0, y: 0.86, z: -5 }, true);
    for (const fighter of match.fighters) {
      for (const arm of fighter.arms) {
        const shoulder = shoulderPosition(fighter, arm);
        for (const [i, part] of arm.links.entries()) {
          const t = i + 1;
          part.link.setTranslation(shoulder.clone().add(
            new Vector3(arm.side * t * 0.09, -0.11, (fighter.id === 0 ? -1 : 1) * t * 0.17)), true);
        }
      }
    }
    const arm = player.arms[0];
    const shoulder = shoulderPosition(player, arm);
    const target = new Vector3(0, 1.50, -4.30);
    for (const [i, part] of arm.links.entries()) {
      part.link.setTranslation(shoulder.clone().lerp(target, (i + 1) / arm.links.length), true);
    }
    armTip(arm).link.setLinvel({ x: 0, y: 0, z: -14 }, true);
    cpu.hp = 10;
    const reports = match.step(input(), false);
    assert.ok(reports.some(report => report.type === 'hit' && report.defender === 1));
    assert.equal(match.winner, 0);
    assert.equal(cpu.hp, 0);
  } finally {
    match.free();
  }

  const rematch = newMatch(seeded());
  try {
    assert.deepEqual(rematch.fighters.map(fighter => fighter.hp), [100, 100]);
    assert.equal(rematch.winner, null);
  } finally {
    rematch.free();
  }
});

test('practice has one fighter and allows real floor movement without combat', () => {
  const match = newMatch(() => { throw new Error('CPU logic ran during practice'); }, { practice: true });
  try {
    assert.deepEqual(match.fighters.map(fighter => fighter.id), [0]);
    const [player] = match.fighters;
    const controls = { ...input(), pitch: -Math.PI / 2 };
    for (let frame = 0; frame < 66; frame++) assert.deepEqual(match.step(controls), []);
    assert.ok(player.arms[1].planted);
    const before = fighterPosition(player).z;
    controls.held[1] = true;
    for (let frame = 0; frame < 84; frame++) assert.deepEqual(match.step(controls), []);
    assert.ok(fighterPosition(player).z > before + 0.3);
    assert.equal(player.hp, 100);
    assert.equal(match.winner, null);
  } finally {
    match.free();
  }
});
