import { MAX_IMPACT_LEVEL, canAimFighter, canControlFighter, newMatch, preparePhysics, STEP, TIME_STOP_WAVE_DURATION } from './physics.js';
import { createView } from './visuals.js';
import { clampViewPitch, GAME_KEYS, readControls } from './input.js';
import { bindTouchPad, createTouchInput, createTouchSensitivity, DEFAULT_TOUCH_SENSITIVITY, isTouchPointer } from './touch.js';
import { createDisplay } from './display.js';
import { CHARACTERS, DEFAULT_CHARACTER } from './characters.js';
import { createSeries } from './series.js';
import { createKnockoutReplay } from './knockout.js';
import { createVictory } from './victory.js';
import { createSetCelebration } from './set-celebration.js';
import { createLanSession } from './lan-session.js';
import { findCharacter } from './lan-state.js';
import { createHomeMenu } from './home-menu.js';

const select = id => document.getElementById(id);
const game = select('game');
const canvas = select('arena');
const touchSurface = select('touch-controls');
const touchSensitivitySettings = select('touch-sensitivity-settings');
const touchSensitivitySlider = select('touch-sensitivity');
const touchSensitivityValue = select('touch-sensitivity-value');
const touchSensitivity = createTouchSensitivity();
const touchPause = select('touch-pause');
const touchSpecial = select('touch-special');
const specialIcon = select('special-icon');
const specialButtonText = select('special-button-text');
const overlay = select('overlay');
const primary = select('primary');
const homeStatus = select('home-status');
const menuSettings = select('menu-settings');
const practiceIndicator = select('practice-indicator');
const selection = select('character-select');
const roster = select('character-roster');
const characterStage = select('character-stage');
const selectStart = select('select-start');
const cpuChoice = select('cpu-choice');
const cpuCharacter = select('cpu-character');
const cpuDifficulty = select('cpu-difficulty');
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
const timeStopTint = select('time-stop-tint');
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
let cancelDash = false;
let match, view, audio, soundBufferPromise, screen = 'boot', starting = false, leaving = false, fallback = false;
const soundBuffers = {};
const soundFiles = { guard: 'defense.wav', jab: 'punch.wav', hook: 'side-swing.wav', slam: 'down-swing.wav' };
const soundOffsets = { hook: 0.125, slam: 0.155 };
let timeBank = 0, previousFrame = 0, shake = 0, flash = 0, callUntil = 0, roundIntro = 0;
let series = createSeries(), knockoutReplay = null, setCelebration = null, victory = null;
let network = false, localSeat = 0, lobby, pauseOwner, cutAt = 0, cutElapsed = 0;
const own = () => match.fighters[localSeat];
const opponentIndex = () => 1 - localSeat;
const rivalLabel = () => match.fighters[opponentIndex()]?.character.name ?? 'CPU';
const localScores = () => [series.scores[localSeat], series.scores[opponentIndex()]];
const lanRosterStatus = select('lan-roster-status');
let selectedCharacter = null;
let onlineMatch = false;
let selectingPractice = false;
let previewAge = 0;
const primaryPointer = window.matchMedia('(pointer: coarse)');
let touchMode = primaryPointer.matches;
const touch = createTouchInput();
const touchPad = bindTouchPad(touchSurface, touch, () => touchMode && canPlay(), () => { cancelDash = true; });
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const homeMenu = createHomeMenu(select('home-screen'), {
  reducedMotion, getAudio,
  onFinish: () => show('title'),
  onChoose(id) {
    if (screen !== 'title' || starting || leaving || !match) return;
    select('online-title-note').hidden = true;
    if (id === 'lan-open' || id === 'online-open') {
      show('lan');
      lan.show(id === 'online-open' ? 'online' : 'lan');
    } else openSelection(id === 'practice-start');
  },
});

const controls = {
  hud: select('hud'), reticle: select('reticle'), grips: select('grips'),
  bars: [select('bar-you'), select('bar-cpu')],
  hp: [select('hp-you'), select('hp-cpu')],
  reach: [select('reach-left'), select('reach-right')],
};

const techniqueViews = ['自分', 'CPU'].map((name, i) => {
  const hud = select('technique-template').content.firstElementChild.cloneNode(true);
  const meter = hud.querySelector('.special-meter');
  meter.setAttribute('aria-label', `${name}のスペシャル技ゲージ`);
  select(i ? 'cpu-technique-slot' : 'player-technique-slot').append(hud);
  return { hud, meter, segments: [], count: hud.querySelector('.technique-count'), status: hud.querySelector('.technique-status') };
});
const specialPhaseText = { windup: '溜め', strike: '攻撃', return: '拳を戻す', reset: '右腕を戻す', rise: '上昇中', fall: '降下中',
  land: '着地', dash: '突進', recover: '復帰', warp: '転移', spin: '回転攻撃' };

function syncControlVisibility() {
  game.classList.toggle('is-touch', touchMode);
  touchSensitivitySettings.hidden = !touchMode || (screen !== 'title' && screen !== 'pause');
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
    && (!network || lan.started()) && canControlFighter(own());
}

function syncOrientation() {
  const blocked = touchMode && ['play', 'replay', 'victory'].includes(screen) && !landscape.matches;
  if (rotationBlocked !== blocked) {
    rotationBlocked = blocked;
    clearInput();
    timeBank = 0;
    touch.setLocked(!canPlay());
    if (network && blocked && screen === 'play') lan.send('pause');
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
  if (wasFullscreen && !full && !touchMode && screen === 'play' && !starting && !network) show('pause');
  if (full && touchMode && !document.fullscreenElement) void display.lockLandscape();
  wasFullscreen = full;
  syncDisplayLabel();
}

function turn(dx, dy, yawRate, pitchRate) {
  look.yaw -= dx * yawRate;
  look.pitch = clampViewPitch(look.pitch - dy * pitchRate);
}

function showTouchSensitivity() {
  touchSensitivitySlider.value = touchSensitivity.percent;
  const value = `${touchSensitivity.percent}%`;
  touchSensitivityValue.value = value;
  touchSensitivitySlider.setAttribute('aria-valuetext', value);
}

function sound(type, strength, attack) {
  if (!audio || audio.state !== 'running') return;
  const start = audio.currentTime;
  const sample = type === 'guard' ? 'guard' : type === 'hit' ? attack : undefined;
  if (sample && soundBuffers[sample]) {
    const source = audio.createBufferSource();
    const volume = audio.createGain();
    source.buffer = soundBuffers[sample];
    if (type === 'guard') source.playbackRate.value = 1.08 - strength * 0.24;
    volume.gain.value = Math.min(0.8, 0.3 + strength * 0.35);
    source.connect(volume).connect(audio.destination);
    source.start(start, soundOffsets[sample] ?? 0);
    return;
  }
  const osc = audio.createOscillator();
  const volume = audio.createGain();
  const guard = type === 'guard';
  const fruit = type === 'fruit-pop';
  const clash = type === 'clash';
  osc.type = clash ? 'square' : guard || fruit ? 'triangle' : 'sine';
  osc.frequency.setValueAtTime(clash ? attack : fruit ? 590 : guard ? 420 : 178 + strength * 100, start);
  if (clash) osc.frequency.setValueAtTime(attack * 1.42, start + 0.029);
  if (fruit) osc.frequency.exponentialRampToValueAtTime(780, start + 0.025);
  osc.frequency.exponentialRampToValueAtTime(clash ? 148 : fruit ? 118 : guard ? 190 : 56, start + 0.11);
  volume.gain.setValueAtTime(clash ? 0.085 : 0.04 + strength * 0.11, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
  osc.connect(volume).connect(audio.destination);
  osc.start(start);
  osc.stop(start + 0.18);
}

function getAudio(create = false) {
  if (create && !audio) {
    const Context = window.AudioContext ?? window.webkitAudioContext;
    try { if (Context) audio = new Context(); } catch { /* Audio is optional. */ }
  }
  return audio;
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

function finishSpecialView() {
  if (network) match.specialIntro = null;
  hideSpecialIntro();
  syncControlVisibility();
  clearInput();
}

function clearInput() {
  cancelDash = true;
  keys.clear();
  buttons.fill(false);
  touchPad.clear();
}

function newRound(practice = false, character = DEFAULT_CHARACTER, keepSeries = false, opponent = null) {
  match?.free?.();
  match = newMatch(Math.random, { practice, character, opponent, difficulty: cpuDifficulty.value });
  resetRoundView(practice, character, keepSeries);
}

function resetRoundView(practice, character, keepSeries) {
  if (!keepSeries) series = createSeries();
  knockoutReplay = null;
  setCelebration = null;
  victory = null;
  victoryTitle.hidden = true;
  koPresentation.hidden = koResult.hidden = true;
  select(practice ? 'practice-technique-slot' : 'player-technique-slot').append(techniqueViews[0].hud);
  updateSetScore();
  hideSpecialIntro();
  select('player-name').textContent = character.name;
  select('rival-name').textContent = rivalLabel();
  techniqueViews[1].meter.setAttribute('aria-label', network ? '相手のスペシャル技ゲージ' : 'CPUのスペシャル技ゲージ');
  view.reset();
  look.yaw = localSeat * Math.PI;
  look.pitch = 0;
  shake = flash = timeBank = callUntil = 0;
  flashElement.style.opacity = '0';
  callout.textContent = '';
  clearInput();
  roundIntro = 2.7;
}

function show(next) {
  screen = next;
  homeMenu.show(next === 'title');
  if (!['play', 'pause'].includes(next)) timeStopTint.hidden = true;
  overlay.hidden = next !== 'pause' && next !== 'result';
  overlay.dataset.screen = next;
  selection.hidden = next !== 'select';
  game.toggleAttribute('data-selecting', next === 'select');
  game.toggleAttribute('data-lan-select', network && next === 'select');
  lanRosterStatus.hidden = !network || next !== 'select';
  if (next !== 'victory' && next !== 'result') victoryTitle.hidden = true;
  const settingsHost = select(next === 'title' ? 'home-settings-panel' : 'pause-settings');
  if (menuSettings.parentNode !== settingsHost) settingsHost.append(menuSettings);
  controls.reticle.hidden = next !== 'play';
  syncOrientation();
  touch.setLocked(!canPlay());
  syncDisplayLabel();
  menuSettings.hidden = next === 'result';
  restart.hidden = next !== 'pause' || network;
  chooseAgain.hidden = next !== 'result';
  if (next === 'play') {
    primary.blur();
    if (network && !touchMode) canvas.focus({ preventScroll: true });
    renderTechniques();
    return;
  }
  clearInput();
  if (next !== 'replay' && document.pointerLockElement === canvas) document.exitPointerLock();
  callout.textContent = '';
  status.textContent = '';
  select('controls').hidden = select('touch-guide').hidden = next === 'result';
  select('landscape-hint').hidden = next === 'result';
  if (next === 'title') {
    syncStartButtons();
    if (!touchMode && match && !leaving) homeMenu.focus();
    return;
  }
  if (next === 'select' || next === 'replay' || next === 'victory' || next === 'lan') return;
  secondary.hidden = false;
  secondary.textContent = next === 'result' ? 'タイトルへ' : '終了';
  if (next === 'pause') {
    headline.textContent = 'ポーズ';
    subtitle.textContent = pauseOwner === 'peer' ? '相手がポーズ中です。' : 'リングに戻る準備はいい？';
    primary.textContent = match.practice ? 'テストプレイに戻る' : '対戦に戻る';
    primary.disabled = pauseOwner === 'peer';
  } else {
    primary.textContent = '再戦';
    primary.disabled = false;
  }
}

function syncStartButtons() {
  homeMenu.setReady(Boolean(match) && screen === 'title' && !starting && !leaving);
  restart.disabled = starting || leaving;
  primary.disabled = starting || leaving || (screen === 'pause' && pauseOwner === 'peer');
  selectStart.disabled = !selectedCharacter || starting || leaving || Boolean(network && lobby?.seats[localSeat]?.ready);
}

function openSelection(practice) {
  if (starting || leaving || !match) return;
  selectedCharacter = null;
  selectingPractice = practice;
  cpuChoice.hidden = network || practice;
  if (!cpuChoice.hidden) cpuCharacter.value = match.fighters[1]?.character.id ?? DEFAULT_CHARACTER.id;
  previewAge = 0;
  showCharacterDetails(DEFAULT_CHARACTER);
  select('select-mode').textContent = network ? (onlineMatch ? 'オンライン対戦' : 'ローカル対戦') : practice ? 'テストプレイ' : 'CPU対戦';
  selectStart.textContent = network ? '準備完了' : practice ? 'テストプレイ開始' : '対戦開始';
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
  cpuCharacter.replaceChildren(...CHARACTERS.map(character => new Option(character.name, character.id)));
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
      if (starting || (network && lobby?.seats[localSeat]?.ready)) return;
      selectedCharacter = character;
      showCharacterDetails(character);
      previewAge = 0;
      for (const other of roster.children) other.setAttribute('aria-pressed', String(other === slot));
      if (network) lan.send('select', { character: character.id });
      syncStartButtons();
    });
    return slot;
  }));
}

async function startFromClick({ reset = false, practice = match?.practice ?? false,
  character = match?.fighters[0].character ?? DEFAULT_CHARACTER, opponent = match?.fighters[1]?.character } = {}) {
  if (starting || leaving || !match) return;
  starting = true;
  syncStartButtons();
  status.textContent = '';
  try {
    if (getAudio(true)) {
      audio.resume().catch(() => {});
      soundBufferPromise ??= Promise.all(Object.entries(soundFiles).map(async ([name, file]) => {
        try {
          const response = await fetch(new URL(`./audio/${file}`, import.meta.url));
          if (!response.ok) return;
          soundBuffers[name] = await audio.decodeAudioData(await response.arrayBuffer());
        } catch {
          // Keep the synthesized sound if an audio asset is unavailable.
        }
      }));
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
  if (fresh) newRound(practice, character, false, opponent);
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
touchSensitivitySlider.addEventListener('input', () => {
  touchSensitivity.set(touchSensitivitySlider.valueAsNumber);
  showTouchSensitivity();
});
select('touch-sensitivity-reset').addEventListener('click', () => {
  touchSensitivity.set(DEFAULT_TOUCH_SENSITIVITY);
  showTouchSensitivity();
});
showTouchSensitivity();
touchPause.addEventListener('click', () => { if (screen === 'play') requestPause(); });
select('lan-back').addEventListener('click', quitMatch);
primary.addEventListener('click', () => {
  if (network && screen === 'result') lan.send('rematch');
  else if (network && screen === 'pause') {
    if (!touchMode) void lockPointer().catch(() => { fallback = true; });
    lan.send('resume');
  }
  else void startFromClick();
});
chooseAgain.addEventListener('click', () => { if (network) lan.send('roster'); else openSelection(false); });
select('select-back').addEventListener('click', () => {
  if (starting) return;
  if (network) { void quitMatch(); return; }
  show('title');
});
selectStart.addEventListener('click', () => {
  if (!selectedCharacter || starting || screen !== 'select') return;
  if (network) {
    if (lobby.seats[localSeat]?.ready) return;
    getAudio(true)?.resume().catch(() => {});
    if (!touchMode) void lockPointer().catch(() => { fallback = true; });
    if (display.preferred && !display.active()) void display.enter(touchMode);
    lan.send('ready', { character: selectedCharacter.id });
    return;
  }
  if (!reducedMotion.matches) {
    game.classList.add('selection-confirmed');
    game.addEventListener('animationend', () => game.classList.remove('selection-confirmed'), { once: true });
  }
  selectStart.blur();
  void startFromClick({ practice: selectingPractice, character: selectedCharacter,
    opponent: selectingPractice ? null : findCharacter(cpuCharacter.value) });
});
restart.addEventListener('click', () => { void startFromClick({ reset: true }); });
async function quitMatch() {
  if (leaving) return;
  leaving = true;
  syncStartButtons();
  lan.stop();
  network = false;
  localSeat = 0;
  lobby = pauseOwner = null;
  newRound();
  for (let n = 0; n < 48; n++) match.step(readControls(keys, buttons, look.yaw, look.pitch), false);
  show('title');
  await display.exit();
  leaving = false;
  syncDisplayLabel();
  syncStartButtons();
  if (!touchMode) homeMenu.focus();
}
secondary.addEventListener('click', quitMatch);
select('rotate-exit').addEventListener('click', quitMatch);
touchSpecial.addEventListener('click', useSpecialControl);
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) fallback = false;
  else if (screen === 'play' && !touchMode && !fallback && !starting) {
    if (network) fallback = true;
    else show('pause');
  }
});
window.addEventListener('blur', () => {
  if (screen === 'play' && !rotationBlocked && !starting) { clearInput(); if (!network) show('pause'); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'play' && !rotationBlocked && !starting) { clearInput(); if (!network) show('pause'); }
});
document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && screen === 'lan' && !event.repeat) {
    event.preventDefault();
    void quitMatch();
    return;
  }
  if (event.code === 'Escape' && screen === 'select') {
    event.preventDefault();
    select('select-back').click();
  }
  if (event.code === 'Escape' && screen === 'play' && !rotationBlocked) {
    event.preventDefault();
    requestPause();
  }
  if (screen !== 'play' || !GAME_KEYS.has(event.code) || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (match.specialIntro || own().timeLocked) return;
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
  if (!touchMode && !event.sourceCapabilities?.firesTouchEvents && screen === 'play' && !match.specialIntro && !own().timeLocked && index >= 0) {
    event.preventDefault();
    buttons[index] = true;
  }
});
window.addEventListener('mouseup', event => {
  const index = buttonIndex(event.button);
  if (index >= 0) buttons[index] = false;
});
document.addEventListener('mousemove', event => {
  if (touchMode || !canPlay() || !canAimFighter(own()) || (!fallback && document.pointerLockElement !== canvas)) return;
  if (fallback && event.target !== canvas) return;
  turn(Math.max(-260, Math.min(260, event.movementX)), event.movementY, 0.0032, 0.0028);
});
canvas.addEventListener('contextmenu', event => event.preventDefault());

function useSpecialControl() {
  if (!canPlay() || own().guardBreak || own().dash || own().arms.some(arm => arm.dashAttack)) return;
  if (network) { lan.input({ ...readMatchInput(), special: true }, true); return; }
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
  const { charge, max, selected } = match.gauges[localSeat];
  const active = own().special;
  for (const [i, gauge] of match.gauges.entries()) {
    const technique = techniqueViews[i === localSeat ? 0 : 1];
    if (technique.segments.length !== gauge.max) {
      technique.segments = Array.from({ length: gauge.max }, () => document.createElement('i'));
      technique.meter.replaceChildren(...technique.segments);
      technique.meter.setAttribute('aria-valuemax', gauge.max);
    }
    const count = `${gauge.charge} / ${gauge.max}`;
    if (technique.count.textContent !== count) {
      technique.count.textContent = count;
      technique.meter.setAttribute('aria-valuenow', gauge.charge);
      technique.segments.forEach((segment, index) => segment.toggleAttribute('data-filled', index < gauge.charge));
    }
    technique.hud.toggleAttribute('data-ready', Boolean(gauge.selected));
  }
  const cpuGauge = match.gauges[opponentIndex()];
  const rival = match.fighters[opponentIndex()];
  const boostText = fighter => {
    const level = fighter?.arms[1].impactLevel;
    return level ? `右拳強化 ${level}/${MAX_IMPACT_LEVEL}` : '';
  };
  const cpuStatus = screen === 'result' ? '' : rival?.invulnerable ? `${rival.special.name}・無敵`
    : rival?.special?.name ?? (boostText(rival)
    || (cpuGauge?.selected ? `${cpuGauge.selected.name}　準備完了` : ''));
  const enemyStatus = techniqueViews[1].status;
  if (enemyStatus.textContent !== cpuStatus) enemyStatus.textContent = cpuStatus;

  const playable = canPlay() && !own().guardBreak;
  const ready = playable && (network ? Boolean(selected && !active && !own().dash && !own().arms.some(arm => arm.dashAttack)
    && !own().guardStunned && own().phase === 'ready'
    && (!match.timeStop || match.time >= match.timeStop.endsAt) && (!selected.grounded || own().grounded)) : match.canActivateSpecial);
  const chargeable = playable && !own().dash && !own().arms.some(arm => arm.dashAttack) && match.practice && charge < max;
  touchSpecial.disabled = !ready && !chargeable;
  touchSpecial.toggleAttribute('data-charge', chargeable);
  const icon = own().character.special.icon;
  if (specialIcon.textContent !== icon) specialIcon.textContent = icon;
  const buttonText = chargeable ? 'チャージ' : 'スペシャル';
  if (specialButtonText.textContent !== buttonText) specialButtonText.textContent = buttonText;
  const label = chargeable ? 'スペシャル技ゲージをチャージ' : selected ? `スペシャル技、${selected.name}` : 'スペシャル技';
  if (touchSpecial.getAttribute('aria-label') !== label) touchSpecial.setAttribute('aria-label', label);
  if (active) game.dataset.special = active.id;
  else if (game.hasAttribute('data-special')) delete game.dataset.special;

  let message = '';
  const boost = boostText(own());
  if (screen === 'result') message = '';
  else if (active) message = `${active.name}　${active.cancelled ? '相殺' : specialPhaseText[active.phase]}${own().invulnerable ? '・無敵' : ''}`;
  else if (selected) {
    const prompt = ready ? (touchMode ? '発動可能' : 'Spaceで発動')
      : own().phase === 'ready' ? '着地後に発動' : '復帰後に発動';
    message = `${selected.name}　${prompt}`;
  } else if (chargeable) message = touchMode ? '中央ボタンでゲージを充填' : 'Spaceでゲージを充填';
  if (!active && screen !== 'result' && boost) message = [boost, message].filter(Boolean).join('　');
  const playerStatus = techniqueViews[0].status;
  if (playerStatus.textContent !== message) playerStatus.textContent = message;
}

function updateSetScore() {
  const [left, right] = localScores();
  setScore.textContent = `${left} – ${right}`;
  setScore.setAttribute('aria-label', `獲得セット数 自分 ${left}、${network ? '相手' : 'CPU'} ${right}`);
  setNumber.textContent = `セット ${series.setNumber}`;
}

function updateHud() {
  for (const fighter of match.fighters) {
    const index = fighter.id === localSeat ? 0 : 1;
    controls.bars[index].style.width = (fighter.hp / fighter.stats.maxHp) * 100 + '%';
    controls.hp[index].textContent = Math.ceil(fighter.hp);
  }
  own().arms.forEach((arm, i) => {
    controls.reach[i].style.width = arm.extension * 100 + '%';
    controls.reach[i].closest('.grip').toggleAttribute('data-planted', arm.planted);
  });
}

function updateMatch() {
  const input = readMatchInput();
  cancelDash = false;
  handleReports(match.step(input));
  if (match.knockout) { beginReplay(createKnockoutReplay(match)); return; }
  if (match.specialIntro) syncSpecialIntro();
  touch.setLocked(!canPlay());
}

function readMatchInput() {
  if (own().timeLocked) {
    clearInput();
    return { ...readControls(keys, buttons, own().yaw, own().pitch), cancelDash };
  }
  const input = readControls(keys, buttons, look.yaw, look.pitch);
  input.cancelDash = cancelDash;
  if (touchMode) {
    const touched = touch.held();
    input.held = input.held.map((held, index) => held || touched[index]);
  }
  return input;
}

function handleReports(reports) {
  for (const report of reports) {
    if (report.type === 'reorient') {
      if (report.fighterId !== localSeat) continue;
      look.yaw = report.yaw;
      look.pitch = 0;
      touch.consumeLook();
      continue;
    }
    if (report.blocked && report.type === 'hit') continue;
    if (report.type === 'hit' && match.fighters[report.attacker]?.character.id === 'red-palun') {
      view.burst({ ...report, heavy: true });
    } else view.burst(report);
    if (report.type === 'guard-break') {
      const local = report.defender === localSeat;
      sound('clash', 0.85, 295);
      shake = Math.max(shake, local ? 0.92 : 0.48);
      if (local) flash = Math.max(flash, 0.29);
      callout.classList.remove('small');
      callout.textContent = 'ガードブレイク！';
      callUntil = Math.max(match.time, report.at) + 0.62;
      continue;
    }
    if (report.type === 'clash') {
      sound('clash', report.strength, report.tone);
      shake = Math.max(shake, 0.8);
      callout.classList.remove('small');
      callout.textContent = '相殺！';
      callUntil = Math.max(match.time, report.at) + 0.56;
      continue;
    }
    view.crowdHit(report, match.time);
    if (report.type === 'dash-start') sound('dash', 0.36 + report.strength * 0.30);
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
    sound(report.type, report.strength, report.attack);
    if (report.defender === localSeat && report.type === 'hit' && !report.largeKnockback) shake = 0;
    else if (report.type === 'guard' || report.largeKnockback) {
      shake = Math.max(shake, report.strength * (report.defender === localSeat ? 1 : 0.48));
    }
    if (report.type === 'hit' && report.defender === localSeat) flash = Math.max(flash, 0.37 + report.strength * 0.42);
    if (callout.textContent === 'ガードブレイク！' && callUntil > match.time) continue;
    const guard = report.type === 'guard';
    callout.classList.toggle('small', guard);
    callout.textContent = report.piercesGuard ? 'ガード貫通!'
      : guard ? (report.launched ? 'ガードで吹っ飛び!' : 'GUARD')
      : report.dashAttack ? 'ダッシュ攻撃！' : report.launched ? 'BOP!' : 'HIT!';
    callUntil = match.time + 0.27;
  }
}

function beginReplay(replay, startAt = 0) {
  knockoutReplay = replay;
  view.crowdKO(replay.hit);
  delete koPresentation.dataset.scene;
  setResult.textContent = '';
  cutAt = startAt;
  cutElapsed = 0;
  shake = flash = 0;
  flashElement.style.opacity = '0';
  if (document.pointerLockElement !== canvas && !touchMode) fallback = true;
  show('replay');
}

function cinematicDelta(dt, startAt = cutAt) {
  if (!network) return rotationBlocked ? 0 : dt;
  const elapsed = Math.max(cutElapsed, (lan.now() - startAt) / 1000);
  const delta = elapsed - cutElapsed;
  cutElapsed = elapsed;
  return delta;
}

function presentVictory(winner, scores, frame, startAt = 0) {
  cutAt = startAt;
  cutElapsed = 0;
  victory = createVictory({ winner, scores, fighters: match.fighters, hit: frame.hit, poses: frame.poses,
    facing: frame.alternate, reducedMotion: reducedMotion.matches, perspective: localSeat, timed: network });
  victoryTitle.style.setProperty('--victory-color', match.fighters[winner].character.accent);
  select('victory-heading').textContent = victory.result;
  const name = winner === localSeat ? own().character.name : rivalLabel();
  victoryScore.textContent = `${localScores().join(' – ')}　${name}の勝利`;
  view.clearEffects();
  show('victory');
}

const lan = createLanSession({
  onLobby(message, seat, online, kind) {
    network = true;
    onlineMatch = online;
    localSeat = seat;
    lobby = message;
    if (screen === 'result') {
      if (message.rematch[seat]) primary.textContent = '相手を待っています…';
      return;
    }
    if (screen !== 'select') openSelection(false);
    const rival = message.seats[1 - seat];
    const label = kind === 'random' ? 'ランダムマッチ' : `部屋 ${message.id}`;
    lanRosterStatus.textContent = `接続しました · P${seat + 1} · ${label} · 相手 ${findCharacter(rival.character)?.name ?? '選択中'}${rival.ready ? '（準備完了）' : ''}`;
    if (message.seats[seat].ready) selectStart.textContent = '相手の準備を待っています…';
    syncStartButtons();
  },
  onStart(replica, message, seat) {
    match?.free?.();
    network = true;
    localSeat = seat;
    match = replica;
    pauseOwner = null;
    series = { scores: message.scores, setNumber: message.set };
    resetRoundView(false, own().character, true);
    if (document.pointerLockElement !== canvas) fallback = true;
    show('play');
    updateHud();
  },
  onCombat(report) {
    if (screen !== 'play') return;
    if (report.type === 'special' && report.phase === 'windup' && match.specialIntro) finishSpecialView();
    handleReports([report]);
  },
  onIntro() { cutElapsed = 0; syncSpecialIntro(); },
  onKo: beginReplay,
  onScore({ scores, startAt, final }) {
    series.scores = scores;
    finishKnockout(knockoutReplay.advance(knockoutReplay.duration), final, startAt);
  },
  onVictory({ winner, scores, startAt }) {
    series.scores = scores;
    knockoutReplay = null;
    const frame = setCelebration.finish;
    setCelebration = null;
    koPresentation.hidden = true;
    presentVictory(winner, scores, frame, startAt);
  },
  onPause(owner) {
    pauseOwner = owner;
    if (!owner && document.pointerLockElement !== canvas) fallback = true;
    show(owner ? 'pause' : 'play');
  },
  onInterrupted(message) {
    pauseOwner = 'peer';
    show('pause');
    status.textContent = message;
  },
  onRoster() { openSelection(false); },
  onWaiting() {
    lobby = null;
    show('lan');
  },
  onDisconnect(titleMessage) {
    network = false;
    onlineMatch = false;
    localSeat = 0;
    lobby = pauseOwner = null;
    newRound();
    show(titleMessage ? 'title' : 'lan');
    if (titleMessage) {
      const note = select('online-title-note');
      note.textContent = titleMessage;
      note.hidden = false;
    }
  },
});

function requestPause() {
  if (network) lan.send('pause');
  else show('pause');
}

function renderKnockout(dt) {
  const frame = knockoutReplay.advance(cinematicDelta(dt));
  view.render(match, 'replay', look, frame.effectDt, 0, frame, null, localSeat, null, knockoutReplay.duration);
  koPresentation.hidden = rotationBlocked;
  if (frame.rebegun) {
    replayAngle.textContent = frame.shot === 0 ? 'リプレイ 1 / 2　全体' : 'リプレイ 2 / 2　クローズアップ';
    sound('hit', frame.hit.strength * 0.66);
  }
  replayAngle.hidden = frame.title;
  koResult.hidden = !frame.title;
  if (!network && frame.complete && series.finishSet(match.winner)) finishKnockout(frame, series.winner !== null);
}

function finishKnockout(frame, final, startAt = 0) {
  knockoutReplay = null;
  setCelebration = createSetCelebration(frame, match.fighters, final);
  cutAt = startAt;
  cutElapsed = 0;
  replayAngle.hidden = true;
  koResult.hidden = false;
  koPresentation.dataset.scene = 'set';
  const name = match.winner === localSeat ? own().character.name : rivalLabel();
  setResult.textContent = `セット ${series.setNumber}　${name}の勝利　${localScores().join(' – ')}`;
  updateSetScore();
  updateHud();
  renderTechniques();
  view.clearEffects();
}

function renderSetCelebration(dt) {
  const frame = setCelebration.advance(cinematicDelta(dt));
  koPresentation.hidden = rotationBlocked;
  if (frame.pop && !rotationBlocked) {
    sound('fruit-pop', 0.65);
    view.burst({ type: 'victory', point: frame.origin, color: frame.juice, strength: 0.46 });
  }
  view.render(match, 'replay', look, rotationBlocked ? 0 : dt, 0, setCelebration.pose, null, localSeat, frame);
  if (network || !frame.complete) return;
  const finish = setCelebration.finish;
  setCelebration = null;
  koPresentation.hidden = true;
  if (series.winner !== null) {
    presentVictory(series.winner, series.scores, finish);
  }
  else {
    series.nextSet();
    const [player, cpu] = match.fighters;
    newRound(false, player.character, true, cpu.character);
    show('play');
    updateHud();
  }
}

function renderVictory(dt) {
  const frame = victory.advance(cinematicDelta(dt));
  view.render(match, 'victory', look, rotationBlocked ? 0 : dt, 0, null, frame, localSeat);
  victoryTitle.hidden = !frame.showResult || rotationBlocked;
  if (frame.beat !== undefined && match.fighters[frame.winner].character.id === 'red-palun') sound('hit', 0.24);
  if (frame.resultBeat) introSound({ style: { notes: [262, 392, 523], wave: 'triangle' } }, true);
  if (frame.actions && screen === 'victory') {
    show('result');
    primary.focus({ preventScroll: true });
  }
}

function renderTimeStop() {
  const stop = match.timeStop;
  timeStopTint.hidden = !stop || !['play', 'pause'].includes(screen);
  if (timeStopTint.hidden) return;
  const restoring = match.time >= stop.endsAt - 1e-8;
  const started = restoring ? stop.endsAt : stop.startsAt;
  const progress = Math.max(0, Math.min(1, (match.time - started) / TIME_STOP_WAVE_DURATION));
  const eased = reducedMotion.matches ? 1 : 1 - (1 - progress) ** 2;
  const [x, y] = view.timeStopOrigin(match.fighters[stop.owner], localSeat);
  timeStopTint.toggleAttribute('data-restoring', restoring);
  timeStopTint.style.setProperty('--time-x', x + '%');
  timeStopTint.style.setProperty('--time-y', y + '%');
  timeStopTint.style.setProperty('--time-radius', (eased * Math.hypot(canvas.clientWidth, canvas.clientHeight) + (restoring ? -16 : 0)) + 'px');
}

function render(now) {
  const dt = Math.min((now - (previousFrame || now)) / 1000, 0.057);
  previousFrame = now;
  if (screen === 'boot' || screen === 'title') {
    requestAnimationFrame(render);
    return;
  }
  if (knockoutReplay) {
    renderKnockout(dt);
    requestAnimationFrame(render);
    return;
  }
  if (setCelebration) {
    renderSetCelebration(dt);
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
    const frame = intro.advance(network ? cinematicDelta(dt, intro.startAt) : playing ? dt : 0);
    if (previous.phase === 'enter' && frame.phase === 'show') introSound(intro);
    if (previous.pose < 0.75 && frame.pose >= 0.75) introSound(intro, true);
    specialTitle.hidden = !playing || frame.title < 0.01;
    specialTitle.style.opacity = frame.title;
    specialTitle.style.transform = reducedMotion.matches ? '' : `scale(${0.92 + frame.title * 0.08})`;
    specialVeil.hidden = frame.veil < 0.01;
    specialVeil.style.opacity = frame.veil * 0.97;
    view.renderSpecial(match.fighters[intro.fighterId], intro, frame, reducedMotion.matches);
    if (frame.complete && (network || match.finishSpecialIntro())) {
      finishSpecialView();
    }
    requestAnimationFrame(render);
    return;
  }
  if (screen === 'play' && !rotationBlocked) {
    if (touchMode) {
      const delta = touch.consumeLook();
      if (canPlay() && canAimFighter(own())) {
        const scale = touchSensitivity.percent / 100;
        turn(delta.x * scale, delta.y * scale, 0.006, 0.005);
      }
    }
    if (network) {
      const input = lan.started() ? readMatchInput() : undefined;
      lan.sync(now, input);
      if (input && lan.input(input)) cancelDash = false;
      touch.setLocked(!canPlay());
    } else timeBank += dt;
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
        callout.textContent = '拳を床で滑らせ、離すとその位置へ進める';
      }
    }
    if (roundIntro <= 0 && callUntil <= match.time) callout.textContent = '';
    updateHud();
    renderTechniques();
    if (touchMode && screen === 'play') touchPad.render(!canPlay(), own().arms.map(arm => arm.planted));
  }
  if (screen !== 'pause') {
    shake *= Math.exp(-dt * 11);
    flash *= Math.exp(-dt * 7);
    flashElement.style.opacity = String(screen === 'play' ? flash : 0);
  }
  const cameraBlend = view.render(match, screen, look, screen === 'pause' || rotationBlocked ? 0 : dt, shake, null, null, localSeat);
  renderTimeStop();
  controls.reticle.hidden = screen !== 'play' || rotationBlocked || cameraBlend > 0.06 || match.winner !== null;
  requestAnimationFrame(render);
}

syncControlVisibility();
homeMenu.start();
try {
  await preparePhysics();
  view = createView(canvas);
  populateRoster();
  newRound();
  for (let n = 0; n < 48; n++) match.step(readControls(keys, buttons, look.yaw, look.pitch), false);
  homeStatus.textContent = '';
  syncStartButtons();
  if (screen === 'title' && !touchMode) homeMenu.focus();
  requestAnimationFrame(render);
} catch (error) {
  console.error(error);
  homeStatus.textContent = '起動できませんでした。WebGL 2 に対応したブラウザで開き直してください。';
}
