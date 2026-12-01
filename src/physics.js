import R from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';

export const STEP = 1 / 120;
export const RING = 5.7;
const SEGMENTS = 6;
const LIMIT = 0.62;
const FIST_GRIP = 1.72;
const FIST_SLIDE = 1.10;
const LINEAR_DRAG = 0.72;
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
    .setRotation(yawRotation(yaw)).setLinearDamping(LINEAR_DRAG).setAngularDamping(0.7)
    .setAdditionalMass(5.5).setCcdEnabled(true));
  const foot = world.createCollider(R.ColliderDesc.ball(0.36).setTranslation(0, -0.50, 0)
    .setMass(0.8).setFriction(0.14).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0)
    .setCollisionGroups(groups(BODY_BIT[id], env)), body);
  const fighter = { id, body, yaw, bodyYaw: yaw, pitch: 0, hp: 100,
    immuneUntil: 0, wobble: 0, landing: 0, tilt: v(), arms: [],
    foot, hull: [foot], grounded: true, phase: 'ready', phaseSince: 0,
    leaves: v(), leafVelocity: v(), previousVelocity: v() };
  function hurtbox(shape, y, kind) {
    const collider = world.createCollider(shape.setTranslation(0, y, 0)
      .setCollisionGroups(bodyGroup).setFriction(0.20).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.12), body);
    contacts.set(collider.handle, { fighter, collider, kind });
    fighter.hull.push(collider);
  }
  hurtbox(R.ColliderDesc.capsule(0.25, 0.50), 0.08, 'body');
  hurtbox(R.ColliderDesc.ball(0.42), 0.64, 'head');

  for (const side of [-1, 1]) {
    const arm = { side, extension: 0, planted: false, links: [], shieldUntil: 0, anchor: v(side * 0.50, 0.64, -0.20) };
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
        .setTranslation(...position.toArray()).setLinearDamping(LINEAR_DRAG)
        .setAngularDamping(3.5).setGravityScale(0.6).setCanSleep(false).setCcdEnabled(fist));
      const collider = world.createCollider(R.ColliderDesc.ball(radius)
        .setMass(mass).setFriction(fist ? FIST_SLIDE : 0.30).setRestitution(fist ? 0.11 : 0.20).setCollisionGroups(armGroup)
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

function steerArm(fighter, arm, held, pose = {}) {
  const { yaw = fighter.yaw, pitch = fighter.pitch, loose = false } = pose;
  arm.extension = clamp(arm.extension + (held ? 3.05 : -4.4) * STEP, 0, 1);
  const extension = arm.extension;
  const smooth = extension * extension * (3 - 2 * extension);
  const reach = 1.11 + 1.80 * smooth;
  const shoulder = shoulderPosition(fighter, arm);
  const aim = loose ? fighterRotation(fighter) : aimRotation(yaw, pitch * 0.78);
  const flatAim = yawRotation(yaw);
  const floorIntent = loose ? 0 : clamp((-pitch - 0.29) / 0.50, 0, 1);
  const floorBlend = floorIntent * floorIntent * (3 - 2 * floorIntent);
  const flatReach = 0.64 + 1.43 * smooth;
  // The desired glove position presses through the contact surface. Rapier limits the
  // actual motion and supplies the floor normal and friction.
  const downReach = clamp(shoulder.y + 0.36 + smooth * 0.30, 0, 1.80 + smooth * 0.65);
  const floorLength = Math.hypot(flatReach, Math.max(0, downReach - 0.43));
  const gap = (reach + (Math.max(reach, floorLength) - reach) * floorBlend) / SEGMENTS;
  const bodyVelocity = from(fighter.body.linvel());
  const reaction = v();
  let preceding = fighter.body;
  let anchor = shoulder;

  for (let i = 0; i < SEGMENTS; i++) {
    const { link, mass } = arm.links[i];
    const t = (i + 1) / SEGMENTS;
    const position = from(link.translation());
    const velocity = from(link.linvel());
    const positionGoal = v(-arm.side * (0.20 + 0.22 * smooth) * t,
      -0.31 * Math.sin(t * 2.15) + t * 0.11 * smooth, -reach * t)
      .applyQuaternion(aim);
    const groundGoal = v(-arm.side * 0.13 * t, -downReach * t + Math.sin(t * Math.PI) * 0.18, -flatReach * t)
      .applyQuaternion(flatAim);
    positionGoal.lerp(groundGoal, floorBlend).add(shoulder);
    // A positional spring pulls each mass toward the opening of the guard.
    // Lower stiffness at the fist lets the outer end trail and overshoot.
    const stiffness = (112 - 61 * t) * (0.87 + 0.24 * smooth) * (loose ? 0.16 : 1 + 0.63 * floorBlend);
    const acceleration = positionGoal.sub(position).multiplyScalar(stiffness)
      .addScaledVector(velocity.sub(bodyVelocity), -(6.0 - 2.8 * t));
    if (!loose) acceleration.y += 5.9;
    const guideImpulse = acceleration.clampLength(0, 130).multiplyScalar(mass * STEP);
    link.applyImpulse(guideImpulse, true);
    reaction.sub(guideImpulse);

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
      preceding.applyImpulseAtPoint(impulse.negate(), anchor, true);
    }
    const limitedVelocity = from(link.linvel());
    if (limitedVelocity.lengthSq() > 30 ** 2) link.setLinvel(limitedVelocity.setLength(30), true);
    anchor = position;
    preceding = link;
  }
  // The arm guides work as motors attached to the fighter. Every guide impulse has
  // an equal reaction on the assembly, so air strokes cannot propel its center of mass.
  const reactionPoint = from(fighter.body.worldCom()).lerp(shoulder, arm.planted ? 0.55 : 0.23);
  fighter.body.applyImpulseAtPoint(reaction, reactionPoint, true);
}

function stance(fighter, targetYaw, recovering = false) {
  const rotation = fighterRotation(fighter);
  const up = UP.clone().applyQuaternion(rotation);
  const forward = v(0, 0, -1).applyQuaternion(rotation);
  if (Math.hypot(forward.x, forward.z) > 0.27) fighter.bodyYaw = Math.atan2(-forward.x, -forward.z);
  const turn = recovering ? 0 : wrap(targetYaw - fighter.bodyYaw);
  const axis = v().crossVectors(up, UP);
  if (axis.lengthSq() < 0.01 && up.y < 0) axis.set(1, 0, 0);
  const angular = from(fighter.body.angvel());
  const correction = axis.multiplyScalar(recovering ? 53 : 39).addScaledVector(angular, -6.9);
  correction.y = 8.5 * turn - angular.y * (recovering ? 3.6 : 4.2);
  fighter.body.applyTorqueImpulse(correction.clampLength(0, 52).multiplyScalar(fighter.body.mass() * STEP * 0.24), true);
  return up.y;
}

function launch(fighter, direction, point, power, time) {
  const body = fighter.body;
  fighter.phase = 'launch';
  fighter.phaseSince = time;
  fighter.grounded = false;
  fighter.immuneUntil = time + 0.95;
  body.setEnabledRotations(true, true, true, true);
  body.setAngularDamping(0.55);
  const brace = fighter.arms.filter(arm => arm.planted && arm.extension < 0.46).length;
  const velocity = direction.clone().multiplyScalar((5.4 + power * 3.8) * (1 - 0.10 * brace));
  velocity.y = (2.65 + power * 1.85) * (1 - 0.055 * brace);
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
  const upright = stance(fighter, fighter.bodyYaw, true);
  if (elapsed < 0.48 || (elapsed < 1.24 && upright < 0.91)) return;
  if (upright < 0.91) {
    // Clear a pinned corner without adding any horizontal motion.
    const position = fighterPosition(fighter);
    if (position.y < BODY_Y) body.setTranslation(position.setY(BODY_Y), true);
    body.setAngvel(v(), true);
    body.setRotation(yawRotation(fighter.bodyYaw), true);
  }
  body.setAngularDamping(0.7);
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
  if (time > ai.recover && time > ai.guard && time > ai.attack && distance > 1.14 && distance < 2.52) {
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
  const retreats = distance < 1.23;
  const position = fighterPosition(cpu);
  if (attacking || time < ai.guard || (ai.stroke && time > ai.stroke.until)) ai.stroke = null;
  if (!attacking && time >= ai.guard && !ai.stroke && (distance > 2.28 || retreats)) {
    const escape = forward.clone().negate();
    if ((Math.abs(position.x) > RING - 1.20 && position.x * escape.x > 0) ||
        (Math.abs(position.z) > RING - 1.20 && position.z * escape.z > 0)) {
      escape.set(-position.x, 0, -position.z).normalize();
    }
    ai.stroke = {
      start: time, until: time + 1.00, side: ai.walkingSide,
      yaw: (retreats ? Math.atan2(escape.x, escape.z) : target) + (random() - 0.5) * 0.31,
      push: retreats, extra: (random() - 0.5) * 0.11,
    };
    ai.walkingSide = 1 - ai.walkingSide;
  }

  const stroke = ai.stroke;
  const facing = stroke?.push ? stroke.yaw + Math.PI : target + swing;
  cpu.yaw += clamp(wrap(facing - cpu.yaw), -7.5 * STEP, 7.5 * STEP);
  cpu.pitch += ((attacking ? ai.height : 0) - cpu.pitch) * STEP * 7;
  stance(cpu, cpu.yaw);
  cpu.arms.forEach((arm, side) => {
    if (stroke?.side !== side) {
      steerArm(cpu, arm, attacking && side === ai.side && time > ai.guard, { yaw: target + swing });
      return;
    }
    const age = time - stroke.start;
    if (stroke.push) {
      const held = age > 0.24 && age < 0.69;
      steerArm(cpu, arm, held, { yaw: stroke.yaw, pitch: age < 0.69 ? -1.05 : 0.04 });
    } else {
      const planting = age > 0.28 && age < 0.78 + stroke.extra;
      const held = age < 0.52 + stroke.extra;
      steerArm(cpu, arm, held, { yaw: stroke.yaw, pitch: planting ? -1.05 : -0.04 });
    }
  });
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
    .setRestitution(0.14).setFriction(0.68), fixed);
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
  const ai = { start: 0, attack: 0, recover: 0.55, guard: 0, side: 0, error: 0, height: 0, stroke: null, walkingSide: 0 };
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
        if (fighter.phase !== 'ready') {
          const bracing = fighter.phase === 'recover' && fighter.hp > 0 && time - fighter.phaseSince > 0.12;
          for (const arm of fighter.arms) {
            steerArm(fighter, arm, bracing, {
              loose: !bracing, yaw: fighter.bodyYaw + arm.side * 0.48, pitch: -1.02,
            });
          }
        }
      }
    }
    if (player.phase === 'ready') {
      if (winner === null) {
        player.yaw = input.yaw;
        player.pitch = input.pitch;
        if (input.jump && player.grounded) {
          player.grounded = false;
          player.body.applyImpulse(v(0, player.body.mass() * 7.75, 0), true);
        }
        stance(player, player.yaw);
      }
      player.arms.forEach((arm, i) => steerArm(player, arm, winner === null && input.held[i]));
    }
    if (cpu.phase === 'ready') {
      if (winner === null && cpuActive) driveCpu(cpu, player, time, ai, random);
      else {
        stance(cpu, cpu.yaw);
        cpu.arms.forEach(arm => steerArm(cpu, arm, false));
      }
    } else {
      ai.attack = 0;
      ai.stroke = null;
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
      for (const arm of fighter.arms) {
        const tip = armTip(arm);
        let planted = false;
        world.contactPair(tip.collider, floor, manifold => {
          if (manifold.numSolverContacts() > 0) planted = true;
        });
        arm.planted = planted;
        const slip = from(tip.link.linvel()).setY(0).length();
        tip.collider.setFriction(planted && slip < 1.45 ? FIST_GRIP : FIST_SLIDE);
        // Torsional resistance stops the spherical collider behaving like a free wheel.
        tip.link.setAngularDamping(planted ? 57 : 3.5);
      }
      const wasGrounded = fighter.grounded;
      fighter.grounded = false;
      const lowStance = fighterPosition(fighter).y < 0.83 && UP.clone().applyQuaternion(fighterRotation(fighter)).y < 0.56;
      if (fighter.body.linvel().y < 0.75) {
        const feet = fighter.phase === 'ready' && !lowStance ? [fighter.foot] : fighter.hull;
        for (const collider of feet) {
          world.contactPair(collider, floor, manifold => {
            if (manifold.numSolverContacts() > 0) fighter.grounded = true;
          });
          if (fighter.grounded) break;
        }
      }
      if (lowStance && fighter.grounded && fighter.phase === 'ready' && fighter.hp > 0) {
        fighter.phase = 'recover';
        fighter.phaseSince = time;
        fighter.body.setAngularDamping(2.2);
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
