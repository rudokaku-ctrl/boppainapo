export const GAUGE_MAX = 3;

export const CARDS = [
  { id: 'grip', name: '床を掴む', hint: '床を狙って腕を伸ばし、拳で床を掴む' },
  { id: 'land', name: 'ジャンプ着地', hint: '通常ジャンプをして着地する' },
  { id: 'hit', name: '拳を当てる', hint: '通常の拳で相手にダメージを与える' },
];

export const SPECIALS = [
  { id: 'ultra', name: 'ウルトラジャンプ', hint: 'その場で高くジャンプ。接地中に発動' },
  { id: 'impact', name: 'ビッグインパクト', hint: '右腕を溜め、巨大な拳を右へ放つ' },
  { id: 'tackle', name: 'スーパータックル', hint: '視点の方向へ突進。ガード貫通。接地中に発動' },
];

const CARD_SECONDS = 10;

export function createTechniqueGauge({ practice }) {
  const state = { charge: 0, card: null, result: null };
  function resolve(result, time) {
    if (!state.card) return false;
    if (result === 'success') state.charge = Math.min(GAUGE_MAX, state.charge + 1);
    state.result = { name: state.card.name, type: result, until: time + 2 };
    state.card = null;
    return true;
  }
  return {
    get charge() { return state.charge; },
    get card() { return state.card; },
    get result() { return state.result; },
    start(id, time) {
      if (state.card || state.charge === GAUGE_MAX || (practice && id === 'hit')) return false;
      const card = CARDS.find(option => option.id === id);
      if (!card) return false;
      state.card = { ...card, startedAt: time, deadline: time + CARD_SECONDS };
      state.result = null;
      return true;
    },
    cancel(time) { return resolve('cancelled', time); },
    tick(time) {
      if (state.card && time >= state.card.deadline) resolve('failed', time);
      if (state.result && time >= state.result.until) state.result = null;
    },
    record(id, time, actionStartedAt = time) {
      if (state.card?.id === id && actionStartedAt >= state.card.startedAt && time < state.card.deadline) {
        resolve('success', time);
      }
    },
    spend() {
      if (state.charge !== GAUGE_MAX) return false;
      state.charge = 0;
      state.result = null;
      return true;
    },
  };
}
