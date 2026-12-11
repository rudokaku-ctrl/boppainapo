import assert from 'node:assert/strict';
import R from '@dimforge/rapier3d-compat';
import { createKnockoutReplay, frameKnockoutCamera } from '../src/knockout.js';
import { createSeries } from '../src/series.js';
import { createVictory, frameVictoryCamera } from '../src/victory.js';
import { createSetCelebration, frameSetCamera, setParticlePosition, SET_CELEBRATION_DURATION } from '../src/set-celebration.js';
import test from 'node:test';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { armTip, canControlFighter, CLINCH_ARM, CLOSE_ARM, fighterPosition, fighterRotation, FLOOR_AIM_ENTER, FLOOR_AIM_EXIT,
  newMatch, preparePhysics, RING, shoulderPosition, STEP } from '../src/physics.js';
import { CHARACTERS } from '../src/characters.js';
import { centerAimDirection, directionToAim, firstPersonPosition } from '../src/aim.js';
import { shortestArmTurn } from '../src/arm-aim.js';
import { DASH_ATTACK } from '../src/dash.js';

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

test('every fighter stays upright when both players leave the controls idle', () => {
  for (const character of CHARACTERS) {
    const match = newMatch(seeded(), { character, opponent: character });
    const controls = [input(), { ...input(), yaw: Math.PI }];
    const starts = match.fighters.map(fighterPosition);
    try {
      let upright = 1;
      let drift = 0;
      for (let frame = 0; frame < 12 * 120; frame++) {
        match.step(controls[0], false, controls[1]);
        for (const fighter of match.fighters) {
          upright = Math.min(upright, new Vector3(0, 1, 0).applyQuaternion(fighterRotation(fighter)).y);
          drift = Math.max(drift, fighterPosition(fighter).sub(starts[fighter.id]).setY(0).length());
          assert.equal(fighter.phase, 'ready', character.id);
        }
      }
      assert.ok(upright > 0.97, `${character.id} upright ${upright}`);
      assert.ok(drift < 0.22, `${character.id} drift ${drift}`);
    } finally { match.free(); }
  }
});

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

test('the wall and corner shorten arms facing into the ring and keep the floor grip available', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const arm = player.arms[0];
  const punch = { ...input(), held: [true, false] };
  const reach = () => pos(armTip(arm).link).distanceTo(shoulderPosition(player, arm));
  const edge = RING - player.torso.radius() - 0.17;
  function place(x, z) {
    const delta = new Vector3(x, player.body.translation().y, z).sub(pos(player.body));
    for (const body of [player.body, ...player.arms.flatMap(arm => arm.links.map(({ link }) => link))]) {
      body.setTranslation(pos(body).add(delta), true);
      body.setLinvel(new Vector3(), true);
    }
  }
  try {
    stepFor(match, punch, 0.7);
    const normalReach = reach();
    assert.equal(player.wallArmBlend, 0);
    place(0, edge);
    match.step(punch, false);
    assert.ok(player.wallArmBlend > 0 && player.wallArmBlend < 0.25);
    stepFor(match, punch, 0.65);
    assert.equal(player.wallArmBlend, 1);
    assert.equal(player.clinch, false);
    assert.ok(reach() < normalReach * 0.43, String(reach()));
    place(edge, edge);
    stepFor(match, { ...punch, yaw: Math.PI / 4 }, 0.65);
    assert.equal(player.wallArmBlend, 1);
    assert.ok(reach() < normalReach * 0.43);
    stepFor(match, input(), 0.3);
    const grab = { ...punch, yaw: Math.PI / 4, pitch: -1.08 };
    stepFor(match, grab, 0.65);
    assert.ok(arm.planted && arm.floorContactEnabled);
    match.step({ ...grab, held: [false, false] }, false);
    assert.ok(arm.grip);
    place(0, 0);
    match.step(punch, false);
    assert.ok(player.wallArmBlend > 0.7 && player.wallArmBlend < 1);
    stepFor(match, punch, 0.7);
    assert.equal(player.wallArmBlend, 0);
    assert.ok(reach() > normalReach * 0.90);
  } finally { match.free(); }
});

test('a light player hit stays in first person and a hard hit can rebound off the wall', () => {
  // The small launch needs enough speed after the arm solver damps the injected velocity.
  for (const [speed, guarded] of [[4, false], [14, true], [8.6, false], [14, false]]) {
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
      arm.extension = 0.75;
      const shoulder = shoulderPosition(cpu, arm);
      const target = new Vector3(0, 1.50, 4.26);
      for (const [i, part] of arm.links.entries()) {
        part.link.setTranslation(shoulder.clone().lerp(target, (i + 1) / arm.links.length), true);
      }
      armTip(arm).link.setLinvel({ x: 0, y: 0, z: speed }, true);
      const hit = match.step(state, false).find(report => report.type === 'hit' && report.defender === 0);
      assert.ok(hit);
      assert.equal(Boolean(hit.blocked), guarded);
      assert.equal(match.techniques.charge, speed >= 8 && !guarded ? 4 : 1);
      assert.equal(hit.launched, speed > 4 && !guarded);
      assert.equal(hit.largeKnockback, speed === 14 && !guarded);
      assert.equal(canControlFighter(player), !hit.largeKnockback);
      if (!hit.launched) {
        assert.equal(player.phase, 'ready');
        assert.ok(player.body.linvel().z > 0);
        continue;
      }
      assert.ok(player.body.linvel().z > 5 && player.body.linvel().y > 2);
      if (!hit.largeKnockback) {
        match.step({ ...state, yaw: 0.3, held: [true, false] }, false);
        assert.equal(player.phase, 'launch');
        assert.equal(player.yaw, 0.3);
        assert.ok(player.arms[0].extension > 0);
        for (let i = 0; i < 140 && player.phase !== 'ready'; i++) {
          match.step(state, false);
          assert.equal(canControlFighter(player), true);
        }
        assert.equal(player.phase, 'ready');
        continue;
      }
      const phases = new Set();
      let rebounded = false;
      let wallImpact;
      let flight = false;
      for (let frame = 0; frame < 300; frame++) {
        const reports = match.step({ ...state, held: [true, true] }, false);
        wallImpact ??= reports.find(report => report.type === 'wall' && report.defender === 0);
        flight ||= reports.some(report => report.type === 'flight');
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
      assert.ok(wallImpact && wallImpact.direction.z < 0 && wallImpact.point.z > RING - 0.18);
      assert.ok(flight);
      assert.ok(player.wallHits <= 3);
      assert.deepEqual([...phases], ['launch', 'recover', 'ready']);
    } finally {
      match.free();
    }
  }
});

for (const character of CHARACTERS) {
  test(`${character.id} can grip, punch, shield and recover from knockback`, () => {
    const match = newMatch(seeded(), { character });
    const [player, cpu] = match.fighters;
    function move(fighter, offset) {
      const bodies = [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))];
      for (const body of bodies) body.setTranslation(pos(body).add(offset), true);
    }
    function placeArm(arm, end, speed = 0) {
      const shoulder = shoulderPosition(arm.links[0].fighter, arm);
      for (const [index, { link, radius }] of arm.links.entries()) {
        const point = shoulder.clone().lerp(end, (index + 1) / arm.links.length);
        link.setTranslation(point.setY(Math.max(radius, point.y)), true);
        link.setLinvel({ x: 0, y: 0, z: index === arm.links.length - 1 ? speed : 0 }, true);
      }
    }
    try {
      const state = input();
      stepFor(match, state, 0.45);
      const start = fighterPosition(player);
      state.pitch = -0.79;
      state.held[1] = true;
      let contact = false;
      for (let i = 0; i < 115 && !contact; i++) {
        match.step(state, false);
        contact = player.arms[1].planted && player.arms[1].extension > 0.28 && match.time - player.arms[1].bounceAt >= 0.09;
      }
      assert.ok(contact, 'floor grip');
      state.held[1] = false;
      stepFor(match, state, 0.32);
      assert.ok(start.z - fighterPosition(player).z > 0.12, 'forward pull');
      assert.equal(player.arms[1].extension, 0);
      const small = character.stats.size[1] < 1;
      state.pitch = small ? 0 : 0.14;
      stepFor(match, state, small ? 0.55 : 1.05);
      const origin = fighterPosition(player);
      move(cpu, origin.clone().add(new Vector3(small ? 0 : -0.12, 0, small ? -2.28 : -2.52))
        .sub(fighterPosition(cpu)).setY(0));
      // Align the unguarded target before striking; a mid-turn guard can intercept the punch.
      const target = fighterPosition(cpu);
      cpu.yaw = cpu.bodyYaw = 0;
      cpu.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      for (const arm of cpu.arms) {
        arm.aimYaw = 0;
        placeArm(arm, target.clone().add(new Vector3(arm.side * 0.28, 0.39, -1.25)));
      }
      match.step(state, false);
      const eye = firstPersonPosition(fighterPosition(player), player.stats.size[1], RING);
      const sight = pos(cpu.hull.at(-1)).sub(eye);
      state.yaw = Math.atan2(-sight.x, -sight.z);
      state.pitch = Math.atan2(sight.y, Math.hypot(sight.x, sight.z));
      state.held[0] = true;
      let punch;
      for (let i = 0; i < 75 && !punch; i++) {
        punch = match.step(state, false).find(report => report.type === 'hit' && report.attacker === 0);
      }
      assert.ok(punch?.damage > 1, `punch ${punch?.damage}`);
    } finally { match.free(); }

    for (const guarding of [true, false]) {
      const bout = newMatch(seeded(), { character });
      const [defender, attacker] = bout.fighters;
      try {
        const origin = fighterPosition(defender);
        move(attacker, new Vector3(0, 0, origin.z - 2.1 - fighterPosition(attacker).z));
        const arm = attacker.arms[0];
        const head = defender.hull.at(-1);
        const target = pos(head).setZ(origin.z - head.radius() - armTip(arm).radius + 0.038);
        for (const shield of defender.arms) {
          placeArm(shield, target.clone().add(new Vector3(shield.side * (guarding ? 0.27 : 1.14), 0, 0.08)));
        }
        arm.extension = 0.75;
        placeArm(arm, target, 18);
        const reports = bout.step(input(), false);
        if (guarding) {
          const guard = reports.find(report => report.type === 'guard' && report.defender === 0);
          assert.ok(guard, 'shield report');
          assert.equal(bout.techniques.charge, guard.strong ? 4 : 1);
        } else {
          assert.ok(reports.some(report => report.type === 'hit' && report.launched && report.defender === 0), 'knockback');
          assert.ok(defender.body.linvel().z > 4);
          for (let i = 0; i < 360 && defender.phase !== 'ready'; i++) bout.step(input(), false);
          assert.equal(defender.phase, 'ready');
        }
      } finally { bout.free(); }
    }
  });
}

test('slower knockback can cross the camera threshold by travel or height during flight', () => {
  for (const [short, long] of [
    [new Vector3(1.9, 0, 0), new Vector3(2.1, 0, 0)],
    [new Vector3(0, 0.8, 0), new Vector3(0, 1.03, 0)],
  ]) {
    const match = newMatch(seeded(), { practice: true });
    const [player] = match.fighters;
    const origin = fighterPosition(player);
    const bodies = [player.body, ...player.arms.flatMap(arm => arm.links.map(part => part.link))];
    const positions = bodies.map(pos);
    try {
      player.phase = 'launch';
      player.knockback = { origin, large: false };
      for (const [offset, large] of [[short, false], [long, true], [short, true]]) {
        bodies.forEach((body, i) => {
          body.setTranslation(positions[i].clone().add(offset), true);
          body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        });
        match.step(input(), false);
        assert.equal(player.knockback.large, large);
        assert.equal(canControlFighter(player), !large);
      }
    } finally {
      match.free();
    }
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

test('aiming down alone does not move the body, and alternating floor releases pull it forward', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const controls = input();
  try {
    stepFor(match, controls, 0.5);
    const start = fighterPosition(player);
    controls.pitch = -0.66;
    stepFor(match, controls, 0.55);
    assert.ok(player.arms.every(arm => !arm.grip));
    assert.ok(Math.abs(fighterPosition(player).z - start.z) < 0.18);

    for (const side of [0, 1, 0]) {
      const arm = player.arms[side];
      controls.held[side] = true;
      stepFor(match, controls, 0.48);
      assert.ok(arm.planted);
      assert.equal(arm.grip, null);
      const before = fighterPosition(player).z;
      const plant = pos(armTip(arm).link);
      assert.ok(plant.z < before - 0.75);
      controls.held[side] = false;
      match.step(controls, false);
      assert.equal(arm.phase, 'grip-release');
      assert.ok(arm.grip.point.equals(plant));
      for (let i = 0; i < 46; i++) {
        if (arm.grip) assert.ok(Math.hypot(player.body.linvel().x, player.body.linvel().z) <= 4.71);
        match.step(controls, false);
      }
      assert.equal(arm.grip, null);
      assert.ok(before - fighterPosition(player).z > 0.20);
    }
    assert.ok(fighterPosition(player).z < start.z - 0.77);
  } finally {
    match.free();
  }
});

test('a held glove slides across the floor and grips its latest position on release', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const controls = { ...input(), yaw: 0.15, pitch: -0.78 };
  const arm = player.arms[0];
  const tip = armTip(arm);
  try {
    stepFor(match, controls, 0.54);
    controls.held[0] = true;
    stepFor(match, controls, 0.45);
    assert.ok(arm.planted);
    const firstContact = pos(tip.link);
    for (let i = 0; i < 54; i++) {
      controls.yaw += 0.018;
      match.step(controls, false);
      assert.equal(arm.grip, null);
      assert.ok(tip.collider.friction() < 0.25);
    }
    assert.ok(arm.planted);
    const point = pos(tip.link);
    assert.ok(point.distanceTo(firstContact) > 0.55, 'the held glove must be repositionable on the floor');
    const start = fighterPosition(player);
    const towards = point.clone().sub(start).setY(0).normalize();

    controls.held[0] = false;
    for (let i = 0; i < 18; i++) {
      match.step(controls, false);
      assert.ok(arm.planted && arm.grip);
      assert.ok(tip.collider.friction() > 3);
      assert.ok(arm.grip.point.equals(point));
      assert.ok(pos(armTip(arm).link).distanceTo(point) < 0.30);
    }
    assert.equal(arm.extension, 0);
    const pull = fighterPosition(player).sub(start).dot(towards);
    assert.ok(pull > 0.09, `initial pull ${pull}`);
    stepFor(match, controls, 0.31);
    assert.equal(arm.grip, null);
    const travel = fighterPosition(player).sub(start).dot(towards);
    assert.ok(travel > 0.55, `total pull ${travel}`);
  } finally {
    match.free();
  }
});

test('looking away clears floor grip, and a returning fist can re-enable contact without jumping out of the floor', () => {
  const match = newMatch(seeded(), { practice: true });
  const [fighter] = match.fighters;
  const [arm] = fighter.arms;
  const tip = armTip(arm);
  const controls = { ...input(), pitch: -0.78, held: [true, false] };
  try {
    stepFor(match, controls, 0.55);
    assert.ok(arm.floorContactEnabled && arm.planted);
    assert.equal(arm.grip, null);
    const buffer = (FLOOR_AIM_ENTER + FLOOR_AIM_EXIT) / 2;
    controls.pitch = buffer;
    match.step(controls, false);
    assert.ok(arm.lookingDown && arm.floorContactEnabled, 'small motions keep contact on when already looking down');
    controls.held[0] = false;
    match.step(controls, false);
    assert.ok(arm.grip);

    controls.pitch = 0;
    match.step(controls, false);
    assert.equal(arm.grip, null);
    assert.equal(arm.planted, false);
    assert.equal(arm.floorContactEnabled, false);
    assert.equal(arm.phase, 'return');
    controls.held[0] = true;
    controls.pitch = buffer;
    match.step(controls, false);
    assert.ok(!arm.lookingDown && !arm.floorContactEnabled, 'small motions keep contact off until the lower threshold is crossed');

    const point = pos(tip.link);
    tip.link.setTranslation(point.setY(tip.radius - 0.14), true);
    tip.link.setLinvel(new Vector3(), true);
    controls.pitch = -0.78;
    match.step(controls, false);
    assert.ok(arm.lookingDown && !arm.floorContactEnabled && !arm.planted);
    assert.ok(tip.link.translation().y < tip.radius - 0.04);
    stepFor(match, controls, 0.75);
    assert.ok(arm.floorContactEnabled && arm.planted, 'the fist clears the floor and can plant again');

    controls.pitch = 0.30;
    controls.yaw = 1.1;
    match.step(controls, false);
    assert.ok(!arm.floorContactEnabled && !arm.planted && !arm.grip);
    controls.held[0] = false;
    match.step(controls, false);
    assert.equal(arm.grip, null);
    stepFor(match, controls, 0.78);
    assert.equal(arm.phase, 'guard');
    assert.equal(arm.extension, 0);
    assert.ok(fighter.grounded);
  } finally { match.free(); }
});

test('Black Papo strengthens the floor grip only after releasing an extended glove', () => {
  function measure(character) {
    const match = newMatch(seeded(), { practice: true, character });
    const [fighter] = match.fighters;
    const arm = fighter.arms[0];
    const tip = armTip(arm);
    const controls = { ...input(), pitch: -0.80 };
    try {
      stepFor(match, controls, 0.50);
      controls.held[0] = true;
      stepFor(match, controls, 0.50);
      assert.ok(arm.planted && !arm.grip);
      const sliding = tip.collider.friction();
      controls.held[0] = false;
      match.step(controls, false);
      assert.ok(arm.grip);
      return { sliding, friction: tip.collider.friction(), duration: arm.grip.until - arm.grip.start };
    } finally { match.free(); }
  }
  const normal = measure(CHARACTERS[0]);
  const black = measure(CHARACTERS[3]);
  assert.ok(Math.abs(black.sliding - normal.sliding) < 0.01);
  assert.ok(black.friction > normal.friction * 1.35);
  assert.ok(black.duration > normal.duration * 1.35);
});

test('both arms lift clear of the floor and settle back into guard for every fighter', () => {
  for (const character of CHARACTERS) {
    for (const side of [0, 1]) {
      const match = newMatch(seeded(), { practice: true, character });
      const [fighter] = match.fighters;
      const arm = fighter.arms[side];
      const fist = armTip(arm);
      const controls = { ...input(), pitch: -0.80 };
      try {
        stepFor(match, controls, 0.50);
        const guard = pos(fist.link).sub(shoulderPosition(fighter, arm));
        controls.held[side] = true;
        stepFor(match, controls, 0.50);
        assert.ok(arm.planted && !arm.grip, `${character.id} arm ${side} touches and slides`);
        controls.held[side] = false;
        let returned = false;
        let liftTime;
        let returnTime;
        let previous;
        for (let i = 1; i < 96; i++) {
          match.step(controls, false);
          if (i === 1) assert.equal(arm.phase, 'grip-release');
          const tip = pos(fist.link);
          if (arm.phase === 'return') returnTime ??= i * STEP;
          if (returnTime && tip.y > fist.radius + 0.13) liftTime ??= i * STEP;
          if (liftTime) assert.ok(tip.y > fist.radius + 0.04, `${character.id} arm ${side} touched floor again`);
          if (previous) assert.ok(tip.distanceTo(previous) < 0.24, `${character.id} arm ${side} jumped between frames`);
          previous = tip;
          if (arm.phase === 'guard') {
            returned = true;
            assert.ok(tip.sub(shoulderPosition(fighter, arm)).distanceTo(guard) < 0.35);
            break;
          }
        }
        assert.ok(returnTime && liftTime && liftTime - returnTime < 0.15, `${character.id} arm ${side} lifts promptly`);
        assert.ok(returned && !arm.grip && arm.extension === 0, `${character.id} arm ${side} returns to guard`);
      } finally { match.free(); }
    }
  }
});

test('an airborne sweep has no floor pull and cannot propel the torso forward', () => {
  const match = newMatch(seeded(), { practice: true });
  const [player] = match.fighters;
  const controls = { ...input(), held: [true, true] };
  const bodies = [player.body, ...player.arms.flatMap(arm => arm.links.map(part => part.link))];
  try {
    stepFor(match, input(), 0.40);
    for (const body of bodies) {
      body.setTranslation(pos(body).add(new Vector3(0, 4, 0)), true);
      body.setLinvel(new Vector3(), true);
    }
    const start = fighterPosition(player).z;
    pitchOver(match, controls, -1.24, 0.18);
    pitchOver(match, controls, 0, 0.18);
    stepFor(match, controls, 0.14);
    assert.ok(player.arms.every(arm => !arm.planted && !arm.grip));
    assert.ok(Math.abs(fighterPosition(player).z - start) < 0.003);
  } finally {
    match.free();
  }
});

test('a dash requires both arms to start together, extend far enough, and release within the window', () => {
  const both = { ...input(), held: [true, true] };
  const left = { ...input(), held: [true, false] };
  const right = { ...input(), held: [false, true] };
  for (const [name, steps, expected] of [
    ['same step', [[both, 26]], true],
    ['small gaps', [[left, 4], [both, 26], [right, 5]], true],
    ['one arm', [[left, 40]], false],
    ['late second press', [[left, 16], [both, 26]], false],
    ['late second release', [[both, 26], [right, 18]], false],
    ['pressed again during release', [[both, 26], [right, 3], [both, 10]], false],
    ['too short', [[both, 8]], false],
    ['cancelled input', [[both, 26]], false],
  ]) {
    const match = newMatch(seeded(), { practice: true });
    try {
      stepFor(match, input(), 0.4);
      for (const [state, frames] of steps) {
        for (let i = 0; i < frames; i++) assert.ok(!match.step(state, false).some(report => report.type === 'dash-start'), name);
      }
      const reports = match.step({ ...input(), cancelDash: name === 'cancelled input' }, false);
      assert.equal(reports.some(report => report.type === 'dash-start'), expected, name);
    } finally { match.free(); }
  }
});

test('dash scales with arm reach, corrects a downward view, and restores control after landing', () => {
  function trial(pitch, frames, nearWall = false) {
    const match = newMatch(seeded(), { practice: true });
    const [fighter] = match.fighters;
    const view = { ...input(), pitch };
    try {
      if (nearWall) {
        for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
          body.setTranslation(pos(body).add(new Vector3(0, 0, -RING + 1)), true);
        }
      }
      stepFor(match, view, 0.4);
      assert.equal(match.fillPracticeGauge(), true);
      for (let i = 0; i < frames; i++) match.step({ ...view, held: [true, true] }, false);
      const origin = fighterPosition(fighter);
      const report = match.step(view, false).find(event => event.type === 'dash-start');
      assert.ok(report?.direction.y > 0);
      assert.equal(match.canActivateSpecial, false);
      const initialSpeed = -fighter.body.linvel().z;
      let top = origin.y, trails = 0;
      for (let i = 0; i < 153; i++) {
        const next = { ...view, special: i < 3 };
        trails += match.step(next, false).filter(event => event.type === 'dash-trail').length;
        top = Math.max(top, fighterPosition(fighter).y);
        assert.ok(Math.abs(fighterPosition(fighter).z) < RING);
      }
      assert.ok(trails >= 2 && fighter.grounded);
      assert.equal(fighter.dash, null);
      assert.equal(match.techniques.charge, match.techniques.max);
      assert.equal(match.specialIntro, null);
      const end = fighterPosition(fighter);
      if (!nearWall) assert.ok(Math.abs(end.x - origin.x) < 0.05, 'steady aim keeps a straight line');
      stepFor(match, { ...input(), held: [true, false] }, 0.08);
      assert.ok(fighter.arms[0].extension > 0.2 && fighter.arms[1].extension === 0);
      return { height: top - origin.y, distance: origin.z - end.z, initialSpeed };
    } finally { match.free(); }
  }
  const short = trial(0, 13);
  const level = trial(0, 28);
  const down = trial(-Math.PI / 2, 28);
  const up = trial(Math.PI / 6, 28);
  assert.ok(level.distance > short.distance * 1.4 && level.initialSpeed > short.initialSpeed);
  assert.ok(level.height > 0.12 && up.height > level.height + 0.5);
  assert.ok(Math.abs(down.distance - level.distance) < 0.10);
  assert.ok(Math.abs(down.height - level.height) < 0.02);
  trial(0, 28, true);
});

test('dash allows air steering and arm control, and a new release fires on the first grounded step', () => {
  const match = newMatch(seeded(), { practice: true });
  const [fighter] = match.fighters;
  const rising = { ...input(), pitch: Math.PI / 6 };
  const turn = { ...input(), yaw: -Math.PI / 2 };
  const both = { ...turn, held: [true, true] };
  try {
    stepFor(match, input(), 0.35);
    stepFor(match, { ...rising, held: [true, true] }, 0.24);
    assert.ok(match.step(rising, false).some(report => report.type === 'dash-start'));
    stepFor(match, rising, 0.14);
    const start = fighterPosition(fighter);
    const initialYaw = fighter.bodyYaw;
    stepFor(match, { ...turn, held: [true, false] }, 0.10);
    assert.ok(fighter.dash && !fighter.grounded);
    assert.ok(fighter.arms[0].extension > 0.45 && fighter.arms[1].extension === 0);
    assert.ok(fighterPosition(fighter).x > start.x + 0.05 && fighter.body.linvel().x > 0.8);
    assert.ok(Math.abs(fighter.bodyYaw - initialYaw) > 0.05);
    stepFor(match, turn, 0.09);
    stepFor(match, both, 0.13);
    assert.ok(fighter.dash && !fighter.grounded);
    assert.ok(fighter.arms.every(arm => arm.extension >= 0.58));
    assert.ok(!match.step(turn, false).some(report => report.type === 'dash-start'));
    stepFor(match, turn, 0.12);
    assert.ok(fighter.dash && !fighter.grounded);
    for (let i = 0; i < 110 && !fighter.grounded; i++) {
      assert.ok(!match.step(both, false).some(report => report.type === 'dash-start'));
    }
    assert.ok(fighter.grounded);
    assert.equal(fighter.dash, null);
    assert.ok(fighter.arms.every(arm => arm.extension >= 0.58));
    assert.ok(match.step(turn, false).some(report => report.type === 'dash-start'));
    assert.equal(fighter.grounded, false);
  } finally { match.free(); }
});

test('only new airborne presses start a dash punch, with a faster shortest-path arm turn', () => {
  const match = newMatch(seeded(), { practice: true });
  const [fighter] = match.fighters;
  const windup = { ...input(), pitch: Math.PI / 6, yaw: Math.PI - 0.4 };
  const aim = { ...windup, yaw: -Math.PI + 0.7, held: [false, true] };
  const right = fighter.arms[1];
  try {
    stepFor(match, windup, 0.5);
    stepFor(match, { ...windup, held: [true, true] }, 0.25);
    assert.equal(right.attackAttempt?.dash, undefined);
    assert.ok(match.step(windup, false).some(report => report.type === 'dash-start'));
    assert.ok(match.step(aim, false).some(report => report.type === 'dash-punch-start'));
    assert.equal(right.dashAttack, 'strike');
    right.aimYaw = windup.yaw;
    match.step(aim, false);
    const airTurn = shortestArmTurn(windup.yaw, right.aimYaw);
    const regularLimit = fighter.stats.armTurnRate * STEP;
    assert.ok(airTurn > regularLimit && airTurn <= regularLimit * DASH_ATTACK.turn + 1e-9);
    while (fighter.dash) match.step(aim, false);
    assert.equal(right.dashAttack, 'strike');
    stepFor(match, aim, DASH_ATTACK.landingFollowThrough + STEP * 2);
    assert.equal(right.dashAttack, 'return');
    stepFor(match, windup, 0.45);
    assert.equal(right.dashAttack, null);
    right.aimYaw = windup.yaw;
    assert.ok(!match.step(aim, false).some(report => report.type === 'dash-punch-start'));
    assert.ok(Math.abs(shortestArmTurn(windup.yaw, right.aimYaw)) <= regularLimit + 1e-9);
  } finally { match.free(); }
});

test('close arms shorten and separate smoothly even when both fighters swing', () => {
  const match = newMatch(() => 0.5);
  const [player, rival] = match.fighters;
  const arm = player.arms[0], fist = armTip(arm);
  const left = { ...input(), held: [true, false] };
  const opposite = { ...left, yaw: Math.PI };
  const reach = () => pos(fist.link).distanceTo(shoulderPosition(player, arm));
  function spaceApart(distance) {
    for (const fighter of match.fighters) {
      const z = distance / 2 * (fighter === player ? 1 : -1);
      const shift = new Vector3(0, 0, z - fighter.body.translation().z);
      for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
        body.setTranslation(pos(body).add(shift), true);
        body.setLinvel(new Vector3(), true);
      }
    }
  }
  try {
    stepFor(match, left, 0.55);
    const far = reach();
    assert.equal(arm.reachScale, 1);
    spaceApart(1.28);
    match.step(left, false, opposite);
    assert.ok(arm.reachScale < 1 && arm.reachScale > 0.90);
    let escaped = false;
    for (let i = 0; i < 65; i++) {
      const pitch = i < 27 ? -0.8 : 0.15;
      match.step({ ...left, yaw: Math.sin(i * 0.2) * 0.7, pitch }, false, opposite);
      if (arm.untangling) {
        escaped = true;
        assert.equal(arm.grip, null);
        assert.equal(arm.floorContactEnabled, false);
      }
    }
    assert.ok(escaped);
    assert.ok(arm.reachScale < 0.58 && arm.reachScale >= CLOSE_ARM.minReach);
    assert.ok(reach() < far * 0.76);
    assert.equal(arm.extension, 1);
    assert.ok(rival.arms[0].reachScale < 0.58);
    stepFor(match, input(), 0.78);
    assert.equal(arm.extension, 0);
    assert.ok(!arm.untangling && !arm.grip && reach() < 1.45);
    spaceApart(4.6);
    match.step(left, false, opposite);
    assert.ok(arm.reachScale < 0.65);
    stepFor(match, left, 0.8);
    assert.equal(arm.reachScale, 1);
    assert.ok(reach() > far * 0.85);
  } finally { match.free(); }
});

test('a shortened fist still hits an opening and can be stopped by a close guard', () => {
  for (const [distance, guard] of [[1.28, false], [1.55, true]]) {
    const match = newMatch(() => 0.5);
    const [player, defender] = match.fighters;
    const cover = { ...input(), yaw: guard ? 0 : Math.PI };
    try {
      for (const fighter of match.fighters) {
        const shift = new Vector3(0, 0, (fighter === player ? distance / 2 : -distance / 2) - fighter.body.translation().z);
        for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
          body.setTranslation(pos(body).add(shift), true);
        }
      }
      for (let i = 0; i < 100; i++) match.step(input(), false, cover);
      assert.ok(player.arms[0].reachScale < 0.7);
      const punch = { ...input(), pitch: -0.14, held: [true, false] };
      let contact;
      for (let i = 0; i < 45 && !contact; i++) {
        contact = match.step(punch, false, cover).find(report => report.type === (guard ? 'guard' : 'hit'));
      }
      assert.ok(contact && contact.defender === 1);
      assert.ok(contact.point.distanceTo(pos(armTip(player.arms[0]).link)) < 0.5);
      assert.equal(defender.hp < 100, !guard);
    } finally { match.free(); }
  }
});

test('compact arms enter and leave smoothly, keep their contact geometry, and release clear of the floor', () => {
  for (const guard of [false, true]) {
    const match = newMatch(() => 0.5);
    const [player, defender] = match.fighters;
    const arm = player.arms[0];
    const cover = { ...input(), yaw: guard ? Math.PI : 0 };
    const punch = { ...input(), held: [true, false], pitch: -0.14 };
    const distance = () => pos(armTip(arm).link).distanceTo(shoulderPosition(player, arm));
    const radii = player.torso.radius() + defender.torso.radius();
    function place(gap) {
      for (const fighter of match.fighters) {
        const z = (fighter.id === 0 ? 1 : -1) * (radii + gap) / 2;
        const shift = new Vector3(0, 0, z - fighter.body.translation().z);
        if (fighter === defender && !guard) fighter.body.setRotation(new Quaternion(), true);
        for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(({ link }) => link))]) {
          body.setTranslation(pos(body).add(shift), true);
          body.setLinvel(new Vector3(), true);
        }
      }
    }
    try {
      place(0.22);
      match.step(input(), false, cover);
      assert.equal(player.clinch, false);
      place(0.09);
      match.step(input(), false, cover);
      assert.ok(player.clinch && player.clinchBlend > 0 && player.clinchBlend < 0.25);
      place(0.22);
      match.step(input(), false, cover);
      assert.ok(player.clinch);
      place(0.09);
      for (let i = 0; i < 100; i++) match.step(input(), false, cover);
      assert.equal(player.clinchBlend, 1);
      assert.ok(distance() < 0.70);
      for (let i = 0; i < 20; i++) match.step({ ...punch, pitch: -1.3, yaw: 0.7 + i * 0.15 }, false, cover);
      assert.ok(!arm.floorContactEnabled && !arm.grip && !arm.untangling);
      for (let i = 0; i < 65; i++) match.step(input(), false, cover);
      assert.equal(arm.extension, 0);
      place(0.09);
      const reports = [];
      for (let i = 0; i < 40; i++) {
        reports.push(...match.step(punch, false, cover));
        if (player.clinch) assert.ok(distance() < CLINCH_ARM.punchReach + 0.31, String(distance()));
      }
      const contact = reports.find(report => report.type === (guard ? 'guard' : 'hit') && report.defender === 1);
      assert.ok(contact, JSON.stringify(reports));
      assert.equal(reports.filter(report => report.type === contact.type && report.attackId === contact.attackId).length, 1);
      if (guard) assert.ok(reports.filter(report => report.type === 'hit').every(report => report.blocked));
      else assert.ok(defender.hp < 100);
      for (let i = 0; i < 45; i++) match.step(input(), false, cover);
      assert.equal(arm.extension, 0);
      place(0.09);
      for (let i = 0; i < 50; i++) match.step(input(), false, cover);
      assert.ok(player.clinch);
      place(3.6);
      match.step(punch, false, cover);
      assert.ok(!player.clinch && player.clinchBlend > 0.7);
      for (let i = 0; i < 90; i++) match.step(punch, false, cover);
      assert.equal(player.clinchBlend, 0);
      assert.ok(distance() > CLINCH_ARM.punchReach * 2);
    } finally { match.free(); }
  }
});

test('a stalled arm touching the opponent releases after the timeout without a crossing', () => {
  const match = newMatch(() => 0.5);
  const [player] = match.fighters;
  const arm = player.arms[0];
  const glove = new Vector3(0, 1.50, -0.24);
  const extending = { ...input(), held: [true, false] };
  try {
    for (const fighter of match.fighters) {
      const shift = new Vector3(0, 0, (fighter.id === 0 ? 0.7 : -0.7) - fighter.body.translation().z);
      for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
        body.setTranslation(pos(body).add(shift), true);
      }
    }
    for (let i = 0; i < 100; i++) match.step(input(), false, input());
    for (const { body } of match.fighters) {
      body.setEnabledTranslations(false, false, false, true);
      body.setEnabledRotations(false, false, false, true);
    }
    const shoulder = shoulderPosition(player, arm);
    for (const { link } of arm.links) link.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
    const before = match.time;
    while (match.time - before < CLOSE_ARM.stallTime + STEP * 5 && !arm.untangling) {
      arm.links.forEach(({ link }, i) => {
        link.setNextKinematicTranslation(shoulder.clone().lerp(glove, (i + 1) / arm.links.length));
      });
      match.step(extending, false, input());
    }
    assert.ok(arm.untangling && match.time - before >= CLOSE_ARM.stallTime);
    for (const { link } of arm.links) link.setBodyType(R.RigidBodyType.Dynamic, true);
    for (let i = 0; i < 80; i++) match.step(input(), false, input());
    assert.ok(!arm.untangling && pos(armTip(arm).link).distanceTo(glove) > 0.3);
    assert.equal(arm.extension, 0);
  } finally { match.free(); }
});

test('the CPU dashes toward a distant opponent with the same double release', () => {
  const match = newMatch(seeded());
  try {
    stepFor(match, input(), 5.1);
    for (const [id, fighter] of match.fighters.entries()) {
      const offset = new Vector3(0, 0, (id ? -4 : 4) - fighterPosition(fighter).z);
      for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
        body.setTranslation(pos(body).add(offset), true);
      }
    }
    let dash;
    for (let i = 0; i < 110 && !dash; i++) dash = match.step(input()).find(report => report.type === 'dash-start');
    assert.equal(dash?.fighterId, 1);
    assert.ok(dash.direction.z > 0.85);
    assert.equal(match.gauges[1].charge, 0);
  } finally { match.free(); }
});

test('aiming farther places the glove farther away and yields a longer pull', () => {
  function pull(pitch) {
    const match = newMatch(seeded(), { practice: true });
    const [player] = match.fighters;
    const controls = input();
    try {
      stepFor(match, controls, 0.5);
      controls.pitch = pitch;
      stepFor(match, controls, 0.5);
      controls.held[1] = true;
      stepFor(match, controls, 0.53);
      const arm = player.arms[1];
      assert.ok(arm.planted && !arm.grip);
      const bodyAtGrip = fighterPosition(player).z;
      controls.held[1] = false;
      match.step(controls, false);
      const reach = bodyAtGrip - arm.grip.point.z;
      stepFor(match, controls, 0.30);
      const travel = bodyAtGrip - fighterPosition(player).z;
      return { reach, travel };
    } finally {
      match.free();
    }
  }

  const near = pull(-1.45);
  const far = pull(-0.48);
  assert.ok(far.reach > near.reach + 0.25);
  assert.ok(far.travel > near.travel + 0.10);
});

test('straight reach, a sideways turn, and a downward cut land distinct physical attacks', () => {
  for (const [attack, distance] of [['jab', 2.65], ['hook', 2.25], ['slam', 2.65]]) {
    const match = newMatch(() => 0.5);
    const [player, cpu] = match.fighters;
    const controls = { ...input(), yaw: attack === 'hook' ? -0.87 : 0, pitch: attack === 'slam' ? 0.68 : attack === 'jab' ? -0.12 : 0 };
    try {
      for (const [fighter, shift] of [[player, -2.15], [cpu, 2.15 - distance]]) {
        const bodies = [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))];
        for (const body of bodies) body.setTranslation(pos(body).add(new Vector3(0, 0, shift)), true);
      }
      stepFor(match, controls, 0.35);
      {
        const center = fighterPosition(cpu);
        cpu.yaw = cpu.bodyYaw = 0;
        cpu.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        for (const arm of cpu.arms) {
          arm.aimYaw = 0;
          for (const { link } of arm.links) {
            const offset = pos(link).sub(center);
            link.setTranslation(center.clone().add(new Vector3(-offset.x, offset.y, -offset.z)), true);
            link.setLinvel(new Vector3(), true);
          }
        }
        match.step(controls, false);
        if (attack === 'jab') {
          const eye = firstPersonPosition(fighterPosition(player), 1, RING);
          const sight = pos(cpu.hull.at(-1)).sub(eye);
          controls.yaw = Math.atan2(-sight.x, -sight.z);
          controls.pitch = Math.atan2(sight.y, Math.hypot(sight.x, sight.z));
        }
      }
      assert.equal(cpu.hp, 100);
      controls.held[0] = true;
      let hit;
      let trail = false;
      for (let i = 0; i < 90 && !hit; i++) {
        if (i >= 30 && attack === 'hook') controls.yaw = -0.87 + Math.min(1, (i - 30) / 13) * 1.84;
        if (i >= 30 && attack === 'slam') controls.pitch = 0.68 - Math.min(1, (i - 30) / 12) * 1.52;
        const reports = match.step(controls, false);
        trail ||= reports.some(report => report.type === 'swing' && report.attack === attack);
        hit = reports.find(report => report.type === 'hit' && report.defender === 1);
      }
      assert.ok(trail, attack);
      assert.equal(hit?.attack, attack);
      assert.ok(hit?.damage > 3, `${attack}: ${hit?.damage}`);
      const speed = cpu.body.linvel();
      if (attack === 'jab') assert.ok(speed.z < -1);
      if (attack === 'hook') assert.ok(Math.abs(speed.x) > Math.abs(speed.z));
      if (attack === 'slam') assert.ok(speed.y < -1 && speed.z < 0);
    } finally {
      match.free();
    }
  }
});

test('both fists launch toward the center ray in level, rising, falling and diagonal shots', () => {
  for (const [yaw, pitch, side, special] of [[0, 0, 0, false], [0, 0.40, 1, false],
    [0, -0.32, 0, false], [-0.62, 0.28, 1, false], [0.68, -0.25, 1, true]]) {
    const match = newMatch(() => 0.5, { practice: true });
    const [fighter] = match.fighters;
    const arm = fighter.arms[side];
    try {
      stepFor(match, { ...input(), yaw, pitch }, 0.55);
      const forward = centerAimDirection(yaw, pitch);
      const shoulder = shoulderPosition(fighter, arm);
      const target = firstPersonPosition(fighterPosition(fighter), 1, RING).addScaledVector(forward, 3.5);
      const expected = directionToAim(shoulder, target, forward);
      const held = [side === 0, side === 1];
      if (special) {
        assert.equal(match.fillPracticeGauge(), true);
        assert.equal(match.beginSpecialIntro(yaw, pitch), true);
        assert.ok(match.specialIntro.direction.distanceTo(expected) < 0.001);
        match.specialIntro.advance(2);
        assert.equal(match.finishSpecialIntro(), true);
      }
      match.step({ yaw, pitch, held }, false);
      const direction = special ? fighter.special.direction : arm.strikeDirection;
      assert.ok(direction.distanceTo(expected) < 0.001);
      if (special) {
        for (let i = 0; i <= Math.ceil(fighter.character.special.clash.windup / STEP)
          && fighter.special.phase === 'windup'; i++) {
          match.step({ yaw: yaw + 0.62, pitch: pitch - 0.08, held }, false);
        }
        assert.equal(fighter.special.phase, 'strike');
      }
      for (let i = 0; i < 20; i++) match.step({ yaw: yaw + 0.62, pitch: pitch - 0.08, held }, false);
      assert.ok((special ? fighter.special.direction : arm.strikeDirection).distanceTo(direction) < 1e-6);
      const glove = armTip(arm);
      const actual = pos(glove.link).sub(shoulderPosition(fighter, arm));
      assert.ok(actual.length() > 1.5 && actual.normalize().dot(expected) > 0.91, `${yaw}, ${pitch}: ${actual.dot(expected)}`);
      assert.ok(pos(glove.collider).distanceTo(pos(glove.link)) < 1e-5);
    } finally { match.free(); }
  }
});

test('combined yaw and pitch obey each fighter’s turn limit while the view updates immediately', () => {
  const angle = degrees => degrees * Math.PI / 180;
  assert.ok(Math.abs(shortestArmTurn(angle(350), angle(10)) - angle(20)) < 1e-12);
  assert.ok(Math.abs(shortestArmTurn(angle(10), angle(350)) - angle(-20)) < 1e-12);
  assert.equal(shortestArmTurn(0, Math.PI), Math.PI);
  assert.equal(shortestArmTurn(0, -Math.PI), Math.PI);
  for (const character of CHARACTERS) {
    const match = newMatch(seeded(), { practice: true, character });
    const [fighter] = match.fighters;
    const [arm] = fighter.arms;
    const controls = input();
    try {
      arm.aimYaw = angle(350);
      Object.assign(controls, { yaw: angle(10), pitch: -0.8 });
      match.step(controls, false);
      assert.ok(shortestArmTurn(angle(350), arm.aimYaw) > 0);
      let fastest = 0;
      for (let frame = 0; frame < 100; frame++) {
        Object.assign(controls, frame < 15 ? { yaw: -2.8, pitch: 0.52, held: [true, false] }
          : frame < 29 ? { yaw: 1.8, pitch: -1.5 }
            : { yaw: -0.2, pitch: 0.2, held: [false, false] });
        const { aimYaw, aimPitch } = arm;
        match.step(controls, false);
        const step = Math.hypot(shortestArmTurn(aimYaw, arm.aimYaw), arm.aimPitch - aimPitch);
        assert.ok(step <= character.stats.armTurnRate * STEP + 1e-12, character.id);
        fastest = Math.max(fastest, step / STEP);
        assert.equal(fighter.yaw, controls.yaw);
        assert.equal(fighter.pitch, controls.pitch);
      }
      assert.ok(Math.abs(fastest - character.stats.armTurnRate) < 1e-7);
      assert.ok(Math.abs(shortestArmTurn(arm.aimYaw, controls.yaw)) < 0.04);
    } finally { match.free(); }
  }
});

test('both gloves can follow a smooth upward look after a level punch has extended', () => {
  for (const side of [0, 1]) {
    const match = newMatch(seeded(), { practice: true });
    const [fighter] = match.fighters;
    const arm = fighter.arms[side];
    const controls = { ...input(), held: [false, false] };
    const relativeHeight = () => pos(armTip(arm).link).y - shoulderPosition(fighter, arm).y;
    try {
      stepFor(match, controls, 0.55);
      controls.held[side] = true;
      stepFor(match, controls, 0.45);
      const level = relativeHeight();
      const launchDirection = arm.strikeDirection.clone();
      for (let i = 1; i <= 40; i++) {
        controls.pitch = Math.PI / 6 * i / 40;
        match.step(controls, false);
        if (i === 1) assert.ok(Math.abs(relativeHeight() - level) < 0.08, 'the glove should trail the view');
      }
      stepFor(match, controls, 0.18);
      assert.ok(relativeHeight() > level + 0.65, `glove ${side} lift: ${relativeHeight() - level}`);
      assert.equal(arm.extension, 1);
      assert.ok(arm.strikeDirection.equals(launchDirection));
      assert.ok(pos(armTip(arm).collider).distanceTo(pos(armTip(arm).link)) < 1e-5);
    } finally { match.free(); }
  }
});

test('a long glove stays steady during small aim motions and still settles after a flick and release', () => {
  const match = newMatch(seeded(), { practice: true, character: CHARACTERS[1] });
  const [fighter] = match.fighters;
  const [arm] = fighter.arms;
  const glove = armTip(arm).link;
  const controls = input();
  const relativeTip = () => pos(glove).sub(shoulderPosition(fighter, arm));
  try {
    stepFor(match, controls, 0.55);
    controls.held[0] = true;
    stepFor(match, controls, 0.68);
    let previous = relativeTip();
    let energy = 0;
    for (let i = 0; i < 100; i++) {
      controls.yaw = Math.sin(i * 0.42) * 0.04;
      controls.pitch = Math.sin(i * 0.53) * 0.035;
      match.step(controls, false);
      const point = relativeTip();
      if (i >= 10) energy += point.distanceToSquared(previous);
      previous = point;
    }
    assert.ok(Math.sqrt(energy / 90) < 0.004);
    Object.assign(controls, { yaw: 0.94, pitch: 0.28 });
    const before = relativeTip();
    stepFor(match, controls, 0.45);
    assert.ok(relativeTip().distanceTo(before) > 0.9);
    controls.held[0] = false;
    stepFor(match, controls, 0.48);
    assert.equal(arm.phase, 'guard');
    assert.equal(arm.extension, 0);
    const returned = relativeTip();
    stepFor(match, controls, 0.18);
    assert.ok(relativeTip().distanceTo(returned) < 0.18);
  } finally { match.free(); }
});

test('the center ray falls back to facing if the aim point is near or behind the shoulder', () => {
  const origin = new Vector3(1, 2, 3);
  const forward = centerAimDirection(Math.PI, 0.2);
  assert.deepEqual(directionToAim(origin, origin.clone().add(new Vector3(0, 0.03, 0)), forward), forward);
  assert.deepEqual(directionToAim(origin, origin.clone().addScaledVector(forward, -2), forward), forward);
});

test('an angled reticle punch damages an opponent above or below the launch point', () => {
  for (const [yaw, height] of [[-0.50, 0.72], [0.58, -0.48]]) {
    const match = newMatch(() => 0.5);
    const [player, cpu] = match.fighters;
    const move = (fighter, offset) => {
      for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
        body.setTranslation(pos(body).add(offset), true);
        body.setLinvel(new Vector3(), true);
      }
    };
    try {
      const forward = centerAimDirection(yaw, 0);
      move(player, new Vector3(0, height < 0 ? 0.65 : 0, -2.15));
      const place = fighterPosition(player).addScaledVector(forward, 2.30);
      place.y += height;
      move(cpu, place.sub(fighterPosition(cpu)));
      const controls = { ...input(), yaw };
      // Put the defender's arms behind its body so the test exercises a direct hit.
      const center = fighterPosition(cpu);
      cpu.yaw = cpu.bodyYaw = yaw;
      const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
      cpu.body.setRotation(rotation, true);
      for (const arm of cpu.arms) {
        arm.aimYaw = yaw;
        for (const { link } of arm.links) {
          const offset = pos(link).sub(center);
          link.setTranslation(center.clone().add(new Vector3(-offset.x, offset.y, -offset.z).applyQuaternion(rotation)), true);
        }
      }
      match.step(controls, false);
      const eye = firstPersonPosition(fighterPosition(player), 1, RING);
      const sight = pos(cpu.hull.at(-1)).sub(eye);
      controls.yaw = Math.atan2(-sight.x, -sight.z);
      controls.pitch = Math.atan2(sight.y, Math.hypot(sight.x, sight.z));
      controls.held[height > 0 ? 0 : 1] = true;
      let hit;
      for (let i = 0; i < 36 && !hit; i++) hit = match.step(controls, false).find(r => r.type === 'hit' && r.defender === 1);
      assert.ok(hit?.damage > 1, `angle ${yaw}, height ${height}`);
      assert.equal(Math.sign(hit.direction.y), Math.sign(height));
    } finally { match.free(); }
  }
});

test('a fast downward strike rebounds at the fists without lifting the body', () => {
  function strike(duration, held) {
    const match = newMatch(seeded(), { practice: true });
    const [player] = match.fighters;
    const state = input();
    try {
      stepFor(match, state, 0.5);
      state.held = held;
      stepFor(match, state, 0.34);
      const origin = fighterPosition(player).y;
      const frames = Math.round(duration / STEP);
      let peak = origin;
      const bounced = [];
      let stillBouncing = false;
      for (let i = 1; i <= frames + 265; i++) {
        state.pitch = -Math.PI / 2 * Math.min(1, i / frames);
        match.step(state, false);
        assert.ok(player.grounded);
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
      assert.ok(player.arms.every((arm, i) => arm.planted === held[i]));
      for (const arm of player.arms.filter((_, i) => held[i])) {
        const delta = pos(armTip(arm).link).sub(shoulderPosition(player, arm));
        assert.ok(delta.y < -0.85 && Math.abs(delta.z) < 0.95);
      }
      return { lift: peak - origin, bounced };
    } finally {
      match.free();
    }
  }

  const slow = strike(1.4, [true, true]);
  assert.deepEqual(slow.bounced, []);
  const quick = strike(0.08, [true, true]);
  assert.deepEqual(new Set(quick.bounced.map(([side]) => side)), new Set([-1, 1]));
  assert.ok(quick.bounced.every(([, , speed]) => speed > 1));
  assert.ok(quick.lift < 0.003);
  const single = strike(0.08, [true, false]);
  assert.ok(single.lift < 0.003);
});

test('repeated swings, jabs and returns cannot move a fighter without a floor grip or a hit', () => {
  for (const character of CHARACTERS) {
    const match = newMatch(seeded(), { practice: true, character });
    const [fighter] = match.fighters;
    const control = input();
    try {
      stepFor(match, control, 0.45);
      const origin = fighterPosition(fighter);
      for (let i = 0; i < 540; i++) {
        const cycle = i % 90;
        Object.assign(control, { yaw: Math.sin(i * 0.48) * 1.45, pitch: Math.sin(i * 0.31) * 0.38,
          held: [cycle < 44, cycle > 25 && cycle < 68] });
        match.step(control, false);
        assert.ok(fighterPosition(fighter).distanceTo(origin) < 0.003, character.id);
        assert.ok(fighter.grounded && !fighter.knockback);
        assert.ok(Math.abs(fighter.body.linvel().y) < 0.003);
      }
    } finally { match.free(); }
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

test('CPU reacts to visible glove motion with a delay and guards on the incoming side', () => {
  function response(difficulty, side, approaching) {
    const match = newMatch(() => 0.5, { difficulty });
    const [player, cpu] = match.fighters;
    try {
      stepFor(match, input(), 0.55);
      const fist = armTip(player.arms[0]).link;
      for (let frame = 0; frame < 27; frame++) {
        const target = cpu.torso.translation();
        player.arms[0].extension = 0.8;
        fist.setTranslation({ x: target.x + (side ? -0.49 : 0.49), y: target.y + 0.25, z: target.z + 1.15 }, true);
        fist.setLinvel({ x: 0, y: 0, z: approaching ? -8 : 8 }, true);
        cpu.arms.forEach(arm => { arm.extension = 0; arm.phase = 'guard'; });
        match.step(input());
        if (cpu.arms.some(arm => arm.phase === 'return')) {
          assert.equal(cpu.arms[side].phase, 'return');
          assert.notEqual(cpu.arms[1 - side].phase, 'return');
          return frame;
        }
      }
      return Infinity;
    } finally { match.free(); }
  }
  const advanced = response('advanced', 0, true);
  const beginner = response('beginner', 1, true);
  assert.ok(advanced > 0 && advanced < beginner && Number.isFinite(beginner));
  assert.equal(response('standard', 0, false), Infinity);
});

test('CPU follows a closing dash with an attack and retreats from danger without dashing into the wall', () => {
  for (const mode of ['approach', 'retreat', 'wall']) {
    const match = newMatch(() => 0.2, { difficulty: 'advanced' });
    const [player, cpu] = match.fighters;
    try {
      stepFor(match, input(), 0.9);
      const distance = mode === 'approach' ? 4.6 : 1.52;
      const cpuZ = mode === 'wall' ? -4.53 : -distance / 2;
      for (const [fighter, z] of [[player, cpuZ + distance], [cpu, cpuZ]]) {
        const delta = new Vector3(0, 0, z - fighter.body.translation().z);
        for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(({ link }) => link))]) {
          body.setTranslation(pos(body).add(delta), true);
          body.setLinvel(new Vector3(), true);
        }
      }
      if (mode !== 'approach') cpu.hp = 24;
      const events = [];
      for (let i = 0; i < 170; i++) events.push(...match.step(input()).filter(report => report.fighterId === 1));
      const dashes = events.filter(report => report.type === 'dash-start');
      assert.equal(dashes.length, 1);
      const { direction } = dashes[0];
      if (mode === 'approach') {
        assert.ok(direction.z > 0.8);
        const punch = events.find(report => report.type === 'dash-punch-start');
        assert.ok(punch && events.some(report => report.type === 'dash-punch-trail' && report.attackId === punch.attackId));
      } else {
        assert.ok(mode === 'wall' ? Math.abs(direction.x) > 0.8 && Math.abs(direction.z) < 0.3 : direction.z < -0.8);
        assert.ok(!events.some(report => report.type === 'dash-punch-start'));
      }
    } finally { match.free(); }
  }
});

test('CPU uses horizontal swings on level ground and vertical swings against an opponent above', () => {
  for (const height of [0, 0.86]) {
    const match = newMatch(() => 0.2, { difficulty: 'advanced' });
    const [player, cpu] = match.fighters;
    try {
      stepFor(match, input(), 0.9);
      const distance = height ? 2.25 : 2.15;
      for (const [fighter, y, z] of [[player, height, distance / 2], [cpu, 0, -distance / 2]]) {
        const delta = new Vector3(0, y, z - fighter.body.translation().z);
        for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(({ link }) => link))]) {
          body.setTranslation(pos(body).add(delta), true);
          body.setLinvel(new Vector3(), true);
        }
      }
      if (height) {
        player.standing = player.grounded = false;
        player.body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
        player.body.setNextKinematicTranslation(player.body.translation());
      } else player.body.setLinvel({ x: 0.9, y: 0, z: 0 }, true);
      const hits = [];
      for (let i = 0; i < 190; i++) {
        hits.push(...match.step(input()).filter(report => report.type === 'hit' && report.attacker === 1));
      }
      assert.ok(hits.some(report => report.attack === (height ? 'slam' : 'hook')));
    } finally { match.free(); }
  }
});

test('the long-range CPU can attack from beyond the short-range fighter’s reach', () => {
  function attackAtRange(opponent) {
    const match = newMatch(seeded(), { opponent });
    try {
      stepFor(match, input(), 0.60);
      const cpu = match.fighters[1];
      const offset = new Vector3(0, 0, 1.4);
      for (const body of [cpu.body, ...cpu.arms.flatMap(arm => arm.links.map(({ link }) => link))]) {
        body.setTranslation(pos(body).add(offset), true);
      }
      match.step(input());
      return cpu.arms.some(arm => arm.heldSince === match.time && !arm.wantsGrip);
    } finally { match.free(); }
  }
  assert.ok(attackAtRange(CHARACTERS[1]));
  assert.equal(attackAtRange(CHARACTERS[4]), false);
});

test('both fighters can score a KO and the replay locks combat and reuses the same impact', () => {
  const series = createSeries();
  for (const winner of [0, 1, 1, 0, 0]) {
    const match = newMatch(seeded());
    try {
      const [player, cpu] = match.fighters;
      const attacker = match.fighters[winner];
      const defender = match.fighters[1 - winner];
      assert.deepEqual(match.fighters.map(fighter => fighter.hp), [100, 100]);
      assert.deepEqual(match.gauges.map(gauge => gauge.charge), [0, 0]);
      player.body.setTranslation({ x: 0, y: 0.86, z: -3 }, true);
      cpu.body.setTranslation({ x: 0, y: 0.86, z: -5 }, true);
      defender.hp = winner === 0 ? 10 : 1;
      const speed = winner === 0 ? 14 : 4;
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
      const arm = attacker.arms[0];
      arm.extension = 0.75;
      const shoulder = shoulderPosition(attacker, arm);
      const target = new Vector3(0, 1.50, winner === 0 ? -4.30 : -3.71);
      for (const [i, part] of arm.links.entries()) {
        part.link.setTranslation(shoulder.clone().lerp(target, (i + 1) / arm.links.length), true);
      }
      armTip(arm).link.setLinvel({ x: 0, y: 0, z: winner === 0 ? -speed : speed }, true);
      const reports = match.step(input(), false);
      assert.ok(reports.some(report => report === match.knockout));
      assert.equal(match.gauges[winner].charge, 0);
      assert.ok(match.gauges[defender.id].charge > 0);
      assert.equal(match.winner, winner);
      assert.equal(defender.hp, 0);
      const clock = match.time;
      const replay = createKnockoutReplay(match);
      const first = replay.advance(0);
      let second = first;
      while (second.shot === 0) second = replay.advance(1 / 120);
      assert.equal(second.time, 0);
      assert.ok(first.poses[defender.id].position.equals(second.poses[defender.id].position));
      assert.equal(match.time, clock);
      assert.deepEqual(match.step({ ...input(), held: [true, true], special: true }, false), []);
      assert.equal(match.time, clock);
      assert.equal(match.beginSpecialIntro(0), false);
      assert.equal(replay.advance(9).complete, true);
      assert.equal(series.finishSet(winner), true);
      assert.equal(series.finishSet(winner), false);
      if (series.winner === null) assert.equal(series.nextSet(), true);
    } finally { match.free(); }
  }
  assert.deepEqual(series.scores, [3, 2]);
  assert.equal(series.winner, 0);
  assert.equal(series.nextSet(), false);
});

test('KO shots near the corner keep both fighters in frame without an ultra-wide lens', () => {
  const corners = [new Vector3(-3.7, 0.86, -2.7), new Vector3(5.37, 0.50, 5.35)];
  const outward = new Vector3(1, 0, 1).normalize();
  for (const aspect of [1, 16 / 9, 21 / 9]) {
    const camera = new PerspectiveCamera(74, aspect, 0.045, 65);
    for (const shot of [0, 1]) {
      const poses = corners.map(position => ({ position, arms: [[position.clone().add(new Vector3(-0.6, 0.15, -1.1))]] }));
      const frame = { hit: { attacker: 0, defender: 1 }, poses, shot,
        alternate: outward, side: outward, direction: new Vector3(1, 0, -1).normalize() };
      const checkFraming = () => {
        assert.ok(camera.fov <= 55.01);
        assert.ok(Math.max(Math.abs(camera.position.x), Math.abs(camera.position.z)) <= RING - 0.27);
        for (const { position, arms } of poses) {
          const points = [position, position.clone().add(new Vector3(0, 1.32, 0)), ...arms.flat()];
          for (const point of points) {
            const ndc = point.clone().project(camera);
            assert.ok(Math.max(Math.abs(ndc.x), Math.abs(ndc.y)) < 0.94 && Math.abs(ndc.z) < 1,
              `shot ${shot} at ${aspect}: ${ndc.toArray()}`);
          }
        }
      };
      frameKnockoutCamera(camera, frame);
      checkFraming();
    }
  }
});

test('the fruit burst stays close even when the winner and their arms are across the ring', () => {
  const victim = new Vector3(5.37, 0.50, 5.35);
  const hit = { attacker: 0, defender: 1 };
  const fighters = [{ character: CHARACTERS[0] }, { character: CHARACTERS[3] }];
  const outward = new Vector3(1, 0, 1).normalize();
  const remoteWinner = new Vector3(-5, 0.86, -5);
  const replay = { hit, shot: 1, alternate: outward, poses: [
    { position: remoteWinner, arms: [[new Vector3(-5, 2, 2)]] }, { position: victim },
  ] };
  for (const aspect of [1, 16 / 9, 21 / 9]) {
    const camera = new PerspectiveCamera(52, aspect, 0.045, 65);
    const scene = createSetCelebration(replay, fighters, true);
    const burst = scene.advance(0.49);
    frameSetCamera(camera, replay, burst);
    assert.ok(camera.fov <= 43.01 && camera.position.distanceTo(burst.origin) < 4.8);
    assert.ok(Math.max(Math.abs(camera.position.x), Math.abs(camera.position.z)) < RING - 0.27);
    const center = burst.origin.clone().project(camera);
    assert.ok(Math.abs(center.x) < 0.18 && Math.abs(center.y) < 0.22);
    const top = burst.origin.clone().add(new Vector3(0, 1, 0)).project(camera);
    assert.ok(Math.abs(top.y - center.y) > 0.50, `burst too small at ${aspect}`);
    for (const age of [0, 0.22, 0.47]) {
      for (const piece of burst.particles) {
        const ndc = setParticlePosition(new Vector3(), burst.origin, piece, age).project(camera);
        assert.ok(Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z)) < 1);
      }
    }
  }
});

test('all five set celebrations pop once and contain the fruit pieces', () => {
  const palette = new Set();
  for (const [i, character] of CHARACTERS.entries()) {
    const loser = i % 2, winner = 1 - loser;
    const fighters = [{ character }, { character }];
    const positions = [new Vector3(RING - 0.24, 0.44, RING - 0.28), new Vector3(-2.0, 0.86, 0.7)];
    if (loser) positions.reverse();
    const replay = { hit: { attacker: winner, defender: loser }, poses: positions.map(position => ({ position })), shot: 1,
      alternate: new Vector3(1, 0, 1).normalize() };
    const scene = createSetCelebration(replay, fighters, i === 4);
    assert.equal(scene.finish, replay);
    const before = scene.advance(0.12);
    assert.equal(before.hidden, false);
    assert.equal(before.pop, false);
    assert.ok(before.squash > 0);
    const burst = scene.advance(0.16);
    assert.equal(burst.loser, loser);
    assert.equal(burst.winner, winner);
    assert.ok(burst.pop && burst.hidden);
    assert.equal(burst.particles.length, i === 4 ? 36 : 26);
    assert.deepEqual(new Set(burst.particles.map(particle => particle.kind)), new Set(['leaf', 'juice', 'flesh']));
    assert.deepEqual(createSetCelebration(replay, fighters, i === 4).advance(0.28).particles, burst.particles);
    palette.add(burst.juice);
    for (const particle of burst.particles) {
      const p = setParticlePosition(new Vector3(), burst.origin, particle, particle.life);
      assert.ok(p.y >= particle.size && Math.abs(p.x) < RING && Math.abs(p.z) < RING);
    }
    for (const aspect of [16 / 9, 667 / 360, 1.15]) {
      const camera = new PerspectiveCamera(52, aspect);
      frameSetCamera(camera, replay, burst);
      const center = burst.origin.clone().project(camera);
      assert.ok(Math.abs(center.x) < 0.18 && Math.abs(center.y) < 0.30);
    }
    assert.equal(scene.advance(0.04).pop, false);
    const done = scene.advance(1);
    assert.ok(done.complete && !done.pop);
    assert.equal(done.elapsed, SET_CELEBRATION_DURATION);
  }
  assert.equal(palette.size, 5);
});

test('all five victory dances use the final KO position and hold a distinct finish on either side', () => {
  const finishes = new Set();
  for (const character of CHARACTERS) {
    for (const winner of [0, 1]) {
      const fighters = [0, 1].map(id => ({ character: id === winner ? character : CHARACTERS[0],
        stats: (id === winner ? character : CHARACTERS[0]).stats }));
      const poses = [0, 1].map(i => ({ position: new Vector3(0.4, 0.86, i === winner ? -1 : 2.9),
        rotation: new Quaternion(), leaves: new Vector3(), arms: [[], []] }));
      const impact = new Vector3(0.9, 1.24, 0.34);
      const scores = winner === 0 ? [3, 2] : [2, 3];
      const scene = createVictory({ winner, scores, fighters, hit: { point: impact }, poses, facing: new Vector3(0, 0, 1) });
      assert.equal(scene.result, winner === 0 ? 'YOU WIN' : 'YOU LOSE');
      assert.deepEqual(scene.scores, scores);
      assert.ok(scene.impact.equals(impact));
      assert.deepEqual([scene.origin.x, scene.origin.z], [impact.x, impact.z]);
      assert.equal(scene.advance(0).showResult, false);
      const dance = scene.advance(1.48);
      const finish = scene.advance(3);
      const hold = scene.advance(2);
      assert.notDeepEqual(dance.poses[winner].dance.arms, finish.poses[winner].dance.arms);
      assert.deepEqual(dance.poses[1 - winner], finish.poses[1 - winner]);
      assert.deepEqual(finish.poses, hold.poses);
      assert.equal(finish.resultBeat, true);
      assert.equal(hold.actions, true);
      if (winner === 0) finishes.add(JSON.stringify(finish.poses[0].dance.arms));
      for (const aspect of [16 / 9, 667 / 360]) {
        const camera = new PerspectiveCamera(55, aspect);
        frameVictoryCamera(camera, dance);
        camera.updateMatrixWorld();
        for (const { position } of dance.poses) {
          const ndc = position.clone().project(camera);
          assert.ok(Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1);
        }
      }
    }
  }
  assert.equal(finishes.size, 5);
});

test('practice has one fighter and allows real floor movement without combat', () => {
  const match = newMatch(() => { throw new Error('CPU logic ran during practice'); }, { practice: true });
  try {
    assert.deepEqual(match.fighters.map(fighter => fighter.id), [0]);
    const [player] = match.fighters;
    const controls = { ...input(), pitch: -Math.PI / 2 };
    stepFor(match, controls, 0.55);
    assert.equal(player.arms[1].grip, null);
    const before = fighterPosition(player).z;
    controls.held[1] = true;
    const events = [];
    for (let frame = 0; frame < 84; frame++) events.push(...match.step(controls));
    controls.held[1] = false;
    for (let frame = 0; frame < 30; frame++) events.push(...match.step(controls));
    assert.ok(events.some(event => event.type === 'floor'));
    assert.ok(events.every(event => event.type !== 'hit' && event.type !== 'guard'));
    assert.ok(Math.abs(fighterPosition(player).z - before) > 0.03 || fighterPosition(player).y > 1.0);
    assert.equal(player.hp, 100);
    assert.equal(match.winner, null);
  } finally {
    match.free();
  }
});
