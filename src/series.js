export const SETS_TO_WIN = 3;

export function createSeries() {
  const scores = [0, 0];
  let setNumber = 1;
  let setWinner = null;
  let winner = null;
  return {
    scores,
    get setNumber() { return setNumber; },
    get setWinner() { return setWinner; },
    get winner() { return winner; },
    finishSet(fighter) {
      if (setWinner !== null || winner !== null) return false;
      setWinner = fighter;
      if (++scores[fighter] === SETS_TO_WIN) winner = fighter;
      return true;
    },
    nextSet() {
      if (setWinner === null || winner !== null) return false;
      setWinner = null;
      setNumber++;
      return true;
    },
  };
}
