export const techniqueGaugeMax = technique => technique.gaugeMax ?? 8;
export const NORMAL_CHARGE = 1;
export const STRONG_CHARGE = 4;

export function chargeForContact({ type, strong, blocked, damage, force, largeKnockback, attackSize, special }) {
  const heavyHit = type === 'hit' && !blocked && (special || largeKnockback || damage >= 18 || force >= 11 || attackSize >= 1.30);
  return (type === 'guard' ? strong : heavyHit) ? STRONG_CHARGE : NORMAL_CHARGE;
}

export function createTechniqueGauge(technique) {
  const max = techniqueGaugeMax(technique);
  let charge = 0;
  const countedAttacks = new Set();
  return {
    max,
    get charge() { return charge; },
    get selected() { return charge === max ? technique : null; },
    chargeFromContact(contact) {
      if (countedAttacks.has(contact.attackId)) return;
      // Consume the attack ID even while full so it cannot recharge after activation.
      countedAttacks.add(contact.attackId);
      charge = Math.min(max, charge + chargeForContact(contact));
    },
    fill() {
      if (charge === max) return false;
      charge = max;
      return true;
    },
    spend() {
      if (charge !== max) return null;
      charge = 0;
      return technique;
    },
  };
}
