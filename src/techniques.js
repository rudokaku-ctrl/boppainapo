export const GAUGE_MAX = 3;

export function createTechniqueGauge(technique) {
  let charge = 0;
  let selected = null;
  return {
    get charge() { return charge; },
    get selected() { return selected; },
    chargeShield() {
      if (charge === GAUGE_MAX) return;
      charge++;
      if (charge === GAUGE_MAX) selected = technique;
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
