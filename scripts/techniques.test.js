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
  for (let charge = 0; charge < GAUGE_MAX; charge++) {
    assert.equal(match.fighters[0].grounded, true);
    match.step({ ...idle, card: 'land' }, false);
    assert.equal(match.techniques.charge, charge, 'starting a card does not add charge');
    match.step({ ...idle, jump: true }, false);
    assert.equal(match.techniques.charge, charge, 'takeoff does not add charge');
    stepFor(match, 1.20);
    assert.equal(match.techniques.charge, charge + 1);
  }
}

test('only a matching, timely success charges the gauge once', () => {
  const gauge = createTechniqueGauge({ practice: false });
  assert.equal(gauge.spend(), false);
  assert.equal(gauge.start('land', 0), true);
  assert.equal(gauge.start('hit', 0.1), false);
  gauge.record('hit', 0.2);
  gauge.cancel(0.3);
  gauge.record('land', 0.4);
  assert.equal(gauge.charge, 0);
  assert.equal(gauge.result.type, 'cancelled');
  gauge.start('hit', 1);
  gauge.tick(11);
  gauge.record('hit', 11);
  assert.equal(gauge.charge, 0);
  assert.equal(gauge.result.type, 'failed');
  for (let i = 0; i < GAUGE_MAX; i++) {
    const time = 12 + i;
    gauge.start('land', time);
    gauge.record('land', time + 0.02, time - 0.05);
    assert.equal(gauge.charge, i);
    gauge.record('land', time + 0.03, time + 0.01);
    gauge.record('land', time + 0.04);
    assert.equal(gauge.charge, i + 1);
  }
  assert.equal(gauge.start('grip', 20), false);
  assert.equal(gauge.charge, GAUGE_MAX);
  assert.equal(gauge.spend(), true);
  assert.equal(gauge.charge, 0);
  assert.equal(gauge.spend(), false);
  assert.equal(createTechniqueGauge({ practice: true }).start('hit', 0), false);
});

test('a floor card credits a real grip, not the arm press', () => {
  const match = newMatch(() => 0.5, { practice: true });
  try {
    const input = { ...idle, pitch: -0.66, held: [true, false] };
    match.step({ ...input, card: 'grip' }, false);
    assert.equal(match.techniques.charge, 0);
    stepFor(match, 0.55, input);
    assert.equal(match.techniques.charge, 1);
    stepFor(match, 0.55, input);
    assert.equal(match.techniques.charge, 1);
  } finally { match.free(); }
});

test('ultra jump spends full charge, rises higher and lands normally with little sideways drift', () => {
  const match = newMatch(() => 0.5, { practice: true });
  const [player] = match.fighters;
  try {
    match.step({ ...idle, special: 'ultra' }, false);
    assert.equal(player.special, null);
    stepFor(match, 0.45);
    const ground = fighterPosition(player).y;
    match.step({ ...idle, jump: true }, false);
    let normalHeight = ground;
    for (let frame = 0; frame < 140; frame++) {
      match.step(idle, false);
      normalHeight = Math.max(normalHeight, fighterPosition(player).y);
    }
    fillGauge(match);
    match.step({ ...idle, jump: true }, false);
    match.step({ ...idle, special: 'ultra' }, false);
    assert.equal(match.techniques.charge, GAUGE_MAX, 'airborne request does not spend charge');
    stepFor(match, 1.20);
    const origin = fighterPosition(player);
    let height = origin.y;
    const phases = new Set();
    for (let frame = 0; frame < 260; frame++) {
      const reports = match.step({ ...idle, special: frame === 0 ? 'ultra' : undefined, jump: frame < 150 }, false);
      for (const report of reports) if (report.type === 'special') phases.add(report.phase);
      const point = fighterPosition(player);
      height = Math.max(height, point.y);
      assert.ok(Math.hypot(point.x - origin.x, point.z - origin.z) < 0.6);
      if (frame > 0 && !player.special) break;
    }
    assert.deepEqual([...phases], ['rise', 'land']);
    assert.ok(height - origin.y > (normalHeight - ground) * 1.55);
    assert.equal(player.special, null);
    assert.equal(player.grounded, true);
    assert.equal(match.techniques.charge, 0);
  } finally { match.free(); }
});

test('big impact tucks, lands only on the right, and restores the right glove before releasing it', () => {
  for (const side of [1, -1]) {
    const match = newMatch(() => 0.5);
    const [player, cpu] = match.fighters;
    try {
      slide(player, 0, -2.15);
      // Earn the gauge with normal jumps before placing a stationary target beside the player.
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
        const reports = match.step({ ...idle, special: frame === 0 ? 'impact' : undefined, held: [false, true], jump: true }, false);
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
  const match = newMatch(() => 0.5);
  const [player, cpu] = match.fighters;
  try {
    slide(player, 0, -2.15);
    fillGauge(match);
    const at = fighterPosition(player);
    const opponent = fighterPosition(cpu);
    slide(cpu, at.x - opponent.x, at.z - 2.45 - opponent.z);
    const phases = new Set();
    const hits = [];
    for (let frame = 0; frame < 180; frame++) {
      const reports = match.step({ ...idle, special: frame === 0 ? 'tackle' : undefined,
        yaw: frame === 0 ? 0 : Math.PI / 2, jump: true, held: [true, true] }, false);
      for (const report of reports) if (report.type === 'special') phases.add(report.phase);
      hits.push(...reports.filter(report => report.type === 'hit' && report.attack === 'tackle'));
      if (frame > 0 && !player.special) break;
    }
    assert.deepEqual([...phases], ['charge', 'dash', 'recover']);
    assert.equal(hits.length, 1);
    assert.ok(hits[0].guardContact && hits[0].piercesGuard);
    assert.equal(cpu.hp, 100 - hits[0].damage);
    assert.equal(match.techniques.charge, 0);
    assert.equal(player.special, null);
    assert.ok(fighterPosition(player).z < at.z - 0.3 && Math.abs(fighterPosition(player).x - at.x) < 0.34);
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
    const result = match.step({ ...input, special: 'impact' }, false);
    assert.ok(result.some(report => report.type === 'special' && report.phase === 'charge'));
    for (let frame = 0; frame < 300 && player.special; frame++) match.step(input, false);
    assert.equal(player.special, null);
    const fist = armTip(player.arms[1]).link.translation();
    assert.ok(Math.abs(fist.x) < RING && Math.abs(fist.z) < RING);
    match.step(input, false);
    assert.ok(player.arms[1].extension > 0);
  } finally { match.free(); }
});
