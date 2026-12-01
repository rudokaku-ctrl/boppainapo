import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { armTip, fighterPosition, newMatch, preparePhysics, RING, shoulderPosition, STEP } from '../src/physics.js';
import { createTechniqueGauge, GAUGE_MAX } from '../src/techniques.js';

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
  for (let i = 0; i < GAUGE_MAX; i++) match.techniques.chargeShield();
}

test('each full gauge rolls once and holds the selected move until it is spent', () => {
  const rolls = [0, 0.48, 0.99];
  let calls = 0;
  const gauge = createTechniqueGauge(() => rolls[calls++]);
  for (const [cycle, id] of ['ultra', 'impact', 'tackle'].entries()) {
    assert.equal(gauge.charge, 0);
    assert.equal(gauge.spend(), null);
    for (let i = 1; i < GAUGE_MAX; i++) {
      gauge.chargeShield();
      assert.equal(gauge.charge, i);
      assert.equal(gauge.selected, null);
      assert.equal(calls, cycle);
    }
    gauge.chargeShield();
    const selected = gauge.selected;
    assert.equal(selected.id, id);
    for (let i = 0; i < 5; i++) gauge.chargeShield();
    assert.equal(gauge.charge, GAUGE_MAX);
    assert.equal(gauge.selected, selected);
    assert.equal(calls, cycle + 1);
    assert.equal(gauge.spend(), selected);
    assert.equal(gauge.selected, null);
  }
});

test('actual shields against the CPU fill the gauge and Space spends the selected move', () => {
  const match = newMatch(() => 0.22);
  try {
    stepFor(match, 0.60);
    assert.equal(match.techniques.charge, 0, 'short arms alone do not charge');
    let shieldContacts = 0;
    for (let frame = 0; frame < 1200 && !match.techniques.selected; frame++) {
      const reports = match.step(idle);
      shieldContacts += reports.filter(report => report.type === 'guard' && report.defender === 0).length;
    }
    assert.ok(shieldContacts > 0);
    assert.equal(match.techniques.charge, GAUGE_MAX);
    assert.equal(match.techniques.selected.id, 'ultra');
    for (let frame = 0; frame < 120 && !match.canActivateSpecial; frame++) match.step(idle);
    assert.equal(match.canActivateSpecial, true);
    const reports = match.step({ ...idle, special: true });
    assert.ok(reports.some(report => report.type === 'special' && report.attack === 'ultra' && report.phase === 'rise'));
    assert.equal(match.techniques.charge, 0);
    assert.equal(match.techniques.selected, null);
  } finally { match.free(); }
});

test('ultra jump needs charge, spends it on takeoff, and lands with little sideways drift', () => {
  const match = newMatch(() => 0.16, { practice: true });
  const [player] = match.fighters;
  try {
    stepFor(match, 0.50);
    const ground = fighterPosition(player).y;
    stepFor(match, 0.30, { ...idle, special: true });
    assert.equal(player.special, null);
    assert.ok(Math.abs(fighterPosition(player).y - ground) < 0.1);

    fillGauge(match);
    const bodies = [player.body, ...player.arms.flatMap(arm => arm.links.map(part => part.link))];
    for (const body of bodies) body.setTranslation(position(body.translation()).add(new Vector3(0, 0.6, 0)), true);
    match.step(idle, false);
    assert.equal(match.canActivateSpecial, false);
    match.step({ ...idle, special: true }, false);
    assert.equal(match.techniques.charge, GAUGE_MAX);
    assert.equal(match.techniques.selected.id, 'ultra');
    stepFor(match, 1);
    const origin = fighterPosition(player);
    let height = origin.y;
    const phases = [];
    for (let frame = 0; frame < 260; frame++) {
      const reports = match.step({ ...idle, special: true }, false);
      assert.equal(match.techniques.charge, 0);
      for (const report of reports) if (report.type === 'special') phases.push(report.phase);
      const point = fighterPosition(player);
      height = Math.max(height, point.y);
      assert.ok(Math.hypot(point.x - origin.x, point.z - origin.z) < 0.6);
      if (frame > 0 && !player.special) break;
    }
    assert.deepEqual(phases, ['rise', 'land']);
    assert.ok(height - origin.y > 1.5);
    assert.equal(player.special, null);
    assert.equal(player.grounded, true);
  } finally { match.free(); }
});

test('big impact tucks, lands only on the right, and restores the right glove before releasing it', () => {
  for (const side of [1, -1]) {
    const match = newMatch(() => 0.5);
    const [player, cpu] = match.fighters;
    try {
      slide(player, 0, -2.15);
      fillGauge(match);
      const start = fighterPosition(player);
      const opposite = fighterPosition(cpu);
      slide(cpu, start.x + side * 2.55 - opposite.x, start.z - 0.53 - opposite.z);
      const arm = player.arms[1];
      const glove = armTip(arm);
      const phases = new Set();
      const hits = [];
      let tuck = Infinity;
      let size = 1;
      for (let frame = 0; frame < 270; frame++) {
        const reports = match.step({ ...idle, special: true, held: [false, true] }, false);
        assert.ok(Math.abs(glove.collider.radius() - glove.radius * arm.fistScale) < 0.001);
        const phase = player.special?.phase;
        if (phase) phases.add(phase);
        if (phase === 'charge') tuck = Math.min(tuck, position(glove.link.translation()).distanceTo(shoulderPosition(player, arm)));
        if (phase === 'charge' || phase === 'reset') assert.equal(arm.extension, 0);
        size = Math.max(size, arm.fistScale);
        hits.push(...reports.filter(report => report.type === 'hit' && report.attack === 'impact'));
        if (frame > 0 && !phase) break;
      }
      assert.deepEqual([...phases], ['charge', 'strike', 'return', 'reset']);
      assert.ok(tuck < 0.63 && size > 2.1);
      assert.equal(hits.length, side === 1 ? 1 : 0);
      assert.equal(player.special, null);
      assert.equal(arm.fistScale, 1);
      assert.equal(arm.extension, 0);
      match.step({ ...idle, held: [false, true] }, false);
      assert.ok(arm.extension > 0);
    } finally { match.free(); }
  }
});

test('a tackle charges, hits a guarding arm once, and resumes normal movement', () => {
  const match = newMatch(() => 0.92);
  const [player, cpu] = match.fighters;
  try {
    slide(player, 0, -2.15);
    fillGauge(match);
    const at = fighterPosition(player);
    const opponent = fighterPosition(cpu);
    slide(cpu, at.x - opponent.x, at.z - 2.72 - opponent.z);
    const phases = new Set();
    const hits = [];
    let forward = 0;
    for (let frame = 0; frame < 180; frame++) {
      const reports = match.step({ ...idle, special: true,
        yaw: frame === 0 ? 0 : Math.PI / 2, held: [true, true] }, false);
      for (const report of reports) if (report.type === 'special') phases.add(report.phase);
      if (player.special?.phase === 'dash') {
        assert.equal(player.special.direction.x, 0);
        assert.equal(player.special.direction.z, -1);
        forward = Math.max(forward, -player.body.linvel().z);
      }
      hits.push(...reports.filter(report => report.type === 'hit' && report.attack === 'tackle'));
      if (frame > 0 && !player.special) break;
    }
    assert.deepEqual([...phases], ['charge', 'dash', 'recover']);
    assert.equal(hits.length, 1);
    assert.ok(hits[0].guardContact && hits[0].piercesGuard);
    assert.equal(cpu.hp, 100 - hits[0].damage);
    assert.equal(match.techniques.charge, 0);
    assert.equal(player.special, null);
    const delta = fighterPosition(player).sub(at);
    assert.ok(forward > 6 && delta.z < 0 && Math.abs(delta.x) < 0.34, `speed ${forward}; delta ${delta.toArray()}`);
    assert.equal(player.grounded, true);
  } finally { match.free(); }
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
    const result = match.step({ ...input, special: true }, false);
    assert.ok(result.some(report => report.type === 'special' && report.phase === 'charge'));
    for (let frame = 0; frame < 300 && player.special; frame++) match.step(input, false);
    assert.equal(player.special, null);
    const fist = armTip(player.arms[1]).link.translation();
    assert.ok(Math.abs(fist.x) < RING && Math.abs(fist.z) < RING);
    match.step(input, false);
    assert.ok(player.arms[1].extension > 0);
  } finally { match.free(); }
});
