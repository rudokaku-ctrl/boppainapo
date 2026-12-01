import R from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';

export const STEP = 1 / 120;
export const RING = 5.7;
const SEGMENTS = 6;
const LIMIT = 0.62;
const FIST_GRIP = 2.18;
const FIST_SLIDE = 1.10;
const FIST_BOUNCE_SPEED = 8.4;
const FIST_BOUNCE_COOLDOWN = 0.27;
const GRIP_PITCH = -0.44;
const GRIP_TIME = 0.54;
const GRIP_SPEED = 4.7;
const LINEAR_DRAG = 0.72;
export const BODY_Y = 0.86;
const UP = new Vector3(0, 1, 0);
const ARM_BIT = [4, 16];
const BODY_BIT = [2, 8];
const FIST_BIT = [32, 64];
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
  const opposing = BODY_BIT[opponent] | ARM_BIT[opponent] | FIST_BIT[opponent];
  const bodyGroup = groups(BODY_BIT[id], env | opposing | FIST_BIT[id]);
  const armGroup = groups(ARM_BIT[id], env | opposing);
  const fistGroup = groups(FIST_BIT[id], env | opposing | BODY_BIT[id]);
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
    const arm = { side, extension: 0, planted: false, links: [], shieldUntil: 0,
      aimPitch: 0, aimYaw: yaw, attack: 'jab', attackTime: 0, extensionRate: 0,
      grip: null, wantsGrip: false, usedGrip: false, nextGrip: 0, nextTrail: 0, nextDust: 0,
      bounceAt: -Infinity, anchor: v(side * 0.50, 0.64, -0.20) };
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
        .setMass(mass).setContactSkin(fist ? 0.045 : 0).setFriction(fist ? FIST_SLIDE : 0.30).setRestitution(fist ? 0.04 : 0.20).setCollisionGroups(fist ? fistGroup : armGroup)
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
  const { yaw = fighter.yaw, pitch = fighter.pitch, loose = false, swing = 0, floor = false } = pose;
  const previousExtension = arm.extension;
  arm.extension = clamp(arm.extension + (held ? 5.9 : -7.8) * STEP, 0, 1);
  arm.extensionRate += (Math.max(0, (arm.extension - previousExtension) / STEP) - arm.extensionRate) * STEP * 15;
  const extension = arm.extension;
  const smooth = extension * (0.42 + 0.58 * extension * (3 - 2 * extension));
  const reach = 1.11 + 1.85 * smooth;
  const shoulder = shoulderPosition(fighter, arm);
  const attackPitch = Math.max(pitch, -0.25 - smooth * 1.32);
  const aim = loose ? fighterRotation(fighter) : aimRotation(yaw, attackPitch);
  const flatAim = yawRotation(yaw);
  const floorBlend = floor ? clamp((-pitch - 0.33) / 0.32, 0, 1) * clamp(extension * 2.5, 0, 1) : 0;
  const sightReach = (shoulder.y - 0.25) / Math.tan(Math.max(0.36, -pitch));
  const flatReach = clamp(sightReach, 0.30 + 0.31 * smooth, 0.47 + 1.90 * smooth);
  const downReach = clamp(shoulder.y + 0.28, 0, 2.45);
  const grip = arm.grip;
  const toPlant = grip?.point.clone().sub(shoulder);
  const floorLength = Math.hypot(flatReach, Math.max(0, downReach - 0.35));
  const targetLength = grip ? clamp(toPlant.length() * 0.89, 0.95, 3.08) : Math.max(reach, floorLength);
  const gap = (reach + (targetLength - reach) * (grip ? 1 : floorBlend)) / SEGMENTS;
  const bodyVelocity = from(fighter.body.linvel());
  const reaction = v();
  const thrust = held && arm.attack === 'jab' && !floor ? v(0, 0, -1).applyQuaternion(aim)
    .multiplyScalar(arm.extensionRate * 12) : v();
  let preceding = fighter.body;
  let anchor = shoulder;

  for (let i = 0; i < SEGMENTS; i++) {
    const { link, mass } = arm.links[i];
    const t = (i + 1) / SEGMENTS;
    const position = from(link.translation());
    const velocity = from(link.linvel());
    const positionGoal = v(-arm.side * (0.20 + 0.29 * smooth) * t,
      -0.31 * Math.sin(t * 2.15) + t * 0.03 * smooth, -reach * t)
      .applyQuaternion(aim);
    const groundGoal = v(arm.side * 0.31 * t, -downReach * t + Math.sin(t * Math.PI) * 0.16, -flatReach * t);
    positionGoal.lerp(groundGoal.applyQuaternion(flatAim), floorBlend);
    if (grip) positionGoal.copy(toPlant).multiplyScalar(t).addScaledVector(UP, 0.19 * Math.sin(t * Math.PI));
    positionGoal.add(shoulder);
    // A positional spring pulls each mass toward the opening of the guard.
    // Lower stiffness at the fist lets the outer end trail and overshoot.
    const stiffness = (125 - 60 * t) * (0.90 + 0.30 * smooth)
      * (loose ? 0.15 : 1 + 0.35 * floorBlend);
    const acceleration = positionGoal.sub(position).multiplyScalar(stiffness)
      .addScaledVector(velocity.sub(bodyVelocity), -(6.0 - 2.8 * t));
    if (grip && i === SEGMENTS - 1) {
      acceleration.x = acceleration.z = 0;
      acceleration.y = -27;
    } else if (!loose) {
      acceleration.y += 5.9 - swing * t;
      acceleration.addScaledVector(thrust, t * t);
    }
    const guideImpulse = acceleration.clampLength(0, 168).multiplyScalar(mass * STEP);
    link.applyImpulse(guideImpulse, true);
    reaction.sub(guideImpulse);

    // Radial spring changes the distance between nodes without changing the rope's hard limit.
    const separation = position.clone().sub(anchor);
    const distance = separation.length();
    if (distance > 0.0001) {
      separation.multiplyScalar(1 / distance);
      const radialSpeed = from(link.linvel()).sub(from(preceding.velocityAtPoint(anchor))).dot(separation);
      const reducedMass = mass * preceding.mass() / (mass + preceding.mass());
      const springSpeed = clamp(-560 * (distance - gap) - 13 * radialSpeed, -225, 225);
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
  if (grip && arm.planted) pullOnGrip(fighter, arm, shoulder);
}

function pullOnGrip(fighter, arm, shoulder) {
  const glove = armTip(arm);
  const drift = arm.grip.point.clone().sub(from(glove.link.translation())).setY(0);
  const gloveSpeed = from(glove.link.linvel()).setY(0);
  // Compliant contact anchor. It can slip under load and disappears when contact is lost.
  const anchorForce = drift.multiplyScalar(510).addScaledVector(gloveSpeed, -43).clampLength(0, 130);
  glove.link.applyImpulse(anchorForce.multiplyScalar(STEP), true);

  const offset = arm.grip.point.clone().sub(shoulder).setY(0);
  const distance = offset.length();
  const axis = offset.multiplyScalar(1 / Math.max(0.001, distance));
  const speed = from(fighter.body.linvel()).dot(axis);
  const force = clamp((distance - 0.18) * 111 - speed * 12, 0, 101);
  const impulse = axis.multiplyScalar(force * STEP);
  const attachment = from(fighter.body.worldCom()).lerp(shoulder, 0.28);
  fighter.body.applyImpulseAtPoint(impulse, attachment, true);
  glove.link.applyImpulse(impulse.negate(), true);
}

function steerAimedArm(fighter, arm, held, yaw, pitch, time, floor) {
  const turn = wrap(yaw - arm.aimYaw);
  const tilt = pitch - arm.aimPitch;
  const down = Math.max(0, -tilt);
  if (held && arm.extension > 0.30 && (down > 0.16 || Math.abs(turn) > 0.20)) {
    arm.attack = down > Math.abs(turn) * 0.82 ? 'slam' : 'hook';
    arm.attackTime = time + 0.24;
  } else if (time >= arm.attackTime || !held) {
    arm.attack = 'jab';
  }
  const follow = 1 - Math.exp(-STEP * (25 - arm.extension * 8));
  arm.aimYaw += turn * follow;
  arm.aimPitch += tilt * follow;
  arm.wantsGrip = held && floor && pitch < GRIP_PITCH;
  if (!held) arm.usedGrip = false;
  if (!arm.wantsGrip || (arm.grip && time >= arm.grip.until)) arm.grip = null;
  steerArm(fighter, arm, held, {
    yaw: arm.aimYaw, pitch: arm.aimPitch, floor: arm.wantsGrip,
    swing: arm.attack === 'slam' ? Math.min(43, down * 75) : 0,
  });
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

function launch(fighter, direction, point, power, time, attack) {
  const body = fighter.body;
  fighter.phase = 'launch';
  fighter.phaseSince = time;
  fighter.grounded = false;
  fighter.immuneUntil = time + 0.95;
  fighter.wallHits = 0;
  fighter.nextWall = time;
  fighter.nextFlightTrail = time;
  body.setEnabledRotations(true, true, true, true);
  body.setAngularDamping(0.55);
  const brace = fighter.arms.filter(arm => arm.planted && arm.extension < 0.46).length;
  const velocity = direction.clone().multiplyScalar((5.4 + power * 3.8) * (1 - 0.10 * brace));
  velocity.y = attack === 'slam' ? -1.7 - power * 2.7 : (2.65 + power * 1.85) * (1 - 0.055 * brace);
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
  if (time > ai.recover && time > ai.guard && time > ai.attack && distance > 1.14 && distance < 2.82) {
    ai.side = random() > 0.5 ? 1 : 0;
    ai.start = time;
    ai.attack = time + 0.50 + random() * 0.17;
    ai.recover = ai.attack + (open ? 0.50 : 0.91) + random() * 0.46;
    ai.error = (random() - 0.5) * (open ? 0.38 : 0.82);
    ai.height = (random() - 0.49) * 0.48;
    ai.move = random();
  }
  const attacking = time < ai.attack;
  const attackAge = time - ai.start;
  const swing = attacking && ai.move > 0.48 && ai.move <= 0.78
    ? (ai.side ? 1 : -1) * 0.55 * Math.cos(attackAge * 8.0) : 0;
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
      yaw: (retreats ? Math.atan2(-escape.x, -escape.z) : target) + (random() - 0.5) * 0.31,
      extra: (random() - 0.5) * 0.11,
    };
    ai.walkingSide = 1 - ai.walkingSide;
  }

  const stroke = ai.stroke;
  const facing = target + swing;
  cpu.yaw += clamp(wrap(facing - cpu.yaw), -7.5 * STEP, 7.5 * STEP);
  const attackPitch = ai.move > 0.78 ? ai.height + 0.52 - clamp((attackAge - 0.18) * 13, 0, 0.93) : ai.height;
  cpu.pitch += ((attacking ? attackPitch : 0) - cpu.pitch) * STEP * 9;
  stance(cpu, cpu.yaw);
  cpu.arms.forEach((arm, side) => {
    if (stroke?.side !== side) {
      steerAimedArm(cpu, arm, attacking && side === ai.side && time > ai.guard, target + swing, cpu.pitch, time, false);
      return;
    }
    const age = time - stroke.start;
    const holding = age < 0.81 + stroke.extra;
    steerAimedArm(cpu, arm, holding, stroke.yaw, holding ? -0.73 : 0.04, time, true);
  });
}

export async function preparePhysics() {
  await R.init();
}

export function newMatch(random = Math.random, { practice = false } = {}) {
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
  const walls = bounds.map(([x, y, z, w, h, d]) => ({
    collider: world.createCollider(R.ColliderDesc.cuboid(w, h, d).setTranslation(x, y, z)
      .setCollisionGroups(groups(env, 0xffff)).setRestitution(0.58).setFriction(0.38)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Max), fixed),
    inward: v(Math.sign(-x), 0, Math.sign(-z)),
  }));
  const fighters = [makeFighter(world, contacts, 0, practice ? 0 : 2.15, 0)];
  if (!practice) fighters.push(makeFighter(world, contacts, 1, -2.15, Math.PI));
  const ai = { start: 0, attack: 0, recover: 0.55, guard: 0, side: 0, error: 0, height: 0, move: 0, stroke: null, walkingSide: 0 };
  let time = 0;
  let winner = null;
  const hitPairs = [];
  const reports = [];

  function reportWallImpact(fighter) {
    if (fighter.phase !== 'launch' || fighter.wallHits >= 3 || time < fighter.nextWall) return;
    for (const wall of walls) {
      const impact = -fighter.velocity.dot(wall.inward);
      if (impact < 2.4) continue;
      let point;
      for (const collider of fighter.hull) {
        world.contactPair(collider, wall.collider, manifold => {
          if (!point && manifold.numSolverContacts()) point = from(manifold.solverContactPoint(0));
        });
        if (point) break;
      }
      if (!point) continue;
      const velocity = from(fighter.body.linvel());
      const solved = velocity.dot(wall.inward);
      const rebound = clamp(solved, impact * 0.18, impact * (0.55 - fighter.wallHits * 0.12));
      fighter.body.applyImpulse(wall.inward.clone().multiplyScalar((rebound - solved) * fighter.body.mass()), true);
      const direction = from(fighter.body.linvel()).normalize();
      reports.push({ type: 'wall', point, direction, defender: fighter.id, strength: clamp(impact / 12, 0.2, 1) });
      fighter.wallHits++;
      fighter.nextWall = time + 0.15;
      break;
    }
  }

  function processContacts() {
    for (const [attacker, target] of hitPairs) {
      if (!target.arm || attacker.arm.extension < 0.24 || attacker.arm.grip) continue;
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
      const arm = attacker.arm;
      if (arm.extension < 0.24 || arm.grip || attacker.fighter.phase !== 'ready'
        || target.arm || target.fighter.immuneUntil > time || target.fighter.phase !== 'ready') continue;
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
      const attack = arm.attack;
      const bonus = attack === 'jab' ? arm.extensionRate * 0.061 : attack === 'slam' ? Math.max(0, -relative.y) * 0.037 : 0.09;
      const damage = clamp((impact - 2.15) * attacker.mass * 3.0 * (1 + bonus), 1, 35)
        * (target.kind === 'head' ? 1.13 : 1) * (blocked ? 0.32 : 1);
      if (damage < 1) continue;

      defender.hp = Math.max(0, defender.hp - damage);
      defender.immuneUntil = time + 0.30;
      const horizontal = direction.clone().setY(0);
      if (horizontal.lengthSq() < 0.05) horizontal.copy(targetCenter).sub(fighterPosition(attacker.fighter)).setY(0);
      const travel = relative.clone().setY(0).normalize();
      const facing = v(0, 0, -1).applyQuaternion(yawRotation(arm.aimYaw));
      horizontal.normalize().multiplyScalar(0.40).addScaledVector(travel, attack === 'hook' ? 0.85 : 0.49);
      if (attack !== 'hook') horizontal.addScaledVector(facing, attack === 'slam' ? 0.65 : 0.31);
      if (attack === 'slam') horizontal.addScaledVector(facing, Math.max(0, 0.55 - horizontal.dot(facing)));
      horizontal.normalize();
      const open = (defender.arms[0].extension + defender.arms[1].extension) / 2;
      const force = impact * (0.87 + open * 0.26 + bonus * 0.54) * (target.kind === 'head' ? 1.14 : 1)
        * (blocked ? 0.45 : 1);
      const launched = force >= 8.0 && damage >= 12;
      if (launched) {
        launch(defender, horizontal, point, clamp((force - 7) / 8, 0.2, 1), time, attack);
      } else {
        const push = horizontal.clone().multiplyScalar(damage * 0.145);
        if (attack === 'slam') push.y = -damage * 0.11;
        defender.body.applyImpulse(push.multiplyScalar(defender.body.mass() * 0.42), true);
      }
      defender.tilt.copy(direction);
      defender.wobble = Math.min(1.2, 0.28 + damage * 0.037);
      const bounce = direction.clone().multiplyScalar(-Math.min(impact * 0.18, 2.5) * attacker.mass);
      attacker.link.applyImpulse(bounce, true);
      reports.push({ type: 'hit', defender: defender.id, point, damage, strength: Math.min(damage / 26, 1),
        blocked, launched, attack, direction: relative.normalize() });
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
            arm.grip = null;
            arm.wantsGrip = false;
            steerArm(fighter, arm, bracing, {
              loose: !bracing, floor: bracing, yaw: fighter.bodyYaw + arm.side * 0.48, pitch: -1.02,
            });
          }
        }
      }
    }
    if (player.phase === 'ready') {
      if (winner === null) {
        player.yaw = input.yaw;
        player.pitch = input.pitch;
        stance(player, player.yaw);
        if (input.jump && player.grounded) {
          player.grounded = false;
          player.body.applyImpulse(v(0, player.body.mass() * 7.75, 0), true);
          for (const arm of player.arms) {
            arm.grip = null;
            arm.nextGrip = time + 0.35;
          }
        }
      }
      player.arms.forEach((arm, i) => steerAimedArm(player, arm, winner === null && input.held[i], player.yaw, player.pitch, time, true));
    }
    if (cpu) {
      if (cpu.phase !== 'ready') {
        ai.attack = 0;
        ai.stroke = null;
        ai.recover = time + 0.24;
      } else if (winner === null && cpuActive) {
        driveCpu(cpu, player, time, ai, random);
      } else {
        stance(cpu, cpu.yaw);
        cpu.arms.forEach(arm => steerAimedArm(cpu, arm, false, cpu.yaw, 0, time, false));
      }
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
        const wasPlanted = arm.planted;
        let floorNormal;
        world.contactPair(tip.collider, floor, manifold => {
          if (manifold.numSolverContacts() === 0) return;
          const normal = from(manifold.normal());
          if (normal.y < 0) normal.negate();
          if (normal.y > 0.7) floorNormal = normal;
        });
        arm.planted = Boolean(floorNormal);
        if (!arm.planted) arm.grip = null;
        if (floorNormal && !wasPlanted && time >= arm.bounceAt + FIST_BOUNCE_COOLDOWN) {
          const incoming = -tip.velocity.dot(floorNormal);
          if (incoming > FIST_BOUNCE_SPEED) {
            const rebound = clamp(1.65 + (incoming - FIST_BOUNCE_SPEED) * 0.83, 1.65, 5.7)
              * (0.62 + 0.38 * arm.extension);
            const solvedSpeed = from(tip.link.linvel()).dot(floorNormal);
            tip.link.applyImpulse(floorNormal.multiplyScalar(Math.max(0, rebound - solvedSpeed) * tip.mass), true);
            arm.bounceAt = time;
            reports.push({ type: 'floor', point: from(tip.link.translation()).setY(0.07), strength: clamp(incoming / 16, 0, 1), hard: true });
          }
        }
        const rebounding = time - arm.bounceAt < 0.085;
        const settled = arm.planted && !rebounding;
        const point = from(tip.link.translation());
        const planar = from(tip.link.linvel()).setY(0);
        const slip = planar.length();
        if (settled && arm.wantsGrip && arm.extension > 0.28 && time >= arm.nextGrip && !arm.usedGrip) {
          arm.grip = { point, until: time + GRIP_TIME };
          arm.usedGrip = true;
          reports.push({ type: 'floor', point: point.clone().setY(0.07), strength: clamp(-tip.velocity.y / 10, 0.25, 0.7) });
        }
        tip.collider.setFriction(arm.grip ? 3.6 : settled && slip < 2 ? FIST_GRIP : rebounding ? 0.53 : FIST_SLIDE);
        tip.link.setAngularDamping(settled ? 61 : 3.5);
        if (settled && arm.extension > 0.28 && slip > 1.9 && time >= arm.nextDust) {
          arm.nextDust = time + 0.083;
          reports.push({ type: 'slide', point: point.clone().setY(0.09), direction: planar.normalize(), strength: clamp(slip / 8, 0.15, 1) });
        }
        const speed = tip.velocity.length();
        if (!arm.planted && fighter.phase === 'ready' && arm.extension > 0.28 && speed > 3.5 && time >= arm.nextTrail) {
          const sting = arm.attack !== 'jab' || arm.extensionRate > 0.9;
          if (sting) {
            arm.nextTrail = time + (arm.attack === 'hook' ? 0.033 : 0.048);
            reports.push({ type: 'swing', point, direction: tip.velocity.clone().normalize(), attack: arm.attack, strength: clamp(speed / 15, 0.19, 1) });
          }
        }
      }
      if (fighter.phase === 'ready' && fighter.arms.some(arm => arm.grip)) {
        const velocity = from(fighter.body.linvel());
        const planar = velocity.clone().setY(0);
        if (planar.lengthSq() > GRIP_SPEED ** 2) fighter.body.setLinvel(planar.setLength(GRIP_SPEED).setY(velocity.y), true);
      }
      reportWallImpact(fighter);
      if (fighter.phase === 'launch' && time >= fighter.nextFlightTrail) {
        const velocity = from(fighter.body.linvel());
        const speed = velocity.length();
        if (speed > 3) {
          fighter.nextFlightTrail = time + 0.055;
          const direction = velocity.normalize();
          const point = from(fighter.body.worldCom()).addScaledVector(direction, -0.49);
          reports.push({ type: 'flight', point, direction, strength: clamp(speed / 13, 0.22, 1) });
        }
      }
      const spin = from(fighter.body.angvel());
      if (spin.lengthSq() > 11 ** 2) fighter.body.setAngvel(spin.setLength(11), true);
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
    practice, fighters, step, get winner() { return winner; }, get time() { return time; },
    free() { events.free(); world.free(); },
  };
}
