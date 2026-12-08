const baseline = { size: [1, 1, 1], reach: 1, armWidth: 1, maxHp: 100, power: 1, knockback: 1,
  weight: 1, resistance: 1, move: 1, grip: 1, releaseGrip: 1, response: 1, air: 1, extensionSpeed: 1,
  returnSpeed: 1, armSpeedLimit: 30, armTurnRate: 13, armDamping: 1 };

const fighter = (id, name, type, palette, accent, special, stats = {}) => ({
  id, name, type, palette, accent, special, stats: { ...baseline, ...stats },
});

export const CHARACTERS = [
  fighter('yellow-piner', 'イエロパイナー', 'バランス型', 0, '#ffe14c',
    { id: 'impact', name: 'ビッグインパクト', icon: '✦', gaugeMax: 4,
      clash: { enabled: true, windup: 0.27, start: 0, duration: 0.47, angle: 57, stun: 0.29, push: 1.5,
        allowHit: false, color: 0xffc354, tone: 540 } }),
  fighter('green-pple', 'グリンップル', '遠距離型', 2, '#a5f371',
    { id: 'fly', name: 'スーパーフライ', icon: '↑', grounded: true, clash: { enabled: false },
      spinRate: Math.PI * 3.2, damage: 22, launchPower: 0.36, guardForce: 16.5, invulnerable: true },
    { size: [0.79, 1.13, 0.83], reach: 1.29, armWidth: 0.79, maxHp: 115, power: 0.78, normalKnockback: 0.42,
      weight: 0.88, resistance: 0.92, move: 0.98, grip: 0.72, response: 0.93, air: 1.15,
      extensionSpeed: 0.87, returnSpeed: 1.23, singleHit: true, armSpeedLimit: 18, armTurnRate: 9, armDamping: 1.32 }),
  fighter('red-palun', 'レッドパルン', '重量型', 3, '#ff8679',
    { id: 'tackle', name: 'ウルトラタックル', icon: '»', grounded: true,
      guardPierce: 1, guardAngle: 52, guardForce: 20,
      clash: { enabled: true, windup: 0.30, start: 0, duration: 0.53, angle: 55, stun: 0.32, push: 1.2,
        allowHit: false, color: 0xff8755, tone: 420 } },
    { size: [1.22, 1.15, 1.16], reach: 1.02, armWidth: 1.16, power: 1.26, knockback: 1.20,
      weight: 1.34, resistance: 1.33, move: 0.78, grip: 1.02, response: 0.78, air: 0.75, armTurnRate: 10 }),
  fighter('black-papo', 'ブラックパポー', 'アサシン型', 4, '#d6a2ff',
    { id: 'teleport', name: 'ハイパーテレポート', icon: '◆', clash: { enabled: false } },
    { size: [0.85, 0.88, 0.87], reach: 0.95, armWidth: 0.88, power: 0.86, weight: 0.79,
      resistance: 0.84, move: 1.24, grip: 1.02, releaseGrip: 1.38, response: 1.23, air: 1.55, armTurnRate: 16 }),
  fighter('white-nappoi', 'ホワイトナッポイ', '近距離型', 5, '#fff3bb',
    { id: 'spin', name: 'ネオクルリン', icon: '↻', grounded: true,
      clash: { enabled: true, windup: 0.28, start: 0, duration: 0.59, angle: 60, stun: 0.27, push: 1.45,
        allowHit: false, color: 0xffe9a2, tone: 650 } },
    { size: [0.98, 0.96, 0.98], reach: 0.74, armWidth: 1.03, power: 1.18, knockback: 1.03,
      weight: 0.98, resistance: 0.99, move: 1.08, grip: 1.05, response: 1.28, air: 1.06 }),
];

export const DEFAULT_CHARACTER = CHARACTERS[0];
export const CPU_CHARACTER = { ...DEFAULT_CHARACTER, palette: 1 };
