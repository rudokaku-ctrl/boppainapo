import R from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';

export const STEP = 1 / 120;
export const RING = 5.7;
const SEGMENTS = 6;
const LIMIT = 0.62;
export const BODY_Y = 0.86;
const UP = new Vector3(0, 1, 0);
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
export const fighterRotation = fighter => {
  const { x, y, z, w } = fighter.body.rotation();
  return new Quaternion(x, y, z, w);
};
export const shoulderPosition = (fighter, arm) => arm.anchor.clone()
  .applyQuaternion(fighterRotation(fighter)).add(fighterPosition(fighter));

function makeFighter(world, contacts, id, z, yaw) {
  const opponent = 1 - id;
  const bodyGroup = groups(BODY_BIT[id], env | BODY_BIT[opponent] | ARM_BIT[opponent]);
  const armGroup = groups(ARM_BIT[id], env | BODY_BIT[opponent] | ARM_BIT[opponent]);
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, BODY_Y, z)
    .setRotation(yawRotation(yaw)).setLinearDamping(0.28).setAngularDamping(0.5)
    .setAdditionalMass(5.5).setCcdEnabled(true).lockRotations());
  const foot = world.createCollider(R.ColliderDesc.ball(0.36).setTranslation(0, -0.50, 0)
    .setMass(0.8).setFriction(0.12).setRestitution(0)
    .setCollisionGroups(groups(BODY_BIT[id], env)), body);
  const fighter = { id, body, yaw, bodyYaw: yaw, pitch: 0, hp: 100,
    immuneUntil: 0, recoil: v(), wobble: 0, landing: 0, tilt: v(), gait: 0, arms: [],
    foot, hull: [foot], grounded: true, phase: 'ready', phaseSince: 0,
    leaves: v(), leafVelocity: v(), previousVelocity: v() };
  function hurtbox(shape, y, kind) {
    const collider = world.createCollider(shape.setTranslation(0, y, 0)
      .setCollisionGroups(bodyGroup).setFriction(0.25).setRestitution(0.12), body);
    contacts.set(collider.handle, { fighter, collider, kind });
    fighter.hull.push(collider);
  }
  hurtbox(R.ColliderDesc.capsule(0.25, 0.50), 0.08, 'body');
  hurtbox(R.ColliderDesc.ball(0.42), 0.64, 'head');

  for (const side of [-1, 1]) {
    const arm = { side, extension: 0, links: [], shieldUntil: 0, anchor: v(side * 0.50, 0.64, -0.20) };
    const shoulder = shoulderPosition(fighter, arm);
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
  const velocity = from(fighter.body.linvel()).setY(0);
  const control = fighter.grounded ? 10 : 3.4;
  const desired = direction.clone().multiplyScalar(speed).add(fighter.recoil);
  fighter.body.applyImpulse(desired.sub(velocity).multiplyScalar(fighter.body.mass() * STEP * control), true);
  fighter.recoil.multiplyScalar(Math.exp(-STEP * 5.1));
  if (fighter.grounded) fighter.gait += velocity.length() * STEP * 5;
}

function steerArm(fighter, arm, held, loose = false) {
  const delta = (held ? 3.05 : -4.4) * STEP;
  arm.extension = clamp(arm.extension + delta, 0, 1);
  const smooth = arm.extension * arm.extension * (3 - 2 * arm.extension);
  const reach = 1.11 + 1.80 * smooth;
  const gap = reach / SEGMENTS;
  const q = loose ? fighterRotation(fighter) : aimRotation(fighter.yaw, fighter.pitch * 0.78);
  const shoulder = shoulderPosition(fighter, arm);
  let preceding = fighter.body;
  let anchor = shoulder;

  for (let i = 0; i < SEGMENTS; i++) {
    const { link, mass } = arm.links[i];
    const t = (i + 1) / SEGMENTS;
    const position = from(link.translation());
    const velocity = from(link.linvel());
    const positionGoal = v(-arm.side * (0.20 + 0.22 * smooth) * t,
      -0.31 * Math.sin(t * 2.15) + t * 0.11 * smooth, -reach * t)
      .applyQuaternion(q).add(shoulder);
    // A positional spring pulls each mass toward the opening of the guard.
    // Lower stiffness at the fist lets the outer end trail and overshoot.
    const stiffness = (112 - 61 * t) * (0.87 + 0.24 * smooth) * (loose ? 0.19 : 1);
    const acceleration = positionGoal.sub(position).multiplyScalar(stiffness)
      .addScaledVector(velocity.sub(from(fighter.body.linvel())), -(5.2 - 2.7 * t));
    if (!loose) acceleration.y += 5.9;
    link.applyImpulse(acceleration.clampLength(0, 102).multiplyScalar(mass * STEP), true);

    // Radial spring changes the distance between nodes without changing the rope's hard limit.
    const separation = position.clone().sub(anchor);
    const distance = separation.length();
    if (distance > 0.0001) {
      separation.multiplyScalar(1 / distance);
      const radialSpeed = from(link.linvel()).sub(from(preceding.velocityAtPoint(anchor))).dot(separation);
      const reducedMass = mass * preceding.mass() / (mass + preceding.mass());
      const springSpeed = clamp(-460 * (distance - gap) - 11 * radialSpeed, -185, 185);
      const impulse = separation.multiplyScalar(springSpeed * reducedMass * STEP);
      link.applyImpulse(impulse, true);
      // The first attachment transfers a smaller spring reaction to the fighter's torso.
      preceding.applyImpulse(impulse.negate().multiplyScalar(i === 0 ? (loose ? 0.13 : 0.40) : 1), true);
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

function launch(fighter, direction, point, power, time) {
  const body = fighter.body;
  fighter.phase = 'launch';
  fighter.phaseSince = time;
  fighter.grounded = false;
  fighter.recoil.set(0, 0, 0);
  fighter.immuneUntil = time + 0.95;
  body.setEnabledRotations(true, true, true, true);
  body.setAngularDamping(0.55);
  const velocity = direction.clone().multiplyScalar(5.4 + power * 3.8);
  velocity.y = 2.65 + power * 1.85;
  const mass = body.mass();
  const lever = point.clone().sub(from(body.worldCom())).clampLength(0, 0.43);
  const contact = from(body.worldCom()).add(lever);
  body.applyImpulseAtPoint(velocity.multiplyScalar(mass), contact, true);
  const spin = v().crossVectors(UP, direction).multiplyScalar((0.7 + power) * mass * 0.19);
  body.applyTorqueImpulse(spin, true);
  body.setAngvel(from(body.angvel()).clampLength(0, 11), true);
}

function driveRecoveringBody(fighter, time) {
  const body = fighter.body;
  if (fighter.phase === 'launch') {
    if (time - fighter.phaseSince >= 0.31 && (fighter.grounded || time - fighter.phaseSince > 1.45)) {
      fighter.phase = 'recover';
      fighter.phaseSince = time;
      body.setAngularDamping(2.2);
    }
  }
  if (fighter.phase !== 'recover' || fighter.hp <= 0) return;
  const elapsed = time - fighter.phaseSince;
  if (elapsed < 0.14) return;
  const up = UP.clone().applyQuaternion(fighterRotation(fighter));
  const axis = v().crossVectors(up, UP);
  if (axis.lengthSq() < 0.01 && up.y < 0) axis.set(1, 0, 0);
  const angular = from(body.angvel());
  const correction = axis.multiplyScalar(24).addScaledVector(angular, -3.5);
  body.applyTorqueImpulse(correction.clampLength(0, 26).multiplyScalar(body.mass() * STEP * 0.14), true);

  // In a corner a sideways body needs clearance for the shoulder and leaves to rise.
  const position = fighterPosition(fighter);
  if (fighter.grounded && up.y < 0.75 && position.y < BODY_Y + 0.11) {
    const lift = v(-Math.sign(position.x) * Math.max(0, Math.abs(position.x) - RING + 0.9),
      0.9, -Math.sign(position.z) * Math.max(0, Math.abs(position.z) - RING + 0.9));
    body.applyImpulse(lift.multiplyScalar(body.mass() * STEP * 11), true);
  }
  if (elapsed < 0.55 || (elapsed < 1.0 && up.y < 0.93)) return;
  if (position.y < BODY_Y) body.setTranslation(position.setY(BODY_Y), true);
  body.setAngvel(v(), true);
  body.setEnabledRotations(false, false, false, true);
  body.setRotation(yawRotation(fighter.bodyYaw), true);
  fighter.phase = 'ready';
  fighter.immuneUntil = Math.max(fighter.immuneUntil, time + 0.22);
}

function updateLeaves(fighter) {
  const velocity = from(fighter.body.linvel());
  const jerk = velocity.clone().sub(fighter.previousVelocity).clampLength(0, 4);
  const angular = from(fighter.body.angvel());
  fighter.leafVelocity.add(v(-jerk.z * 0.7 + jerk.y * 0.32, 0, jerk.x * 0.7 - jerk.y * 0.26));
  fighter.leafVelocity.addScaledVector(angular, -STEP * 3.2);
  fighter.leafVelocity.addScaledVector(fighter.leaves, -STEP * 64)
    .multiplyScalar(Math.exp(-STEP * 4.8));
  fighter.leaves.addScaledVector(fighter.leafVelocity, STEP).clampLength(0, 0.85);
  fighter.previousVelocity.copy(velocity);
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
  const fixed = world.createRigidBody(R.RigidBodyDesc.fixed());
  const floor = world.createCollider(R.ColliderDesc.cuboid(RING + 0.3, 0.12, RING + 0.3)
    .setTranslation(0, -0.12, 0).setCollisionGroups(groups(env, 0xffff))
    .setRestitution(0.18).setFriction(0.53), fixed);
  const bounds = [
    [0, 3.1, RING + 0.16, RING + 0.3, 3.1, 0.16],
    [0, 3.1, -RING - 0.16, RING + 0.3, 3.1, 0.16],
    [RING + 0.16, 3.1, 0, 0.16, 3.1, RING + 0.3],
    [-RING - 0.16, 3.1, 0, 0.16, 3.1, RING + 0.3],
  ];
  for (const [x, y, z, w, h, d] of bounds) {
    world.createCollider(R.ColliderDesc.cuboid(w, h, d).setTranslation(x, y, z)
      .setCollisionGroups(groups(env, 0xffff)).setRestitution(0.55).setFriction(0.38)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Max), fixed);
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
      if (target.arm || target.fighter.immuneUntil > time || target.fighter.phase !== 'ready') continue;
      const defender = target.fighter;
      const targetCenter = from(target.collider.translation());
      const point = from(attacker.link.translation());
      const direction = targetCenter.clone().sub(point).normalize();
      world.contactPair(attacker.collider, target.collider, (manifold, flipped) => {
        if (manifold.numContacts() && direction.lengthSq() > 0) {
          const normal = from(manifold.normal()).multiplyScalar(flipped ? -1 : 1);
          if (normal.dot(direction) < 0) normal.negate();
          direction.copy(normal);
          const contact = manifold.numSolverContacts() && manifold.solverContactPoint(0);
          if (contact) point.copy(contact);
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
      const horizontal = direction.clone().setY(0);
      if (horizontal.lengthSq() < 0.05) horizontal.copy(targetCenter).sub(fighterPosition(attacker.fighter)).setY(0);
      horizontal.normalize();
      const open = (defender.arms[0].extension + defender.arms[1].extension) / 2;
      const force = impact * (0.87 + open * 0.26) * (target.kind === 'head' ? 1.14 : 1)
        * (blocked ? 0.45 : 1);
      const launched = force >= 8.0 && damage >= 12;
      if (launched) {
        launch(defender, horizontal, point, clamp((force - 7) / 8, 0.2, 1), time);
      } else {
        const push = horizontal.multiplyScalar(damage * 0.145);
        defender.recoil.add(push).clampLength(0, 4.4);
        defender.body.applyImpulse(push.multiplyScalar(defender.body.mass() * 0.42), true);
      }
      defender.tilt.copy(direction);
      defender.wobble = Math.min(1.2, 0.28 + damage * 0.037);
      const bounce = direction.clone().multiplyScalar(-Math.min(impact * 0.18, 2.5) * attacker.mass);
      attacker.link.applyImpulse(bounce, true);
      reports.push({ type: 'hit', defender: defender.id, point, damage, strength: Math.min(damage / 26, 1), blocked, launched });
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
    for (const fighter of fighters) {
      if (fighter.phase !== 'ready') {
        driveRecoveringBody(fighter, time);
        if (fighter.phase !== 'ready') fighter.arms.forEach(arm => steerArm(fighter, arm, false, true));
      }
    }
    if (player.phase === 'ready') {
      if (winner === null) {
        player.yaw = input.yaw;
        player.pitch = input.pitch;
        if (input.jump && player.grounded) {
          player.grounded = false;
          player.body.applyImpulse(v(0, player.body.mass() * 4.65, 0), true);
        }
        const travel = v(0, 0, -clamp(input.z, -1, 1)).applyQuaternion(yawRotation(player.yaw));
        moveFighter(player, travel, 3.05);
        aim(player);
      }
      player.arms.forEach((arm, i) => steerArm(player, arm, winner === null && input.held[i]));
    }
    if (cpu.phase === 'ready') {
      if (winner === null && cpuActive) driveCpu(cpu, player, time, ai, random);
      else cpu.arms.forEach(arm => steerArm(cpu, arm, false));
    } else {
      ai.attack = 0;
      ai.recover = time + 0.24;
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
    for (const fighter of fighters) {
      const wasGrounded = fighter.grounded;
      fighter.grounded = false;
      if (fighter.body.linvel().y < 0.75) {
        const feet = fighter.phase === 'ready' ? [fighter.foot] : fighter.hull;
        for (const collider of feet) {
          world.contactPair(collider, floor, manifold => {
            if (manifold.numSolverContacts() > 0) fighter.grounded = true;
          });
          if (fighter.grounded) break;
        }
      }
      fighter.landing *= Math.exp(-STEP * 14);
      if (!wasGrounded && fighter.grounded && fighter.phase === 'ready' && fighter.velocity.y < -2) {
        fighter.landing = Math.min(0.13, -fighter.velocity.y * 0.026);
      }
      updateLeaves(fighter);
      fighter.wobble *= Math.exp(-STEP * 4.0);
    }
    processContacts();
    return reports;
  }

  return {
    fighters, step, get winner() { return winner; }, get time() { return time; },
    free() { events.free(); world.free(); },
  };
}
