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
    assert.ok(left.extension > 0.6 && left.extension < 1);
    assert.equal(right.extension, 0);
    stepFor(match, state, 0.60);
    const extended = pos(armTip(left).link);
    assert.ok(extended.distanceTo(fighterPosition(player)) > guarded + 1.30);
    state.yaw = 0.95;
    match.step(state, false);
    assert.ok(pos(armTip(left).link).distanceTo(extended) < 0.15);
    stepFor(match, state, 0.22);
    assert.ok(pos(armTip(left).link).distanceTo(extended) > 0.6);
    const beforeRelease = pos(armTip(left).link).distanceTo(fighterPosition(player));
    state.held[0] = false;
    stepFor(match, state, 0.12);
    assert.ok(left.extension < 0.13);
    stepFor(match, state, 0.70);
    assert.equal(left.extension, 0);
    const returned = pos(armTip(left).link).distanceTo(fighterPosition(player));
    assert.ok(returned < beforeRelease - 1 && returned < guarded + 0.40);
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

function pitchOver(match, controls, target, duration) {
  const start = controls.pitch;
  const frames = Math.round(duration / STEP);
  for (let i = 1; i <= frames; i++) {
    controls.pitch = start + (target - start) * i / frames;
    match.step(controls, false);
  }
}

test('both gloves circle behind the shoulders, plant ahead, and grip through the pull', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const controls = input();
  try {
    stepFor(match, controls, 0.5);
    const rear = new Set();
    const plantedAhead = new Set();
    for (let i = 1; i <= 115; i++) {
      controls.pitch = -1.24 * Math.min(1, i / 71);
      match.step(controls, false);
      for (const arm of player.arms) {
        const tip = pos(armTip(arm).link);
        if (tip.z > shoulderPosition(player, arm).z + 0.08) rear.add(arm);
        if (rear.has(arm) && arm.planted && tip.z < fighterPosition(player).z - 0.45) plantedAhead.add(arm);
      }
    }
    assert.equal(plantedAhead.size, 2);
    const before = fighterPosition(player).z;
    const gloveStarts = player.arms.map(arm => pos(armTip(arm).link));
    pitchOver(match, controls, 0, 0.15);
    stepFor(match, controls, 0.07);
    assert.ok(fighterPosition(player).z < before - 0.08);
    assert.ok(player.arms.some((arm, i) => arm.planted && pos(armTip(arm).link).distanceTo(gloveStarts[i]) < 0.5));
  } finally {
    match.free();
  }
});

test('an airborne sweep has no pull and cannot propel the assembly forward', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const controls = { ...input(), held: [true, true] };
  const bodies = [player.body, ...player.arms.flatMap(arm => arm.links.map(part => part.link))];
  const mass = bodies.reduce((sum, body) => sum + body.mass(), 0);
  const forwardCenter = () => bodies.reduce((sum, body) => sum + body.mass() * body.worldCom().z, 0) / mass;
  try {
    for (const body of bodies) body.setTranslation(pos(body).add(new Vector3(0, 4, 0)), true);
    const start = forwardCenter();
    pitchOver(match, controls, -1.24, 0.18);
    pitchOver(match, controls, 0, 0.18);
    stepFor(match, controls, 0.14);
    assert.ok(player.arms.every(arm => !arm.planted && !arm.rake));
    assert.ok(Math.abs(forwardCenter() - start) < 0.02);
  } finally {
    match.free();
  }
});

test('looking down and forward crawls without buttons, and faster strokes cover more per second', () => {
  function crawl(duration, extended = false) {
    const match = newMatch(seeded(), { practice: true });
    const controls = input();
    const [player] = match.fighters;
    try {
      stepFor(match, controls, 0.5);
      const initialTime = match.time;
      const start = fighterPosition(player).z;
      controls.held.fill(extended);
      let forwardOnRaise = 0;
      for (let i = 0; i < 3; i++) {
        pitchOver(match, controls, -1.24, duration);
        stepFor(match, controls, 0.42);
        assert.ok(player.arms.some(arm => arm.planted));
        const beforeRaise = fighterPosition(player).z;
        pitchOver(match, controls, 0, duration);
        stepFor(match, controls, 0.53);
        forwardOnRaise += beforeRaise - fighterPosition(player).z;
      }
      const distance = start - fighterPosition(player).z;
      assert.ok(forwardOnRaise > 0.14);
      assert.ok(distance > 0.75);
      return { distance, efficiency: distance / (match.time - initialTime) };
    } finally {
      match.free();
    }
  }
  const slow = crawl(0.59);
  const fast = crawl(0.13);
  assert.ok(fast.efficiency > slow.efficiency);
  assert.ok(crawl(0.13, true).distance > fast.distance + 0.35);
});

test('a slow plant grips; a fast downward strike rebounds and both gloves can lift the body', () => {
  function strike(duration, held) {
    const match = newMatch(seeded(), { practice: true });
    const [player] = match.fighters;
    const state = input();
    try {
      stepFor(match, state, 0.5);
      const origin = fighterPosition(player).y;
      state.held = held;
      const frames = Math.round(duration / STEP);
      let peak = origin;
      const bounced = [];
      let stillBouncing = false;
      for (let i = 1; i <= frames + 265; i++) {
        state.pitch = -Math.PI / 2 * Math.min(1, i / frames);
        match.step(state, false);
        if (i < frames + 120) peak = Math.max(peak, fighterPosition(player).y);
        for (const arm of player.arms) {
          const glove = armTip(arm);
          assert.ok(glove.link.translation().y > glove.radius - 0.065);
          if (arm.bounceAt !== match.time) continue;
          if (i > frames + 120) stillBouncing = true;
          bounced.push([arm.side, match.time, glove.link.linvel().y]);
        }
      }
      assert.ok(!stillBouncing);
      assert.ok(player.arms.every(arm => arm.planted));
      for (const arm of player.arms) {
        const delta = pos(armTip(arm).link).sub(shoulderPosition(player, arm));
        assert.ok(delta.y < -0.85 && Math.abs(delta.z) < 0.95);
      }
      return { lift: peak - origin, bounced };
    } finally {
      match.free();
    }
  }

  const slow = strike(1.4, [false, false]);
  assert.deepEqual(slow.bounced, []);
  const quick = strike(0.08, [true, true]);
  assert.deepEqual(new Set(quick.bounced.map(([side]) => side)), new Set([-1, 1]));
  assert.ok(quick.bounced.every(([, , speed]) => speed > 1));
  assert.ok(quick.lift > 0.7 && quick.lift < 1.6);
  const single = strike(0.08, [true, false]);
  assert.ok(quick.lift > single.lift + 0.16);
});

test('a jump request launches from the foot contact and cannot refresh the lift in midair', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const controls = input();
  try {
    stepFor(match, controls, 0.5);
    assert.ok(player.grounded);
    match.step({ ...controls, jump: true }, false);
    assert.ok(player.body.linvel().y > 3);
    stepFor(match, controls, 0.19);
    assert.equal(player.grounded, false);
    const before = player.body.linvel().y;
    match.step({ ...controls, jump: true }, false);
    assert.ok(player.body.linvel().y < before);
    stepFor(match, controls, 0.95);
    assert.ok(player.grounded);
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
    for (let frame = 0; frame < 120 * 20; frame++) {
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
    assert.ok(player.arms[1].planted);
    assert.ok(Math.abs(fighterPosition(player).z - before) > 0.03 || fighterPosition(player).y > 1.0);
    assert.equal(player.hp, 100);
    assert.equal(match.winner, null);
  } finally {
    match.free();
  }
});
