import assert from 'node:assert/strict';
import test from 'node:test';
import R from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';
import { armTip, canAimFighter, fighterPosition, newMatch, preparePhysics, RING, shoulderPosition, STEP, SUPER_FLY_DURATION,
  TIME_STOP_DURATION, TIME_STOP_HIT_DURATION } from '../src/physics.js';
import { chargeForContact, createTechniqueGauge } from '../src/techniques.js';
import { CHARACTERS } from '../src/characters.js';

await preparePhysics();

const idle = { yaw: 0, pitch: 0, held: [false, false] };
const position = ({ x, y, z }) => new Vector3(x, y, z);
const stepFor = (match, time, input = idle) => {
  for (let frame = 0; frame < time / STEP; frame++) match.step(input, false);
};

function slide(fighter, x, z) {
  const bodies = [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))];
  for (const body of bodies) body.setTranslation(position(body.translation()).add(new Vector3(x, 0, z)), true);
}

function fillGauge(match) {
  stepFor(match, 0.50);
  match.techniques.fill();
}

function finishIntro(match) {
  match.specialIntro.advance(2);
  assert.equal(match.finishSpecialIntro(), true);
}

function prepareSpecial(match, yaw = 0) {
  assert.equal(match.beginSpecialIntro(yaw), true);
  finishIntro(match);
}

function finishImpact(match, yaw) {
  prepareSpecial(match, yaw);
  for (let i = 0; i < 270; i++) {
    match.step({ ...idle, yaw }, false);
    if (!match.fighters[0].special) return;
  }
  assert.fail('Big Impact did not recover');
}

test('every fighter charges only its own special and keeps it until spent', () => {
  for (const { id, special } of CHARACTERS) {
    const gauge = createTechniqueGauge(special);
    const max = id === 'yellow-piner' ? 4 : 8;
    assert.equal(gauge.max, max);
    assert.equal(gauge.charge, 0);
    assert.equal(gauge.spend(), null);
    for (let i = 1; i < max; i++) {
      gauge.chargeFromContact({ type: 'guard', attackId: i });
      assert.equal(gauge.charge, i);
      assert.equal(gauge.selected, null);
    }
    gauge.chargeFromContact({ type: 'guard', attackId: max });
    const selected = gauge.selected;
    assert.equal(selected, special);
    gauge.chargeFromContact({ type: 'hit', attackId: 20, special: true });
    assert.equal(gauge.charge, max);
    assert.equal(gauge.selected, selected);
    assert.equal(gauge.spend(), selected);
    assert.equal(gauge.selected, null);
    gauge.chargeFromContact({ type: 'hit', attackId: 20, special: true });
    assert.equal(gauge.charge, 0, 'a contact seen at full charge stays counted after spending');
  }
});

test('actual guards and hits fill the player gauge and Space spends the selected move', () => {
  const match = newMatch(() => 0.22);
  try {
    stepFor(match, 0.60);
    assert.equal(match.techniques.charge, 0, 'short arms alone do not charge');
    const counted = new Set();
    let charge = 0;
    let guarded = false;
    for (let frame = 0; frame < 2600 && !match.techniques.selected; frame++) {
      const reports = match.step(idle);
      for (const report of reports.filter(report => ['guard', 'hit'].includes(report.type) && report.defender === 0)) {
        guarded ||= report.type === 'guard';
        if (counted.has(report.attackId)) continue;
        counted.add(report.attackId);
        charge = Math.min(match.techniques.max, charge + chargeForContact(report));
      }
      assert.equal(match.techniques.charge, charge);
    }
    assert.ok(guarded);
    assert.equal(match.techniques.charge, 4);
    assert.equal(match.techniques.selected.id, 'impact');
    for (let frame = 0; frame < 360 && !match.canActivateSpecial; frame++) match.step(idle, false);
    assert.equal(match.canActivateSpecial, true);
    assert.deepEqual(match.step({ ...idle, special: true }), []);
    assert.equal(match.specialIntro.technique.id, 'impact');
    assert.equal(match.techniques.charge, 0);
    assert.equal(match.techniques.selected, null);
    finishIntro(match);
    assert.ok(match.step(idle).some(report => report.type === 'special' && report.attack === 'impact' && report.phase === 'windup'));
  } finally { match.free(); }
});

test('a guard and a light hit give one unit, a severe hit gives four, and one attack cannot charge twice', () => {
  const gauge = createTechniqueGauge(CHARACTERS[1].special);
  const enemy = createTechniqueGauge(CHARACTERS[0].special);
  gauge.chargeFromContact({ type: 'hit', attackId: 1, damage: 5 });
  gauge.chargeFromContact({ type: 'guard', attackId: 2 });
  gauge.chargeFromContact({ type: 'hit', attackId: 2, damage: 4, blocked: true });
  assert.equal(gauge.charge, 2);
  for (const impact of [{ damage: 20 }, { force: 12 }, { largeKnockback: true }, { attackSize: 1.4 }, { special: true }]) {
    assert.equal(chargeForContact({ type: 'hit', ...impact }), 4);
  }
  gauge.chargeFromContact({ type: 'hit', attackId: 3, special: true });
  gauge.chargeFromContact({ type: 'hit', attackId: 3, special: true });
  assert.equal(gauge.charge, 6);
  assert.equal(enemy.charge, 0);
  gauge.chargeFromContact({ type: 'hit', attackId: 4, force: 12 });
  assert.equal(gauge.charge, 8);
  assert.ok(gauge.spend());
  assert.equal(gauge.charge, 0);
  enemy.chargeFromContact({ type: 'hit', attackId: 1, force: 12 });
  assert.equal(enemy.charge, 4);
  assert.equal(enemy.spend(), CHARACTERS[0].special);
});

test('the CPU spends only its own gauge and plays its special intro before attacking', () => {
  const match = newMatch(() => 0.22);
  try {
    stepFor(match, 0.60);
    slide(match.fighters[1], 0, 2.12);
    match.gauges[1].fill();
    assert.deepEqual(match.step(idle), []);
    assert.equal(match.specialIntro.fighterId, 1);
    assert.deepEqual(match.gauges.map(gauge => gauge.charge), [0, 0]);
    const time = match.time;
    assert.deepEqual(match.step(idle), []);
    assert.equal(match.time, time);
    finishIntro(match);
    const reports = match.step(idle);
    assert.ok(reports.some(report => report.type === 'special' && report.attack === 'impact' && report.phase === 'windup'));
    assert.equal(match.fighters[0].special, null);
    assert.equal(match.fighters[1].special.id, 'impact');
  } finally { match.free(); }
});

test('one extended attack counts once across several guard contacts, even after a rebound', () => {
  const match = newMatch(() => 0.25);
  const [player, cpu] = match.fighters;
  const strike = cpu.arms[0];
  function setArm(arm, target, incoming = 0) {
    const shoulder = shoulderPosition(arm.links[0].fighter, arm);
    for (const [i, { link }] of arm.links.entries()) {
      link.setTranslation(shoulder.clone().lerp(target, (i + 1) / arm.links.length), true);
      link.setLinvel({ x: 0, y: 0, z: i === arm.links.length - 1 ? incoming : 0 }, true);
    }
  }
  function contact() {
    const origin = fighterPosition(player);
    const other = fighterPosition(cpu);
    slide(cpu, origin.x - other.x, origin.z - 2.1 - other.z);
    // Restore the starting pose so the next contact tests the same attack, not a fallen CPU.
    cpu.phase = 'ready';
    cpu.body.setTranslation({ x: origin.x, y: 0.86, z: origin.z - 2.1 }, true);
    cpu.body.setRotation({ x: 0, y: 1, z: 0, w: 0 }, true);
    cpu.body.setLinvel(new Vector3(), true);
    cpu.body.setAngvel(new Vector3(), true);
    setArm(cpu.arms[1], shoulderPosition(cpu, cpu.arms[1]).add(new Vector3(0.55, 0, -0.50)));
    const target = origin.clone().add(new Vector3(0, 0.54, -0.88));
    for (const arm of player.arms) setArm(arm, target.clone().add(new Vector3(arm.side * 0.28, 0, 0.04)));
    strike.extension = 0.86;
    setArm(strike, target, 13);
    return match.step(idle, false).filter(report => report.type === 'guard' && report.defender === 0);
  }
  try {
    const first = contact();
    assert.equal(first.length, 1);
    assert.equal(match.techniques.charge, 1);
    for (let i = 0; i < 42; i++) {
      strike.extension = 0.86;
      setArm(strike, shoulderPosition(cpu, strike).add(new Vector3(-0.45, 0, -0.80)));
      assert.ok(!match.step(idle, false).some(report => report.type === 'guard'));
    }
    const firstShieldUntil = strike.attackAttempt.shieldUntil;
    assert.equal(contact().length, 0, 'a rebound in the same extension cannot count again');
    assert.ok(strike.attackAttempt.shieldUntil > firstShieldUntil, `${player.phase}/${cpu.phase}`);
    assert.equal(match.techniques.charge, 1);
  } finally { match.free(); }
});

test('practice-only fill enables the selected special and a new round resets it', () => {
  const character = CHARACTERS[3];
  const regular = newMatch(() => 0.25, { character });
  const practice = newMatch(() => 0.25, { practice: true, character });
  const fresh = newMatch(() => 0.25, { practice: true, character: CHARACTERS[4] });
  try {
    assert.equal(regular.fillPracticeGauge(), false);
    regular.step({ ...idle, special: true }, false);
    assert.equal(regular.techniques.charge, 0);
    assert.equal(practice.fillPracticeGauge(), true);
    assert.equal(practice.techniques.charge, 8);
    assert.equal(practice.techniques.selected, character.special);
    assert.equal(practice.canActivateSpecial, true);
    assert.equal(practice.fighters[0].special, null);
    assert.equal(practice.fillPracticeGauge(), false);
    prepareSpecial(practice);
    const reports = practice.step(idle, false);
    assert.ok(reports.some(report => report.type === 'special' && report.attack === 'teleport'));
    assert.equal(practice.techniques.charge, 0);
    assert.equal(fresh.techniques.charge, 0);
    assert.equal(fresh.techniques.selected, null);
  } finally { regular.free(); practice.free(); fresh.free(); }
});

for (const [character, action] of CHARACTERS.map((character, i) => [character, ['windup', 'rise', 'windup', 'warp', 'windup'][i]])) {
  test(`${character.special.id} freezes both fighters through the camera return and starts on the next tick`, () => {
    const match = newMatch(() => 0.25, { character });
    try {
      fillGauge(match);
      const start = match.time;
      const snapshot = () => match.fighters.map(fighter => ({
        hp: fighter.hp, yaw: fighter.yaw, pose: fighter.body.rotation(), position: fighter.body.translation(),
        fists: fighter.arms.map(arm => [arm.extension, armTip(arm).link.translation(), armTip(arm).collider.radius()]),
      }));
      const before = snapshot();
      assert.equal(match.beginSpecialIntro(0), true);
      const intro = match.specialIntro;
      assert.equal(intro.technique, character.special);
      assert.equal(match.techniques.charge, 0);
      assert.equal(match.canActivateSpecial, false);
      assert.equal(match.beginSpecialIntro(2), false);
      assert.deepEqual([intro.frame().phase, intro.frame().mix, intro.frame().title], ['enter', 0, 0]);
      const phases = new Set();
      let named = false;
      let returning = false;
      for (let i = 0; i < 110 && !intro.frame().complete; i++) {
        assert.equal(match.finishSpecialIntro(), false);
        const frame = intro.advance(1 / 60);
        phases.add(frame.phase);
        named ||= frame.phase === 'show' && frame.title === 1 && frame.isolated;
        returning ||= frame.phase === 'return' && frame.mix > 0 && frame.mix < 1;
        assert.deepEqual(match.step({ ...idle, yaw: 2, pitch: -1, special: true, held: [true, true] }), []);
        assert.equal(match.time, start);
        assert.deepEqual(snapshot(), before);
        assert.equal(match.fighters[0].special, null);
      }
      assert.deepEqual([...phases], ['enter', 'show', 'return']);
      assert.ok(named && returning);
      assert.equal(intro.frame().mix, 0);
      assert.equal(match.finishSpecialIntro(), true);
      assert.equal(match.time, start);
      const reports = match.step(idle, false);
      assert.equal(match.time, start + STEP);
      assert.ok(reports.some(report => report.type === 'special' && report.phase === action && report.attack === character.special.id));
    } finally { match.free(); }
  });
}

test('normal and dash punches cancel real special hitboxes once, respecting facing, timing and immunity', () => {
  for (const [index, mode, dash] of [[0, 'front'], [2, 'front'], [4, 'front'], [2, 'sweep'],
    [2, 'away'], [2, 'guard'], [4, 'late'], [1, 'immune'], [3, 'immune'],
    [2, 'sweep', true], [2, 'away', true], [1, 'immune', true], [3, 'immune', true]]) {
    const character = CHARACTERS[index];
    const match = newMatch(() => 0.5, { character });
    const [defender, attacker] = match.fighters;
    const enemy = { ...idle, yaw: mode === 'away' ? 0 : Math.PI };
    try {
      fillGauge(match);
      prepareSpecial(match);
      match.step(idle, false, enemy);
      if (mode === 'late') {
        for (let frame = 0; frame < Math.ceil(character.special.clash.duration / STEP) + 1; frame++) {
          match.step(idle, false, enemy);
        }
        assert.equal(defender.special.phase, 'spin');
      }
      if (index === 3) assert.equal(attacker.timeLocked, true);
      if (index === 1) assert.equal(defender.special.phase, 'rise');
      const bodyHitbox = index === 2 || index === 3;
      const target = bodyHitbox ? defender.torso : armTip(defender.arms[1]).collider;
      const point = position(target.translation());
      const arm = attacker.arms[0];
      const origin = fighterPosition(attacker);
      slide(attacker, point.x - origin.x, point.z - 1.6 - origin.z);
      attacker.body.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), enemy.yaw), true);
      arm.aimYaw = enemy.yaw;
      arm.extension = mode === 'guard' ? 0 : 0.83;
      if (dash) {
        arm.holding = true;
        arm.dashAttack = 'strike';
        arm.attackAttempt = { dash: true, attackId: 81, shieldUntil: -Infinity, nextTrail: 0 };
      }
      const shoulder = shoulderPosition(attacker, arm);
      const tip = armTip(arm);
      const goal = point.clone().add(new Vector3(0, 0, -target.radius() - tip.radius + 0.07));
      for (const [i, part] of arm.links.entries()) {
        part.link.setTranslation(shoulder.clone().lerp(goal, (i + 1) / arm.links.length), true);
        part.link.setLinvel(new Vector3(0, 0, part === tip ? 22 : 1), true);
      }
      if (mode === 'sweep') {
        const center = fighterPosition(defender);
        defender.body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
        defender.body.setTranslation(center.clone().add(new Vector3(-1.65, 0, 0)), true);
        defender.body.setNextKinematicTranslation(center.add(new Vector3(1.65, 0, 0)));
      }
      const hp = match.fighters.map(fighter => fighter.hp);
      const reports = match.step(idle, false, { ...enemy, held: [mode !== 'guard', false] });
      const clashes = reports.filter(report => report.type === 'clash');
      const expected = ['front', 'sweep'].includes(mode);
      assert.equal(clashes.length, expected ? 1 : 0, `${character.id} / ${mode}`);
      if (!expected) {
        if (mode === 'immune') assert.ok(defender.special);
        continue;
      }
      assert.equal(clashes[0].attack, character.special.id);
      if (dash) assert.equal(clashes[0].attackId, 81);
      assert.ok(!reports.some(report => ['hit', 'guard'].includes(report.type)));
      assert.deepEqual(match.fighters.map(fighter => fighter.hp), hp);
      assert.deepEqual(match.gauges.map(gauge => gauge.charge), [0, 0]);
      assert.equal(defender.guardStunned, true);
      if (index === 0) assert.equal(defender.special.phase, 'return');
      else assert.equal(defender.special, null);
      if (mode === 'sweep') {
        assert.ok(fighterPosition(defender).x > 1.5);
        assert.ok(position(tip.link.translation()).distanceTo(position(target.translation())) > 1.3);
        defender.body.setBodyType(R.RigidBodyType.Dynamic, true);
      }
      for (let frame = 0; frame < 150; frame++) {
        const following = match.step(idle, false, { ...enemy, held: [true, false] });
        assert.ok(!following.some(report => report.type === 'clash' || (report.type === 'hit' && report.special)));
      }
      assert.equal(defender.special, null);
      assert.equal(defender.arms[1].impactLevel, 0);
      assert.equal(defender.guardStunned, false);
      stepFor(match, 0.12, { ...idle, held: [false, true] });
      assert.ok(defender.arms[1].extension > 0.25);
    } finally { match.free(); }
  }
});

test('Super Fly needs charge and climbs to center over three seconds before falling', () => {
  const match = newMatch(() => 0.16, { practice: true, character: CHARACTERS[1] });
  const [player] = match.fighters;
  try {
    slide(player, 4.3, -3.4);
    stepFor(match, 0.5, { ...idle, special: true });
    assert.equal(player.special, null);
    fillGauge(match);
    assert.equal(match.techniques.selected.name, '\u30b9\u30fc\u30d1\u30fc\u30d5\u30e9\u30a4');
    const origin = fighterPosition(player);
    prepareSpecial(match);
    const phases = [];
    const flightFrames = Math.round(SUPER_FLY_DURATION / STEP);
    let height = origin.y;
    for (let frame = 1; frame <= flightFrames; frame++) {
      for (const report of match.step({ ...idle, held: [true, false], yaw: Math.PI / 2 }, false)) {
        if (report.type === 'special') phases.push(report.phase);
      }
      const point = fighterPosition(player);
      assert.ok(point.y >= height - 1e-4);
      height = point.y;
      if (frame === flightFrames / 2) {
        assert.ok(Math.abs(point.x - origin.x / 2) < 0.03 && Math.abs(point.z - origin.z / 2) < 0.03);
        assert.ok(point.y > origin.y + 1 && point.y < origin.y + 2);
      }
      assert.equal(player.special.phase, frame < flightFrames ? 'rise' : 'fall');
      assert.equal(player.invulnerable, true);
    }
    assert.equal(match.techniques.charge, 0);
    const top = fighterPosition(player);
    assert.ok(top.y > origin.y + 3 && Math.hypot(top.x, top.z) < 0.005);
    for (let frame = 0; frame < 250 && player.special; frame++) {
      for (const report of match.step(idle, false)) if (report.type === 'special') phases.push(report.phase);
      assert.equal(player.invulnerable, Boolean(player.special));
    }
    assert.deepEqual(phases, ['rise', 'fall', 'land']);
    assert.equal(player.special, null);
    assert.ok(player.grounded);
  } finally { match.free(); }
});

test('Ultra Tackle passes through ascending Green Pple without changing its combat state', () => {
  const match = newMatch(() => 0.5, { character: CHARACTERS[2], opponent: CHARACTERS[1] });
  const [player, opponent] = match.fighters;
  const rival = idle;
  try {
    slide(player, 0, -2.15);
    slide(opponent, 0, -0.57);
    for (let frame = 0; frame < 60; frame++) match.step(idle, false, rival);
    match.gauges[1].fill();
    match.step(idle, false, { ...rival, special: true });
    finishIntro(match);
    match.step(idle, false, rival);
    const origin = fighterPosition(opponent);
    match.gauges[0].fill();
    prepareSpecial(match);
    let passedThrough = false;
    for (let frame = 0; frame < 95; frame++) {
      const reports = match.step(idle, false, rival);
      assert.ok(!reports.some(report => report.defender === 1 && ['hit', 'guard', 'guard-break'].includes(report.type)));
      passedThrough ||= fighterPosition(player).z < fighterPosition(opponent).z - 0.3;
    }
    assert.ok(passedThrough && opponent.invulnerable);
    assert.equal(opponent.hp, opponent.stats.maxHp);
    assert.equal(match.gauges[1].charge, 0);
    assert.equal(opponent.guardStunned, false);
    assert.equal(opponent.guardHits, 0);
    assert.equal(opponent.knockback, undefined);
    assert.equal(opponent.phase, 'ready');
    assert.equal(opponent.special.phase, 'rise');
    for (let frame = 0; frame < 360 && opponent.special.phase === 'rise'; frame++) match.step(idle, false, rival);
    const top = fighterPosition(opponent);
    assert.ok(top.y > origin.y + 3 && Math.hypot(top.x, top.z) < 0.005);
    assert.equal(opponent.special.phase, 'fall');
  } finally { match.free(); }
});

test('normal and dash punches pass through Super Fly until landing recovery ends', () => {
  for (const dash of [false, true]) {
    const match = newMatch(() => 0.5, { character: CHARACTERS[1] });
    const [green, attacker] = match.fighters;
    const rival = { ...idle, yaw: Math.PI, held: [true, false] };
    const arm = attacker.arms[0], tip = armTip(arm);
    const initialGroup = green.torso.collisionGroups();
    function punch() {
      const target = green.hull.at(-1);
      const origin = fighterPosition(green);
      slide(attacker, origin.x - fighterPosition(attacker).x, origin.z - 2.45 - fighterPosition(attacker).z);
      attacker.body.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI), true);
      const goal = position(target.translation()).add(new Vector3(0, 0, -target.radius() - tip.radius + 0.035));
      const shoulder = shoulderPosition(attacker, arm);
      arm.links.forEach(({ link }, i) => {
        link.setTranslation(shoulder.clone().lerp(goal, (i + 1) / arm.links.length), true);
        link.setLinvel(new Vector3(0, 0, i === arm.links.length - 1 ? 18 : 0), true);
      });
      arm.aimYaw = Math.PI;
      arm.extension = 0.77;
      arm.holding = true;
      arm.dashAttack = dash ? 'strike' : null;
      arm.attackAttempt = { attackId: 491, dash, shieldUntil: -Infinity, nextTrail: Infinity };
      return match.step(idle, false, rival);
    }
    try {
      fillGauge(match);
      prepareSpecial(match);
      match.step(idle, false);
      assert.ok(green.invulnerable);
      assert.notEqual(green.torso.collisionGroups(), initialGroup);
      assert.ok(!punch().some(report => report.defender === 0));
      for (let i = 0; i < 565 && green.special?.phase !== 'land'; i++) match.step(idle, false);
      assert.equal(green.special?.phase, 'land');
      assert.ok(!punch().some(report => report.defender === 0));
      assert.equal(green.hp, green.stats.maxHp);
      assert.equal(match.techniques.charge, 0);
      assert.equal(green.guardStunned, false);
      for (let i = 0; i < 40 && green.special; i++) match.step(idle, false);
      assert.equal(green.invulnerable, false);
      assert.equal(green.torso.collisionGroups(), initialGroup);
      for (const shield of green.arms) {
        shield.extension = 0.9;
        for (const { link } of shield.links) {
          link.setTranslation(position(link.translation()).setX(shield.side * 1.5), true);
          link.setLinvel(new Vector3(), true);
        }
      }
      const reports = punch();
      const hit = reports.find(report => report.type === 'hit' && report.defender === 0);
      assert.ok(hit && hit.dashAttack === dash, `hit after landing, dash=${dash}, reports=${JSON.stringify(reports)}`);
      assert.ok(green.hp < green.stats.maxHp && match.techniques.charge > 0);
    } finally { match.free(); }
  }
});

test('Super Fly keeps both fists in front and spins clockwise in the current view plane', () => {
  const match = newMatch(() => 0.16, { practice: true, character: CHARACTERS[1] });
  const [player] = match.fighters;
  try {
    fillGauge(match);
    prepareSpecial(match);
    let previous;
    let sweep = 0;
    const frames = Math.round(SUPER_FLY_DURATION / STEP);
    for (let i = 0; i < frames; i++) {
      const yaw = 0.5 + 0.38 * Math.sin(i * 0.012);
      const pitch = -0.12 + 0.32 * Math.sin(i * 0.019);
      match.step({ yaw, pitch, held: [i % 3 === 0, false] }, false);
      const toView = new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ')).invert();
      for (const [index, arm] of player.arms.entries()) {
        assert.equal(arm.extension, 1);
        assert.equal(arm.phase, 'special');
        if (i < 60) continue;
        const fist = position(armTip(arm).link.translation()).sub(shoulderPosition(player, arm)).applyQuaternion(toView);
        assert.ok(fist.z < -2.75, `glove ${index} needs forward reach at frame ${i}: ${fist.z}`);
      }
      if (i < 60) continue;
      const [left, right] = player.arms.map(arm => position(armTip(arm).link.translation()).sub(shoulderPosition(player, arm)));
      const axis = right.sub(left).applyQuaternion(toView);
      assert.ok(Math.abs(axis.z) < 0.65, 'the two fists should share the view plane');
      const angle = Math.atan2(axis.y, axis.x);
      if (previous !== undefined) {
        const delta = Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous));
        assert.ok(delta < 0.012, `arm reversed at frame ${i}: ${delta}`);
        sweep += delta;
      }
      previous = angle;
    }
    assert.ok(sweep < -Math.PI * 7, `clockwise sweep: ${sweep}`);
    assert.equal(player.special.phase, 'fall');
    match.step({ ...idle, held: [true, false] }, false);
    assert.equal(player.arms[0].extension, 1);
    assert.ok(player.arms[1].extension < 1);
  } finally { match.free(); }
});

test('a CPU Green Pple has 115 HP and uses the same invulnerable Super Fly', () => {
  const green = CHARACTERS[1];
  const match = newMatch(() => 0.5, { opponent: green });
  const [player, cpu] = match.fighters;
  try {
    assert.equal(player.hp, 100);
    assert.equal(cpu.hp, green.stats.maxHp);
    match.gauges[1].fill();
    for (let i = 0; i < 100 && !match.specialIntro; i++) match.step(idle);
    assert.equal(match.specialIntro?.fighterId, 1);
    finishIntro(match);
    match.step(idle);
    assert.equal(cpu.special?.phase, 'rise');
    assert.equal(cpu.invulnerable, true);
    assert.equal(player.invulnerable, false);
    for (let i = 0; i < 570 && cpu.special; i++) match.step(idle);
    assert.equal(cpu.special, null);
    assert.equal(cpu.invulnerable, false);
  } finally { match.free(); }
});

test('Green Pple gains damage without increasing normal knockback', () => {
  const current = CHARACTERS[1];
  const previous = { ...current, stats: { ...current.stats, power: 0.64 } };
  const standardForce = { ...current, stats: { ...current.stats, normalKnockback: 1 } };
  const results = [previous, current, standardForce].map(opponent => {
    const match = newMatch(() => 0.5, { opponent });
    const [target, attacker] = match.fighters;
    try {
      const origin = fighterPosition(target);
      slide(attacker, 0, origin.z - 2.1 - fighterPosition(attacker).z);
      const head = target.hull.at(-1);
      const strike = attacker.arms[0];
      const end = position(head.translation()).setZ(origin.z - head.radius() - armTip(strike).radius + 0.04);
      for (const arm of [...target.arms, ...attacker.arms]) {
        const shoulder = shoulderPosition(arm.links[0].fighter, arm);
        const goal = arm === strike ? end : end.clone().add(new Vector3(arm.side * 1.2, 0, 0.10));
        for (const [i, { link }] of arm.links.entries()) {
          link.setTranslation(shoulder.clone().lerp(goal, (i + 1) / arm.links.length), true);
          link.setLinvel(new Vector3(0, 0, arm === strike && i === arm.links.length - 1 ? 18 : 0), true);
        }
      }
      strike.extension = 0.78;
      const hit = match.step(idle, false).find(report => report.type === 'hit' && report.defender === 0);
      assert.ok(hit && !hit.blocked && !hit.special);
      assert.equal(strike.attackAttempt.hit, true);
      const speed = target.body.linvel().z;
      stepFor(match, 0.25);
      return { hit, speed, distance: fighterPosition(target).z - origin.z };
    } finally { match.free(); }
  });
  const [before, after, standard] = results;
  assert.ok(standard.hit.launched && !after.hit.launched);
  assert.ok(Math.abs(after.hit.damage / before.hit.damage - current.stats.power / previous.stats.power) < 1e-9);
  assert.equal(after.hit.force, before.hit.force);
  assert.equal(after.speed, before.speed);
  assert.ok(after.distance > 0 && after.distance < standard.distance * 0.35);
});

test('Super Fly sweeps the glove and arm between physics steps, with one hit per use', () => {
  for (const kind of ['glove', 'arm']) {
    const match = newMatch(() => 0.5, { character: CHARACTERS[1] });
    const [player, rival] = match.fighters;
    try {
      slide(rival, 3, 1.3);
      fillGauge(match);
      prepareSpecial(match);
      for (let i = 0; i < 115; i++) match.step(idle, false, idle);
      const left = player.arms[0];
      const tips = player.arms.map(arm => position(armTip(arm).link.translation()));
      const crossing = kind === 'glove' ? tips[0] : position(left.links[1].link.translation())
        .lerp(position(left.links[2].link.translation()), 0.5);
      const start = crossing.clone().add(new Vector3(2, -0.65, 0));
      const end = crossing.clone().add(new Vector3(-2, -0.65, 0));
      rival.body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
      rival.body.setTranslation(start, true);
      rival.body.setNextKinematicTranslation(end);
      rival.grounded = false;
      const hits = match.step(idle, false, idle).filter(report => report.type === 'hit' && report.attack === 'fly');
      assert.equal(hits.length, 1);
      const [hit] = hits;
      assert.equal(hit.damage, CHARACTERS[1].special.damage);
      assert.ok(hit.launched && !hit.piercesGuard);
      const tipDistance = Math.min(...tips.map(tip => tip.distanceTo(hit.point)));
      assert.ok(kind === 'glove' ? tipDistance < 0.45 : tipDistance > 1, `contact ${kind}: ${tipDistance}`);
      assert.ok(fighterPosition(rival).distanceTo(end) < 0.005);
      assert.ok(hit.point.distanceTo(crossing) < 0.75);

      rival.immuneUntil = 0;
      rival.phase = 'ready';
      rival.body.setNextKinematicTranslation(start);
      assert.ok(!match.step(idle, false, idle).some(report => report.attackId === hit.attackId));
      assert.equal(rival.hp, 100 - CHARACTERS[1].special.damage);
    } finally { match.free(); }
  }
});

test('a short arm can guard Super Fly and prevent further hits from that use', () => {
  const match = newMatch(() => 0.5, { character: CHARACTERS[1] });
  const [, rival] = match.fighters;
  const look = { ...idle, pitch: -0.24 };
  try {
    slide(rival, 0, 1.15);
    stepFor(match, 0.75, look);
    match.techniques.fill();
    prepareSpecial(match);
    const contacts = [];
    for (let i = 0; i < 100; i++) {
      contacts.push(...match.step(look, false).filter(report => report.attack === 'fly' && report.attackId));
    }
    assert.deepEqual(contacts.map(report => report.type), ['guard']);
    assert.equal(rival.hp, 100);
    assert.equal(match.gauges[1].charge, 4);
  } finally { match.free(); }
});

test('big impact passes one guard, stops at two, and gives the first upgrade after recovery', () => {
  for (const target of ['open', 'one', 'guard', 'miss']) {
    const match = newMatch(() => 0.5);
    const [player, cpu] = match.fighters;
    try {
      slide(player, 0, -2.15);
      fillGauge(match);
      if (target === 'open') {
        const center = fighterPosition(cpu);
        cpu.yaw = cpu.bodyYaw = 0;
        cpu.body.setRotation(new Quaternion(), true);
        for (const arm of cpu.arms) {
          arm.aimYaw = 0;
          for (const { link } of arm.links) {
            const at = position(link.translation()).sub(center);
            link.setTranslation(center.clone().add(new Vector3(-at.x, at.y, -at.z)), true);
            link.setLinvel(new Vector3(), true);
          }
        }
      }
      const start = fighterPosition(player);
      const opposite = fighterPosition(cpu);
      slide(cpu, start.x + (target === 'miss' ? 3.0 : 0.48) - opposite.x, start.z - 2.73 - opposite.z);
      const arm = player.arms[1];
      const glove = armTip(arm);
      prepareSpecial(match);
      const phases = new Set();
      const hits = [];
      const guards = [];
      let guarded = false;
      let tuck = Infinity;
      let size = 1;
      for (let frame = 0; frame < 270; frame++) {
        if (target === 'one' && (frame === 0 || player.special?.phase === 'strike')) {
          const arm = cpu.arms[0];
          arm.extension = 1;
          for (const { link } of arm.links) link.setTranslation({ x: 1.9, y: 1.6, z: -3.2 }, true);
        }
        const reports = match.step({ ...idle, held: [false, true] }, false);
        assert.ok(Math.abs(glove.collider.radius() - glove.radius * arm.fistScale) < 0.001);
        const phase = player.special?.phase;
        if (phase) phases.add(phase);
        if (frame === 0) tuck = position(glove.link.translation()).distanceTo(shoulderPosition(player, arm));
        if (phase === 'reset') assert.equal(arm.extension, 0);
        size = Math.max(size, arm.fistScale);
        hits.push(...reports.filter(report => report.type === 'hit' && report.attack === 'impact'));
        guards.push(...reports.filter(report => report.type === 'guard' && report.defender === 1));
        guarded = guards.length > 0;
        if (frame > 0 && !phase) break;
      }
      assert.deepEqual([...phases], ['windup', 'strike', 'return', 'reset']);
      assert.ok(tuck < 0.65 && size > (guarded ? 1.5 : 1.7), `${target}: tuck ${tuck}; size ${size}`);
      assert.equal(hits.length, ['open', 'one'].includes(target) ? 1 : 0, `${target}: guarded=${guarded}, hp=${cpu.hp}`);
      assert.equal(guards.length, target === 'guard' ? 1 : 0);
      if (target === 'one') assert.ok(hits[0].piercesGuard);
      assert.equal(player.special, null);
      assert.equal(arm.fistScale, 1);
      assert.equal(player.arms[0].fistScale, 1);
      assert.equal(arm.impactLevel, 1);
      assert.equal(arm.extension, 0);
      match.step({ ...idle, held: [false, true] }, false);
      assert.ok(arm.extension > 0);
      assert.ok(Math.abs(glove.collider.radius() - glove.radius) < 0.001);
    } finally { match.free(); }
  }
});

test('Big Impact levels increase on each use, persist in a set and start at zero in a fresh set', () => {
  const match = newMatch(() => 0.5, { practice: true });
  const [player] = match.fighters;
  const [left, right] = player.arms;
  try {
    for (const level of [1, 2, 3, 3]) {
      fillGauge(match);
      finishImpact(match, 0);
      assert.equal(right.impactLevel, level);
      if (level === 1) {
        const controls = { ...idle, held: [true, true] };
        stepFor(match, 0.08, controls);
        assert.ok(right.extension > left.extension * 1.28);
        stepFor(match, 0.25, controls);
        const before = right.extension;
        match.step({ ...idle, cancelDash: true }, false);
        assert.ok(before - right.extension > (before - left.extension) * 1.28);
        assert.equal(right.fistScale, 1);
      }
      if (level === 2) {
        const trace = [];
        for (let n = 0; n < 43; n++) {
          match.step(idle, false);
          trace.push(right.fistScale);
          assert.ok(Math.abs(armTip(right).collider.radius() - armTip(right).radius * right.fistScale) < .001);
        }
        assert.ok(trace[0] < 1.2 && trace.at(-1) > 2 && Math.max(...trace) > trace.at(-1) + 0.04);
      }
      assert.equal(left.impactLevel, 0);
      assert.equal(left.fistScale, 1);
    }
    stepFor(match, 5.2);
    assert.equal(right.impactLevel, 3);
    assert.ok(right.fistScale > 2);
    const fresh = newMatch();
    try { assert.equal(fresh.fighters[0].arms[1].impactLevel, 0); } finally { fresh.free(); }
  } finally { match.free(); }
});

test('only the third-level right punch passes either single guard, while two arms stop it', () => {
  for (const [level, guards] of [[2, [-1]], [3, [-1]], [3, [1]], [3, [-1, 1]]]) {
    const match = newMatch(() => 0.5);
    const [player, cpu] = match.fighters;
    try {
      slide(player, 0, -2.15);
      for (let use = 0; use < level; use++) {
        fillGauge(match);
        finishImpact(match, Math.PI);
      }
      stepFor(match, 0.32, { ...idle, yaw: Math.PI });
      const arm = player.arms[1];
      const start = fighterPosition(player);
      slide(cpu, start.x - fighterPosition(cpu).x, start.z - 2.1 - fighterPosition(cpu).z);
      const center = fighterPosition(cpu);
      const setArm = (arm, point, speed = 0) => {
        const shoulder = shoulderPosition(arm.links[0].fighter, arm);
        arm.links.forEach(({ link }, index) => {
          link.setTranslation(shoulder.clone().lerp(point, (index + 1) / arm.links.length), true);
          link.setLinvel({ x: 0, y: 0, z: index + 1 === arm.links.length ? speed : 0 }, true);
        });
      };
      const reports = [];
      for (let tick = 0; tick < 5; tick++) {
        for (const guard of cpu.arms) {
          const covers = guards.includes(guard.side);
          guard.extension = covers ? 0 : 1;
          setArm(guard, center.clone().add(new Vector3(guard.side * (covers ? 0.35 : 1.8), 0.53, 0.70)));
        }
        arm.extension = 0.78;
        setArm(arm, center.clone().add(new Vector3(0, 0.53, tick ? 1.03 : 1.28)), -15);
        reports.push(...match.step({ ...idle, held: [false, true] }, false));
      }
      const hits = reports.filter(report => report.type === 'hit' && report.defender === 1);
      const blocked = reports.filter(report => report.type === 'guard' && report.defender === 1);
      if (level === 2) {
        assert.equal(blocked.length, 1);
        assert.ok(hits.every(hit => !hit.piercesGuard));
        continue;
      }
      assert.equal(blocked.length, guards.length === 2 ? 1 : 0);
      assert.equal(hits.length, guards.length === 2 ? 0 : 1);
      if (hits.length) assert.ok(hits[0].piercesGuard && !hits[0].special && hits[0].attackSize > 2);
      else assert.equal(cpu.hp, 100);
    } finally { match.free(); }
  }
});

test('Ultra Tackle pierces one arm, stops at two correctly aligned arms, and resolves once', () => {
  for (const mode of ['one', 'both', 'away', 'broken', 'cpu']) {
    const match = newMatch(() => 0.5, { character: CHARACTERS[2] });
    const [player, cpu] = match.fighters;
    try {
      slide(player, 0, -2.15);
      fillGauge(match);
      const at = fighterPosition(player);
      const opponent = fighterPosition(cpu);
      slide(cpu, at.x - opponent.x, at.z - 2.72 - opponent.z);
      prepareSpecial(match);
      const phases = new Set();
      if (mode === 'away') cpu.body.setRotation(new Quaternion(), true);
      const contacts = [];
      let forward = 0;
      for (let frame = 0; frame < 180; frame++) {
        if (mode === 'broken' && frame === 35) cpu.guardBreak = { since: match.time, until: match.time + 0.30, yaw: Math.PI };
        const rival = { ...idle, yaw: mode === 'away' ? 0 : Math.PI, pitch: mode === 'one' ? 0.48 : 0,
          held: mode === 'one' && frame >= 27 ? [true, false] : idle.held };
        const reports = match.step({ ...idle,
          yaw: frame === 0 ? 0 : Math.PI / 2, held: [true, true] }, mode === 'cpu', mode === 'cpu' ? null : rival);
        for (const report of reports) if (report.type === 'special') phases.add(report.phase);
        if (player.special?.phase === 'dash') {
          assert.equal(canAimFighter(player), true);
          assert.deepEqual(player.arms.map(arm => arm.extension), [0, 0]);
          assert.equal(player.special.direction.x, 0);
          assert.equal(player.special.direction.z, -1);
          forward = Math.max(forward, -player.body.linvel().z);
        }
        contacts.push(...reports.filter(report => ['hit', 'guard'].includes(report.type) && report.attack === 'tackle'));
        if (frame > 0 && !player.special) break;
      }
      assert.deepEqual([...phases], ['windup', 'dash', 'recover']);
      assert.equal(contacts.length, 1, mode);
      const contact = contacts[0];
      const defended = mode === 'both' || mode === 'cpu';
      assert.equal(contact.type, defended ? 'guard' : 'hit', mode);
      if (mode === 'one') assert.ok(contact.guardContact && contact.piercesGuard);
      if (mode === 'away' || mode === 'broken') assert.equal(contact.piercesGuard, false);
      assert.equal(cpu.hp, defended ? 100 : 100 - contact.damage);
      assert.equal(match.gauges[1].charge, 4);
      if (defended) {
        assert.ok(contact.launched && contact.strong);
        assert.equal(cpu.guardHits, 1);
      }
      assert.equal(match.techniques.charge, 0);
      assert.equal(player.special, null);
      const delta = fighterPosition(player).sub(at);
      assert.ok(forward > 6 && delta.z < 0 && Math.abs(delta.x) < 0.34, `speed ${forward}; delta ${delta.toArray()}`);
      assert.equal(player.grounded, true);
    } finally { match.free(); }
  }
});

test('big impact cannot keep the right arm locked against a corner', () => {
  const match = newMatch(() => 0.5, { practice: true });
  const [player] = match.fighters;
  const input = { ...idle, yaw: Math.PI, held: [false, true] };
  try {
    fillGauge(match);
    stepFor(match, 0.55, { ...input, held: idle.held });
    const before = fighterPosition(player);
    slide(player, RING - 0.62 - before.x, -RING + 0.62 - before.z);
    stepFor(match, 0.34, { ...input, held: idle.held });
    prepareSpecial(match, input.yaw);
    const result = match.step(input, false);
    assert.ok(result.some(report => report.type === 'special' && report.phase === 'windup'));
    for (let frame = 0; frame < 300 && player.special; frame++) match.step(input, false);
    assert.equal(player.special, null);
    const fist = armTip(player.arms[1]).link.translation();
    assert.ok(Math.abs(fist.x) < RING && Math.abs(fist.z) < RING);
    match.step(input, false);
    assert.ok(player.arms[1].extension > 0);
  } finally { match.free(); }
});

test('Green Pple extends and retracts faster while keeping the same long reach and swing cap', () => {
  const measure = character => {
    const match = newMatch(() => 0.25, { practice: true, character });
    const [player] = match.fighters;
    try {
      stepFor(match, 0.5);
      const controls = { ...idle, held: [true, false] };
      stepFor(match, 0.10, controls);
      const arm = player.arms[0];
      const extension = arm.extension;
      assert.equal(player.hp, character.stats.maxHp);
      stepFor(match, 0.36, controls);
      const glove = armTip(arm);
      const reach = position(glove.link.translation()).distanceTo(shoulderPosition(player, arm));
      glove.link.setLinvel({ x: 70, y: 0, z: 0 }, true);
      match.step({ ...controls, yaw: 1.4 }, false);
      const speed = glove.velocity.length();
      stepFor(match, 0.08, { ...idle, cancelDash: true });
      assert.equal(arm.grip, null);
      return { extension, speed, reach, remaining: arm.extension };
    } finally { match.free(); }
  };
  const yellow = measure(CHARACTERS[0]);
  const green = measure(CHARACTERS[1]);
  const old = measure({ ...CHARACTERS[1], stats: { ...CHARACTERS[1].stats, extensionSpeed: 0.68, returnSpeed: 1 } });
  assert.ok(green.extension > old.extension * 1.25 && green.extension < yellow.extension);
  assert.ok(green.remaining < old.remaining * 0.8 && green.reach > yellow.reach);
  assert.ok(green.speed <= 18.01 && yellow.speed > green.speed + 8);
});

test('teleport avoids a blocked wall landing, turns inward and restores arm control', () => {
  const match = newMatch(() => 0.25, { character: CHARACTERS[3] });
  const [player, cpu] = match.fighters;
  try {
    fillGauge(match);
    const targetWall = -(RING - 0.82);
    slide(cpu, 0, targetWall - fighterPosition(cpu).z);
    prepareSpecial(match);
    const reports = [];
    for (let frame = 0; frame < 70; frame++) {
      reports.push(...match.step(idle, false));
    }
    assert.deepEqual(reports.filter(r => r.type === 'special').map(r => r.phase), ['warp']);
    const facing = reports.find(r => r.type === 'reorient');
    assert.ok(Math.abs(facing.yaw) > 3.13);
    const landing = reports.find(r => r.phase === 'warp').point;
    assert.ok(Math.abs(landing.x) > 1.1 && Math.abs(landing.z - targetWall) < 0.05);
    assert.equal(match.timeStop.owner, player.id);
    assert.ok(Math.abs(match.timeStop.endsAt - match.timeStop.startsAt - TIME_STOP_DURATION) < 1e-7);
    assert.equal(player.special, null);
    assert.equal(match.techniques.charge, 0);
    match.step({ ...idle, yaw: facing.yaw, held: [true, false] }, false);
    assert.ok(player.arms[0].extension > 0);
    for (const arm of player.arms) assert.ok(Math.abs(armTip(arm).link.translation().z) < RING);
  } finally { match.free(); }
});

test('Hyper Teleport freezes the opponent and allows only 0.3 seconds of incoming knockback before refreezing', () => {
  const match = newMatch(() => 0.25, { character: CHARACTERS[3] });
  const [player, rival] = match.fighters;
  const readPose = fighter => [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]
    .map(body => [body.translation(), body.rotation()]);
  try {
    fillGauge(match);
    slide(rival, 0, -3.15 - fighterPosition(rival).z);
    rival.immuneUntil = 0;
    match.gauges[1].fill();
    prepareSpecial(match);
    const rivalInput = { yaw: 1, pitch: 0.6, held: [true, true], special: true };
    match.step(idle, false, rivalInput);
    const before = readPose(rival);
    const start = match.timeStop.startsAt;
    const ownerInput = { ...idle, yaw: Math.PI, held: [true, false] };
    for (let i = 0; i < 12; i++) match.step({ ...ownerInput, held: [false, false] }, false, rivalInput);
    assert.deepEqual(readPose(rival), before);
    assert.equal(canAimFighter(rival), false);
    assert.equal(match.specialIntro, null);
    assert.equal(match.gauges[1].charge, 4);
    assert.ok(canAimFighter(player));

    const hit = [];
    for (let i = 0; i < 50 && !hit.length; i++) {
      hit.push(...match.step(ownerInput, false, rivalInput).filter(report => report.type === 'hit'));
    }
    assert.equal(hit.length, 1);
    assert.equal(hit[0].defender, rival.id);
    assert.equal(hit[0].launched, true);
    const hitAt = match.time;
    assert.equal(rival.frozenAt, null);
    while (match.time - hitAt < TIME_STOP_HIT_DURATION - STEP / 2) match.step(idle, false, rivalInput);
    assert.ok(Math.abs(rival.frozenAt - hitAt - TIME_STOP_HIT_DURATION) < 1e-7);
    assert.ok(fighterPosition(rival).distanceTo(position(before[0][0])) > 0.2);
    const refrozen = readPose(rival);
    for (let i = 0; i < 42; i++) match.step(idle, false, rivalInput);
    assert.deepEqual(readPose(rival), refrozen);
    assert.ok(rival.timeLocked);
    while (match.time - start < TIME_STOP_DURATION - STEP / 2) match.step(idle, false, idle);
    assert.equal(rival.timeLocked, false);
    assert.equal(rival.frozenAt, null);
    for (let i = 0; i < 15; i++) match.step(idle, false, idle);
    assert.notDeepEqual(readPose(rival), refrozen);
  } finally { match.free(); }
});

test('neo kururin makes one turn and hits a guarding opponent through the real glove', () => {
  const match = newMatch(() => 0.25, { character: CHARACTERS[4] });
  const [player, cpu] = match.fighters;
  try {
    fillGauge(match);
    const origin = fighterPosition(player);
    const opponent = fighterPosition(cpu);
    slide(cpu, origin.x - opponent.x, origin.z - 2.00 - opponent.z);
    prepareSpecial(match);
    const turn = [];
    const reports = [];
    const eligibility = [];
    for (let frame = 0; frame < 155; frame++) {
      reports.push(...match.step({ ...idle, yaw: frame ? 1 : 0, held: [true, true] }, false));
      if (player.special?.phase === 'spin') {
        turn.push(player.body.rotation().w);
        eligibility.push(canAimFighter(player));
      }
      if (frame > 0 && !player.special) break;
    }
    assert.deepEqual(reports.filter(r => r.type === 'special').map(r => r.phase), ['windup', 'spin', 'recover']);
    assert.ok(Math.abs(turn[0] - 1) < 0.08 && Math.abs(turn.at(-1) + 1) < 0.08);
    assert.ok(eligibility.length > 20 && eligibility.every(allowed => !allowed));
    const hits = reports.filter(r => r.attack === 'spin' && r.type === 'hit');
    assert.equal(hits.length, 1);
    assert.ok(hits[0].piercesGuard && hits[0].guardContact && cpu.hp < 100);
    assert.equal(player.special, null);
    assert.ok(Math.hypot(origin.x - fighterPosition(player).x, origin.z - fighterPosition(player).z) < 0.45);
  } finally { match.free(); }
});
