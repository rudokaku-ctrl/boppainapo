export const GAUGE_MAX = 3;

export function createTechniqueGauge(technique) {
  let charge = 0;
  return {
    get charge() { return charge; },
    get selected() { return charge === GAUGE_MAX ? technique : null; },
    chargeShield() {
      charge = Math.min(GAUGE_MAX, charge + 1);
    },
    fill() {
      if (charge === GAUGE_MAX) return false;
      charge = GAUGE_MAX;
      return true;
    },
    spend() {
      if (charge !== GAUGE_MAX) return null;
      charge = 0;
      return technique;
    },
  };
}
