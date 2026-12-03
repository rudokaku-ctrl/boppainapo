export const GAUGE_MAX = 8;
export const NORMAL_CHARGE = 1;
export const STRONG_CHARGE = 4;

export function chargeForContact({ type, blocked, damage, force, largeKnockback, attackSize, special }) {
  const strong = type === 'hit' && !blocked && (special || largeKnockback || damage >= 18 || force >= 11 || attackSize >= 1.30);
  return strong ? STRONG_CHARGE : NORMAL_CHARGE;
}

export function createTechniqueGauge(technique) {
  let charge = 0;
  const countedAttacks = new Set();
  return {
    get charge() { return charge; },
    get selected() { return charge === GAUGE_MAX ? technique : null; },
    chargeFromContact(contact) {
      if (countedAttacks.has(contact.attackId)) return;
      // Consume the attack ID even while full so it cannot recharge after activation.
      countedAttacks.add(contact.attackId);
      charge = Math.min(GAUGE_MAX, charge + chargeForContact(contact));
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
