import { canAimFighter, canControlFighter, newMatch, preparePhysics, STEP } from './physics.js';
import { createView } from './visuals.js';
import { clampViewPitch, GAME_KEYS, readControls } from './input.js';
import { bindTouchPad, createTouchInput, isTouchPointer } from './touch.js';
import { createDisplay } from './display.js';
import { GAUGE_MAX } from './techniques.js';
import { CHARACTERS, DEFAULT_CHARACTER } from './characters.js';
import { createSeries } from './series.js';
import { createKnockoutReplay } from './knockout.js';
import { createVictory } from './victory.js';

const select = id => document.getElementById(id);
const game = select('game');
const canvas = select('arena');
const touchSurface = select('touch-controls');
const touchPause = select('touch-pause');
const touchSpecial = select('touch-special');
const specialIcon = select('special-icon');
const specialButtonText = select('special-button-text');
const overlay = select('overlay');
const primary = select('primary');
const practiceStart = select('practice-start');
const practiceIndicator = select('practice-indicator');
const selection = select('character-select');
const roster = select('character-roster');
const characterStage = select('character-stage');
const selectStart = select('select-start');
const secondary = select('secondary');
const restart = select('restart');
const chooseAgain = select('choose-again');
const victoryTitle = select('victory-title');
const victoryScore = select('victory-score');
const displayMode = select('display-mode');
const rotatePrompt = select('rotate-prompt');
const landscape = window.matchMedia('(orientation: landscape)');
const display = createDisplay(game);
let wasFullscreen = display.active();
let rotationBlocked = false;
const headline = select('headline');
const subtitle = select('subtitle');
const status = select('status');
const flashElement = select('flash');
const specialVeil = select('special-veil');
const specialTitle = select('special-title');
const callout = select('callout');
const koPresentation = select('ko-presentation');
const koResult = select('ko-result');
const replayAngle = select('replay-angle');
const setResult = select('set-result');
const setScore = select('set-score');
const setNumber = select('set-number');
const keys = new Set();
const buttons = [false, false];
const look = { yaw: 0, pitch: 0 };
let match, view, audio, screen = 'title', starting = false, leaving = false, fallback = false;
let timeBank = 0, previousFrame = 0, shake = 0, flash = 0, callUntil = 0, roundIntro = 0;
let series = createSeries(), knockoutReplay = null, victory = null;
let selectedCharacter = null;
let selectingPractice = false;
let previewAge = 0;
const primaryPointer = window.matchMedia('(pointer: coarse)');
let touchMode = primaryPointer.matches;
const touch = createTouchInput();
const touchPad = bindTouchPad(touchSurface, touch, () => touchMode && canPlay());
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const controls = {
  hud: select('hud'), reticle: select('reticle'), grips: select('grips'),
  bars: [select('bar-you'), select('bar-cpu')],
  hp: [select('hp-you'), select('hp-cpu')],
  reach: [select('reach-left'), select('reach-right')],
};

const techniqueViews = ['自分', 'CPU'].map((name, i) => {
  const hud = select('technique-template').content.firstElementChild.cloneNode(true);
  const meter = hud.querySelector('.special-meter');
  const segments = Array.from({ length: GAUGE_MAX }, () => document.createElement('i'));
  meter.setAttribute('aria-label', `${name}のスペシャル技ゲージ`);
  meter.setAttribute('aria-valuemax', GAUGE_MAX);
  meter.append(...segments);
  select(i ? 'cpu-technique-slot' : 'player-technique-slot').append(hud);
  return { hud, meter, segments, count: hud.querySelector('.technique-count'), status: hud.querySelector('.technique-status') };
});
const specialPhaseText = { strike: '攻撃', return: '拳を戻す', reset: '右腕を戻す', rise: 'ジャンプ',
  land: '着地', dash: '突進', recover: '復帰', warp: '転移', spin: '回転攻撃' };

function syncControlVisibility() {
  game.classList.toggle('is-touch', touchMode);
  const playing = screen === 'play';
  const regular = playing && !match?.specialIntro && !knockoutReplay;
  controls.hud.hidden = !['play', 'pause'].includes(screen) || !match || match.practice || Boolean(match.specialIntro);
  practiceIndicator.hidden = !regular || !match?.practice;
  controls.grips.hidden = !regular || touchMode;
  touchSurface.hidden = touchPause.hidden = touchSpecial.hidden = !regular || !touchMode || rotationBlocked;
  techniqueViews[0].hud.hidden = match?.practice ? !regular || rotationBlocked : controls.hud.hidden;
  techniqueViews[1].hud.hidden = controls.hud.hidden;
  if (!regular) controls.reticle.hidden = true;
}

function setTouchMode(value) {
  if (touchMode === value) return;
  touchMode = value;
  touchPad.clear();
  syncOrientation();
  if (touchMode && document.pointerLockElement === canvas) document.exitPointerLock();
}

function canPlay() {
  return screen === 'play' && !rotationBlocked && match.winner === null && !match.specialIntro
    && canControlFighter(match.fighters[0]);
}

function syncOrientation() {
  const blocked = touchMode && ['play', 'replay', 'victory'].includes(screen) && !landscape.matches;
  if (rotationBlocked !== blocked) {
    rotationBlocked = blocked;
    clearInput();
    timeBank = 0;
    touch.setLocked(!canPlay());
  }
  rotatePrompt.hidden = !blocked;
  game.toggleAttribute('data-portrait-blocked', blocked);
  syncControlVisibility();
}

function syncDisplayLabel() {
  displayMode.textContent = display.active() || (screen === 'title' && display.preferred)
    ? 'ウィンドウ表示を使う' : 'フルスクリーンにする';
}

async function changeDisplay() {
  displayMode.disabled = true;
  const windowed = display.active() || (screen === 'title' && display.preferred);
  display.prefer(!windowed);
  const changed = windowed ? await display.exit() : await display.enter(touchMode);
  if (!changed) status.textContent = 'このブラウザでは通常表示でプレイできます。';
  syncDisplayLabel();
  displayMode.disabled = false;
}

function handleFullscreenChange() {
  const full = display.active();
  if (wasFullscreen && !full && !touchMode && screen === 'play' && !starting) show('pause');
  if (full && touchMode && !document.fullscreenElement) void display.lockLandscape();
  wasFullscreen = full;
  syncDisplayLabel();
}

function turn(dx, dy, yawRate, pitchRate) {
  look.yaw -= dx * yawRate;
  look.pitch = clampViewPitch(look.pitch - dy * pitchRate);
}

function sound(type, strength) {
  if (!audio || audio.state !== 'running') return;
  const start = audio.currentTime;
  const osc = audio.createOscillator();
  const volume = audio.createGain();
  const guard = type === 'guard';
  osc.type = guard ? 'triangle' : 'sine';
  osc.frequency.setValueAtTime(guard ? 420 : 178 + strength * 100, start);
  osc.frequency.exponentialRampToValueAtTime(guard ? 190 : 56, start + 0.11);
  volume.gain.setValueAtTime(0.04 + strength * 0.11, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
  osc.connect(volume).connect(audio.destination);
  osc.start(start);
  osc.stop(start + 0.18);
}

function introSound({ style }, strong = false) {
  if (!audio || audio.state !== 'running') return;
  for (const [i, frequency] of style.notes.entries()) {
    const start = audio.currentTime + i * (strong ? 0.03 : 0.065);
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.type = style.wave;
    oscillator.frequency.setValueAtTime(frequency * (strong ? 1.12 : 0.85), start);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * (strong ? 0.74 : 1.22), start + 0.19);
    volume.gain.setValueAtTime(0.001, start);
    volume.gain.exponentialRampToValueAtTime(strong ? 0.068 : 0.044, start + 0.035);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.23);
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.24);
  }
}

function hideSpecialIntro() {
  game.removeAttribute('data-intro');
  specialVeil.hidden = specialTitle.hidden = true;
}

function clearInput() {
  keys.clear();
  buttons.fill(false);
  touchPad.clear();
}

function newRound(practice = false, character = DEFAULT_CHARACTER, keepSeries = false) {
  match?.free();
  match = newMatch(Math.random, { practice, character });
  if (!keepSeries) series = createSeries();
  knockoutReplay = null;
  victory = null;
  victoryTitle.hidden = true;
  koPresentation.hidden = koResult.hidden = true;
  select(practice ? 'practice-technique-slot' : 'player-technique-slot').append(techniqueViews[0].hud);
  updateSetScore();
  hideSpecialIntro();
  select('player-name').textContent = character.name;
  view.reset();
  look.yaw = look.pitch = 0;
  shake = flash = timeBank = callUntil = 0;
  flashElement.style.opacity = '0';
  callout.textContent = '';
  clearInput();
  roundIntro = 2.7;
}

function show(next) {
  screen = next;
  overlay.hidden = ['play', 'select', 'replay', 'victory'].includes(next);
  overlay.dataset.screen = next;
  selection.hidden = next !== 'select';
  game.toggleAttribute('data-selecting', next === 'select');
  if (next !== 'victory' && next !== 'result') victoryTitle.hidden = true;
  practiceStart.hidden = next !== 'title';
  controls.reticle.hidden = next !== 'play';
  syncOrientation();
  touch.setLocked(!canPlay());
  syncDisplayLabel();
  displayMode.hidden = next === 'result';
  restart.hidden = next !== 'pause';
  chooseAgain.hidden = next !== 'result';
  if (next === 'play') {
    primary.blur();
    practiceStart.blur();
    renderTechniques();
    return;
  }
  clearInput();
  if (next !== 'replay' && document.pointerLockElement === canvas) document.exitPointerLock();
  callout.textContent = '';
  status.textContent = '';
  if (next === 'select' || next === 'replay' || next === 'victory') return;
  secondary.hidden = next === 'title';
  secondary.textContent = next === 'result' ? 'タイトルへ' : '終了';
  select('controls').hidden = select('touch-guide').hidden = next === 'result';
  select('landscape-hint').hidden = next === 'result';
  if (next === 'title') {
    headline.replaceChildren(...['ボッ', 'パイナポー！'].map(text => {
      const span = document.createElement('span');
      span.textContent = text;
      return span;
    }));
    subtitle.textContent = '伸ばして、振って、パインを飛ばせ。';
    primary.textContent = 'ゲームスタート';
  } else if (next === 'pause') {
    headline.textContent = 'ポーズ';
    subtitle.textContent = 'リングに戻る準備はいい？';
    primary.textContent = match.practice ? 'テストプレイに戻る' : '対戦に戻る';
  } else {
    primary.textContent = '再戦';
  }
}

function syncStartButtons() {
  primary.disabled = practiceStart.disabled = restart.disabled = starting || leaving;
  selectStart.disabled = !selectedCharacter || starting || leaving;
}

function openSelection(practice) {
  if (starting || leaving || !match) return;
  selectedCharacter = null;
  selectingPractice = practice;
  previewAge = 0;
  showCharacterDetails(DEFAULT_CHARACTER);
  select('select-mode').textContent = practice ? 'テストプレイ' : '対戦';
  selectStart.textContent = practice ? 'テストプレイ開始' : '対戦開始';
  for (const slot of roster.children) slot.setAttribute('aria-pressed', 'false');
  show('select');
  syncStartButtons();
  roster.firstElementChild?.focus({ preventScroll: true });
}

function showCharacterDetails(character) {
  select('selected-name').textContent = character.name;
  select('selected-type').textContent = character.type;
  select('selected-technique').textContent = `${character.special.icon} ${character.special.name}`;
  selection.style.setProperty('--fighter-accent', character.accent);
}

function populateRoster() {
  roster.replaceChildren(...CHARACTERS.map(character => {
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.className = 'character-slot';
    slot.style.setProperty('--slot-accent', character.accent);
    slot.setAttribute('aria-pressed', 'false');
    const image = document.createElement('img');
    image.src = view.portrait(character);
    image.alt = '';
    const name = document.createElement('span');
    name.textContent = character.name;
    slot.append(image, name);
    slot.addEventListener('click', () => {
      if (starting) return;
      selectedCharacter = character;
      showCharacterDetails(character);
      previewAge = 0;
      for (const other of roster.children) other.setAttribute('aria-pressed', String(other === slot));
      syncStartButtons();
    });
    return slot;
  }));
}

async function startFromClick({ reset = false, practice = match?.practice ?? false,
  character = match?.fighters[0].character ?? DEFAULT_CHARACTER } = {}) {
  if (starting || leaving || !match) return;
  starting = true;
  syncStartButtons();
  status.textContent = '';
  try {
    const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
    if (AudioContextClass) {
      audio ??= new AudioContextClass();
      audio.resume().catch(() => {});
    }
  } catch {
    // The game remains playable without audio.
  }

  fallback = false;
  const fresh = reset || screen !== 'pause';
  // Start both browser requests in this click, before fullscreen consumes activation.
  const capture = touchMode ? null : lockPointer().catch(() => { fallback = true; });
  if (fresh && display.preferred) void display.enter(touchMode);
  else if (touchMode) void display.lockLandscape();
  if (fresh) newRound(practice, character);
  show('play');
  await capture;
  starting = false;
  syncStartButtons();
}

function lockPointer() {
  if (document.pointerLockElement === canvas) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    function finish(error) {
      clearTimeout(timer);
      document.removeEventListener('pointerlockchange', changed);
      document.removeEventListener('pointerlockerror', failed);
      if (error) reject(error);
      else resolve();
    }
    const changed = () => finish(document.pointerLockElement === canvas ? undefined : new Error('Pointer unlocked'));
    const failed = () => finish(new Error('Pointer lock denied'));
    document.addEventListener('pointerlockchange', changed);
    document.addEventListener('pointerlockerror', failed);
    timer = setTimeout(failed, 900);
    try {
      canvas.requestPointerLock()?.catch(failed);
    } catch {
      failed();
    }
  });
}

game.addEventListener('pointerdown', event => {
  if (isTouchPointer(event)) setTouchMode(true);
  else if (event.pointerType === 'mouse' && screen !== 'play') setTouchMode(false);
}, { capture: true });
primaryPointer.addEventListener('change', event => {
  if (screen !== 'play') setTouchMode(event.matches);
});
landscape.addEventListener('change', () => {
  if (touchMode) touchPad.clear();
  syncOrientation();
});
document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
displayMode.addEventListener('click', changeDisplay);
touchPause.addEventListener('click', () => { if (screen === 'play') show('pause'); });
primary.addEventListener('click', () => {
  if (screen === 'title') openSelection(false);
  else void startFromClick();
});
chooseAgain.addEventListener('click', () => openSelection(false));
practiceStart.addEventListener('click', () => openSelection(true));
select('select-back').addEventListener('click', () => {
  if (starting) return;
  show('title');
  (selectingPractice ? practiceStart : primary).focus({ preventScroll: true });
});
selectStart.addEventListener('click', () => {
  if (!selectedCharacter || starting || screen !== 'select') return;
  if (!reducedMotion.matches) {
    game.classList.add('selection-confirmed');
    game.addEventListener('animationend', () => game.classList.remove('selection-confirmed'), { once: true });
  }
  selectStart.blur();
  void startFromClick({ practice: selectingPractice, character: selectedCharacter });
});
restart.addEventListener('click', () => { void startFromClick({ reset: true }); });
async function quitMatch() {
  leaving = true;
  syncStartButtons();
  newRound();
  for (let n = 0; n < 48; n++) match.step(readControls(keys, buttons, look.yaw, look.pitch), false);
  show('title');
  await display.exit();
  leaving = false;
  syncDisplayLabel();
  syncStartButtons();
}
secondary.addEventListener('click', quitMatch);
select('rotate-exit').addEventListener('click', quitMatch);
touchSpecial.addEventListener('click', useSpecialControl);
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) fallback = false;
  else if (screen === 'play' && !touchMode && !fallback && !starting) show('pause');
});
window.addEventListener('blur', () => {
  if (screen === 'play' && !rotationBlocked && !starting) show('pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'play' && !rotationBlocked && !starting) show('pause');
});
document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && screen === 'select') {
    event.preventDefault();
    select('select-back').click();
  }
  if (event.code === 'Escape' && screen === 'play' && !rotationBlocked) {
    event.preventDefault();
    show('pause');
  }
  if (screen !== 'play' || !GAME_KEYS.has(event.code) || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (match.specialIntro) return;
  if (event.code === 'Space') {
    if (!event.repeat) useSpecialControl();
    return;
  }
  keys.add(event.code);
});
document.addEventListener('keyup', event => keys.delete(event.code));
const buttonIndex = button => button === 0 ? 0 : button === 2 ? 1 : -1;
canvas.addEventListener('mousedown', event => {
  const index = buttonIndex(event.button);
  if (!touchMode && !event.sourceCapabilities?.firesTouchEvents && screen === 'play' && !match.specialIntro && index >= 0) {
    event.preventDefault();
    buttons[index] = true;
  }
});
window.addEventListener('mouseup', event => {
  const index = buttonIndex(event.button);
  if (index >= 0) buttons[index] = false;
});
document.addEventListener('mousemove', event => {
  if (touchMode || !canPlay() || !canAimFighter(match.fighters[0]) || (!fallback && document.pointerLockElement !== canvas)) return;
  if (fallback && event.target !== canvas) return;
  turn(Math.max(-260, Math.min(260, event.movementX)), event.movementY, 0.0032, 0.0028);
});
canvas.addEventListener('contextmenu', event => event.preventDefault());

function useSpecialControl() {
  if (!canPlay()) return;
  if (match.fillPracticeGauge()) {
    renderTechniques();
    return;
  }
  if (!match.beginSpecialIntro(look.yaw, look.pitch)) return;
  syncSpecialIntro();
}

function syncSpecialIntro() {
  const intro = match.specialIntro;
  game.dataset.intro = intro.technique.id;
  specialTitle.textContent = intro.technique.name;
  clearInput();
  touch.setLocked(true);
  syncControlVisibility();
  renderTechniques();
}

function renderTechniques() {
  const { charge, selected } = match.techniques;
  const active = match.fighters[0].special;
  for (const [i, gauge] of match.gauges.entries()) {
    const technique = techniqueViews[i];
    const count = `${gauge.charge} / ${GAUGE_MAX}`;
    if (technique.count.textContent !== count) {
      technique.count.textContent = count;
      technique.meter.setAttribute('aria-valuenow', gauge.charge);
      technique.segments.forEach((segment, index) => segment.toggleAttribute('data-filled', index < gauge.charge));
    }
    technique.hud.toggleAttribute('data-ready', Boolean(gauge.selected));
  }
  const cpuGauge = match.gauges[1];
  const cpuMove = match.fighters[1]?.special;
  const cpuStatus = screen === 'result' ? '' : cpuMove?.name ?? (cpuGauge?.selected ? `${cpuGauge.selected.name}　準備完了` : '');
  const enemyStatus = techniqueViews[1].status;
  if (enemyStatus.textContent !== cpuStatus) enemyStatus.textContent = cpuStatus;

  const playable = canPlay();
  const ready = playable && match.canActivateSpecial;
  const chargeable = playable && match.practice && charge < GAUGE_MAX;
  touchSpecial.disabled = !ready && !chargeable;
  touchSpecial.toggleAttribute('data-charge', chargeable);
  const icon = match.fighters[0].character.special.icon;
  if (specialIcon.textContent !== icon) specialIcon.textContent = icon;
  const buttonText = chargeable ? 'チャージ' : 'スペシャル';
  if (specialButtonText.textContent !== buttonText) specialButtonText.textContent = buttonText;
  const label = chargeable ? 'スペシャル技ゲージをチャージ' : selected ? `スペシャル技、${selected.name}` : 'スペシャル技';
  if (touchSpecial.getAttribute('aria-label') !== label) touchSpecial.setAttribute('aria-label', label);
  if (active) game.dataset.special = active.id;
  else if (game.hasAttribute('data-special')) delete game.dataset.special;

  let message = '';
  if (screen === 'result') message = '';
  else if (active) message = `${active.name}　${specialPhaseText[active.phase]}`;
  else if (selected) {
    const prompt = ready ? (touchMode ? '発動可能' : 'Spaceで発動')
      : match.fighters[0].phase === 'ready' ? '着地後に発動' : '復帰後に発動';
    message = `${selected.name}　${prompt}`;
  } else if (chargeable) message = touchMode ? '中央ボタンでゲージを充填' : 'Spaceでゲージを充填';
  const playerStatus = techniqueViews[0].status;
  if (playerStatus.textContent !== message) playerStatus.textContent = message;
}

function updateSetScore() {
  setScore.textContent = series.scores.join(' – ');
  setScore.setAttribute('aria-label', `獲得セット数 自分 ${series.scores[0]}、CPU ${series.scores[1]}`);
  setNumber.textContent = `セット ${series.setNumber}`;
}

function updateHud() {
  for (const fighter of match.fighters) {
    controls.bars[fighter.id].style.width = fighter.hp + '%';
    controls.hp[fighter.id].textContent = Math.ceil(fighter.hp);
  }
  match.fighters[0].arms.forEach((arm, i) => {
    controls.reach[i].style.width = arm.extension * 100 + '%';
    controls.reach[i].closest('.grip').toggleAttribute('data-planted', arm.planted);
  });
}

function updateMatch() {
  const input = readControls(keys, buttons, look.yaw, look.pitch);
  if (touchMode) {
    const touched = touch.held();
    input.held = input.held.map((held, index) => held || touched[index]);
  }
  for (const report of match.step(input)) {
    if (report.type === 'reorient') {
      look.yaw = report.yaw;
      look.pitch = 0;
      touch.consumeLook();
      continue;
    }
    if (report.type === 'hit' && match.fighters[report.attacker]?.character.id === 'red-palun') {
      view.burst({ ...report, heavy: true });
    } else view.burst(report);
    if (report.type === 'special' && report.attack === 'teleport' && report.phase === 'warp') flash = Math.max(flash, 0.28);
    if (report.type === 'special' && report.strength > 0.8) {
      sound('guard', 0.74);
      shake = Math.max(shake, 0.48);
    }
    if (report.type === 'wall') {
      sound('hit', report.strength);
      if (report.largeKnockback) shake = Math.max(shake, report.strength * 0.64);
    }
    if (report.type !== 'hit' && report.type !== 'guard') continue;
    sound(report.type, report.strength);
    if (report.defender === 0 && report.type === 'hit' && !report.largeKnockback) shake = 0;
    else if (report.type === 'guard' || report.largeKnockback) {
      shake = Math.max(shake, report.strength * (report.defender === 0 ? 1 : 0.48));
    }
    if (report.type === 'hit' && report.defender === 0) flash = Math.max(flash, 0.37 + report.strength * 0.42);
    if (report.type === 'hit' && report.blocked) continue;
    const guard = report.type === 'guard';
    callout.classList.toggle('small', guard);
    callout.textContent = report.piercesGuard ? 'ガード貫通!' : guard ? 'GUARD' : report.launched ? 'BOP!' : 'HIT!';
    callUntil = match.time + 0.27;
  }
  if (match.knockout) {
    knockoutReplay = createKnockoutReplay(match);
    shake = flash = 0;
    flashElement.style.opacity = '0';
    if (document.pointerLockElement !== canvas && !touchMode) fallback = true;
    show('replay');
    return;
  }
  if (match.specialIntro) syncSpecialIntro();
  touch.setLocked(!canPlay());
}

function renderKnockout(dt) {
  const frame = knockoutReplay.advance(rotationBlocked ? 0 : dt);
  view.render(match, 'replay', look, frame.effectDt, 0, frame);
  koPresentation.hidden = rotationBlocked;
  if (frame.rebegun) {
    replayAngle.textContent = frame.shot === 0 ? 'リプレイ 1 / 2　全体' : 'リプレイ 2 / 2　クローズアップ';
    sound('hit', frame.hit.strength * 0.66);
  }
  replayAngle.hidden = frame.title;
  if (frame.title && series.finishSet(match.winner)) {
    updateSetScore();
    const name = match.winner === 0 ? match.fighters[0].character.name : 'CPU';
    setResult.textContent = `セット ${series.setNumber}　${name}の勝利　${series.scores.join(' – ')}`;
    updateHud();
    renderTechniques();
  }
  koResult.hidden = !frame.title;
  if (!frame.complete) return;
  knockoutReplay = null;
  koPresentation.hidden = true;
  if (series.winner !== null) {
    victory = createVictory({ winner: series.winner, scores: series.scores, fighters: match.fighters, hit: frame.hit,
      poses: frame.poses, facing: frame.alternate, reducedMotion: reducedMotion.matches });
    victoryTitle.style.setProperty('--victory-color', match.fighters[series.winner].character.accent);
    select('victory-heading').textContent = victory.result;
    victoryScore.textContent = `${victory.scores.join(' – ')}　${series.winner === 0 ? match.fighters[0].character.name : 'CPU'}の勝利`;
    view.clearEffects();
    show('victory');
  }
  else {
    series.nextSet();
    newRound(false, match.fighters[0].character, true);
    show('play');
    updateHud();
  }
}

function renderVictory(dt) {
  const frame = victory.advance(rotationBlocked ? 0 : dt);
  view.render(match, 'victory', look, rotationBlocked ? 0 : dt, 0, null, frame);
  victoryTitle.hidden = !frame.showResult || rotationBlocked;
  if (frame.beat !== undefined && match.fighters[frame.winner].character.id === 'red-palun') sound('hit', 0.24);
  if (frame.resultBeat) introSound({ style: { notes: [262, 392, 523], wave: 'triangle' } }, true);
  if (frame.actions && screen === 'victory') {
    show('result');
    primary.focus({ preventScroll: true });
  }
}

function render(now) {
  const dt = Math.min((now - (previousFrame || now)) / 1000, 0.057);
  previousFrame = now;
  if (knockoutReplay) {
    renderKnockout(dt);
    requestAnimationFrame(render);
    return;
  }
  if (screen === 'victory' || screen === 'result') {
    renderVictory(dt);
    requestAnimationFrame(render);
    return;
  }
  if (screen === 'select') {
    const character = selectedCharacter ?? DEFAULT_CHARACTER;
    previewAge += dt;
    const motion = selectedCharacter && !reducedMotion.matches;
    const heavy = character.id === 'red-palun';
    const angle = Math.PI - (heavy ? 0.49 : 0.30) + (motion ? (heavy ? 0.48 : 0.70) * previewAge : 0);
    view.renderSelection(character, characterStage, angle);
    requestAnimationFrame(render);
    return;
  }
  const intro = match.specialIntro;
  if (intro) {
    const playing = screen === 'play' && !rotationBlocked;
    const previous = intro.frame();
    const frame = intro.advance(playing ? dt : 0);
    if (previous.phase === 'enter' && frame.phase === 'show') introSound(intro);
    if (previous.pose < 0.75 && frame.pose >= 0.75) introSound(intro, true);
    specialTitle.hidden = !playing || frame.title < 0.01;
    specialTitle.style.opacity = frame.title;
    specialTitle.style.transform = reducedMotion.matches ? '' : `scale(${0.92 + frame.title * 0.08})`;
    specialVeil.hidden = frame.veil < 0.01;
    specialVeil.style.opacity = frame.veil * 0.97;
    view.renderSpecial(match.fighters[intro.fighterId], intro, frame, reducedMotion.matches);
    if (frame.complete && match.finishSpecialIntro()) {
      hideSpecialIntro();
      syncControlVisibility();
      clearInput();
    }
    requestAnimationFrame(render);
    return;
  }
  if (screen === 'play' && !rotationBlocked) {
    if (touchMode) {
      const delta = touch.consumeLook();
      if (canPlay() && canAimFighter(match.fighters[0])) turn(delta.x, delta.y, 0.006, 0.005);
    }
    timeBank += dt;
    while (timeBank >= STEP && screen === 'play' && !match.specialIntro) {
      updateMatch();
      timeBank -= STEP;
    }
    if (match.specialIntro || knockoutReplay) {
      timeBank = 0;
      requestAnimationFrame(render);
      return;
    }
    if (roundIntro > 0 && screen === 'play') {
      roundIntro -= dt;
      if (roundIntro > 0 && callUntil <= match.time) {
        callout.classList.add('small');
        callout.textContent = '床を掴んだら離して、拳の位置へ進もう';
      }
    }
    if (roundIntro <= 0 && callUntil <= match.time) callout.textContent = '';
    updateHud();
    renderTechniques();
    if (touchMode && screen === 'play') touchPad.render(!canPlay(), match.fighters[0].arms.map(arm => arm.planted));
  }
  if (screen !== 'pause') {
    shake *= Math.exp(-dt * 11);
    flash *= Math.exp(-dt * 7);
    flashElement.style.opacity = String(screen === 'play' ? flash : 0);
  }
  const cameraBlend = view.render(match, screen, look, screen === 'pause' || rotationBlocked ? 0 : dt, shake);
  controls.reticle.hidden = screen !== 'play' || rotationBlocked || cameraBlend > 0.06 || match.winner !== null;
  requestAnimationFrame(render);
}

syncControlVisibility();
try {
  await preparePhysics();
  view = createView(canvas);
  populateRoster();
  newRound();
  for (let n = 0; n < 48; n++) match.step(readControls(keys, buttons, look.yaw, look.pitch), false);
  show('title');
  syncStartButtons();
  requestAnimationFrame(render);
} catch (error) {
  console.error(error);
  primary.textContent = '起動できませんでした';
  status.textContent = 'WebGL 2 に対応したブラウザでページを開き直してください。';
}
