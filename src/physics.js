import R from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';
import { createTechniqueGauge } from './techniques.js';
import { CPU_CHARACTER, DEFAULT_CHARACTER } from './characters.js';
import { createSpecialIntro } from './special-intro.js';
import { centerAimDirection, directionToAim, firstPersonPosition } from './aim.js';
import { advanceArmAim, shortestArmTurn } from './arm-aim.js';
import { DASH_ATTACK, DASH_MIN_EXTENSION, updateDashGesture } from './dash.js';

export const STEP = 1 / 120;
export const RING = 5.7;
const KNOCKBACK_CAMERA = { speed: 8.2, distance: 2.0, height: 0.92 };
const GUARD_KNOCKBACK_CAMERA = { speed: 4.7, distance: 1.15, height: 0.28 };
const GUARD_STRONG_FORCE = 16;
const GUARD_LAUNCH_FORCE = 19;
const GUARD_CLOSE_RANGE = 1.15;
const GUARD_FAR_RANGE = 2.0;
const GUARD_CLOSE_IMPULSE = 0.36;
export const GUARD_BREAK = { hits: 3, window: 2.2, duration: 0.30 };
const SEGMENTS = 6;
const LIMIT = 0.62;
const ATTACK_EXTENSION = 0.24;
const RETRACTED_EXTENSION = 0.12;
const BIG_FIST_SCALE = 2.38;
export const MAX_IMPACT_LEVEL = 3;
const IMPACT_GLOVE_SCALE = 2.05;
const IMPACT_GROW_TIME = 0.30;
const boostedScale = level => level >= 2 ? IMPACT_GLOVE_SCALE : 1;
const puff = t => {
  const progress = clamp(t, 0, 1);
  return 1 - (1 - progress) ** 3 + Math.sin(progress * Math.PI) ** 2 * 0.32;
};
const FIST_SLIDE = 0.12;
const FIST_GRIP = 4.5;
const FIST_FRICTION = 1.10;
const FIST_BOUNCE_SPEED = 8.4;
const FIST_BOUNCE_COOLDOWN = 0.27;
export const FLOOR_AIM_ENTER = -0.44;
export const FLOOR_AIM_EXIT = -0.36;
const GRIP_RELEASE_TIME = 0.21;
const RETURN_CLEARANCE = 0.34;
const RETURN_FRICTION = 0.18;
const ARM_AIM_DEAD_ZONE = 0.022;
const GRIP_SPEED = 4.7;
const DASH_AIR_TURN_RATE = 2.8;
export const SUPER_FLY_DURATION = 3;
export const TIME_STOP_DURATION = 2;
export const TIME_STOP_HIT_DURATION = 0.3;
export const TIME_STOP_WAVE_DURATION = 0.36;
const SUPER_FLY_HEIGHT = 3.15;
const SUPER_FLY_ORBIT_RADIUS = 0.88;
const ARM_REACH = 2.96;
export const CLOSE_ARM = {
  startDistance: 2.20,
  fullDistance: 1.25,
  maxHeightDifference: 1.15,
  minReach: 0.44, // Minimum fraction of the extra reach above the resting arm length.
  shortenRate: 14,
  restoreRate: 9,
  stallTime: 0.24,
  stallTravel: 0.065,
  escapeTime: 0.22,
  escapeCooldown: 0.18,
};
export const CLINCH_ARM = {
  enterGap: 0.12,
  exitGap: 0.32,
  maxHeightDifference: 0.48,
  shortenRate: 22,
  restoreRate: 13,
  restReach: 0.48,
  punchReach: 0.85,
  guardPush: 2,
};
const WALL_ARM = {
  startGap: 0.97,
  fullGap: 0.24,
  floorReach: 0.65,
};
const LINEAR_DRAG = 0.72;
export const BODY_Y = 0.86;
const STANDING_SLOP = 0.002;
const STANDING_DRAG = 3.5;
const UP = new Vector3(0, 1, 0);
const ARM_BIT = [4, 16];
const BODY_BIT = [2, 8];
const FIST_BIT = [32, 64];
const env = 1;
const floorBit = 128;
const zero = { x: 0, y: 0, z: 0 };
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const from = ({ x, y, z }) => v(x, y, z);
const groups = (membership, filter) => (membership << 16) | filter;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const yawRotation = yaw => new Quaternion().setFromAxisAngle(v(0, 1), yaw);
const aimRotation = (yaw, pitch) => new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ'));
const insideRing = (point, radius) => {
  const limit = RING - radius - 0.06;
  return point.set(clamp(point.x, -limit, limit), Math.max(point.y, radius + 0.06), clamp(point.z, -limit, limit));
};

export const fighterPosition = fighter => from(fighter.body.translation());
export const canControlFighter = fighter => !fighter.timeLocked && fighter.hp > 0
  && (fighter.phase === 'ready' || fighter.knockback?.large === false);
export const canAimFighter = fighter => canControlFighter(fighter)
  && (!fighter.special || ['fly', 'tackle', 'teleport'].includes(fighter.special.id));
const ascending = fighter => fighter.special?.phase === 'rise';
export const armTip = arm => arm.links.at(-1);
export const armTravelRate = (stats, held, impactLevel = 0) =>
  (held ? 5.9 * stats.extensionSpeed : -7.8 * stats.returnSpeed) * stats.response * (impactLevel ? 1.32 : 1);
export const fighterRotation = fighter => {
  const { x, y, z, w } = fighter.body.rotation();
  return new Quaternion(x, y, z, w);
};
export const shoulderPosition = (fighter, arm) => arm.anchor.clone()
  .applyQuaternion(fighterRotation(fighter)).add(fighterPosition(fighter));

function makeFighter(world, contacts, id, z, yaw, character) {
  const stats = character.stats;
  const [width, height, depth] = stats.size;
  const girth = Math.max(width, depth);
  const opponent = 1 - id;
  const opposing = BODY_BIT[opponent] | ARM_BIT[opponent] | FIST_BIT[opponent];
  const bodyGroup = groups(BODY_BIT[id], env | floorBit | opposing | FIST_BIT[id]);
  const armGroup = groups(ARM_BIT[id], env | floorBit | opposing);
  const fistGroup = groups(FIST_BIT[id], env | floorBit | opposing | BODY_BIT[id]);
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, BODY_Y * height, z)
    .setRotation(yawRotation(yaw)).setLinearDamping(LINEAR_DRAG).setAngularDamping(0.7)
    .setAdditionalMass(5.5 * stats.weight).setDominanceGroup(1).setCcdEnabled(true));
  // The shoulder joints follow the torso without transferring forces back to it.
  const armRoot = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased()
    .setTranslation(0, BODY_Y * height, z).setRotation(yawRotation(yaw)));
  const foot = world.createCollider(R.ColliderDesc.ball(0.36 * height).setTranslation(0, -0.50 * height, 0)
    .setMass(0.8).setFriction(0.14).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0)
    .setCollisionGroups(groups(BODY_BIT[id], env | floorBit)), body);
  const fighter = { id, character, stats, body, armRoot, standing: false, yaw, bodyYaw: yaw, pitch: 0,
    hp: stats.maxHp, invulnerable: false, special: null,
    dash: null, dashGesture: { phase: 'idle' },
    immuneUntil: 0, guardUntil: 0, guardStunned: false, guardHits: 0, lastGuardAt: -Infinity, guardBreak: null,
    clinch: false, clinchBlend: 0, wallArmBlend: 0,
    wobble: 0, landing: 0, tilt: v(), arms: [], timeLocked: false, frozenAt: null,
    foot, hull: [foot], grounded: true, phase: 'ready', phaseSince: 0,
    leaves: v(), leafVelocity: v(), previousVelocity: v() };
  function hurtbox(shape, y, kind) {
    const collider = world.createCollider(shape.setTranslation(0, y * height, 0)
      .setCollisionGroups(bodyGroup).setFriction(0.20).setFrictionCombineRule(R.CoefficientCombineRule.Min).setRestitution(0.12), body);
    contacts.set(collider.handle, { fighter, collider, kind });
    fighter.hull.push(collider);
    return collider;
  }
  fighter.torso = hurtbox(R.ColliderDesc.capsule(0.25 * height + 0.50 * (height - girth), 0.50 * girth), 0.08, 'body');
  hurtbox(R.ColliderDesc.ball(0.42 * girth), 0.64, 'head');

  for (const side of [-1, 1]) {
    const arm = { side, phase: 'guard', extension: 0, planted: false, links: [], attackAttempt: null, guardContacts: new Set(),
      aimPitch: 0, aimYaw: yaw, attack: 'jab', attackTime: 0, extensionRate: 0, fistScale: 1, fistGroup,
      impactLevel: 0, impactChangedAt: 0, reachScale: 1, untangling: false,
      escapeUntil: 0, nextEscape: 0, stall: null,
      strikeDirection: null, launchPitch: 0, heldSince: 0, lastYaw: yaw, lastPitch: 0, holding: false,
      aimedAtOpponent: false,
      grip: null, lookingDown: false, floorContactEnabled: true, wantsGrip: false, nextGrip: 0, nextTrail: 0, nextDust: 0,
      bounceAt: -Infinity, anchor: v(side * 0.50 * width, 0.64 * height, -0.20 * depth) };
    const shoulder = shoulderPosition(fighter, arm);
    let previous = armRoot;
    for (let i = 0; i < SEGMENTS; i++) {
      const fist = i === SEGMENTS - 1;
      const local = v(-side * 0.19 * width * (i + 1) / SEGMENTS, -0.23 * height, -0.185 * stats.reach * (i + 1));
      local.y *= Math.sin((i + 1) / SEGMENTS * 2.1);
      const position = local.applyQuaternion(yawRotation(yaw)).add(shoulder);
      const mass = fist ? 1.15 : 0.34 + (SEGMENTS - i) * 0.047;
      const radius = (fist ? 0.285 : 0.135 - i * 0.005) * stats.armWidth;
      const link = world.createRigidBody(R.RigidBodyDesc.dynamic()
        .setTranslation(...position.toArray()).setLinearDamping(LINEAR_DRAG)
        .setAngularDamping(3.5).setGravityScale(0.6).setCanSleep(false).setCcdEnabled(fist));
      const collider = world.createCollider(R.ColliderDesc.ball(radius)
        .setMass(mass).setContactSkin(fist ? 0.045 : 0).setFriction(fist ? FIST_FRICTION : 0.30).setRestitution(fist ? 0.04 : 0.20).setCollisionGroups(fist ? fistGroup : armGroup)
        .setActiveEvents(fist ? R.ActiveEvents.COLLISION_EVENTS : 0), link);
      const joint = world.createImpulseJoint(R.JointData.rope(LIMIT * Math.max(0.90, stats.reach), i === 0 ? arm.anchor : zero, zero),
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

function setStanding(fighter, standing) {
  if (fighter.standing === standing) return;
  const { body } = fighter;
  fighter.standing = standing;
  if (standing) {
    const position = fighterPosition(fighter);
    const forward = v(0, 0, -1).applyQuaternion(fighterRotation(fighter));
    const yaw = Math.hypot(forward.x, forward.z) > 0.27 ? Math.atan2(-forward.x, -forward.z) : fighter.bodyYaw;
    body.setTranslation(position.setY(BODY_Y * fighter.stats.size[1] - STANDING_SLOP), true);
    body.setRotation(yawRotation(yaw), true);
    body.setLinvel(from(body.linvel()).setY(0), true);
    body.setAngvel(v(0, body.angvel().y, 0), true);
  }
  body.setEnabledTranslations(true, !standing, true, true);
  body.setEnabledRotations(!standing, true, !standing, true);
  body.setLinearDamping(standing ? STANDING_DRAG : LINEAR_DRAG);
}

function followTorso(fighter) {
  const { body, armRoot } = fighter;
  const rotation = body.rotation();
  armRoot.setTranslation(body.translation(), true);
  armRoot.setRotation(rotation, true);
  armRoot.setNextKinematicTranslation(from(body.translation()).addScaledVector(from(body.linvel()), STEP));
  armRoot.setNextKinematicRotation(rotation);
}

function compactArm(fighter, arm) {
  return fighter.phase === 'ready' && !fighter.special && !arm.dashAttack
    ? Math.max(fighter.clinchBlend, fighter.wallArmBlend) : 0;
}

function blendArmDistance(current, target) {
  const rate = target > current ? CLINCH_ARM.shortenRate : CLINCH_ARM.restoreRate;
  const next = current + (target - current) * (1 - Math.exp(-rate * STEP));
  return Math.abs(target - next) < 0.002 ? target : next;
}

function steerArm(fighter, arm, held, pose = {}) {
  const { yaw = fighter.yaw, pitch = fighter.pitch, loose = false, swing = 0, specialReach = null,
    returnToGuard = false, shield = null, strikeDirection = null, strikeWeight = 1, sweepVelocity = null } = pose;
  const close = !loose && !specialReach && !fighter.special && fighter.phase === 'ready';
  const compact = loose || specialReach ? 0 : compactArm(fighter, arm);
  const clinch = compact ? fighter.clinchBlend : 0;
  const wallBlend = compact ? fighter.wallArmBlend : 0;
  const escaping = close && arm.untangling && !clinch;
  const floor = pose.floor && !escaping && !clinch;
  const floorCollision = !escaping && !clinch && (pose.floorCollision ?? true);
  const previousExtension = arm.extension;
  const guidedReturn = !loose && (returnToGuard || (!held && !arm.grip && !specialReach
    && (previousExtension > 0 || arm.phase === 'return' || arm.phase === 'grip-release')));
  const grip = arm.grip;
  arm.phase = loose ? 'loose' : specialReach ? 'special' : guidedReturn ? 'return' : grip ? 'grip-release'
    : !held ? 'guard' : previousExtension < ATTACK_EXTENSION ? 'extend' : 'attack';
  if (!floorCollision) arm.planted = false;
  const sliding = held && floorCollision && (floor || arm.planted);
  // Use the lower contact coefficient during positioning and the higher one only during the pull.
  const friction = grip ? FIST_GRIP : guidedReturn ? RETURN_FRICTION : sliding ? FIST_SLIDE : FIST_FRICTION;
  if (arm.friction !== friction) {
    arm.friction = friction;
    const tip = armTip(arm);
    tip.collider.setFriction(friction * fighter.stats.grip * (grip ? fighter.stats.releaseGrip : 1));
    const rule = R.CoefficientCombineRule;
    tip.collider.setFrictionCombineRule(grip ? rule.Max : sliding || guidedReturn ? rule.Min : rule.Average);
    tip.link.setAngularDamping(grip ? 61 : 3.5);
  }
  arm.extension = sweepVelocity ? 1 : clamp(arm.extension + armTravelRate(fighter.stats, held, arm.impactLevel) * STEP, 0, 1);
  arm.extensionRate += (Math.max(0, (arm.extension - previousExtension) / STEP) - arm.extensionRate) * STEP * 15;
  const extension = arm.extension;
  const smooth = extension * (0.42 + 0.58 * extension * (3 - 2 * extension));
  const reachScale = close ? arm.reachScale : 1;
  const closeBlend = Math.min(fighter.closePressure ?? 0, (1 - reachScale) / (1 - CLOSE_ARM.minReach));
  const reach = (1.11 + (ARM_REACH - 1.11) * smooth * reachScale) * fighter.stats.reach * (1 - compact)
    + (CLINCH_ARM.restReach + (CLINCH_ARM.punchReach - CLINCH_ARM.restReach) * smooth) * compact;
  const shoulder = shoulderPosition(fighter, arm);
  const attackPitch = Math.max(pitch, -0.25 - smooth * 1.32);
  const aim = loose ? fighterRotation(fighter) : aimRotation(yaw, guidedReturn ? Math.max(-0.25, attackPitch) : attackPitch);
  const flatAim = yawRotation(yaw);
  const floorBlend = floor ? clamp((-pitch - 0.33) / 0.32, 0, 1) * clamp(extension * 2.5, 0, 1) : 0;
  const sightReach = (shoulder.y - 0.25) / Math.tan(Math.max(0.36, -pitch));
  const normalFlatReach = clamp(sightReach, 0.30 + 0.31 * smooth * reachScale,
    (0.47 + 1.90 * smooth * reachScale) * fighter.stats.reach);
  const flatReach = normalFlatReach - wallBlend * Math.max(0, normalFlatReach - WALL_ARM.floorReach);
  const downReach = clamp(shoulder.y + 0.28, 0, 2.45);
  const toPlant = grip?.point.clone().sub(shoulder);
  const floorLength = Math.hypot(flatReach, Math.max(0, downReach - 0.35));
  const targetLength = grip ? clamp(toPlant.length() * 0.89, 0.95, 3.08 * Math.max(0.9, fighter.stats.reach)) : Math.max(reach, floorLength);
  const length = specialReach ? Math.max(0.48, specialReach.length()) : reach + (targetLength - reach) * (grip ? 1 : floorBlend);
  const gap = (length - (escaping ? Math.max(0, length - 1.30 * fighter.stats.reach) * arm.escapeBlend : 0)) / SEGMENTS;
  const escapeDirection = escaping ? v(arm.side * 0.52, -0.18, -0.55).applyQuaternion(yawRotation(fighter.bodyYaw)) : null;
  const reachPlane = fighter.closeAxis && Math.max(fighter.reachPlane + clinch * 0.02, shoulder.dot(fighter.closeAxis) + 0.25);
  const bodyVelocity = from(fighter.body.linvel());
  const dampSwing = !loose && !specialReach && !grip;
  const settledReturn = guidedReturn && dampSwing ? clamp(1 - extension / 0.60, 0, 1) : 0;
  const jointDamping = dampSwing ? 13 + (guidedReturn ? 5 * settledReturn : 2.5) * fighter.stats.armDamping : 13;
  let settled = extension === 0;
  const thrust = held && arm.attack === 'jab' && !floor && !sweepVelocity ? (strikeDirection?.clone() ?? v(0, 0, -1).applyQuaternion(aim))
    .multiplyScalar(arm.extensionRate * 12) : v();
  let preceding = fighter.body;
  let anchor = shoulder;

  for (let i = 0; i < SEGMENTS; i++) {
    const { link, collider, mass, radius } = arm.links[i];
    const t = (i + 1) / SEGMENTS;
    const position = from(link.translation());
    const velocity = from(link.linvel());
    const positionGoal = v(-arm.side * (0.20 + 0.29 * smooth) * t * (1 - 0.45 * compact),
      -0.31 * Math.sin(t * 2.15) * (1 - 0.46 * compact) + t * 0.03 * smooth, -reach * t)
      .applyQuaternion(aim);
    const groundGoal = v(arm.side * 0.31 * t, -downReach * t + Math.sin(t * Math.PI) * 0.16, -flatReach * t);
    positionGoal.lerp(groundGoal.applyQuaternion(flatAim), floorBlend);
    if (grip) positionGoal.copy(toPlant).multiplyScalar(t).addScaledVector(UP, 0.19 * Math.sin(t * Math.PI));
    if (specialReach) {
      positionGoal.copy(specialReach).multiplyScalar(t).addScaledVector(UP, -0.14 * Math.sin(t * Math.PI));
      if (!sweepVelocity) positionGoal.applyQuaternion(flatAim);
    }
    if (strikeDirection && !grip) positionGoal.lerp(strikeDirection.clone().multiplyScalar((specialReach?.length() ?? reach) * t)
      .addScaledVector(UP, -0.14 * Math.sin(t * Math.PI)), strikeWeight);
    if (shield) positionGoal.lerp(shield.clone().sub(shoulder).multiplyScalar(t), t);
    positionGoal.add(shoulder);
    if (close && fighter.closeAxis && !grip && !shield && !returnToGuard && extension > 0.12) {
      // At close range aim within the opponent's near side rather than around their back.
      const overreach = positionGoal.dot(fighter.closeAxis) - reachPlane;
      if (overreach > 0) positionGoal.addScaledVector(fighter.closeAxis, -overreach * Math.max(clinch, closeBlend));
    }
    const size = i === SEGMENTS - 1 ? radius * arm.fistScale : radius;
    if (compact && !floor && !grip) positionGoal.y = Math.max(positionGoal.y, size + 0.12);
    if (wallBlend) {
      const limit = RING - size - 0.04;
      positionGoal.x = clamp(positionGoal.x, -limit, limit);
      positionGoal.z = clamp(positionGoal.z, -limit, limit);
    }
    if (escaping) {
      const path = escapeDirection.clone().multiplyScalar(t).add(shoulder);
      positionGoal.lerp(path, arm.escapeBlend);
      positionGoal.y = Math.max(positionGoal.y, size + RETURN_CLEARANCE);
      insideRing(positionGoal, size);
    }
    const mask = collider.collisionGroups();
    // An arm that passed below the floor must clear it before restoring contact.
    const clearingFloor = floorCollision && !(mask & floorBit) && position.y < size - 0.025;
    if (clearingFloor) positionGoal.y = Math.max(positionGoal.y, size + 0.14);
    const touchesFloor = floorCollision && !clearingFloor;
    if (Boolean(mask & floorBit) !== touchesFloor) collider.setCollisionGroups(touchesFloor ? mask | floorBit : mask & ~floorBit);
    if (i === SEGMENTS - 1) arm.floorContactEnabled = touchesFloor;
    if (returnToGuard || guidedReturn || specialReach) insideRing(positionGoal, i === SEGMENTS - 1 ? radius * arm.fistScale : radius);
    if (guidedReturn) {
      const clearance = radius * (i === SEGMENTS - 1 ? arm.fistScale : 1) + RETURN_CLEARANCE;
      positionGoal.y = Math.max(positionGoal.y, clearance);
      settled &&= position.distanceToSquared(positionGoal) < 0.16 ** 2;
    }
    // The spring remains softer toward the glove so the arm can still bend on contact.
    const stiffness = guidedReturn ? (175 - 30 * t) * (1 + settledReturn * 0.19) * fighter.stats.returnSpeed ** 2
      : (125 - 60 * t) * (0.90 + 0.30 * smooth)
      * (loose ? 0.15 : 1 + 0.35 * floorBlend + (specialReach ? 1.15 : 0));
    const returnDamping = (18 + 3 * settledReturn) * fighter.stats.returnSpeed;
    const idleDamping = dampSwing && held && arm.extensionRate < 0.18 && !floor ? 3.5 * fighter.stats.armDamping : 0;
    const damping = guidedReturn ? returnDamping - 2 * t : 6 - 2.8 * t + idleDamping + (escaping ? 4 * arm.escapeBlend : 0);
    const relativeVelocity = velocity.sub(bodyVelocity);
    if (guidedReturn) settled &&= relativeVelocity.lengthSq() < 1.65 ** 2;
    const acceleration = positionGoal.sub(position).multiplyScalar(stiffness).addScaledVector(relativeVelocity, -damping);
    if (dampSwing) {
      // Dampen motion across the guide rather than braking a punch along its aim.
      const axis = positionGoal.clone().sub(shoulder).normalize();
      const lateral = relativeVelocity.clone().addScaledVector(axis, -relativeVelocity.dot(axis));
      const stability = (2.4 + (4.9 + 2.7 * settledReturn) * t) * fighter.stats.armDamping;
      acceleration.addScaledVector(lateral, -stability * (1 - 0.65 * floorBlend));
    }
    if (compact && !shield && !grip) {
      const radial = position.clone().sub(shoulder);
      const excess = radial.length() - (length + 0.10) * t;
      if (excess > 0) {
        radial.normalize();
        acceleration.addScaledVector(radial, -compact * (260 * excess + 13 * Math.max(0, relativeVelocity.dot(radial))));
      }
    }
    if (sweepVelocity) {
      // Track a moving target while the rope and ring contacts still constrain the glove.
      const tangent = v().crossVectors(sweepVelocity, specialReach).multiplyScalar(t);
      acceleration.addScaledVector(tangent, damping).add(v().crossVectors(sweepVelocity, tangent));
    }
    if (grip && i === SEGMENTS - 1) {
      acceleration.x = acceleration.z = 0;
      acceleration.y = -27;
    } else if (!loose) {
      acceleration.y += 5.9 - swing * t;
      acceleration.addScaledVector(thrust, t * t);
    }
    const guideImpulse = acceleration.clampLength(0, specialReach ? 350 : 168).multiplyScalar(mass * STEP);
    link.applyImpulse(guideImpulse, true);

    // Radial spring changes the distance between nodes without changing the rope's hard limit.
    const separation = position.clone().sub(anchor);
    const distance = separation.length();
    if (distance > 0.0001) {
      separation.multiplyScalar(1 / distance);
      const radialSpeed = from(link.linvel()).sub(from(preceding.velocityAtPoint(anchor))).dot(separation);
      const reducedMass = mass * preceding.mass() / (mass + preceding.mass());
      const springSpeed = clamp(-560 * (distance - gap) - jointDamping * radialSpeed, -225, 225);
      const impulse = separation.multiplyScalar(springSpeed * reducedMass * STEP);
      link.applyImpulse(impulse, true);
      if (preceding !== fighter.body) preceding.applyImpulseAtPoint(impulse.negate(), anchor, true);
    }
    const limitedVelocity = from(link.linvel());
    const speedLimit = sweepVelocity ? 32 : fighter.stats.armSpeedLimit * (fighter.dash ? DASH_ATTACK.speed : 1);
    if (limitedVelocity.lengthSq() > speedLimit ** 2) link.setLinvel(limitedVelocity.setLength(speedLimit), true);
    anchor = position;
    preceding = link;
  }
  if (grip && arm.planted) pullOnGrip(fighter, arm);
  if (settled && guidedReturn && !returnToGuard) arm.phase = 'guard';
}

function pullOnGrip(fighter, arm) {
  const glove = armTip(arm);
  const drift = arm.grip.point.clone().sub(from(glove.link.translation())).setY(0);
  const gloveSpeed = from(glove.link.linvel()).setY(0);
  // Compliant contact anchor. It can slip under load and disappears when contact is lost.
  const grip = fighter.stats.grip * fighter.stats.releaseGrip;
  const anchorForce = drift.multiplyScalar(720 * grip)
    .addScaledVector(gloveSpeed, -54).clampLength(0, 180 * grip);
  glove.link.applyImpulse(anchorForce.multiplyScalar(STEP), true);

  const offset = arm.grip.point.clone().sub(from(fighter.body.worldCom())).setY(0);
  const distance = offset.length();
  const axis = offset.multiplyScalar(1 / Math.max(0.001, distance));
  const speed = from(fighter.body.linvel()).dot(axis);
  const force = clamp((distance - 0.14) * 218 - speed * 22, 0, 178);
  const impulse = axis.multiplyScalar(force * fighter.stats.move * Math.min(1.5, grip) * STEP * 0.66);
  fighter.body.applyImpulse(impulse, true);
  glove.link.applyImpulse(impulse.negate(), true);
}

function interruptDashPunch(arm) {
  if (arm.dashAttack !== 'strike') return;
  arm.dashReleaseRequired = arm.holding;
  arm.dashAttack = 'return';
  if (arm.attackAttempt?.dash) arm.attackAttempt.cancelled = true;
}

function steerAimedArm(fighter, arm, held, yaw, pitch, time, floor, pickAim, verticalSwing = false) {
  if (arm.dashAttack === 'strike' && time >= arm.attackAttempt?.endsAt) arm.dashReleaseRequired = held;
  if (arm.dashReleaseRequired) {
    arm.dashReleaseRequired = held;
    held = false;
  }
  if (arm.clashHeld) {
    arm.clashHeld = held;
    held = false;
  }
  if (arm.dashAttack === 'return' && (arm.phase === 'guard' || (fighter.dash && arm.extension === 0))) arm.dashAttack = null;
  if (arm.dashAttack === 'strike' && !held) arm.dashAttack = 'return';
  if (arm.dashAttack === 'return') held = false;
  if (held && !arm.holding) {
    if (fighter.dash && !fighter.special && fighter.phase === 'ready') arm.dashAttack = 'strike';
    else if (fighter.arms.some(other => other !== arm && other.dashAttack)) held = false;
  }
  const clinch = compactArm(fighter, arm) && fighter.clinchBlend;
  const turn = shortestArmTurn(arm.aimYaw, yaw);
  const tilt = pitch - arm.aimPitch;
  const down = Math.max(0, -tilt);
  const fresh = held && !arm.holding;
  const released = !held && arm.holding;
  arm.lookingDown = floor && pitch <= (arm.lookingDown ? FLOOR_AIM_EXIT : FLOOR_AIM_ENTER);
  if (fresh) arm.heldSince = time;
  const heldTime = time - arm.heldSince;
  const flick = Math.max(Math.abs(shortestArmTurn(arm.lastYaw, yaw)), arm.lastPitch - pitch) > 0.055;
  const swing = held && arm.extension > 0.30 && (down > 0.16 || Math.abs(turn) > 0.20 || (verticalSwing && tilt > 0.16));
  const dashSwing = arm.dashAttack === 'strike' && fighter.dash;
  if (swing && (!pickAim || (flick && (dashSwing || (!arm.aimedAtOpponent && heldTime > 0.22))))) {
    arm.attack = (verticalSwing ? Math.abs(tilt) : down) > Math.abs(turn) * 0.82 ? 'slam' : 'hook';
    arm.attackTime = time + 0.24;
    // A deliberate follow-up swing is a separate gesture from the straight punch.
    arm.strikeDirection = null;
  } else if (time >= arm.attackTime || !held) {
    arm.attack = 'jab';
  }
  const aimed = fresh && pickAim ? pickAim() : null;
  if (fresh) {
    arm.attack = 'jab';
    arm.launchPitch = pitch;
    arm.aimedAtOpponent = Boolean(aimed?.opponent);
    arm.strikeDirection = aimed && (!arm.lookingDown || aimed.opponent)
      ? directionToAim(shoulderPosition(fighter, arm), aimed.point, aimed.forward) : null;
  }
  if (!held) {
    arm.strikeDirection = null;
    arm.aimedAtOpponent = false;
  }
  arm.holding = held;
  arm.lastYaw = yaw;
  arm.lastPitch = pitch;
  const floorRelease = floor && !clinch && !arm.aimedAtOpponent && heldTime > 0.25;
  // Blend into the separate floor-grab motion after a sustained look down.
  arm.wantsGrip = held && !clinch && arm.lookingDown && (!arm.strikeDirection || floorRelease);
  if (arm.grip && (clinch || held || !arm.lookingDown || time >= arm.grip.until)) arm.grip = null;
  // A release anchors the actual contact location from the last physics step.
  if (released && !clinch && !arm.untangling && arm.lookingDown && arm.planted && arm.extension > 0.28
    && time >= arm.nextGrip && time - arm.bounceAt >= 0.085) {
    arm.grip = { point: from(armTip(arm).link.translation()), start: time,
      until: time + GRIP_RELEASE_TIME * fighter.stats.grip * fighter.stats.releaseGrip };
  }
  const shot = dashSwing && !fresh && heldTime > 0.085 && !arm.wantsGrip ? null : arm.strikeDirection;
  if (shot && !arm.wantsGrip) {
    const planar = Math.hypot(shot.x, shot.z);
    yaw = planar < 1e-6 ? arm.aimYaw : Math.atan2(-shot.x, -shot.z);
    // Only allow an upward follow-through after the launch window has ended.
    const lift = Math.max(0, pitch - arm.launchPitch - ARM_AIM_DEAD_ZONE) * clamp((heldTime - 0.22) / 0.12, 0, 1);
    const launchPitch = Math.min(Math.PI / 2, Math.atan2(shot.y, planar) + lift);
    const plantBlend = floorRelease ? clamp((0.04 - pitch) / 0.48, 0, 1) : 0;
    pitch = launchPitch + (pitch - launchPitch) * plantBlend;
  }
  const dashFollow = fighter.dash ? DASH_ATTACK.follow : 1;
  const follow = 1 - Math.exp(-STEP * (25 - arm.extension * 8) * fighter.stats.response * (fighter.grounded ? 1 : fighter.stats.air) * dashFollow);
  advanceArmAim(arm, yaw, pitch, fighter.stats.armTurnRate * STEP * (fighter.dash ? DASH_ATTACK.turn : 1),
    follow, shot && !arm.wantsGrip ? 0 : ARM_AIM_DEAD_ZONE);
  const strikeDirection = shot && v(0, 0, -1).applyQuaternion(aimRotation(arm.aimYaw, arm.aimPitch));
  const strikeWeight = floorRelease ? clamp((arm.aimPitch + 0.68) / 0.54, 0, 1) : 1;
  steerArm(fighter, arm, held, {
    yaw: arm.aimYaw, pitch: arm.aimPitch, floor: arm.wantsGrip,
    floorCollision: held ? arm.lookingDown : Boolean(arm.grip) || (arm.extension === 0 && arm.phase === 'guard'),
    swing: arm.attack === 'slam' ? Math.min(43, down * 75) : 0,
    strikeDirection, strikeWeight,
  });
}

function stance(fighter, targetYaw, recovering = false, idle = false) {
  const rotation = fighterRotation(fighter);
  const up = UP.clone().applyQuaternion(rotation);
  const forward = v(0, 0, -1).applyQuaternion(rotation);
  if (Math.hypot(forward.x, forward.z) > 0.27) fighter.bodyYaw = Math.atan2(-forward.x, -forward.z);
  const turn = recovering ? 0 : wrap(targetYaw - fighter.bodyYaw);
  const axis = v().crossVectors(up, UP);
  if (axis.lengthSq() < 0.01 && up.y < 0) axis.set(1, 0, 0);
  const angular = from(fighter.body.angvel());
  if (idle && fighter.grounded && fighter.arms.every(arm => arm.phase === 'guard')) {
    // The resting gloves load the front of the torso. Give the grounded guard more support.
    const support = axis.clone().multiplyScalar(220).addScaledVector(angular, -23).setY(0);
    fighter.body.applyTorqueImpulse(support.clampLength(0, 95).multiplyScalar(fighter.body.mass() * STEP * 0.24), true);
  }
  const correction = axis.multiplyScalar(recovering ? 53 : 39).addScaledVector(angular, -6.9);
  correction.y = 8.5 * turn - angular.y * (recovering ? 3.6 : 4.2);
  fighter.body.applyTorqueImpulse(correction.clampLength(0, 52).multiplyScalar(fighter.body.mass() * STEP * 0.24), true);
  return up.y;
}

function stopSuperFly(fighter) {
  fighter.body.setBodyType(R.RigidBodyType.Dynamic, true);
  fighter.body.setLinvel(zero, true);
  fighter.body.setAngvel(zero, true);
}

function scaleFist(arm, scale) {
  if (arm.fistScale === scale) return;
  arm.fistScale = scale;
  const tip = armTip(arm);
  tip.collider.setRadius(tip.radius * scale);
}

function brakeTackle(fighter, direction, factor) {
  const speed = from(fighter.body.linvel()).dot(direction);
  fighter.body.applyImpulse(direction.clone().multiplyScalar(-Math.max(speed, 0) * fighter.body.mass() * factor), true);
}

function updateKnockback(fighter) {
  const knockback = fighter.knockback;
  if (!knockback || knockback.large || fighter.phase !== 'launch') return;
  const { x, y, z } = fighter.body.translation();
  const { x: vx, y: vy, z: vz } = fighter.body.linvel();
  const { origin } = knockback;
  const thresholds = knockback.guarded ? GUARD_KNOCKBACK_CAMERA : KNOCKBACK_CAMERA;
  knockback.large = Math.hypot(vx, vy, vz) >= thresholds.speed
    || Math.hypot(x - origin.x, z - origin.z) >= thresholds.distance
    || y - origin.y >= thresholds.height;
}

function launch(fighter, direction, point, power, time, attack, guarded = false, impulseScale = 1, planarScale = 1) {
  const body = fighter.body;
  fighter.dash = null;
  fighter.dashGesture = { phase: 'single' };
  setStanding(fighter, false);
  fighter.knockback = { origin: fighterPosition(fighter), large: false, guarded };
  fighter.phase = 'launch';
  fighter.phaseSince = time;
  fighter.grounded = false;
  fighter.immuneUntil = time + (guarded ? 0.38 : 0.95);
  fighter.wallHits = 0;
  fighter.nextWall = time;
  fighter.nextFlightTrail = time;
  for (const arm of fighter.arms) {
    arm.grip = null;
    arm.wantsGrip = false;
    interruptDashPunch(arm);
  }
  body.setEnabledRotations(true, true, true, true);
  body.setAngularDamping(0.55);
  const brace = fighter.arms.filter(arm => arm.planted && arm.extension < 0.46).length;
  const velocity = direction.clone().multiplyScalar((guarded ? 2.8 + power * 2.0 : 5.4 + power * 3.8) * (1 - 0.10 * brace) * planarScale);
  velocity.y = guarded ? 1.35 + power * 0.65
    : attack === 'slam' ? -1.7 - power * 2.7 : (2.65 + power * 1.85) * (1 - 0.055 * brace);
  velocity.multiplyScalar(impulseScale / fighter.stats.resistance);
  const mass = body.mass();
  const lever = point.clone().sub(from(body.worldCom())).clampLength(0, guarded ? 0.12 : 0.43);
  const contact = from(body.worldCom()).add(lever);
  body.applyImpulseAtPoint(velocity.multiplyScalar(mass), contact, true);
  const spin = v().crossVectors(UP, direction).multiplyScalar((0.7 + power) * mass * (guarded ? 0.06 : 0.19) * impulseScale);
  body.applyTorqueImpulse(spin, true);
  body.setAngvel(from(body.angvel()).clampLength(0, 11), true);
  updateKnockback(fighter);
}

function driveRecoveringBody(fighter, time) {
  const body = fighter.body;
  const guarded = fighter.knockback?.guarded;
  const minor = fighter.knockback?.large === false;
  if (fighter.phase === 'launch') {
    if (time - fighter.phaseSince >= (guarded || minor ? 0.12 : 0.31)
      && (fighter.grounded || time - fighter.phaseSince > (guarded ? 0.80 : 1.45))) {
      fighter.phase = 'recover';
      fighter.phaseSince = time;
      body.setAngularDamping(2.2);
    }
  }
  if (fighter.phase !== 'recover' || fighter.hp <= 0) return;
  const elapsed = time - fighter.phaseSince;
  if (!guarded && !minor && elapsed < 0.14) return;
  const upright = stance(fighter, fighter.bodyYaw, true);
  const minimum = guarded ? 0.09 : minor ? 0.12 : 0.48;
  const timeout = guarded ? 0.30 : minor ? 0.42 : 1.24;
  if (elapsed < minimum || (elapsed < timeout && upright < 0.91)) return;
  if (upright < 0.91) {
    // Clear a pinned corner without adding any horizontal motion.
    const position = fighterPosition(fighter);
    const standingHeight = BODY_Y * fighter.stats.size[1];
    if (position.y < standingHeight) body.setTranslation(position.setY(standingHeight), true);
    body.setAngvel(v(), true);
    body.setRotation(yawRotation(fighter.bodyYaw), true);
  }
  body.setAngularDamping(0.7);
  fighter.phase = 'ready';
  fighter.knockback = null;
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

const CPU_TACTICS = {
  impact: { close: 1.25, far: 2.55, rest: 0.49, swing: 0.32, stroke: 0.77 },
  fly: { close: 2.05, far: 3.34, rest: 0.56, swing: 0.15, stroke: 0.78 },
  tackle: { close: 1.18, far: 2.57, rest: 0.59, swing: 0.54, stroke: 0.79 },
  teleport: { close: 1.24, far: 2.45, rest: 0.31, swing: 0.31, stroke: 0.57 },
  spin: { close: 0.91, far: 1.83, rest: 0.29, swing: 0.39, stroke: 0.73 },
};

export const CPU_DIFFICULTY = {
  beginner: { reaction: 0.19, error: 1.5, rest: 1.35, dashCooldown: 5.3, guardLookahead: 0.24 },
  standard: { reaction: 0.095, error: 1, rest: 1, dashCooldown: 3.7, guardLookahead: 0.33 },
  advanced: { reaction: 0.060, error: 0.66, rest: 0.80, dashCooldown: 3.1, guardLookahead: 0.38 },
};

const yawOf = vector => Math.atan2(-vector.x, -vector.z);

function cpuThreat(cpu, player, difficulty) {
  if (player.timeLocked || player.phase !== 'ready') return null;
  const center = from(cpu.torso.translation()).add(v(0, 0.19, 0));
  const velocity = from(cpu.body.linvel());
  const special = player.special;
  if (special?.id === 'tackle' && ['windup', 'dash'].includes(special.phase)) {
    const offset = center.clone().sub(from(player.torso.translation()));
    const along = offset.dot(special.direction);
    if (along > 0 && along < 5.0 && offset.addScaledVector(special.direction, -along).lengthSq() < 1.05 ** 2) {
      const cover = center.clone().addScaledVector(special.direction, -0.74);
      return { key: special.attackId, cover, angle: yawOf(special.direction) + Math.PI,
        arrival: along / 15, arms: 2, heavy: true, special: true };
    }
  }
  let threat;
  for (const arm of player.arms) {
    const impact = special?.id === 'impact' && ['windup', 'strike'].includes(special.phase) && arm.side > 0;
    if (arm.extension < 0.20 && !impact) continue;
    const fist = armTip(arm);
    const incoming = impact && special.phase === 'windup' ? special.direction.clone().multiplyScalar(9)
      : from(fist.link.linvel()).sub(velocity);
    if (incoming.lengthSq() < 2.6 ** 2) continue;
    const position = from(fist.link.translation());
    const toBody = center.clone().sub(position);
    const arrival = toBody.dot(incoming) / incoming.lengthSq();
    if (arrival < 0 || arrival > difficulty.guardLookahead + (impact ? 0.23 : 0) || (threat && arrival >= threat.arrival)) continue;
    if (toBody.addScaledVector(incoming, -arrival).lengthSq() > 0.74 ** 2) continue;
    const cover = position.lerp(center, 0.53);
    cover.y = clamp(cover.y, center.y - 0.31, center.y + 0.58);
    const angle = yawOf(fighterPosition(player).sub(fighterPosition(cpu)));
    const lateral = cover.clone().sub(center).dot(v(1, 0, 0).applyQuaternion(yawRotation(angle)));
    const side = Math.abs(lateral) < 0.12 ? (cpu.arms[0].extension <= cpu.arms[1].extension ? 0 : 1) : Number(lateral > 0);
    threat = { key: impact ? special.attackId : arm.attackAttempt?.attackId ?? arm.side, arrival, cover, angle,
      side, arms: impact || arm.dashAttack === 'strike' && cpu.hp < 24 ? 2 : 1,
      heavy: impact || arm.dashAttack === 'strike' || incoming.lengthSq() >= 12 ** 2, special: impact };
  }
  if (!threat && ((special?.id === 'spin' && ['windup', 'spin'].includes(special.phase)) || ascending(player))) {
    const offset = center.clone().sub(from(player.torso.translation()));
    if (offset.lengthSq() < (ascending(player) ? 3.9 : 2.6) ** 2) {
      threat = { key: special.attackId, cover: center, angle: yawOf(offset) + Math.PI,
        arrival: special.phase === 'windup' ? 0.3 : 0, arms: 2, heavy: true, special: true, evade: true };
    }
  }
  return threat;
}

function observeCpuThreat(ai, threat, time, random) {
  if (!threat) {
    if (ai.sighting && time - ai.sighting.seen > 0.09) ai.sighting = null;
    return;
  }
  if (ai.sighting?.key !== threat.key) {
    ai.sighting = { key: threat.key, ready: time + ai.difficulty.reaction * (0.85 + random() * 0.3) };
  }
  ai.sighting.seen = time;
  if (time < ai.sighting.ready) return;
  ai.cover = threat;
  ai.guard = time + 0.16;
  ai.attack = 0;
  ai.recover = time + 0.17;
  ai.counter = time + 0.48;
}

function cpuSafeDash(cpu, forward, retreat) {
  const origin = fighterPosition(cpu);
  const limit = RING - 0.88;
  const preferred = forward.clone().multiplyScalar(retreat ? -1 : 1);
  const distance = 3.5 * clamp(cpu.stats.move, 0.82, 1.12);
  for (const angle of [0, 0.54, -0.54, 1.0, -1.0, 1.55, -1.55]) {
    const heading = preferred.clone().applyAxisAngle(UP, angle);
    if (retreat && heading.dot(forward) > 0.08) continue;
    const end = origin.clone().addScaledVector(heading, distance);
    if (Math.max(Math.abs(end.x), Math.abs(end.z)) < limit) return yawOf(heading);
  }
  return null;
}

function cpuDashPlan(cpu, player, time, ai, random) {
  if (cpu.dash || !cpu.grounded || !cpu.arms.every(arm => arm.phase === 'guard' && !arm.grip)
    || time < ai.nextDash || time < ai.attack) return null;
  const plan = CPU_TACTICS[cpu.character.special.id];
  const delta = fighterPosition(player).sub(fighterPosition(cpu)).setY(0);
  const distance = delta.length();
  if (distance < 0.05) return null;
  const danger = time < ai.guard ? ai.cover : null;
  const retreat = distance < plan.close + (cpu.hp < 32 ? 0.40 : 0)
    || Boolean(danger?.evade && danger.arrival >= ai.difficulty.reaction)
    || (ai.retreatUntil > time && distance < plan.far);
  if (danger && (!retreat || danger.arrival < 0.24 || danger.arms === 2 && !danger.evade)) return null;
  if (!retreat && (time < ai.recover || distance < (player.guardBreak ? plan.far : Math.max(3.7, plan.far + 0.38)))) return null;
  const yaw = cpuSafeDash(cpu, delta.normalize(), retreat);
  if (yaw === null) return null;
  ai.nextDash = time + ai.difficulty.dashCooldown + random() * 1.2;
  ai.stroke = null;
  return { yaw, retreat, release: time + 0.24 / (cpu.stats.extensionSpeed * cpu.stats.response) };
}

function driveCpu(cpu, player, time, ai, random, specialReady) {
  const plan = CPU_TACTICS[cpu.character.special.id];
  const position = fighterPosition(cpu);
  const difference = fighterPosition(player).sub(position);
  const distance = Math.hypot(difference.x, difference.z);
  const forward = v(difference.x, 0, difference.z).normalize();
  const target = yawOf(forward);
  const guarding = time < ai.guard;
  const exposed = player.arms.filter(arm => arm.extension > 0.53 || arm.grip);
  const opening = exposed.length > 0 || time < ai.counter || player.timeLocked || Boolean(player.guardBreak);
  const punish = opening && time > ai.start + 0.48;
  const height = difference.y;
  const vertical = Math.abs(height) > 0.42;
  const closingForSpin = specialReady && cpu.character.special.id === 'spin' && distance > 1.78;
  const desiredRange = closingForSpin ? 1.72 : plan.far - 0.15;
  const dashAttack = cpu.dash && !ai.dashRetreat && ai.dashStrike !== cpu.dash.since && distance < plan.far + 0.05;
  const retreats = !cpu.dash && (distance < plan.close && !punish || ai.retreatUntil > time && distance < plan.far);
  const available = !cpu.dash ? !retreats && (time >= ai.recover || punish) : dashAttack;
  if (!guarding && Math.abs(height) < 1.65 && time >= ai.attack && available
    && !closingForSpin && distance > 0.69 && Math.hypot(distance, height * 0.75) < plan.far + (opening ? 0.25 : 0)) {
    ai.side = random() > 0.5 ? 1 : 0;
    ai.start = time;
    ai.attack = time + (cpu.character.special.id === 'fly' ? 0.49 : 0.37) + random() * 0.10;
    ai.recover = ai.attack + plan.rest * ai.difficulty.rest + random() * 0.16;
    ai.error = (random() - 0.5) * (opening ? 0.08 : 0.24) * ai.difficulty.error;
    ai.targetSide = exposed[0]?.side ?? (random() > 0.5 ? 1 : -1);
    const lateralSpeed = from(player.body.linvel()).dot(v(1, 0, 0).applyQuaternion(yawRotation(target)));
    const hook = dashAttack || Math.abs(lateralSpeed) > 0.58 || (!opening && random() < plan.swing)
      || (ai.lastSwing === 'jab' && distance < plan.far - 0.2);
    ai.swing = vertical ? 'vertical' : hook ? 'hook' : 'jab';
    ai.lastSwing = ai.swing;
    ai.sweepSide = Math.abs(lateralSpeed) > 0.28 ? Math.sign(lateralSpeed) : (ai.side ? 1 : -1);
    if (dashAttack) {
      ai.dashStrike = cpu.dash.since;
      ai.retreatUntil = ai.attack + 0.32;
    }
  }
  const attacking = time < ai.attack;
  if (attacking || guarding || (ai.stroke && time >= ai.stroke.until)) ai.stroke = null;
  if (!cpu.dash && !attacking && !guarding && !ai.stroke && (distance > desiredRange || retreats
    || (!opening && distance > plan.close && player.guardHits < 2 && time < ai.recover))) {
    const direction = forward.clone().multiplyScalar(retreats ? -1 : 1);
    if (!retreats && distance < desiredRange) direction.applyAxisAngle(UP, ai.walkingSide ? 1.10 : -1.10);
    if (Math.abs(position.x + direction.x * 1.25) > RING - 0.60
      || Math.abs(position.z + direction.z * 1.25) > RING - 0.60) {
      const inward = v(-position.x, 0, -position.z).normalize();
      direction.addScaledVector(inward, 1.6).normalize();
    }
    const duration = plan.stroke + (random() - 0.5) * 0.08;
    ai.stroke = {
      release: time + duration, until: time + duration + 0.28, side: ai.walkingSide,
      yaw: Math.atan2(-direction.x, -direction.z),
    };
    ai.walkingSide = 1 - ai.walkingSide;
  }

  const stroke = ai.stroke;
  const heading = guarding ? ai.cover.angle : cpu.dash && ai.dashRetreat ? ai.dashHeading : target;
  cpu.yaw += clamp(wrap(heading - cpu.yaw), -9.0 * STEP, 9.0 * STEP);
  const lead = from(player.body.linvel()).multiplyScalar(0.11 / ai.difficulty.error).clampLength(0, 0.55);
  const aimDelta = difference.clone().add(lead);
  const aimYaw = yawOf(aimDelta);
  const aimPitch = clamp(Math.atan2(aimDelta.y, Math.hypot(aimDelta.x, aimDelta.z)), -0.90, 0.63);
  cpu.pitch += (aimPitch - cpu.pitch) * STEP * 12;
  stance(cpu, cpu.yaw, false, !attacking && !stroke);
  cpu.arms.forEach((arm, side) => {
    if (guarding && (ai.cover.arms === 2 || ai.cover.side === side)) {
      interruptDashPunch(arm);
      arm.holding = false;
      arm.grip = null;
      arm.wantsGrip = false;
      const offset = v(ai.cover.arms === 2 ? arm.side * 0.25 : 0, 0, 0).applyQuaternion(yawRotation(heading));
      steerArm(cpu, arm, false, { yaw: heading, pitch: 0, returnToGuard: true,
        shield: ai.cover.cover.clone().add(offset), floorCollision: false });
    } else if (stroke?.side === side) {
      const holding = time < stroke.release;
      steerAimedArm(cpu, arm, holding, stroke.yaw, plan.stroke < 0.6 ? -0.88 : -0.73, time, true);
    } else {
      const held = attacking && side === ai.side;
      const arc = held ? 1 - 2 * clamp((time - ai.start - 0.07) / 0.19, 0, 1) : 0;
      const angle = aimYaw + (held ? ai.error + (ai.swing === 'hook' ? ai.sweepSide * 0.81 * arc : 0) : 0);
      const pitch = cpu.pitch + (held && ai.swing === 'vertical' ? (height >= 0 ? -1 : 1) * 0.58 * arc : 0);
      const aim = held && ai.swing === 'jab' ? () => ({
        point: from(player.torso.translation()).add(v(ai.targetSide * 0.28, 0.22 + ai.error, 0).applyQuaternion(yawRotation(player.bodyYaw)))
          .add(lead),
        forward: centerAimDirection(angle, cpu.pitch), opponent: true,
      }) : null;
      steerAimedArm(cpu, arm, held, guarding ? heading : angle, pitch, time, false, aim,
        held && ai.swing === 'vertical');
    }
  });
}

function cpuSpecialAim(cpu, player) {
  const delta = fighterPosition(player).sub(fighterPosition(cpu));
  const range = Math.hypot(delta.x, delta.z);
  const yaw = Math.atan2(-delta.x, -delta.z);
  const pitch = clamp(Math.atan2(delta.y, range), -0.52, 0.50);
  const [min, max] = { impact: [1.20, 2.92], fly: [1.80, 4.45], tackle: [1.35, 3.30],
    teleport: [0, Infinity], spin: [0, 1.82] }[cpu.character.special.id];
  if (range < min || range > max || (cpu.character.special.id !== 'fly' && Math.abs(delta.y) > 0.9)) return null;
  if (cpu.character.special.id !== 'teleport') return { yaw, pitch };

  const origin = fighterPosition(cpu);
  const rival = fighterPosition(player);
  const wall = RING - 0.82;
  const along = a => clamp(a, -wall + 0.3, wall - 0.3);
  const exits = [v(wall, 0, along(rival.z)), v(-wall, 0, along(rival.z)),
    v(along(rival.x), 0, wall), v(along(rival.x), 0, -wall)];
  const score = exit => Math.abs(Math.hypot(exit.x - rival.x, exit.z - rival.z) - 2.05)
    + (Math.hypot(exit.x - origin.x, exit.z - origin.z) < 0.9 ? 2 : 0);
  exits.sort((a, b) => score(a) - score(b));
  if (score(exits[0]) > 2.45) return null;
  return { yaw: Math.atan2(origin.x - exits[0].x, origin.z - exits[0].z), pitch: 0 };
}

export async function preparePhysics() {
  await R.init();
}

export function newMatch(random = Math.random, { practice = false, character = DEFAULT_CHARACTER, opponent = null,
  difficulty = 'standard' } = {}) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = STEP;
  world.numSolverIterations = 12;
  world.maxCcdSubsteps = 3;
  const events = new R.EventQueue(true);
  const contacts = new Map();
  const fixed = world.createRigidBody(R.RigidBodyDesc.fixed());
  const floor = world.createCollider(R.ColliderDesc.cuboid(RING + 0.3, 0.12, RING + 0.3)
    .setTranslation(0, -0.12, 0).setCollisionGroups(groups(floorBit, 0xffff))
    .setRestitution(0.14).setFriction(0.68), fixed);
  const bounds = [
    [0, 6, RING + 1.8, RING + 0.3, 6, 1.8],
    [0, 6, -RING - 1.8, RING + 0.3, 6, 1.8],
    [RING + 1.8, 6, 0, 1.8, 6, RING + 0.3],
    [-RING - 1.8, 6, 0, 1.8, 6, RING + 0.3],
  ];
  const walls = bounds.map(([x, y, z, w, h, d]) => ({
    collider: world.createCollider(R.ColliderDesc.cuboid(w, h, d).setTranslation(x, y, z)
      .setCollisionGroups(groups(env, 0xffff)).setRestitution(0.58).setFriction(0.38)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Max), fixed),
    inward: v(Math.sign(-x), 0, Math.sign(-z)),
  }));
  const fighters = [makeFighter(world, contacts, 0, practice ? 0 : 2.15, 0, character)];
  if (!practice) fighters.push(makeFighter(world, contacts, 1, -2.15, Math.PI, opponent ?? CPU_CHARACTER));
  const ai = { difficulty: CPU_DIFFICULTY[difficulty] ?? CPU_DIFFICULTY.standard,
    start: 0, attack: 0, recover: 0.55, guard: 0, counter: 0, cover: null, sighting: null,
    side: 0, error: 0, targetSide: 0, swing: 'jab', stroke: null, walkingSide: 0, nextDash: 0.75,
    dashPlan: null, dashStrike: -Infinity, retreatUntil: 0 };
  let time = 0;
  let winner = null;
  let knockout = null;
  let specialIntro = null;
  let preparedSpecial = null;
  let timeStop = null;
  let stoppedMotion = null;
  let hitMotionUntil = 0;
  let nextAttackId = 0;
  const hitPairs = [];
  const reports = [];
  const gauges = fighters.map(fighter => createTechniqueGauge(fighter.character.special));
  const techniques = gauges[0];

  function holdFighter(fighter) {
    fighter.frozenAt = time;
    fighter.dashGesture = { phase: 'single' };
    const bodies = [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))];
    stoppedMotion = bodies.map(body => {
      const motion = { body, type: body.bodyType(), velocity: body.linvel(), angular: body.angvel() };
      body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
      body.setNextKinematicTranslation(body.translation());
      body.setNextKinematicRotation(body.rotation());
      return motion;
    });
  }

  function releaseFighter(fighter) {
    if (!stoppedMotion) return;
    for (const { body, type, velocity, angular } of stoppedMotion) {
      body.setBodyType(type, true);
      body.setLinvel(velocity, true);
      body.setAngvel(angular, true);
    }
    const paused = time - fighter.frozenAt;
    fighter.frozenAt = null;
    stoppedMotion = null;
    fighter.phaseSince += paused;
    if (fighter.special) {
      fighter.special.since += paused;
      fighter.special.startedAt += paused;
    }
    if (fighter.dash) {
      fighter.dash.since += paused;
      fighter.dash.nextTrail += paused;
    }
    for (const key of ['immuneUntil', 'guardUntil', 'lastGuardAt', 'nextWall', 'nextFlightTrail']) {
      if (fighter[key] !== undefined) fighter[key] += paused;
    }
    if (fighter.guardBreak) {
      fighter.guardBreak.since += paused;
      fighter.guardBreak.until += paused;
    }
    for (const arm of fighter.arms) {
      for (const key of ['heldSince', 'attackTime', 'bounceAt', 'nextGrip', 'nextTrail', 'nextDust']) arm[key] += paused;
      if (arm.impactLevel) arm.impactChangedAt += paused;
      if (arm.grip) arm.grip.until += paused;
      arm.escapeUntil += paused;
      arm.nextEscape += paused;
      if (arm.stall) arm.stall.since += paused;
      if (arm.attackAttempt) {
        arm.attackAttempt.shieldUntil += paused;
        if (arm.attackAttempt.dash) arm.attackAttempt.nextTrail += paused;
        if (arm.attackAttempt.endsAt !== undefined) arm.attackAttempt.endsAt += paused;
      }
    }
    if (fighter.id === 1) {
      for (const key of ['start', 'attack', 'recover', 'guard', 'counter', 'nextDash', 'dashStrike', 'retreatUntil']) ai[key] += paused;
      if (ai.dashPlan) ai.dashPlan.release += paused;
      if (ai.sighting) { ai.sighting.ready += paused; ai.sighting.seen += paused; }
      if (ai.stroke) { ai.stroke.release += paused; ai.stroke.until += paused; }
    }
  }

  function resumeForHit(fighter) {
    if (!fighter.timeLocked || !stoppedMotion) return;
    releaseFighter(fighter);
    hitMotionUntil = time + TIME_STOP_HIT_DURATION;
  }

  function endTimeStop() {
    const frozen = fighters[1 - timeStop.owner];
    if (frozen) {
      releaseFighter(frozen);
      frozen.timeLocked = false;
    }
  }

  function dashEffect(fighter, type) {
    const { direction, strength } = fighter.dash;
    const point = fighterPosition(fighter).addScaledVector(direction, -0.38).add(v(0, 0.04, 0));
    reports.push({ type, point, direction, strength, fighterId: fighter.id, color: Number.parseInt(fighter.character.accent.slice(1), 16) });
  }

  function driveDash(fighter, input) {
    const available = !input.cancelDash && winner === null && fighter.phase === 'ready'
      && !fighter.timeLocked && !fighter.guardStunned && !fighter.special;
    const extension = updateDashGesture(fighter, input.held, time, available);
    if (extension < DASH_MIN_EXTENSION || !fighter.grounded || fighter.dash) return;
    const strength = clamp((extension - DASH_MIN_EXTENSION) / (1 - DASH_MIN_EXTENSION), 0, 1);
    const { yaw, pitch } = fighter;
    const lift = clamp(pitch / (Math.PI / 6), 0, 1);
    const speed = (4.2 + 3.4 * strength) * clamp(fighter.stats.move, 0.82, 1.12);
    const velocity = centerAimDirection(yaw, 0).multiplyScalar(speed).setY(1.8 + 0.40 * strength + 2.45 * lift);
    const body = fighter.body;
    setStanding(fighter, false);
    fighter.grounded = false;
    body.setLinvel(velocity, true);
    body.setAngvel(v(), true);
    fighter.dash = { phase: 'flight', since: time, direction: velocity.normalize(), strength, nextTrail: time + 0.052 };
    for (const arm of fighter.arms) {
      // The takeoff release spends the gesture instead of starting a floor grip.
      arm.grip = null;
      arm.holding = arm.wantsGrip = false;
      arm.dashAttack = null;
      if (arm.attackAttempt?.dash) arm.attackAttempt.cancelled = true;
    }
    dashEffect(fighter, 'dash-start');
  }

  function steerDash(fighter) {
    if (!fighter.dash || fighter.timeLocked || fighter.guardStunned || fighter.phase !== 'ready') return;
    const velocity = from(fighter.body.linvel());
    if (Math.hypot(velocity.x, velocity.z) < 0.10) return;
    const heading = Math.atan2(-velocity.x, -velocity.z);
    const limit = DASH_AIR_TURN_RATE * STEP;
    const turn = clamp(shortestArmTurn(heading, fighter.yaw), -limit, limit);
    // Redirect existing horizontal momentum and leave gravity and contact speeds intact.
    fighter.body.setLinvel(velocity.applyAxisAngle(UP, turn), true);
  }

  function updateDashMotion(fighter) {
    const dash = fighter.dash;
    if (!dash || fighter.timeLocked) return;
    if (fighter.grounded) {
      const velocity = from(fighter.body.linvel());
      fighter.body.setLinvel(velocity.multiplyScalar(0.30).setY(0), true);
      fighter.dash = null;
      for (const arm of fighter.arms) {
        if (arm.attackAttempt?.dash) arm.attackAttempt.endsAt = time + DASH_ATTACK.landingFollowThrough;
      }
    } else if (time >= dash.nextTrail) {
      const velocity = from(fighter.body.linvel());
      if (velocity.lengthSq() > 0.01) dash.direction = velocity.normalize();
      dashEffect(fighter, 'dash-trail');
      dash.nextTrail = time + 0.052;
    }
  }

  function reportHit(hit) {
    hit.at = time;
    reports.push(hit);
    gauges[hit.defender].chargeFromContact(hit);
    if (hit.attacker === 1 && hit.dashAttack && !hit.blocked) ai.retreatUntil = 0;
    if (!hit.blocked && fighters[hit.defender].phase === 'launch') fighters[hit.defender].guardHits = 0;
    if (fighters[hit.defender].hp <= 0) {
      winner = hit.attacker;
      knockout = hit;
      if (timeStop && time < timeStop.endsAt) {
        endTimeStop();
        timeStop = null;
      }
      for (const fighter of fighters) {
        fighter.dash = null;
        fighter.dashGesture = { phase: 'single' };
        if (fighter.special?.id !== 'fly') continue;
        if (ascending(fighter)) stopSuperFly(fighter);
        if (fighter.invulnerable) setFlyInvulnerability(fighter, false);
        fighter.special = null;
      }
      if (!hit.launched) {
        const victim = fighters[hit.defender];
        if (hit.knockbackImmune) return;
        const travel = (hit.flightDirection ?? hit.direction).clone().setY(0).normalize();
        setStanding(victim, false);
        victim.body.setEnabledRotations(true, true, true, true);
        victim.body.applyTorqueImpulse(v().crossVectors(UP, travel).multiplyScalar(victim.body.mass() * 0.53), true);
      }
    }
  }

  function reportGuard(fist, defender, attempt, point, speed, incoming, specialForce) {
    if (defender.invulnerable || attempt.guarded || attempt.launched) return;
    attempt.guarded = true;
    const { fighter: attacker, arm } = fist;
    const dashAttack = Boolean(attempt.dash);
    const clinch = attacker.clinch && !dashAttack && !attacker.special && specialForce === undefined;
    const attack = attempt.id ?? arm.attack;
    const force = specialForce ?? speed * (attacker.stats.normalKnockback ?? attacker.stats.knockback)
      * (attack === 'slam' ? 1.07 : 1) * (arm.fistScale > 1.30 ? 1.22 : 1) * (dashAttack ? DASH_ATTACK.guardForce : 1);
    const strength = clamp(force / 20, 0.18, 1);
    const direction = fighterPosition(defender).sub(fighterPosition(attacker)).setY(0);
    const proximity = clamp((GUARD_FAR_RANGE - direction.length()) / (GUARD_FAR_RANGE - GUARD_CLOSE_RANGE), 0, 1);
    const impulseScale = (clinch ? 1 : 1 + GUARD_CLOSE_IMPULSE * proximity ** 2 * (3 - 2 * proximity))
      * (dashAttack ? DASH_ATTACK.guardPush : 1);
    const planarScale = clinch ? CLINCH_ARM.guardPush : 1;
    direction.normalize();
    const planar = incoming.clone().setY(0).normalize();
    if (direction.lengthSq() === 0) direction.copy(planar);
    else if (planar.lengthSq() > 0 && planar.dot(direction) >= 0) direction.lerp(planar, 0.66).normalize();
    const launched = defender.phase === 'ready' && defender.grounded && !ascending(defender)
      && force >= GUARD_LAUNCH_FORCE * defender.stats.resistance;
    const strong = launched || force >= GUARD_STRONG_FORCE;
    const stun = (launched ? 0.24 : 0.06 + strength * 0.09) * (dashAttack ? DASH_ATTACK.guardStun : 1);
    defender.guardUntil = Math.max(defender.guardUntil, time + stun);
    defender.guardStunned = true;
    for (const guardArm of defender.arms) {
      guardArm.grip = null;
      guardArm.wantsGrip = false;
      guardArm.holding = false;
    }
    defender.tilt.copy(direction);
    defender.wobble = Math.max(defender.wobble, strength * 0.62);
    if (launched) {
      attempt.launched = true;
      launch(defender, direction, point, clamp((force - GUARD_STRONG_FORCE) / 11, 0.25, 1), time, attack, true, impulseScale, planarScale);
    } else if (!ascending(defender)) {
      const push = clamp(0.22 + force * 0.135, 0.38, 2.75) * impulseScale / defender.stats.resistance;
      const velocity = from(defender.body.linvel()).dot(direction);
      defender.body.applyImpulse(direction.clone().multiplyScalar(Math.max(0, push - velocity * 0.55) * defender.body.mass() * planarScale), true);
    }
    const contact = { type: 'guard', attackId: attempt.attackId, attacker: attacker.id, defender: defender.id, point, direction,
      attack, dashAttack, clinch, strength, force, strong, launched, largeKnockback: launched && defender.knockback.large, at: time };
    reports.push(contact);
    gauges[defender.id].chargeFromContact(contact);
    defender.guardHits = (time - defender.lastGuardAt >= GUARD_BREAK.window ? 0 : defender.guardHits) + 1;
    defender.lastGuardAt = time;
    if (defender.guardHits < GUARD_BREAK.hits) return;
    defender.guardHits = 0;
    defender.guardBreak = { since: time, until: time + GUARD_BREAK.duration, yaw: defender.yaw };
    defender.dashGesture = { phase: 'single' };
    if (defender.special?.id === 'impact') {
      defender.special.guardBroken = true;
      defender.special.hit = true;
      specialPhase(defender, 'return');
    }
    for (const arm of defender.arms) {
      arm.attackAttempt = null;
      arm.strikeDirection = null;
      arm.dashAttack = null;
      arm.dashReleaseRequired = arm.clashHeld = false;
      arm.guardContacts.clear();
    }
    reports.push({ type: 'guard-break', attackId: attempt.attackId, attacker: attacker.id, defender: defender.id,
      at: time, point, direction: centerAimDirection(defender.yaw, 0), strength: 1 });
  }

  function specialPhase(fighter, phase) {
    const move = fighter.special;
    move.phase = phase;
    move.since = time;
    if (move.id === 'tackle') {
      fighter.torso.setActiveHooks(phase === 'dash' ? R.ActiveHooks.FILTER_CONTACT_PAIRS : R.ActiveHooks.NONE);
    }
    const point = move.id === 'impact' ? from(armTip(fighter.arms[1]).link.translation())
      : fighterPosition(fighter).add(v(0, phase === 'land' ? -0.72 : 0.18, 0));
    reports.push({ type: 'special', attack: move.id, fighterId: fighter.id, phase, point, direction: move.direction,
      strength: ['strike', 'rise', 'dash', 'warp', 'spin'].includes(phase) ? 1 : 0.52 });
  }

  function canActivateSpecial(fighter) {
    const selected = gauges[fighter.id].selected;
    return winner === null && fighter.phase === 'ready' && !fighter.guardStunned && !fighter.guardBreak
      && !fighter.dash && !fighter.arms.some(arm => arm.dashAttack) && !fighter.special && !specialIntro && !preparedSpecial && Boolean(selected)
      && (!timeStop || time >= timeStop.endsAt)
      && (!selected.grounded || fighter.grounded);
  }

  function startSpecial(fighter, technique, yaw, aimedDirection) {
    const { id, name } = technique;
    const direction = aimedDirection ?? v(0, 0, -1).applyQuaternion(yawRotation(yaw));
    fighter.special = { id, name, yaw, direction, startedAt: time, nextTrail: 0, hit: false, attackId: ++nextAttackId };
    for (const arm of fighter.arms) {
      arm.grip = null;
      arm.wantsGrip = false;
    }
    if (id === 'fly') {
      if (technique.invulnerable) setFlyInvulnerability(fighter, true);
      setStanding(fighter, false);
      fighter.special.origin = fighterPosition(fighter);
      fighter.special.aimYaw = yaw;
      fighter.special.aimPitch = fighter.pitch;
      fighter.body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
      fighter.grounded = false;
      for (const arm of fighter.arms) {
        arm.holding = false;
        arm.strikeDirection = null;
      }
      specialPhase(fighter, 'rise');
    } else if (id === 'impact') {
      const arm = fighter.arms[1];
      arm.attackAttempt = null;
      fighter.special.guardArms = new Set();
      fighter.special.fromScale = arm.fistScale;
      armTip(arm).collider.setCollisionGroups(arm.fistGroup & ~BODY_BIT[fighter.id]);
      armTip(arm).collider.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS);
      // Hand the prepared pose off to the spring-driven strike after the camera returns.
      const shoulder = shoulderPosition(fighter, arm);
      const hand = v(0.08, -0.37, 0.08).applyQuaternion(yawRotation(yaw));
      arm.links.forEach(({ link, radius }, i) => {
        link.setTranslation(insideRing(shoulder.clone().addScaledVector(hand, (i + 1) / SEGMENTS), radius), true);
        link.setLinvel(fighter.body.linvel(), true);
      });
      specialPhase(fighter, 'windup');
    } else {
      if (id === 'teleport') teleport(fighter, fighter.special, fighters[1 - fighter.id]);
      else specialPhase(fighter, 'windup');
    }
  }

  function setFlyInvulnerability(fighter, enabled) {
    fighter.invulnerable = enabled;
    const rival = 1 - fighter.id;
    const opposing = BODY_BIT[rival] | ARM_BIT[rival] | FIST_BIT[rival];
    // Preserve floor and wall contact. Super Fly's outgoing hits use its own sweep.
    const colliders = [...fighter.hull.slice(1), ...fighter.arms.flatMap(arm => arm.links.map(part => part.collider))];
    for (const collider of colliders) {
      const current = collider.collisionGroups();
      collider.setCollisionGroups(enabled ? current & ~opposing : current | opposing);
    }
  }

  function driveImpact(fighter, move) {
    const arm = fighter.arms[1];
    const hand = v(0.08, -0.37, 0.08);
    const ready = fighter.phase === 'ready';
    const age = time - move.since;
    if (move.phase === 'strike' && age >= 0.30) specialPhase(fighter, 'return');
    else if (move.phase === 'return' && age >= 0.23) {
      const shoulder = shoulderPosition(fighter, arm);
      const tucked = hand.clone().applyQuaternion(yawRotation(move.yaw)).add(shoulder);
      if (!ready || age >= 0.52 || tucked.distanceTo(from(armTip(arm).link.translation())) < 0.64) specialPhase(fighter, 'reset');
    }

    const phase = move.phase;
    const progress = time - move.since;
    if (phase === 'strike') {
      scaleFist(arm, move.fromScale + (BIG_FIST_SCALE - move.fromScale) * puff((progress + STEP) / 0.11));
    } else if (phase !== 'windup') {
      move.returnScale ??= arm.fistScale;
      const rest = boostedScale(arm.impactLevel);
      const blend = phase === 'return' ? clamp(progress / 0.20, 0, 1) : 1;
      scaleFist(arm, move.returnScale + (rest - move.returnScale) * blend);
    }
    if (phase === 'reset') {
      // A growing collider can be wedged across two overlapping walls. Keep the arm
      // in its recovery phase and move only the trapped links back inside the ring.
      if (progress > 0.32) {
        for (const { link, radius, kind } of arm.links) {
          const point = from(link.translation());
          if (Math.max(Math.abs(point.x), Math.abs(point.z)) > RING + 0.02) {
            link.setTranslation(insideRing(point, kind === 'fist' ? radius * arm.fistScale : radius), true);
          }
        }
      }
      arm.aimYaw = move.yaw;
      arm.aimPitch = 0;
      steerArm(fighter, arm, false, { yaw: move.yaw, pitch: 0, loose: !ready, returnToGuard: true });
      const { link: fist, radius } = armTip(arm);
      const guard = v(-0.20, -0.31 * Math.sin(2.15), -1.11)
        .applyQuaternion(yawRotation(move.yaw)).add(shoulderPosition(fighter, arm));
      insideRing(guard, radius * arm.fistScale);
      const settled = guard.distanceTo(from(fist.translation())) < 0.32
        && from(fist.linvel()).sub(from(fighter.body.linvel())).length() < 2.4;
      if (ready && progress > 0.26 && arm.extension === 0 && (settled || progress > 0.80)) {
        if (!move.cancelled && !move.guardBroken && arm.impactLevel < MAX_IMPACT_LEVEL) {
          arm.impactLevel++;
          arm.impactChangedAt = time;
        }
        const boosted = arm.impactLevel === MAX_IMPACT_LEVEL;
        armTip(arm).collider.setActiveHooks(boosted ? R.ActiveHooks.FILTER_CONTACT_PAIRS : R.ActiveHooks.NONE);
        if (arm.impactLevel < 2) armTip(arm).collider.setCollisionGroups(arm.fistGroup);
        arm.attackAttempt = null;
        arm.holding = false;
        fighter.special = null;
      }
      return;
    }
    const strike = phase === 'strike';
    steerArm(fighter, arm, strike && ready, { yaw: move.yaw, loose: !ready,
      specialReach: strike ? v(0, -0.13, -3.02) : phase === 'windup' ? v(0.10, -0.30, -0.52) : hand,
      strikeDirection: strike ? move.direction : null });
  }

  function teleport(fighter, move, cpu) {
    const origin = fighterPosition(fighter);
    const limit = RING - 0.82;
    const { x, z } = move.direction;
    const tx = Math.abs(x) < 1e-6 ? Infinity : ((x > 0 ? limit : -limit) - origin.x) / x;
    const tz = Math.abs(z) < 1e-6 ? Infinity : ((z > 0 ? limit : -limit) - origin.z) / z;
    const point = origin.clone().addScaledVector(move.direction, Math.max(0, Math.min(tx, tz)));
    point.x = clamp(point.x, -limit, limit);
    point.z = clamp(point.z, -limit, limit);
    point.y = BODY_Y * fighter.stats.size[1] - STANDING_SLOP;
    const inward = tx < tz ? v(-Math.sign(x), 0, 0) : v(0, 0, -Math.sign(z));
    if (cpu) {
      const opponent = fighterPosition(cpu);
      const tangent = v(inward.z, 0, -inward.x);
      for (const offset of [0, 1.35, -1.35, 2.70, -2.70]) {
        const candidate = point.clone().addScaledVector(tangent, offset);
        if (Math.max(Math.abs(candidate.x), Math.abs(candidate.z)) <= limit + 1e-6
          && Math.hypot(candidate.x - opponent.x, candidate.z - opponent.z) > 1.25) {
          point.copy(candidate);
          break;
        }
      }
    }
    const yaw = Math.atan2(-inward.x, -inward.z);
    const rotation = yawRotation(yaw);
    reports.push({ type: 'shadow-vanish', point: origin.add(v(0, 0.18, 0)) });
    fighter.body.setTranslation(point, true);
    fighter.body.setRotation(rotation, true);
    fighter.body.setLinvel(zero, true);
    fighter.body.setAngvel(zero, true);
    fighter.pitch = 0;
    fighter.yaw = fighter.bodyYaw = yaw;
    fighter.wallArmBlend = 0;
    move.yaw = yaw;
    for (const arm of fighter.arms) {
      const shoulder = shoulderPosition(fighter, arm);
      arm.extension = arm.extensionRate = 0;
      arm.aimYaw = yaw;
      arm.aimPitch = 0;
      arm.planted = arm.usedGrip = false;
      for (const [i, { link, radius }] of arm.links.entries()) {
        const t = (i + 1) / SEGMENTS;
        const local = v(-arm.side * 0.20 * t, -0.31 * Math.sin(t * 2.15), -1.11 * fighter.stats.reach * t);
        link.setTranslation(insideRing(local.applyQuaternion(rotation).add(shoulder), radius), true);
        link.setLinvel(zero, true);
        link.setAngvel(zero, true);
      }
    }
    specialPhase(fighter, 'warp');
    timeStop = { owner: fighter.id, startsAt: time, endsAt: time + TIME_STOP_DURATION };
    hitMotionUntil = 0;
    if (cpu) {
      cpu.timeLocked = true;
      holdFighter(cpu);
    }
    if (fighter.id === 0 || opponent) reports.push({ type: 'reorient', fighterId: fighter.id, yaw });
  }

  function driveSpecial(fighter) {
    const move = fighter.special;
    if (!move || fighter.timeLocked || fighter.guardBreak) return;
    if (fighter.phase !== 'ready' || winner !== null) {
      if (move.id === 'impact') {
        if (move.phase === 'strike' || move.phase === 'windup') specialPhase(fighter, 'return');
        driveImpact(fighter, move);
      } else {
        if (move.id === 'tackle') fighter.torso.setActiveHooks(R.ActiveHooks.NONE);
        if (move.id === 'tackle' && move.phase === 'dash' && fighter.phase === 'ready') brakeTackle(fighter, move.direction, 0.8);
        if (ascending(fighter)) stopSuperFly(fighter);
        if (fighter.invulnerable) setFlyInvulnerability(fighter, false);
        fighter.special = null;
      }
      return;
    }
    if (move.phase === 'windup') {
      if (time - move.since + 1e-8 >= fighter.character.special.clash.windup) {
        specialPhase(fighter, { impact: 'strike', tackle: 'dash', spin: 'spin' }[move.id]);
      } else {
        if (move.id === 'impact') driveImpact(fighter, move);
        else {
          brakeTackle(fighter, move.direction, 0.30);
          for (const arm of fighter.arms) steerArm(fighter, arm, false, { yaw: move.yaw,
            specialReach: move.id === 'spin' ? v(arm.side * 0.45, -0.26, -0.78) : null, returnToGuard: true });
        }
        return;
      }
    }
    const age = time - move.since;
    if (move.id === 'impact') {
      driveImpact(fighter, move);
    } else if (move.id === 'fly') {
      if (move.phase === 'land' && age >= 0.22) {
        if (fighter.invulnerable) setFlyInvulnerability(fighter, false);
        fighter.special = null;
      }
      if (move.phase === 'rise') {
        const { spinRate } = fighter.character.special;
        const progress = clamp((age + STEP) / SUPER_FLY_DURATION, 0, 1);
        const travel = progress ** 2 * (3 - 2 * progress);
        const { x, y, z } = move.origin;
        fighter.body.setNextKinematicTranslation(v(x * (1 - travel), y + SUPER_FLY_HEIGHT * travel, z * (1 - travel)));
        fighter.body.setNextKinematicRotation(yawRotation(fighter.yaw));
        advanceArmAim(move, fighter.yaw, fighter.pitch, fighter.stats.armTurnRate * STEP, 1, ARM_AIM_DEAD_ZONE);
        const forward = centerAimDirection(move.aimYaw, move.aimPitch);
        const right = v(1, 0, 0).applyQuaternion(yawRotation(move.aimYaw));
        const sweepVelocity = forward.clone().multiplyScalar(spinRate);
        const reach = ARM_REACH * fighter.stats.reach;
        const depth = Math.sqrt(reach ** 2 - SUPER_FLY_ORBIT_RADIUS ** 2);
        for (const arm of fighter.arms) {
          const specialReach = right.clone().multiplyScalar(arm.side * SUPER_FLY_ORBIT_RADIUS)
            .applyAxisAngle(forward, age * spinRate).addScaledVector(forward, depth);
          steerArm(fighter, arm, true, { specialReach, sweepVelocity });
        }
      }
    } else if (move.id === 'teleport') {
      if (age >= 0.22) fighter.special = null;
    } else if (move.id === 'spin') {
      if (move.phase === 'spin') {
        const progress = clamp((time - move.since) / 0.56, 0, 1);
        const yaw = move.yaw + progress * Math.PI * 2;
        fighter.body.setRotation(yawRotation(yaw), true);
        fighter.body.setAngvel(zero, true);
        const planar = from(fighter.body.linvel()).setY(0);
        fighter.body.applyImpulse(planar.multiplyScalar(-0.26 * fighter.body.mass()), true);
        for (const arm of fighter.arms) {
          steerArm(fighter, arm, true, { yaw: yaw + 0.52, specialReach: v(arm.side * 1.48, -0.25, -0.47) });
        }
        if (progress === 1) specialPhase(fighter, 'recover');
      } else if (move.phase === 'recover' && age >= 0.30) fighter.special = null;
    } else if (move.id === 'tackle') {
      if (move.phase === 'dash' && age >= 0.33) {
        brakeTackle(fighter, move.direction, 0.78);
        specialPhase(fighter, 'recover');
      } else if (move.phase === 'recover' && age >= 0.24) {
        fighter.special = null;
      }
      if (move.phase === 'dash') {
        const velocity = from(fighter.body.linvel()).setY(0);
        const correction = move.direction.clone().multiplyScalar(15).sub(velocity);
        fighter.body.applyImpulse(correction.clampLength(0, 2.45).multiplyScalar(fighter.body.mass()), true);
      }
    }
  }

  function specialContact(source, targets, direction = null) {
    const origin = from(source.translation());
    for (const target of targets) {
      const ahead = from(target.translation()).sub(origin);
      if (direction && ahead.dot(direction) < -0.24) continue;
      let point;
      world.contactPair(source, target, manifold => {
        if (!point && manifold.numSolverContacts()) point = from(manifold.solverContactPoint(0));
      });
      if (point) return point;
    }
    return null;
  }

  function specialAttackSources(fighter, move) {
    if (move.id === 'tackle') return [fighter.torso];
    if (move.id === 'impact') return [armTip(fighter.arms[1]).collider];
    return fighter.arms.map(arm => armTip(arm).collider);
  }

  function prepareClash(defender, attacker) {
    const move = defender.special;
    const rule = defender.character.special.clash;
    if (!move || !rule?.enabled || move.hit || move.cancelled || defender.phase !== 'ready'
      || (timeStop && time < timeStop.endsAt) || defender.timeLocked || attacker.guardStunned
      || !['windup', 'strike', 'dash', 'spin'].includes(move.phase)) return null;
    const age = time - move.startedAt;
    if (age < rule.start || age >= rule.start + rule.duration) return null;
    const facing = fighterPosition(defender).sub(fighterPosition(attacker)).setY(0).normalize();
    const minDot = Math.cos(rule.angle * Math.PI / 180);
    const strikes = attacker.arms.filter(arm => normalAttack(arm, attacker) && arm.attackAttempt
      && !arm.attackAttempt.hit && !arm.attackAttempt.guarded && !arm.attackAttempt.launched
      && centerAimDirection(arm.aimYaw, 0).dot(facing) >= minDot)
      .map(armTip).filter(fist => fist.velocity.lengthSq() >= 2.45 ** 2)
      .map(fist => ({ fist, start: from(fist.link.translation()) }));
    if (!strikes.length) return null;
    const targets = specialAttackSources(defender, move).map(collider => ({ collider, start: from(collider.translation()),
      rotation: new Quaternion().copy(collider.rotation()) }));
    return { move, rule, defender, attacker, strikes, targets };
  }

  function cancelSpecialClash({ move, rule, defender, attacker, strikes, targets }) {
    if (winner !== null || defender.special !== move || defender.phase !== 'ready') return null;
    let earliest;
    for (const { fist, start } of strikes) {
      if (!normalAttack(fist.arm, attacker)) continue;
      const travel = from(fist.link.translation()).sub(start);
      for (const target of targets) {
        const displacement = from(target.collider.translation()).sub(target.start);
        const hit = fist.collider.shape.castShape(start, new Quaternion(), travel, target.collider.shape,
          target.start, target.rotation, displacement, 0, earliest?.at ?? 1, true);
        if (hit && (!earliest || hit.time_of_impact < earliest.at)) {
          earliest = { fist, at: hit.time_of_impact, point: from(hit.witness2).applyQuaternion(target.rotation)
            .add(target.start).addScaledVector(displacement, hit.time_of_impact) };
        }
      }
    }
    if (!earliest) return null;
    move.cancelled = move.hit = true;
    if (move.id === 'tackle') {
      brakeTackle(defender, move.direction, 1);
      defender.torso.setActiveHooks(R.ActiveHooks.NONE);
    }
    if (move.id === 'impact') {
      move.phase = 'return';
      move.since = time;
    } else defender.special = null;
    const direction = fighterPosition(defender).sub(fighterPosition(attacker)).setY(0).normalize();
    defender.guardUntil = Math.max(defender.guardUntil, time + rule.stun);
    defender.guardStunned = true;
    defender.dashGesture = { phase: 'single' };
    defender.body.applyImpulse(direction.clone().multiplyScalar(defender.body.mass() * rule.push / defender.stats.resistance), true);
    defender.tilt.copy(direction);
    defender.wobble = Math.max(defender.wobble, 0.65);
    for (const arm of defender.arms) {
      if (arm.attackAttempt) arm.attackAttempt.cancelled = true;
      arm.clashHeld = arm.holding;
    }
    const { fist, point } = earliest;
    fist.link.applyImpulse(direction.clone().multiplyScalar(-1.7 * fist.mass), true);
    fist.arm.clashHeld = true;
    fist.arm.strikeDirection = null;
    const attempt = fist.arm.attackAttempt;
    if (!rule.allowHit) attempt.cancelled = true;
    reports.push({ type: 'clash', attack: move.id, attackId: attempt.attackId, specialAttackId: move.attackId,
      attacker: attacker.id, defender: defender.id, point, direction, strength: 0.9, color: rule.color, tone: rule.tone, at: time });
    return attempt;
  }

  function guarding(defender, arm) {
    if (!canControlFighter(defender) || defender.invulnerable || defender.guardBreak || ascending(defender) || arm.extension >= 0.52) return false;
    const move = defender.special?.id;
    return !(move === 'impact' && arm.side > 0) && !['tackle', 'spin', 'teleport'].includes(move);
  }

  function prepareFlySweep(fighter, defender) {
    if (!ascending(fighter) || fighter.timeLocked || fighter.special.hit || defender.invulnerable || defender.phase !== 'ready'
      || (defender.frozenAt ?? time) < defender.immuneUntil) return null;
    const guardParts = defender.arms.filter(arm => guarding(defender, arm)).flatMap(arm => arm.links);
    const targets = [...guardParts.map(part => ({ collider: part.collider, guard: true })),
      ...defender.hull.slice(1).map(collider => ({ collider, guard: false }))];
    return {
      arms: fighter.arms.map(arm => [shoulderPosition(fighter, arm), ...arm.links.map(part => from(part.link.translation()))]),
      targets: targets.map(({ collider, guard }) => ({ collider, guard, start: from(collider.translation()) })),
    };
  }

  function processFlyContact(fighter, defender, sweep) {
    if (!sweep || winner !== null || !ascending(fighter)) return;
    const move = fighter.special;
    const targets = sweep.targets.map(({ collider, guard, start }) => {
      const shape = collider.shape;
      return { guard, start, shape, rotation: new Quaternion().copy(collider.rotation()),
        travel: from(collider.translation()).sub(start), bound: shape.radius + (shape.halfHeight ?? 0) };
    });
    const sample = new R.Ball(0);
    const travel = v(), relative = v(), offset = v();
    const rotation = new Quaternion();
    let earliest;
    function cast(start, end, radius, part) {
      travel.subVectors(end, start);
      sample.radius = radius;
      for (const target of targets) {
        relative.copy(travel).sub(target.travel);
        offset.subVectors(target.start, start);
        const lengthSquared = relative.lengthSq();
        const approach = lengthSquared > 1e-12 ? clamp(offset.dot(relative) / lengthSquared, 0, 1) : 0;
        if (offset.addScaledVector(relative, -approach).lengthSq() > (radius + target.bound) ** 2) continue;
        const hit = sample.castShape(start, rotation, travel, target.shape, target.start, target.rotation, target.travel,
          0, earliest?.at ?? 1, true);
        if (!hit || (earliest && hit.time_of_impact >= earliest.at && !(target.guard && !earliest.guard))) continue;
        earliest = { at: hit.time_of_impact, guard: target.guard, part, direction: relative.clone(),
          point: from(hit.witness2).applyQuaternion(target.rotation).add(target.start).addScaledVector(target.travel, hit.time_of_impact) };
      }
    }
    for (const [index, arm] of fighter.arms.entries()) {
      const previous = sweep.arms[index];
      const points = [shoulderPosition(fighter, arm), ...arm.links.map(part => from(part.link.translation()))];
      for (const [i, part] of arm.links.entries()) {
        // Sweep the visible span between joints as well as the physical glove.
        const radius = Math.min(part.radius, arm.links[Math.max(0, i - 1)].radius);
        const span = Math.max(points[i].distanceTo(points[i + 1]), previous[i].distanceTo(previous[i + 1]));
        const samples = Math.max(1, Math.ceil(span / radius));
        for (let j = 0; j < samples; j++) {
          const t = j / samples;
          cast(previous[i].clone().lerp(previous[i + 1], t), points[i].clone().lerp(points[i + 1], t), radius, part);
        }
      }
      const tip = armTip(arm);
      cast(previous.at(-1), points.at(-1), tip.collider.radius(), tip);
    }
    if (!earliest) return;
    move.hit = true;
    const { damage, launchPower, guardForce } = fighter.character.special;
    const { point, direction } = earliest;
    if (direction.lengthSq() < 1e-6) direction.copy(centerAimDirection(move.aimYaw, move.aimPitch));
    direction.normalize();
    if (earliest.guard) {
      reportGuard(earliest.part, defender, move, point, 0, direction, guardForce);
      return;
    }
    resumeForHit(defender);
    defender.hp = Math.max(0, defender.hp - damage);
    const knockbackImmune = ascending(defender);
    const flightDirection = direction.clone().setY(0);
    if (flightDirection.lengthSq() < 0.04) flightDirection.set(0, 0, -1).applyQuaternion(yawRotation(move.aimYaw));
    flightDirection.normalize();
    if (!knockbackImmune) launch(defender, flightDirection, point, launchPower, time, move.id);
    defender.tilt.copy(direction);
    defender.wobble = 1;
    reportHit({ type: 'hit', attack: move.id, attackId: move.attackId, attacker: fighter.id, defender: defender.id,
      special: true, point, direction, flightDirection, damage, strength: 0.86,
      launched: !knockbackImmune, largeKnockback: !knockbackImmune && defender.knockback.large, knockbackImmune });
  }

  function bigFistAttack(fist) {
    if (fist?.kind !== 'fist' || fist.arm.side < 0 || fist.fighter.timeLocked || fist.fighter.phase !== 'ready') return null;
    if (fist.fighter.special?.phase === 'strike') return fist.fighter.special;
    return fist.arm.impactLevel === MAX_IMPACT_LEVEL && !fist.arm.attackAttempt?.dash
      && normalAttack(fist.arm, fist.fighter) ? fist.arm.attackAttempt : null;
  }

  function bypassGuard(fist, target) {
    const attack = bigFistAttack(fist);
    return attack && !attack.hit && !attack.guarded && guarding(target.fighter, target.arm)
      && (!attack.guardArms?.size || attack.guardArms.has(target.arm.side));
  }

  const hooks = {
    filterContactPair(a, b) {
      const first = contacts.get(a), second = contacts.get(b);
      if (first && second && first.fighter !== second.fighter
        && ((first.collider === first.fighter.torso && first.fighter.special?.id === 'tackle'
          && first.fighter.special.phase === 'dash' && second.arm)
          || (second.collider === second.fighter.torso && second.fighter.special?.id === 'tackle'
            && second.fighter.special.phase === 'dash' && first.arm))) return R.SolverFlags.EMPTY;
      if (first && second && first.fighter !== second.fighter
        && ((first.arm && first.fighter.guardBreak) || (second.arm && second.fighter.guardBreak))) return R.SolverFlags.EMPTY;
      // Keep the contact manifold for the first guarding arm, but skip its physical pushback.
      if (winner === null && first?.arm && second?.arm && first.fighter !== second.fighter
        && (bypassGuard(first, second) || bypassGuard(second, first))) return R.SolverFlags.EMPTY;
      // Combat still reads the contact geometry, but compact arms cannot trap either body.
      if (first && second && first.fighter !== second.fighter
        && ((first.arm && first.fighter.clinchBlend && compactArm(first.fighter, first.arm))
          || (second.arm && second.fighter.clinchBlend && compactArm(second.fighter, second.arm)))) {
        return R.SolverFlags.EMPTY;
      }
      if (first && second && first.fighter !== second.fighter && first.fighter.closeAxis && second.fighter.closeAxis) {
        // Soften links in a clinch without removing fist contact or either fighter's hurtboxes.
        if (first.kind !== 'fist' && second.kind !== 'fist' && (first.arm || second.arm)
          && first.fighter.closePressure >= 0.45) return R.SolverFlags.EMPTY;
        for (const part of [first, second]) {
          const freeing = part.arm?.untangling || (part.fighter.closePressure >= 0.45 && part.arm?.phase === 'return');
          if (freeing && (!part.arm.holding || !part.arm.attackAttempt
            || part.arm.attackAttempt.hit || part.arm.attackAttempt.guarded)) return R.SolverFlags.EMPTY;
        }
      }
      return R.SolverFlags.COMPUTE_IMPULSE;
    },
  };

  function tackleArmContact(source, defender, direction) {
    const origin = from(source.translation());
    for (const arm of defender.arms) for (const { collider } of arm.links) {
      const center = collider.translation();
      if (from(center).sub(origin).dot(direction) < -0.24) continue;
      const contact = source.contactShape(collider.shape, center, collider.rotation(), 0.045);
      if (contact) return from(contact.point2);
    }
    return null;
  }

  function tackleGuards(attacker, defender, direction) {
    const { guardAngle } = attacker.character.special;
    const center = from(defender.torso.translation());
    const towardAttacker = from(attacker.torso.translation()).sub(center).setY(0).normalize();
    const facing = centerAimDirection(defender.bodyYaw, 0);
    const right = v(-facing.z, 0, facing.x);
    const threshold = Math.cos(guardAngle * Math.PI / 180);
    if (facing.dot(towardAttacker) < threshold || -facing.dot(direction) < threshold) return 0;
    return defender.arms.filter(arm => {
      if (!guarding(defender, arm) || arm.holding || arm.grip || arm.untangling) return false;
      const glove = from(armTip(arm).link.translation()).sub(center);
      const ahead = glove.dot(facing);
      if (ahead < 0.12 || ahead > 1.60 * defender.stats.reach || Math.abs(glove.y - 0.28) > 0.68
        || glove.dot(right) * arm.side < -0.16) return false;
      const lateral = glove.setY(0).addScaledVector(direction, -glove.dot(direction));
      return lateral.lengthSq() < (0.80 + 0.20 * defender.stats.armWidth) ** 2;
    }).length;
  }

  function recordBigGuard(fist, defender, attack, point, speed, direction) {
    attack.guardArms ??= new Set();
    for (const arm of defender.arms) {
      if (!guarding(defender, arm) || attack.guardArms.has(arm.side)) continue;
      for (const target of arm.links) {
        let touches = false;
        world.contactPair(fist.collider, target.collider, manifold => {
          for (let i = 0; i < manifold.numContacts(); i++) if (manifold.contactDist(i) < 0.045) touches = true;
        });
        if (!touches) continue;
        attack.guardArms.add(arm.side);
        break;
      }
    }
    if (attack.guardArms.size < 2 || attack.guarded) return;
    reportGuard(fist, defender, attack, point, speed, direction);
    fist.link.applyImpulse(direction.clone().normalize().multiplyScalar(-fist.mass * 2), true);
  }

  function processSpecialContact(player, cpu) {
    const move = player.special;
    if (!move || player.timeLocked || winner !== null || player.phase !== 'ready') return;
    const tackle = move.id === 'tackle' && move.phase === 'dash';
    const impact = move.id === 'impact' && move.phase === 'strike';
    const spin = move.id === 'spin' && move.phase === 'spin';
    if (!tackle && !impact && !spin) return;
    const sources = specialAttackSources(player, move);
    if (time >= move.nextTrail) {
      move.nextTrail = time + 0.047;
      for (const source of sources) {
        const direction = spin ? from(source.parent().linvel()).normalize() : move.direction;
        reports.push({ type: 'swing', attack: move.id, point: from(source.translation()), direction, strength: 0.84 });
      }
    }
    if (!move.hit && cpu && !cpu.invulnerable && cpu.phase === 'ready' && cpu.immuneUntil <= time) {
      const guards = !spin || cpu.guardBreak ? [] : cpu.arms.flatMap(arm => arm.links.map(part => part.collider));
      for (const source of sources) {
        const speed = tackle ? player.velocity : contacts.get(source.handle).velocity;
        const direction = spin ? speed.clone().setY(0).normalize() : move.direction;
        if (speed.dot(direction) <= (spin ? 1.15 : 2.4)) continue;
        const contactDirection = spin || impact ? null : direction;
        const guardContact = tackle ? tackleArmContact(source, cpu, direction) : specialContact(source, guards, contactDirection);
        if (impact) recordBigGuard(contacts.get(source.handle), cpu, move, from(source.translation()), speed.dot(direction), direction);
        if (impact && move.guarded) {
          move.hit = true;
          specialPhase(player, 'return');
          break;
        }
        const bodyContact = specialContact(source, cpu.hull.slice(1), contactDirection);
        const point = bodyContact || guardContact;
        if (point) {
          move.hit = true;
          const covers = tackle ? tackleGuards(player, cpu, direction) : 0;
          if (tackle && covers > player.character.special.guardPierce) {
            reportGuard(contacts.get(source.handle), cpu, move, point, speed.dot(direction), direction,
              player.character.special.guardForce);
            break;
          }
          const damage = tackle ? 34 : spin ? 30 : 39;
          resumeForHit(cpu);
          cpu.hp = Math.max(0, cpu.hp - damage);
          const knockbackImmune = ascending(cpu);
          if (!knockbackImmune) launch(cpu, direction.clone().setY(0).normalize(), point, tackle ? 0.94 : spin ? 0.75 : 1, time, move.id);
          cpu.tilt.copy(direction);
          cpu.wobble = 1.1;
          reportHit({ type: 'hit', attackId: move.attackId, special: true, attackSize: impact ? player.arms[1].fistScale : 1,
            attack: move.id, attacker: player.id, defender: cpu.id, direction,
            strength: 1, launched: !knockbackImmune, largeKnockback: !knockbackImmune && cpu.knockback.large, knockbackImmune, point, damage,
            piercesGuard: (tackle && covers > 0) || spin || Boolean(impact && move.guardArms.size),
            guardContact: Boolean(guardContact || (impact && move.guardArms.size)) });
          break;
        }
      }
    }
    if (tackle) {
      const wall = walls.find(wall => move.direction.dot(wall.inward) < -0.12
        && specialContact(player.torso, [wall.collider], move.direction));
      if (wall || move.hit) {
        brakeTackle(player, move.direction, 0.84);
        specialPhase(player, 'recover');
      }
    }
  }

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
      reports.push({ type: 'wall', point, direction, defender: fighter.id,
        strength: clamp(impact / 12, 0.2, 1), largeKnockback: fighter.knockback?.large });
      fighter.wallHits++;
      fighter.nextWall = time + 0.15;
      break;
    }
  }

  function normalAttack(arm, fighter) {
    return !fighter.timeLocked && !fighter.guardBreak && arm.extension >= ATTACK_EXTENSION && !arm.grip && fighter.phase === 'ready'
      && !arm.attackAttempt?.cancelled && (!arm.attackAttempt?.dash || arm.dashAttack === 'strike')
      && (!fighter.special || (fighter.special.id === 'impact' && arm.side < 0));
  }

  function preparePunchSweeps() {
    const sweeps = [];
    for (const attacker of fighters) {
      const defender = fighters[1 - attacker.id];
      if (defender.invulnerable) continue;
      for (const arm of attacker.arms) {
        const attempt = arm.attackAttempt;
        if (!(attempt?.dash || attempt?.compact) || attempt.hit || !normalAttack(arm, attacker)
          || (attempt.guarded && (attempt.dash || attempt.shieldUntil < time))) continue;
        const sweepGuard = !attempt.guarded && (arm.impactLevel !== MAX_IMPACT_LEVEL || attempt.dash);
        const targets = [
          ...(sweepGuard ? defender.arms.filter(shield => guarding(defender, shield)).flatMap(shield => shield.links) : []),
          ...defender.hull.slice(1).map(collider => contacts.get(collider.handle)),
        ];
        const fist = armTip(arm);
        sweeps.push({ fist, start: from(fist.link.translation()), targets: targets.map(target => ({
          target, start: from(target.collider.translation()), rotation: new Quaternion().copy(target.collider.rotation()),
        })) });
      }
    }
    return sweeps;
  }

  function processPunchSweeps(sweeps) {
    for (const { fist, start, targets } of sweeps) {
      const { arm, fighter } = fist;
      const attempt = arm.attackAttempt;
      if (!normalAttack(arm, fighter) || attempt.hit || (attempt.dash && attempt.guarded)) continue;
      const travel = from(fist.link.translation()).sub(start);
      const sphere = fist.collider.shape;
      let guardContact, bodyContact;
      for (const { target, start: origin, rotation } of targets) {
        const defender = target.fighter;
        if (defender.phase !== 'ready' || (target.arm && !guarding(defender, target.arm))) continue;
        const earliest = target.arm ? guardContact : bodyContact;
        const displacement = from(target.collider.translation()).sub(origin);
        const hit = sphere.castShape(start, new Quaternion(), travel, target.collider.shape,
          origin, rotation, displacement, fist.collider.contactSkin() + target.collider.contactSkin(), earliest?.at ?? 1, true);
        const at = hit?.time_of_impact ?? 1;
        if (earliest && at >= earliest.at) continue;
        let point, direction;
        if (hit && at > 0) {
          direction = from(hit.normal2).applyQuaternion(rotation).negate();
          point = from(hit.witness2).applyQuaternion(rotation).add(origin).addScaledVector(displacement, at);
        } else {
          world.contactPair(fist.collider, target.collider, (manifold, flipped) => {
            if (point || !manifold.numContacts()) return;
            direction = from(manifold.normal()).multiplyScalar(flipped ? -1 : 1);
            point = manifold.numSolverContacts() ? from(manifold.solverContactPoint(0))
              : from(fist.link.translation()).addScaledVector(direction, sphere.radius);
          });
          if (!point && hit) {
            direction = origin.clone().sub(start).normalize();
            point = start.clone().addScaledVector(direction, sphere.radius);
          }
        }
        if (!point) continue;
        const incoming = fist.velocity.clone().sub(target.arm ? target.velocity : defender.velocity);
        if (target.arm) {
          const towardsBody = from(defender.torso.translation()).sub(point).normalize();
          if (incoming.lengthSq() < 2.45 ** 2 || fist.velocity.lengthSq() < 1.35 ** 2
            || Math.max(fist.velocity.dot(towardsBody), fist.velocity.dot(direction)) < 1.2) continue;
        } else if (Math.min(incoming.dot(direction), fist.velocity.dot(direction) + 1.1) < 2.45) continue;
        const contact = { target, direction, incoming, at, point };
        if (target.arm) guardContact = contact;
        else bodyContact = contact;
      }
      if (guardContact && (!bodyContact || guardContact.at <= bodyContact.at)) {
        const { target, point, incoming } = guardContact;
        const speed = Math.min(incoming.length(), fist.velocity.length() + 1.1);
        if (!attempt.dash) attempt.shieldUntil = time + 0.12;
        reportGuard(fist, target.fighter, attempt, point, speed, incoming);
        if (attempt.dash) continue;
      }
      if (bodyContact) {
        const { target, point, direction } = bodyContact;
        hitPairs.push([fist, target, { point, direction }]);
      }
    }
  }

  function processGuards() {
    for (const fighter of fighters) {
      if (fighter.timeLocked) continue;
      for (const arm of fighter.arms) {
        if (!arm.attackAttempt || arm.attackAttempt.dash || (fighter.stats.singleHit && arm.attackAttempt.hit)) continue;
        if (!normalAttack(arm, fighter)) continue;
        const fist = armTip(arm);
        const point = from(fist.link.translation());
        const attempt = arm.attackAttempt;
        if (arm.impactLevel === MAX_IMPACT_LEVEL) {
          const defender = fighters[1 - fighter.id];
          if (defender && !attempt.hit && fist.velocity.lengthSq() > 2.45 ** 2) {
            recordBigGuard(fist, defender, attempt, point, fist.velocity.length(), fist.velocity);
          }
          continue;
        }
        if (attempt.compact || !arm.guardContacts.size) continue;
        for (const target of arm.guardContacts) {
          const defender = target.fighter;
          if (!guarding(defender, target.arm)) continue;
          const speed = Math.min(fist.velocity.clone().sub(target.velocity).length(), fist.velocity.length() + 1.1);
          if (speed < 2.45) continue;
          const towardsBody = from(defender.torso.translation()).sub(point).normalize();
          const towardsArm = from(target.collider.translation()).sub(point).normalize();
          if (Math.max(fist.velocity.dot(towardsBody), fist.velocity.dot(towardsArm)) < 1.2) continue;
          arm.guardContacts.delete(target);
          arm.attackAttempt.shieldUntil = time + 0.12;
          reportGuard(fist, defender, attempt, point, speed, fist.velocity.clone().sub(defender.velocity));
        }
      }
    }
  }

  function processContacts() {
    processGuards();
    for (const [attacker, target, sweep] of hitPairs) {
      const arm = attacker.arm;
      if (!normalAttack(arm, attacker.fighter)
        || target.arm || target.fighter.invulnerable || (target.fighter.frozenAt ?? time) < target.fighter.immuneUntil
        || target.fighter.phase !== 'ready') continue;
      const defender = target.fighter;
      const attempt = arm.attackAttempt;
      const dashAttack = Boolean(attempt?.dash);
      const powered = arm.impactLevel === MAX_IMPACT_LEVEL && !dashAttack;
      const sweptAttack = dashAttack || attempt?.compact;
      if (!attempt || attempt.hit || (attempt.guarded && attempt.guardArms) || (sweptAttack && !sweep)
        || (attempt.guarded && (dashAttack || (attempt.compact && attempt.shieldUntil < time)))) continue;
      const targetCenter = from(target.collider.translation());
      const point = sweep?.point ?? from(attacker.link.translation());
      const direction = sweep?.direction ?? targetCenter.clone().sub(point).normalize();
      if (!sweep) world.contactPair(attacker.collider, target.collider, (manifold, flipped) => {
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
      const blocked = !powered && attempt.shieldUntil >= time;
      const attack = arm.attack;
      const bonus = attack === 'jab' ? arm.extensionRate * 0.061 : attack === 'slam' ? Math.max(0, -relative.y) * 0.037 : 0.09;
      const baseDamage = clamp((impact - 2.15) * attacker.mass * 3.0 * (1 + bonus), 1, 35)
        * (target.kind === 'head' ? 1.13 : 1) * (blocked ? 0.32 : 1);
      const stats = attacker.fighter.stats;
      const damage = baseDamage * stats.power * (dashAttack ? DASH_ATTACK.damage : 1);
      if (damage < 1) continue;
      if (powered || sweptAttack || stats.singleHit) attempt.hit = true;

      resumeForHit(defender);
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
      const rawForce = impact * (0.87 + open * 0.26 + bonus * 0.54) * (target.kind === 'head' ? 1.14 : 1)
        * (blocked ? 0.45 : 1);
      const force = rawForce * (stats.normalKnockback ?? stats.knockback) * (dashAttack ? DASH_ATTACK.knockback : 1);
      const knockbackImmune = ascending(defender);
      const launched = !blocked && !attempt.guarded && !attempt.launched && !knockbackImmune
        && (defender.timeLocked || (force >= 8.0 * defender.stats.resistance && damage >= 12));
      if (launched) {
        attempt.launched = true;
        const launchForce = stats.normalKnockback === undefined ? force : rawForce;
        const scale = (stats.normalKnockback ?? 1) * (dashAttack ? DASH_ATTACK.knockback : 1);
        launch(defender, horizontal, point, clamp((launchForce - 7) / 8, 0.2, 1), time, attack, false, scale);
      } else if (!blocked && !attempt.guarded && !knockbackImmune) {
        const pushPower = (stats.normalKnockback === undefined ? baseDamage * stats.power : baseDamage * stats.normalKnockback)
          * (dashAttack ? DASH_ATTACK.knockback : 1);
        const push = horizontal.clone().multiplyScalar(pushPower * 0.145);
        if (attack === 'slam') push.y = -pushPower * 0.11;
        defender.body.applyImpulse(push.multiplyScalar(defender.body.mass() * 0.42 / defender.stats.resistance), true);
      }
      if (!blocked) {
        defender.tilt.copy(direction);
        defender.wobble = Math.min(1.2, 0.28 + damage * 0.037);
      }
      const bounce = direction.clone().multiplyScalar(-Math.min(impact * 0.18, 2.5) * attacker.mass);
      attacker.link.applyImpulse(bounce, true);
      reportHit({ type: 'hit', attackId: attempt.attackId, attacker: attacker.fighter.id, defender: defender.id,
        point, damage, strength: Math.min(damage / 26, 1),
        blocked, launched, force, attackSize: arm.fistScale, largeKnockback: launched && defender.knockback.large, knockbackImmune,
        piercesGuard: Boolean(powered && attempt.guardArms?.size),
        attack, dashAttack, flightDirection: horizontal, direction: relative.normalize() });
      if (knockout) return;
    }
  }

  function aimPoint(player, yaw, pitch) {
    const forward = centerAimDirection(yaw, pitch);
    const eye = firstPersonPosition(fighterPosition(player), player.stats.size[1], RING);
    const maxDistance = 3.5 * Math.max(1, player.stats.reach);
    const ray = new R.Ray(eye, forward);
    const hit = world.castRay(ray, maxDistance, true, undefined, undefined, undefined, undefined, collider => {
      const target = contacts.get(collider.handle);
      return target ? target.fighter !== player && !target.arm : collider.handle !== player.foot.handle;
    });
    const opponent = Boolean(hit && contacts.has(hit.collider.handle));
    return { forward, opponent, point: eye.addScaledVector(forward, hit?.timeOfImpact ?? maxDistance) };
  }

  function beginSpecialIntro(yaw, pitch, player = fighters[0]) {
    if (!canActivateSpecial(player)) return false;
    for (const fighter of fighters) fighter.dashGesture = { phase: 'single' };
    const technique = gauges[player.id].spend();
    const angle = yaw ?? player.yaw;
    specialIntro = createSpecialIntro(technique, angle);
    specialIntro.fighterId = player.id;
    if (technique.id === 'impact' && Number.isFinite(pitch)) {
      const aimed = aimPoint(player, angle, pitch);
      const shoulder = shoulderPosition(player, player.arms[1]);
      specialIntro.direction = directionToAim(shoulder, aimed.point, aimed.forward);
    }
    return true;
  }

  function updateCloseArms() {
    const positions = fighters.map(fighterPosition);
    const between = positions[1]?.clone().sub(positions[0]) ?? v();
    const distance = Math.hypot(between.x, between.z);
    const nearby = fighters.length === 2 && winner === null && Math.abs(between.y) < CLOSE_ARM.maxHeightDifference
      && fighters.every(fighter => fighter.phase === 'ready' && !fighter.timeLocked && !fighter.special);
    const proximity = nearby ? clamp((CLOSE_ARM.startDistance - distance)
      / (CLOSE_ARM.startDistance - CLOSE_ARM.fullDistance), 0, 1) : 0;
    const pressure = proximity ** 2 * (3 - 2 * proximity);
    const gap = distance - fighters[0].torso.radius() - (fighters[1]?.torso.radius() ?? 0);
    const clinch = nearby && Math.abs(between.y) < CLINCH_ARM.maxHeightDifference
      && gap <= (fighters[0].clinch ? CLINCH_ARM.exitGap : CLINCH_ARM.enterGap);
    for (const fighter of fighters) {
      if (fighter.timeLocked) continue;
      const axis = between.clone().setY(0).normalize().multiplyScalar(fighter.id === 0 ? 1 : -1);
      fighter.closePressure = pressure;
      fighter.closeAxis = pressure > 0 && distance > 0.001 ? axis : null;
      fighter.reachPlane = fighter.closeAxis ? positions[1 - fighter.id].dot(axis) + 0.05 : 0;
      fighter.clinch = clinch;
      const position = positions[fighter.id];
      const wallGap = RING - Math.max(Math.abs(position.x), Math.abs(position.z)) - fighter.torso.radius();
      const nearWall = clamp((WALL_ARM.startGap - wallGap) / (WALL_ARM.startGap - WALL_ARM.fullGap), 0, 1);
      // The teleport intentionally lands at a wall and leaves a window to counterattack.
      const teleportActive = timeStop?.owner === fighter.id && time < timeStop.endsAt;
      const wallTarget = teleportActive ? 0 : nearWall ** 2 * (3 - 2 * nearWall);
      fighter.clinchBlend = blendArmDistance(fighter.clinchBlend, Number(clinch));
      fighter.wallArmBlend = blendArmDistance(fighter.wallArmBlend, wallTarget);
      for (const arm of fighter.arms) {
        const clinchArm = compactArm(fighter, arm) && fighter.clinchBlend;
        if (clinchArm) {
          arm.grip = null;
          arm.wantsGrip = false;
          arm.escapeUntil = 0;
        }
        arm.untangling = Boolean(!clinchArm && fighter.closeAxis && time < arm.escapeUntil);
        arm.escapeBlend = arm.untangling
          ? clamp((arm.escapeUntil - time) / 0.08, 0, 1) * clamp((time + CLOSE_ARM.escapeTime - arm.escapeUntil) / 0.05, 0, 1) : 0;
        const target = 1 - (1 - CLOSE_ARM.minReach) * Math.max(pressure, arm.escapeBlend);
        const rate = target < arm.reachScale ? CLOSE_ARM.shortenRate : CLOSE_ARM.restoreRate;
        arm.reachScale += (target - arm.reachScale) * (1 - Math.exp(-rate * STEP));
        if (Math.abs(target - arm.reachScale) < 0.001) arm.reachScale = target;
        const soften = Boolean(clinchArm || fighter.guardBreak || (fighter.closeAxis && (pressure >= 0.45 || arm.untangling)));
        if (soften !== Boolean(arm.softContacts)) {
          arm.softContacts = soften;
          for (const { collider, kind } of arm.links) {
            const impact = kind === 'fist' && arm.side > 0 && (fighter.special?.id === 'impact' || arm.impactLevel === MAX_IMPACT_LEVEL);
            collider.setActiveHooks(soften || impact ? R.ActiveHooks.FILTER_CONTACT_PAIRS : R.ActiveHooks.NONE);
          }
        }
      }
    }
  }

  function checkArmTangle(fighter, arm) {
    if (!fighter.closeAxis || (fighter.clinchBlend && compactArm(fighter, arm))
      || fighter.guardBreak || arm.untangling || time < arm.nextEscape || arm.phase === 'guard') {
      arm.stall = null;
      return;
    }
    const tip = from(armTip(arm).link.translation());
    let touching = arm.planted && arm.phase === 'return';
    let crossing = false;
    for (const part of arm.links) {
      if (crossing) break;
      world.contactPairsWith(part.collider, other => {
        const target = contacts.get(other.handle);
        if (!target || target.fighter === fighter) return;
        world.contactPair(part.collider, other, manifold => {
          for (let i = 0; i < manifold.numContacts(); i++) {
            if (manifold.contactDist(i) > 0.025) continue;
            touching = true;
            if (target.arm && tip.dot(fighter.closeAxis) > fighter.reachPlane + 0.20) crossing = true;
            break;
          }
        });
      });
    }
    if (!touching) {
      arm.stall = null;
      return;
    }
    const relative = tip.sub(shoulderPosition(fighter, arm));
    if (!arm.stall || relative.distanceToSquared(arm.stall.point) > CLOSE_ARM.stallTravel ** 2) {
      arm.stall = { point: relative, since: time };
    }
    if (!crossing && time - arm.stall.since < CLOSE_ARM.stallTime) return;
    arm.stall = null;
    arm.escapeUntil = time + CLOSE_ARM.escapeTime;
    arm.nextEscape = arm.escapeUntil + CLOSE_ARM.escapeCooldown;
    arm.grip = null;
    arm.planted = false;
    return true;
  }

  function driveBrokenGuard(fighter) {
    const { since, yaw } = fighter.guardBreak;
    const age = time - since;
    const opening = clamp(age / 0.07, 0, 1) * clamp((GUARD_BREAK.duration - age) / 0.19, 0, 1);
    const facing = yawRotation(yaw);
    for (const arm of fighter.arms) {
      const shoulder = shoulderPosition(fighter, arm);
      const rest = v(-arm.side * 0.20, -0.27, -1.11 * fighter.stats.reach);
      const spread = v(arm.side * 1.02, -0.11, -0.36);
      const shield = rest.lerp(spread, opening).applyQuaternion(facing).add(shoulder);
      steerArm(fighter, arm, false, { yaw, shield, returnToGuard: true, floorCollision: false });
    }
  }

  function step(input, cpuActive = true, rivalInput = null) {
    if (knockout || specialIntro) return [];
    const [player, cpu] = fighters;
    if (!preparedSpecial) {
      const first = rivalInput?.special && !input.special ? 1 : 0;
      for (const id of [first, 1 - first]) {
        const control = id === 0 ? input : rivalInput;
        if (control?.special && beginSpecialIntro(control.yaw, control.pitch, fighters[id])) return [];
      }
    }
    if (cpuActive && !rivalInput && cpu && !ai.dashPlan && canActivateSpecial(cpu) && time >= ai.attack
      && time >= ai.guard && time >= ai.recover && player.phase === 'ready') {
      const aim = cpuSpecialAim(cpu, player);
      if (aim && beginSpecialIntro(aim.yaw, aim.pitch, cpu)) return [];
    }
    time += STEP;
    hitPairs.length = 0;
    reports.length = 0;
    if (timeStop) {
      if (time >= timeStop.endsAt + TIME_STOP_WAVE_DURATION) timeStop = null;
      else {
        const frozen = fighters[1 - timeStop.owner];
        if (frozen?.timeLocked) {
          if (time >= timeStop.endsAt - 1e-8) endTimeStop();
          else if (!stoppedMotion && time >= hitMotionUntil - 1e-8) holdFighter(frozen);
        }
      }
    }
    if (preparedSpecial) {
      const { technique, yaw, direction, fighterId } = preparedSpecial;
      preparedSpecial = null;
      startSpecial(fighters[fighterId], technique, yaw, direction);
    }
    for (const fighter of fighters) {
      if (fighter.timeLocked) continue;
      if (fighter.guardBreak && time + 1e-8 >= fighter.guardBreak.until) {
        fighter.guardBreak = null;
        if (fighter.special?.id === 'impact' && fighter.special.guardBroken) fighter.special.since = time;
      }
      if (time - fighter.lastGuardAt >= GUARD_BREAK.window) fighter.guardHits = 0;
    }
    updateCloseArms();
    for (const fighter of fighters) {
      const right = fighter.arms[1];
      if (!fighter.timeLocked && !fighter.special && right.impactLevel === 2) {
        scaleFist(right, 1 + (IMPACT_GLOVE_SCALE - 1) * puff((time - right.impactChangedAt) / IMPACT_GROW_TIME));
      }
      if (!fighter.timeLocked) {
        fighter.guardStunned = Boolean(fighter.guardBreak) || time < fighter.guardUntil
          || Boolean(fighter.knockback?.guarded && fighter.phase !== 'ready');
        const standingHeight = BODY_Y * fighter.stats.size[1];
        const nearFloor = Math.abs(fighter.body.translation().y - standingHeight) < 0.09;
        setStanding(fighter, fighter.phase === 'ready' && fighter.dash?.phase !== 'flight'
          && !ascending(fighter) && nearFloor && fighter.grounded);
      }
      if (!fighter.timeLocked && fighter.phase !== 'ready') {
        driveRecoveringBody(fighter, time);
        if (!fighter.guardBreak && fighter.phase !== 'ready'
          && ((fighter.id === 1 && !rivalInput) || !canControlFighter(fighter))) {
          const bracing = fighter.phase === 'recover' && fighter.hp > 0 && time - fighter.phaseSince > 0.12;
          for (const arm of fighter.arms) {
            if (fighter.special?.id === 'impact' && arm.side > 0) continue;
            arm.grip = null;
            arm.wantsGrip = false;
            steerArm(fighter, arm, bracing, {
              loose: !bracing, floor: bracing, yaw: fighter.bodyYaw + arm.side * 0.48, pitch: -1.02,
            });
          }
        }
      }
    }
    function drivePlayer(player, input) {
      if (!canControlFighter(player)) {
        updateDashGesture(player, input.held, time, false);
        return;
      }
      if (winner === null) {
        const arriving = player.special?.phase === 'warp' && player.special.since === time;
        if (canAimFighter(player) && player.special?.id !== 'tackle' && !arriving) {
          if (Number.isFinite(input.yaw)) player.yaw = input.yaw;
          if (Number.isFinite(input.pitch)) player.pitch = input.pitch;
        }
      }
      driveDash(player, input);
      if (player.phase === 'ready' && winner === null && player.special?.phase !== 'spin') {
        const facing = player.special?.phase === 'warp' ? player.yaw : player.special?.yaw ?? player.yaw;
        stance(player, facing, false, !player.special && !input.held.some(Boolean));
      }
      if (player.guardBreak) return;
      let aimed;
      const pickAim = () => aimed ??= aimPoint(player, player.yaw, player.pitch);
      player.arms.forEach((arm, i) => {
        if (player.special?.id === 'impact' && i === 1) return;
        if (player.special?.id === 'spin' || ascending(player)
          || (player.special?.id === 'tackle' && player.special.phase === 'windup')) return;
        const free = !player.guardStunned && (!player.special || player.special.id === 'impact' || ['fall', 'warp'].includes(player.special.phase));
        steerAimedArm(player, arm, winner === null && free && input.held[i], player.yaw, free ? player.pitch : 0,
          time, free && player.phase === 'ready', pickAim);
      });
    }
    if (cpu && cpuActive && !rivalInput && !cpu.timeLocked) {
      observeCpuThreat(ai, cpuThreat(cpu, player, ai.difficulty), time, random);
    }
    drivePlayer(player, input);
    driveSpecial(player);
    if (cpu && !cpu.timeLocked) {
      if (rivalInput) {
        drivePlayer(cpu, rivalInput);
      } else if (cpu.guardBreak) {
        ai.attack = 0;
        ai.stroke = null;
        ai.dashPlan = null;
        updateDashGesture(cpu, [false, false], time, false);
      } else if (cpu.phase !== 'ready') {
        ai.attack = 0;
        ai.stroke = null;
        ai.dashPlan = null;
        ai.recover = time + 0.24;
      } else if (cpu.special && cpu.special.phase !== 'warp') {
        if (ascending(cpu)) {
          const delta = from(player.torso.translation()).sub(fighterPosition(cpu));
          const target = Math.atan2(-delta.x, -delta.z);
          cpu.yaw += clamp(wrap(target - cpu.yaw), -9 * STEP, 9 * STEP);
          const pitch = clamp(Math.atan2(delta.y, Math.hypot(delta.x, delta.z)), -1.21, 0.45);
          cpu.pitch += (pitch - cpu.pitch) * STEP * 12;
        }
        stance(cpu, cpu.special.yaw);
        cpu.arms.forEach(arm => {
          if ((cpu.special.id === 'impact' && arm.side < 0) || (cpu.special.id === 'fly' && !ascending(cpu))) {
            steerAimedArm(cpu, arm, false, cpu.yaw, 0, time, false);
          }
        });
      } else if (winner === null && cpuActive && !cpu.guardStunned) {
        if (ai.dashPlan && time < ai.guard && !ai.dashPlan.retreat) {
          ai.dashPlan = null;
          updateDashGesture(cpu, [false, false], time, false);
        }
        ai.dashPlan ??= cpuDashPlan(cpu, player, time, ai, random);
        if (ai.dashPlan) {
          const { yaw, retreat, release } = ai.dashPlan;
          const held = time < release;
          drivePlayer(cpu, { yaw, pitch: retreat ? 0 : 0.12, held: [held, held] });
          if (!held) {
            ai.dashRetreat = retreat;
            ai.dashHeading = yaw;
            ai.dashPlan = null;
          }
        } else driveCpu(cpu, player, time, ai, random, canActivateSpecial(cpu));
      } else {
        ai.dashPlan = null;
        updateDashGesture(cpu, [false, false], time, false);
        stance(cpu, cpu.yaw, false, true);
        cpu.arms.forEach(arm => steerAimedArm(cpu, arm, false, cpu.yaw, 0, time, false));
      }
      driveSpecial(cpu);
    }
    for (const fighter of fighters) {
      if (!fighter.timeLocked && fighter.guardBreak) driveBrokenGuard(fighter);
      if (fighter.guardHits && fighter.phase === 'ready' && !fighter.timeLocked
        && !fighter.arms.some(arm => guarding(fighter, arm) && !arm.holding)) fighter.guardHits = 0;
      steerDash(fighter);
      followTorso(fighter);
      fighter.velocity = from(fighter.body.linvel());
      for (const arm of fighter.arms) {
        // Keep a strike ID through rebounds and brief changes in extension.
        if (arm.dashAttack === 'strike' && arm.heldSince === time) {
          arm.attackAttempt = { attackId: ++nextAttackId, dash: true, guarded: false, shieldUntil: -Infinity, nextTrail: time };
        } else if (arm.extension <= RETRACTED_EXTENSION && arm.dashAttack !== 'strike') arm.attackAttempt = null;
        else if (!arm.attackAttempt && arm.extension >= ATTACK_EXTENSION) {
          arm.attackAttempt = { attackId: ++nextAttackId, guarded: false, shieldUntil: -Infinity };
        }
        if (arm.attackAttempt && compactArm(fighter, arm)) arm.attackAttempt.compact = true;
        for (const part of arm.links) part.velocity = from(part.link.linvel());
      }
    }
    let flySweeps, clashes, punchSweeps;
    if (cpu && fighters.some(fighter => fighter.arms.some(arm => arm.dashAttack === 'strike' || arm.attackAttempt?.compact)
      || ascending(fighter) || fighter.special?.phase === 'windup'
      || ['strike', 'dash', 'spin'].includes(fighter.special?.phase))) {
      world.propagateModifiedBodyPositionsToColliders();
      flySweeps = fighters.map(fighter => prepareFlySweep(fighter, fighters[1 - fighter.id]));
      clashes = fighters.map(fighter => prepareClash(fighter, fighters[1 - fighter.id])).filter(Boolean);
      punchSweeps = preparePunchSweeps();
    }
    world.step(events, hooks);
    events.drainCollisionEvents((a, b, started) => {
      if (winner !== null) return;
      const first = contacts.get(a);
      const second = contacts.get(b);
      if (!first || !second || first.fighter === second.fighter) return;
      for (const [fist, target] of [[first, second], [second, first]]) {
        if (fist.kind !== 'fist') continue;
        if (target.arm) {
          if (started) fist.arm.guardContacts.add(target);
          else fist.arm.guardContacts.delete(target);
        } else if (started) hitPairs.push([fist, target]);
      }
    });
    for (const fighter of fighters) {
      if (fighter.frozenAt != null) continue;
      updateKnockback(fighter);
      for (const arm of fighter.arms) {
        const tip = armTip(arm);
        const wasPlanted = arm.planted;
        let floorNormal;
        if (arm.floorContactEnabled) world.contactPair(tip.collider, floor, manifold => {
          if (manifold.numSolverContacts() === 0) return;
          const normal = from(manifold.normal());
          if (normal.y < 0) normal.negate();
          if (normal.y > 0.7) floorNormal = normal;
        });
        arm.planted = Boolean(floorNormal);
        if (!arm.planted) arm.grip = null;
        if (checkArmTangle(fighter, arm)) floorNormal = undefined;
        const returning = arm.phase === 'return';
        if (floorNormal && !returning && !wasPlanted && time >= arm.bounceAt + FIST_BOUNCE_COOLDOWN) {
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
        if (arm.grip?.start === time) {
          reports.push({ type: 'floor', point: arm.grip.point.clone().setY(0.07), strength: clamp(-tip.velocity.y / 10, 0.25, 0.7) });
        }
        if (settled && arm.extension > 0.28 && slip > 1.9 && time >= arm.nextDust) {
          arm.nextDust = time + 0.083;
          reports.push({ type: 'slide', point: point.clone().setY(0.09), direction: planar.normalize(), strength: clamp(slip / 8, 0.15, 1) });
        }
        const speed = tip.velocity.length();
        if (!arm.planted && fighter.phase === 'ready' && arm.extension > 0.28 && speed > 3.5 && time >= arm.nextTrail) {
          const sting = arm.attack !== 'jab' || arm.extensionRate > 0.9;
          if (sting) {
            arm.nextTrail = time + (arm.attack === 'hook' ? 0.033 : 0.048);
            reports.push({ type: 'swing', point, direction: tip.velocity.clone().normalize(), attack: arm.attack,
              strength: clamp(speed / 15, 0.19, 1), shadow: fighter.character.id === 'black-papo' });
          }
        }
      }
      if (fighter.phase === 'ready' && fighter.arms.some(arm => arm.grip)) {
        const velocity = from(fighter.body.linvel());
        const planar = velocity.clone().setY(0);
        const maxSpeed = GRIP_SPEED * fighter.stats.move;
        if (planar.lengthSq() > maxSpeed ** 2) fighter.body.setLinvel(planar.setLength(maxSpeed).setY(velocity.y), true);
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
      fighter.grounded = fighter.standing;
      const lowStance = fighterPosition(fighter).y < 0.83 * fighter.stats.size[1] && UP.clone().applyQuaternion(fighterRotation(fighter)).y < 0.56;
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
      updateDashMotion(fighter);
      if (!wasGrounded && fighter.grounded && fighter.character.id === 'red-palun' && fighter.velocity.y < -3.2) {
        const { x, z } = fighter.body.translation();
        reports.push({ type: 'floor', point: v(x, 0.037, z), strength: clamp(-fighter.velocity.y / 8, 0.40, 1), hard: true, heavy: true });
      }
      if (!wasGrounded && fighter.grounded && fighter.velocity.y < 0
        && fighter.special?.phase === 'fall') {
        specialPhase(fighter, 'land');
      }
      updateLeaves(fighter);
      fighter.wobble *= Math.exp(-STEP * 4.0);
    }
    const interrupted = clashes?.map(cancelSpecialClash).filter(Boolean);
    if (flySweeps) for (const fighter of fighters) processFlyContact(fighter, fighters[1 - fighter.id], flySweeps[fighter.id]);
    processSpecialContact(player, cpu);
    if (cpu) processSpecialContact(cpu, player);
    if (winner === null) {
      if (punchSweeps) processPunchSweeps(punchSweeps);
      processContacts();
    }
    for (const attempt of interrupted ?? []) attempt.cancelled = true;
    for (const fighter of fighters) {
      if (!fighter.timeLocked && winner === null) for (const arm of fighter.arms) {
        const attempt = arm.attackAttempt;
        if (arm.dashAttack !== 'strike' || !attempt?.dash || attempt.cancelled || time < attempt.nextTrail) continue;
        const tip = armTip(arm);
        const direction = from(tip.link.linvel());
        const start = attempt.nextTrail === arm.heldSince;
        attempt.nextTrail = time + DASH_ATTACK.trailInterval;
        if (!start && direction.lengthSq() < 1.4 ** 2) continue;
        reports.push({ type: start ? 'dash-punch-start' : 'dash-punch-trail', attackId: attempt.attackId,
          fighterId: fighter.id, point: from(tip.link.translation()), strength: clamp(direction.length() / 20, 0.2, 1),
          direction: direction.lengthSq() > 0.001 ? direction.normalize() : centerAimDirection(arm.aimYaw, arm.aimPitch) });
      }
      if (!fighter.timeLocked && ascending(fighter) && time - fighter.special.since + STEP >= SUPER_FLY_DURATION - 1e-8) {
        stopSuperFly(fighter);
        specialPhase(fighter, 'fall');
      }
    }
    return reports;
  }

  function advanceKnockout() {
    if (!knockout) return;
    for (const fighter of fighters) followTorso(fighter);
    world.step(events, hooks);
    events.drainCollisionEvents(() => {});
    for (const fighter of fighters) {
      updateLeaves(fighter);
      fighter.wobble *= Math.exp(-STEP * 4);
      fighter.landing *= Math.exp(-STEP * 14);
      fighter.grounded = false;
      for (const collider of fighter.hull) {
        world.contactPair(collider, floor, manifold => {
          if (manifold.numSolverContacts()) fighter.grounded = true;
        });
        if (fighter.grounded) break;
      }
    }
  }

  return {
    practice, fighters, step, advanceKnockout, gauges, techniques, get canActivateSpecial() { return canActivateSpecial(fighters[0]); },
    get specialIntro() { return specialIntro; }, get timeStop() { return timeStop; },
    beginSpecialIntro(yaw, pitch) { return beginSpecialIntro(yaw, pitch); },
    cancelDashInputs() { for (const fighter of fighters) fighter.dashGesture = { phase: 'single' }; },
    finishSpecialIntro() {
      if (!specialIntro?.frame().complete) return false;
      preparedSpecial = specialIntro;
      specialIntro = null;
      return true;
    },
    fillPracticeGauge() { return practice && winner === null && techniques.fill(); },
    get winner() { return winner; }, get knockout() { return knockout; }, get time() { return time; },
    free() { events.free(); world.free(); },
  };
}
