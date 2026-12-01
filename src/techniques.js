export const GAUGE_MAX = 3;

const SPECIALS = [
  { id: 'ultra', name: 'ウルトラジャンプ', icon: '↑', grounded: true },
  { id: 'impact', name: 'ビッグインパクト', icon: '✦', grounded: false },
  { id: 'tackle', name: 'スーパータックル', icon: '»', grounded: true },
];

export function createTechniqueGauge(random) {
  let charge = 0;
  let selected = null;
  return {
    get charge() { return charge; },
    get selected() { return selected; },
    chargeShield() {
      if (charge === GAUGE_MAX) return;
      charge++;
      if (charge === GAUGE_MAX) selected = SPECIALS[Math.floor(random() * SPECIALS.length)];
    },
    spend() {
      if (!selected) return null;
      const move = selected;
      charge = 0;
      selected = null;
      return move;
    },
  };
}
