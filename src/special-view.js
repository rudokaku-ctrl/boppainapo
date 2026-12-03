import * as T from 'three';
import { armMesh, fadeShadow, pineapple, poseHolyFace, poseLeg, poseShadow, updateAura, updateHolyGlove, updateTube } from './fighter-model.js';

const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const smooth = t => t * t * (3 - 2 * t);
const poses = {
  impact: { lean: 0.13, twist: -0.38, bank: -0.08, crouch: 0.14, hands: [[-0.56, 1.29, -0.81], [0.76, 1.22, 0.02]], bend: 0.24, size: 1.53 },
  ultra: { lean: 0.29, twist: 0.12, bank: 0.04, crouch: 0.29, hands: [[-0.86, 0.68, -0.36], [0.82, 0.72, -0.36]], bend: 0.18, size: 1 },
  tackle: { lean: 0.42, twist: -0.20, bank: 0.08, crouch: 0.34, hands: [[-0.36, 0.95, -0.48], [0.73, 1.00, -0.32]], bend: 0.25, size: 1 },
  teleport: { lean: 0.12, twist: 0.37, bank: -0.15, crouch: 0.18, hands: [[-0.22, 1.59, -0.63], [0.65, 1.21, -0.50]], bend: 0.16, size: 1 },
  spin: { lean: -0.14, twist: -0.59, bank: 0.12, crouch: 0.16, hands: [[-0.71, 1.43, -0.39], [0.70, 1.27, -0.45]], bend: 0.16, size: 1 },
};

const vertexShader = `
  varying vec2 screen;
  void main() { screen = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }
`;

const fragmentShader = `
  varying vec2 screen;
  uniform vec3 ink, hue;
  uniform float time, kind, aspect;
  float band(float x, float width) { return 1.0 - smoothstep(width, width + .055, abs(fract(x) - .5)); }
  void main() {
    vec2 p = (screen - vec2(.5, .43)) * vec2(aspect, 1.0);
    float radius = length(p);
    float angle = atan(p.y, p.x);
    float pattern;
    if (kind < .5) {
      pattern = band(angle * 4.78 + .06 * sin(radius * 9.0 - time * 4.0), .08) *
        (.23 + .77 * band(radius * 4.0 + time * 3.8, .16));
    } else if (kind < 1.5) {
      pattern = band(p.x * 17.0 + floor(p.x * 23.0) * .11, .07) *
        band(p.y * 2.8 - time * (2.5 + .40 * sin(p.x * 37.0)), .21);
    } else if (kind < 2.5) {
      float lane = floor((p.y + p.x * .25) * 24.0);
      pattern = band((p.y + p.x * .25) * 24.0, .09) * band(p.x * 2.1 + time * 4.0 + lane * .48, .25);
    } else if (kind < 3.5) {
      pattern = band(angle * 2.39 - radius * 4.5 + time * 1.8, .13) * smoothstep(.12, .65, radius);
    } else {
      pattern = band(radius * 7.5 - time * 1.05, .045) * (.26 + .66 * band(angle * 3.82, .13));
    }
    float halo = exp(-radius * radius * 3.25);
    float grain = band(p.x * 110.0, .16) * band(p.y * 110.0, .16) * .035;
    gl_FragColor = vec4(mix(ink, hue, halo * .23 + pattern * (.32 + .23 * halo) + grain), 1.0);
    #include <colorspace_fragment>
  }
`;

export function createSpecialView() {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera();
  const uniforms = { ink: { value: new T.Color() }, hue: { value: new T.Color() }, time: { value: 0 },
    aspect: { value: 1 }, kind: { value: 0 } };
  const background = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, depthWrite: false,
  }));
  background.frustumCulled = false;
  background.renderOrder = -10;
  scene.add(background);
  const fill = new T.HemisphereLight(0xffffff, 0x7e528a, 1.55);
  const key = new T.DirectionalLight(0xffffff, 2.55);
  const rim = new T.DirectionalLight(0xffffff, 2.2);
  scene.add(fill, key, rim);

  const ringShape = new T.TorusGeometry(1, 0.017, 5, 48);
  const sparkShape = new T.OctahedronGeometry(1);
  const arrowShape = new T.BufferGeometry();
  arrowShape.setAttribute('position', new T.Float32BufferAttribute([
    -0.24, 0, 0.12, 0, 0, -0.18, 0, 0, -0.03,
     0.24, 0, 0.12, 0, 0, -0.03, 0, 0, -0.18,
  ], 3));
  const models = new Map();
  const origin = vec(), focus = vec(), offset = vec(), aim = new T.Matrix4();
  const targetRotation = new T.Quaternion(), start = new T.PerspectiveCamera();
  let active;

  function modelFor(character) {
    if (models.has(character.id)) return models.get(character.id);
    const group = new T.Group();
    const model = pineapple(group, character.palette);
    model.group = group;
    model.arms = [-1, 1].map(side => armMesh(group, character.palette, side, character.stats.armWidth));
    model.fx = new T.Group();
    group.add(model.fx);
    const glow = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false });
    model.glow = glow;
    model.rings = Array.from({ length: 3 }, () => new T.Mesh(ringShape, glow));
    model.sparks = Array.from({ length: 25 }, () => new T.Mesh(sparkShape, glow));
    model.fx.add(...model.rings, ...model.sparks);
    if (character.special.id === 'teleport') {
      model.shadowParts = [model.root, ...model.arms.flatMap(({ fist, tube }) => [fist, tube])];
      model.path = Array.from({ length: 3 }, () => new T.Mesh(arrowShape, glow.clone()));
      for (const arrow of model.path) arrow.material.side = T.DoubleSide;
      group.add(...model.path);
    }
    group.visible = false;
    scene.add(group);
    models.set(character.id, model);
    return model;
  }

  function animate(model, character, intro, frame, reduced) {
    const { root, fruit, crown, arms, eyes, brows, aura, shadowStyle } = model;
    const id = intro.technique.id;
    const pose = poses[id];
    const strength = smooth(frame.pose);
    const anticipation = Math.sin(Math.PI * frame.pose);
    const vibration = reduced ? 0 : Math.sin(frame.elapsed * 68) * strength;
    const [width, height, depth] = character.stats.size;
    root.position.y = -pose.crouch * strength + (id === 'ultra' ? smooth((Math.max(0, frame.pose - 0.72)) / 0.28) * 0.49 : 0);
    root.rotation.y = pose.twist * strength;
    fruit.rotation.set(pose.lean * strength * (id === 'ultra' ? 1 - 1.4 * frame.pose ** 3 : 1),
      0, pose.bank * strength + vibration * (id === 'tackle' ? 0.023 : 0.010));
    fruit.scale.set(width * (1 + pose.crouch * strength * 0.30), height * (1 - pose.crouch * strength * 0.23), depth);
    crown.rotation.x = -pose.lean * strength * 0.5 + vibration * 0.034;
    for (const [i, eye] of eyes.entries()) {
      eye.scale.y = 1 - strength * (id === 'impact' ? 0.29 : id === 'teleport' ? 0.25 : 0.14);
      brows[i].rotation.z = (i ? 1 : -1) * strength * (id === 'impact' ? 0.32 : 0.14);
    }
    if (id === 'spin') poseHolyFace(eyes, brows, strength);
    for (const [i, leg] of model.legs.entries()) poseLeg(leg, fruit, (i ? 1 : -1) * pose.crouch * strength * 0.68);
    if (shadowStyle) {
      poseShadow(shadowStyle, frame.elapsed, strength * 0.70, -0.70, strength);
      fadeShadow(shadowStyle, model.shadowParts, T.MathUtils.smoothstep(frame.pose, 0.38, 0.99) * 0.95);
    }
    updateAura(aura, frame.elapsed * (id === 'teleport' ? 1.9 : 1), false, id === 'teleport' || id === 'spin' ? strength : 0);
    root.updateMatrixWorld(true);
    model.group.updateMatrixWorld(true);
    for (const [i, arm] of arms.entries()) {
      const side = i ? 1 : -1;
      const shoulder = vec(side * 0.415, 1.50, -0.20);
      const hand = vec(side * 0.35, 1.28, -0.97 * character.stats.reach).lerp(vec(...pose.hands[i]), strength);
      for (const [j, point] of arm.points.entries()) {
        const t = j / (arm.points.length - 1);
        const flex = Math.sin(t * Math.PI) * pose.bend;
        point.copy(shoulder).lerp(hand, t);
        point.x += side * flex * strength;
        point.y -= flex * (0.54 + 0.4 * anticipation);
        fruit.localToWorld(point);
        model.group.worldToLocal(point);
      }
      updateTube(arm);
      arm.fist.scale.setScalar(arm.width * (id === 'impact' && i === 1 ? 1 + (pose.size - 1) * strength : 1));
      if (arm.holy) updateHolyGlove(arm, strength, frame.elapsed);
    }
    model.fx.position.copy(id === 'impact' ? arms[1].fist.position : vec(0, 1.08 * height, 0));
    const lightCharge = id === 'spin' ? 0.19 + strength * 0.48 : 0.36 + strength * 0.55;
    model.glow.opacity = lightCharge;
    const time = frame.elapsed;
    for (const [i, ring] of model.rings.entries()) {
      const cycle = (time * 1.4 + i / 3) % 1;
      const radius = id === 'impact' || id === 'teleport' ? 0.46 + (1 - cycle) * 0.93
        : id === 'spin' ? 0.66 + (1 - cycle) * 0.67 : 0.58 + cycle * 0.96;
      ring.scale.setScalar(radius);
      ring.rotation.set(id === 'impact' ? i * 0.82 + time : Math.PI / 2 + (id === 'spin' ? Math.sin(i + time) * 0.32 : 0),
        id === 'teleport' ? time * 1.8 + i : i * 0.9, 0);
      ring.position.set(id === 'tackle' ? (i - 1) * 0.42 : 0,
        id === 'ultra' ? cycle * 1.8 - 0.92 : id === 'spin' ? (i - 1) * 0.18 - 0.64 : 0, 0);
      ring.visible = id !== 'tackle' || i === 0;
    }
    for (const [i, spark] of model.sparks.entries()) {
      const angle = i * 2.4 + time * (id === 'teleport' ? -3.3 : 1.25);
      const cycle = (i * 0.123 + time * 1.44) % 1;
      const radius = id === 'impact' || id === 'teleport' ? 1.95 * (1 - cycle) + 0.24
        : id === 'spin' ? 0.47 + (1 - cycle) * 1.21 : 1.04 + cycle * 0.48;
      spark.position.set(Math.cos(angle) * radius, id === 'ultra' ? cycle * 3.4 - 1.46 : Math.sin(i * 3.7) * 1.02,
        Math.sin(angle) * radius);
      if (id === 'tackle') spark.position.set(Math.sin(i * 2.4) * 2.35, (i % 5) * 0.38 - 0.69, 2.7 - cycle * 5.4);
      spark.scale.set(0.034 + cycle * 0.056, id === 'ultra' ? 0.23 : 0.07 + cycle * 0.055, 0.049);
      spark.rotation.set(angle, i, id === 'ultra' ? 0 : angle);
    }
    model.group.scale.setScalar(id === 'teleport' ? 1 - 0.12 * strength : 1);
    for (const [i, arrow] of (model.path ?? []).entries()) {
      const pulse = reduced ? 0.65 : 0.64 + 0.26 * Math.sin(time * 9.0 - i * 0.85);
      arrow.material.color.setHex(intro.style.light);
      arrow.material.opacity = pulse * strength;
      arrow.position.set(0, 0.04 + i * 0.12, -0.69 - i * 0.40);
      arrow.scale.setScalar(1 + 0.23 * i);
    }
  }

  function draw(renderer, normal, battle, fighter, intro, frame, reduced) {
    const { character } = fighter;
    const { style } = intro;
    if (active !== intro) {
      active = intro;
      start.copy(normal, false);
      origin.copy(fighter.body.translation());
      origin.y -= 0.86 * character.stats.size[1];
    }
    const model = modelFor(character);
    model.group.position.copy(origin);
    model.group.rotation.y = intro.yaw;
    const aspect = normal.aspect;
    const distance = Math.max(intro.technique.id === 'ultra' ? 5.56 : 5.04, 4.02 / Math.max(aspect, 0.57));
    const angle = intro.yaw + style.angle + (reduced ? 0 : (frame.pose - 0.5) * 0.19);
    focus.copy(origin).add(vec(0, (intro.technique.id === 'ultra' ? 1.76 : 1.60) * character.stats.size[1], 0));
    offset.set(-Math.sin(angle) * distance, style.lift * distance + 0.36, -Math.cos(angle) * distance).add(focus);
    targetRotation.setFromRotationMatrix(aim.lookAt(offset, focus, T.Object3D.DEFAULT_UP));
    camera.position.copy(start.position).lerp(offset, frame.mix);
    camera.quaternion.copy(start.quaternion).slerp(targetRotation, frame.mix);
    camera.fov = T.MathUtils.lerp(start.fov, 45, frame.mix);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    if (!frame.isolated) {
      renderer.render(battle, camera);
      return;
    }
    uniforms.ink.value.setHex(style.ink);
    uniforms.hue.value.setHex(style.color);
    uniforms.kind.value = Object.keys(poses).indexOf(intro.technique.id);
    uniforms.time.value = reduced ? frame.pose * 0.4 : frame.elapsed;
    uniforms.aspect.value = aspect;
    key.color.setHex(style.light);
    key.intensity = intro.technique.id === 'teleport' ? 0.84 * (1 - 0.67 * frame.pose) : 2.4;
    key.position.copy(origin).add(vec(-4, 7, -3));
    rim.color.setHex(style.color);
    rim.position.copy(origin).add(vec(4, 2.6, 4));
    fill.intensity = intro.technique.id === 'teleport' ? 1.12 - 0.62 * frame.pose : 1.62;
    model.glow.color.setHex(style.color);
    animate(model, character, intro, frame, reduced);
    model.group.visible = true;
    renderer.render(scene, camera);
    model.group.visible = false;
  }

  return { draw, reset() { active = null; } };
}
