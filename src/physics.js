import R from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';

export const STEP = 1 / 120;
export const RING = 5.7;
const SEGMENTS = 6;
const LIMIT = 0.62;
const BODY_Y = 0.86;
const ARM_BIT = [4, 16];
const BODY_BIT = [2, 8];
const env = 1;
const zero = { x: 0, y: 0, z: 0 };
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const from = ({ x, y, z }) => v(x, y, z);
const groups = (membership, filter) => (membership << 16) | filter;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const yawRotation = yaw => new Quaternion().setFromAxisAngle(v(0, 1), yaw);
const aimRotation = (yaw, pitch) => new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ'));

export const fighterPosition = fighter => from(fighter.body.translation());
export const armTip = arm => arm.links.at(-1);

function makeFighter(world, contacts, id, z, yaw) {
  const opponent = 1 - id;
  const bodyGroup = groups(BODY_BIT[id], env | BODY_BIT[opponent] | ARM_BIT[opponent]);
  const armGroup = groups(ARM_BIT[id], env | BODY_BIT[opponent] | ARM_BIT[opponent]);
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, BODY_Y, z)
    .setRotation(yawRotation(yaw)).setGravityScale(0).setLinearDamping(1.2)
    .setAdditionalMass(5.5).lockRotations());
  body.setEnabledTranslations(true, false, true, true);
  const fighter = { id, body, yaw, bodyYaw: yaw, pitch: 0, hp: 100,
    immuneUntil: 0, recoil: v(), wobble: 0, tilt: v(), gait: 0, arms: [] };
  function hurtbox(shape, y, kind) {
    const collider = world.createCollider(shape.setTranslation(0, y, 0)
      .setCollisionGroups(bodyGroup).setFriction(0.25).setRestitution(0.12), body);
    contacts.set(collider.handle, { fighter, collider, kind });
  }
  hurtbox(R.ColliderDesc.capsule(0.25, 0.50), 0.08, 'body');
  hurtbox(R.ColliderDesc.ball(0.42), 0.64, 'head');

  for (const side of [-1, 1]) {
    const arm = { side, extension: 0, links: [], shieldUntil: 0, anchor: v(side * 0.50, 0.64, -0.20) };
    const shoulder = arm.anchor.clone().applyQuaternion(yawRotation(yaw)).add(fighterPosition(fighter));
    let previous = body;
    for (let i = 0; i < SEGMENTS; i++) {
      const fist = i === SEGMENTS - 1;
      const local = v(-side * 0.19 * (i + 1) / SEGMENTS, -0.23, -0.185 * (i + 1));
      local.y *= Math.sin((i + 1) / SEGMENTS * 2.1);
      const position = local.applyQuaternion(yawRotation(yaw)).add(shoulder);
      const mass = fist ? 1.15 : 0.34 + (SEGMENTS - i) * 0.047;
      const radius = fist ? 0.285 : 0.135 - i * 0.005;
      const link = world.createRigidBody(R.RigidBodyDesc.dynamic()
        .setTranslation(...position.toArray()).setLinearDamping(fist ? 1.05 : 1.7)
        .setAngularDamping(3.5).setGravityScale(0.6).setCanSleep(false).setCcdEnabled(fist));
      const collider = world.createCollider(R.ColliderDesc.ball(radius)
        .setMass(mass).setFriction(0.31).setRestitution(0.27).setCollisionGroups(armGroup)
        .setActiveEvents(fist ? R.ActiveEvents.COLLISION_EVENTS : 0), link);
      const joint = world.createImpulseJoint(R.JointData.rope(LIMIT, i === 0 ? arm.anchor : zero, zero),
        previous, link, true);
      joint.setContactsEnabled(false);
      const part = { fighter, arm, collider, link, mass, radius, kind: fist ? 'fist' : 'link', velocity: v() };
      contacts.set(collider.handle, part);
      arm.links.push(part);
      previous = link;
    }
    fighter.arms.push(arm);
  }
  return fighter;
}

function moveFighter(fighter, direction, speed) {
  const velocity = from(fighter.body.linvel());
  const desired = direction.clone().multiplyScalar(speed).add(fighter.recoil);
  fighter.body.applyImpulse(desired.sub(velocity).multiplyScalar(fighter.body.mass() * STEP * 10), true);
  fighter.recoil.multiplyScalar(Math.exp(-STEP * 5.1));
  fighter.gait += Math.hypot(velocity.x, velocity.z) * STEP * 5;
}

function steerArm(fighter, arm, held) {
  const delta = (held ? 3.05 : -4.4) * STEP;
  arm.extension = clamp(arm.extension + delta, 0, 1);
  const smooth = arm.extension * arm.extension * (3 - 2 * arm.extension);
  const reach = 1.11 + 1.80 * smooth;
  const gap = reach / SEGMENTS;
  const q = aimRotation(fighter.yaw, fighter.pitch * 0.78);
  let preceding = fighter.body;
  let anchor = arm.anchor.clone().applyQuaternion(yawRotation(fighter.bodyYaw)).add(fighterPosition(fighter));

  for (let i = 0; i < SEGMENTS; i++) {
    const { link, mass } = arm.links[i];
    const t = (i + 1) / SEGMENTS;
    const position = from(link.translation());
    const velocity = from(link.linvel());
    const positionGoal = v(-arm.side * (0.20 + 0.22 * smooth) * t,
      -0.31 * Math.sin(t * 2.15) + t * 0.11 * smooth, -reach * t)
      .applyQuaternion(q).add(fighterPosition(fighter))
      .add(arm.anchor.clone().applyQuaternion(yawRotation(fighter.bodyYaw)));
    // A positional spring pulls each mass toward the opening of the guard.
    // Lower stiffness at the fist lets the outer end trail and overshoot.
    const stiffness = (112 - 61 * t) * (0.87 + 0.24 * smooth);
    const acceleration = positionGoal.sub(position).multiplyScalar(stiffness)
      .addScaledVector(velocity.sub(from(fighter.body.linvel())), -(5.2 - 2.7 * t));
    acceleration.y += 5.9;
    link.applyImpulse(acceleration.clampLength(0, 102).multiplyScalar(mass * STEP), true);

    // Radial spring changes the distance between nodes without changing the rope's hard limit.
    const separation = position.clone().sub(anchor);
    const distance = separation.length();
    if (distance > 0.0001) {
      separation.multiplyScalar(1 / distance);
      const radialSpeed = from(link.linvel()).sub(from(preceding.linvel())).dot(separation);
      const reducedMass = mass * preceding.mass() / (mass + preceding.mass());
      const springSpeed = clamp(-460 * (distance - gap) - 11 * radialSpeed, -185, 185);
      const impulse = separation.multiplyScalar(springSpeed * reducedMass * STEP);
      link.applyImpulse(impulse, true);
      // The first attachment transfers a smaller spring reaction to the fighter's torso.
      preceding.applyImpulse(impulse.negate().multiplyScalar(i === 0 ? 0.40 : 1), true);
    }
    const limitedVelocity = from(link.linvel());
    if (limitedVelocity.lengthSq() > 30 ** 2) link.setLinvel(limitedVelocity.setLength(30), true);
    anchor = position;
    preceding = link;
  }
}

function aim(fighter) {
  const diff = wrap(fighter.yaw - fighter.bodyYaw);
  fighter.bodyYaw += clamp(diff, -13 * STEP, 13 * STEP) * 0.75;
  fighter.body.setRotation(yawRotation(fighter.bodyYaw), true);
}

function driveCpu(cpu, player, time, ai, random) {
  const difference = fighterPosition(player).sub(fighterPosition(cpu));
  difference.y = 0;
  const distance = difference.length();
  const forward = difference.clone().normalize();
  const danger = distance < 3.05 && player.arms.some(arm => {
    const tip = armTip(arm);
    const toCpu = fighterPosition(cpu).add(v(0, 0.58, 0)).sub(from(tip.link.translation()));
    return arm.extension > 0.42 && toCpu.lengthSq() < 1.15 ** 2 && toCpu.dot(from(tip.link.linvel())) > 0.1;
  });
  const open = player.arms.every(arm => arm.extension > 0.54);
  if (danger && !open && time > ai.recover && time - ai.start > 0.26) {
    ai.guard = time + 0.23;
    ai.attack = 0;
    ai.recover = time + 0.44;
  }
  if (time > ai.recover && time > ai.guard && time > ai.attack && distance > 1.00 && distance < 4.2) {
    ai.side = random() > 0.5 ? 1 : 0;
    ai.start = time;
    ai.attack = time + 0.50 + random() * 0.17;
    ai.recover = ai.attack + (open ? 0.50 : 0.91) + random() * 0.46;
    ai.error = (random() - 0.5) * (open ? 0.38 : 0.82);
    ai.height = (random() - 0.49) * 0.48;
  }
  const attacking = time < ai.attack;
  const swing = attacking ? (ai.side ? 1 : -1) * 0.40 * Math.cos((time - ai.start) * 7.4) : 0;
  const target = Math.atan2(-forward.x, -forward.z) + 0.07 * Math.sin(time * 1.4) + (attacking ? ai.error : 0);
  cpu.yaw += clamp(wrap(target + swing - cpu.yaw), -7.5 * STEP, 7.5 * STEP);
  cpu.pitch += ((attacking ? ai.height : 0) - cpu.pitch) * STEP * 7;
  const strafe = v(-forward.z, 0, forward.x)
    .multiplyScalar(Math.sin(time * 1.5) * (attacking ? 0.22 : 0.43));
  const advance = distance < 1.65 ? -0.68 : distance > 2.70 ? 0.94 : attacking ? 0.33 : -0.08;
  const movement = forward.multiplyScalar(advance).add(strafe);
  const position = fighterPosition(cpu);
  if (Math.abs(position.x) > RING - 0.8 && position.x * movement.x > 0) movement.x *= 0.3;
  if (Math.abs(position.z) > RING - 0.8 && position.z * movement.z > 0) movement.z *= 0.3;
  moveFighter(cpu, movement, 1.82);
  aim(cpu);
  cpu.arms.forEach((arm, side) => steerArm(cpu, arm, attacking && side === ai.side && time > ai.guard));
}

export async function preparePhysics() {
  await R.init();
}

export function newMatch(random = Math.random) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = STEP;
  world.numSolverIterations = 12;
  world.maxCcdSubsteps = 3;
  const events = new R.EventQueue(true);
  const contacts = new Map();
  const bounds = [
    [0, -0.12, 0, RING + 0.3, 0.12, RING + 0.3],
    [0, 1.11, RING + 0.16, RING + 0.3, 1.11, 0.16],
    [0, 1.11, -RING - 0.16, RING + 0.3, 1.11, 0.16],
    [RING + 0.16, 1.11, 0, 0.16, 1.11, RING + 0.3],
    [-RING - 0.16, 1.11, 0, 0.16, 1.11, RING + 0.3],
  ];
  for (const [x, y, z, w, h, d] of bounds) {
    world.createCollider(R.ColliderDesc.cuboid(w, h, d).setTranslation(x, y, z)
      .setCollisionGroups(groups(env, 0xffff)).setRestitution(0.32).setFriction(0.6));
  }
  const fighters = [makeFighter(world, contacts, 0, 2.15, 0), makeFighter(world, contacts, 1, -2.15, Math.PI)];
  const ai = { start: 0, attack: 0, recover: 1.3, guard: 0, side: 0, error: 0, height: 0 };
  let time = 0;
  let winner = null;
  const hitPairs = [];
  const reports = [];

  function processContacts() {
    for (const [attacker, target] of hitPairs) {
      if (!target.arm) continue;
      const short = target.arm.extension < 0.52;
      const speed = attacker.velocity.clone().sub(target.velocity).length();
      if (!short || speed < 2.45) continue;
      attacker.arm.shieldUntil = time + 0.12;
      if (time > (target.arm.guardSoundUntil ?? 0)) {
        reports.push({ type: 'guard', defender: target.fighter.id,
          point: from(attacker.link.translation()), strength: Math.min(speed / 13, 1) });
        target.arm.guardSoundUntil = time + 0.17;
      }
    }

    for (const [attacker, target] of hitPairs) {
      if (target.arm || target.fighter.immuneUntil > time || target.fighter.hp <= 0) continue;
      const defender = target.fighter;
      const targetCenter = fighterPosition(defender).add(v(0, target.kind === 'head' ? 0.64 : 0.08, 0));
      const point = from(attacker.link.translation());
      const direction = targetCenter.sub(point).normalize();
      world.contactPair(attacker.collider, target.collider, (manifold, flipped) => {
        if (manifold.numContacts() && direction.lengthSq() > 0) {
          const normal = from(manifold.normal()).multiplyScalar(flipped ? -1 : 1);
          if (normal.dot(direction) < 0) normal.negate();
          direction.copy(normal);
        }
      });
      const relative = attacker.velocity.clone().sub(defender.velocity);
      const normalSpeed = relative.dot(direction);
      const incoming = attacker.velocity.dot(direction);
      const impact = Math.min(normalSpeed, incoming + 1.1);
      if (impact < 2.35 || incoming < 1.2) continue;
      const blocked = attacker.arm.shieldUntil >= time;
      const damage = clamp((impact - 2.15) * attacker.mass * 3.0, 1, 31)
        * (target.kind === 'head' ? 1.13 : 1) * (blocked ? 0.32 : 1);
      if (damage < 1) continue;

      defender.hp = Math.max(0, defender.hp - damage);
      defender.immuneUntil = time + 0.30;
      const push = direction.clone().setY(0).normalize().multiplyScalar(damage * 0.145);
      defender.recoil.add(push).clampLength(0, 5.2);
      defender.body.applyImpulse(push.multiplyScalar(defender.body.mass() * 0.42), true);
      defender.tilt.copy(direction);
      defender.wobble = Math.min(1.2, 0.28 + damage * 0.037);
      const bounce = direction.clone().multiplyScalar(-Math.min(impact * 0.18, 2.5) * attacker.mass);
      attacker.link.applyImpulse(bounce, true);
      reports.push({ type: 'hit', defender: defender.id, point, damage, strength: Math.min(damage / 26, 1), blocked });
      if (defender.hp <= 0) {
        winner = attacker.fighter.id;
        return;
      }
    }
  }

  function step(input, cpuActive = true) {
    time += STEP;
    hitPairs.length = 0;
    reports.length = 0;
    const [player, cpu] = fighters;
    if (winner === null) {
      player.yaw = input.yaw;
      player.pitch = input.pitch;
      const travel = v(input.x, 0, -input.z).applyQuaternion(yawRotation(player.yaw)).clampLength(0, 1);
      moveFighter(player, travel, 3.05);
      aim(player);
      player.arms.forEach((arm, i) => steerArm(player, arm, input.held[i]));
      if (cpuActive) driveCpu(cpu, player, time, ai, random);
      else cpu.arms.forEach(arm => steerArm(cpu, arm, false));
    }
    for (const fighter of fighters) {
      fighter.velocity = from(fighter.body.linvel());
      for (const arm of fighter.arms) {
        for (const part of arm.links) part.velocity = from(part.link.linvel());
      }
    }
    world.step(events);
    events.drainCollisionEvents((a, b, started) => {
      if (!started || winner !== null) return;
      const first = contacts.get(a);
      const second = contacts.get(b);
      if (!first || !second || first.fighter === second.fighter) return;
      if (first.kind === 'fist') hitPairs.push([first, second]);
      if (second.kind === 'fist') hitPairs.push([second, first]);
    });
    processContacts();
    for (const fighter of fighters) fighter.wobble *= Math.exp(-STEP * 4.0);
    return reports;
  }

  return {
    fighters, step, get winner() { return winner; }, get time() { return time; },
    free() { events.free(); world.free(); },
  };
}
