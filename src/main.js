import { newMatch, preparePhysics, STEP } from './physics.js';
import { createView } from './visuals.js';
import { clampViewPitch, GAME_KEYS, readControls } from './input.js';
import { bindTouchPad, createTouchInput, isTouchPointer } from './touch.js';
import { createDisplay } from './display.js';
import { CARDS, GAUGE_MAX, SPECIALS } from './techniques.js';

const select = id => document.getElementById(id);
const game = select('game');
const canvas = select('arena');
const touchSurface = select('touch-controls');
const touchPause = select('touch-pause');
const overlay = select('overlay');
const primary = select('primary');
const practiceStart = select('practice-start');
const practiceIndicator = select('practice-indicator');
const secondary = select('secondary');
const restart = select('restart');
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
const callout = select('callout');
const keys = new Set();
const buttons = [false, false];
const look = { yaw: 0, pitch: 0 };
let jumpQueued = false;
let cardQueued, specialQueued, techniqueMenu = null;
let match, view, audio, screen = 'title', starting = false, leaving = false, fallback = false;
let timeBank = 0, previousFrame = 0, shake = 0, flash = 0, callUntil = 0, roundIntro = 0;
let resultAt = Infinity;
const primaryPointer = window.matchMedia('(pointer: coarse)');
let touchMode = primaryPointer.matches;
const touch = createTouchInput();
const touchPad = bindTouchPad(touchSurface, touch, () => touchMode && canPlay() && !techniqueMenu);

const controls = {
  hud: select('hud'), reticle: select('reticle'), grips: select('grips'),
  bars: [select('bar-you'), select('bar-cpu')],
  hp: [select('hp-you'), select('hp-cpu')],
  reach: [select('reach-left'), select('reach-right')],
};

const technique = {
  hud: select('techniques'), meter: select('special-meter'), count: select('special-count'),
  status: select('technique-status'), panel: select('technique-panel'), title: select('technique-title'),
  options: select('technique-options'), cardButton: select('card-menu'), specialButton: select('special-menu'),
  cancel: select('card-cancel'),
};
const segments = Array.from({ length: GAUGE_MAX }, () => document.createElement('i'));
technique.meter.setAttribute('aria-valuemax', GAUGE_MAX);
technique.meter.append(...segments);
const specialPhaseText = { charge: '溜め', strike: '攻撃', return: '拳を戻す', reset: '右腕を戻す', rise: 'ジャンプ',
  land: '着地', dash: '突進', recover: '復帰' };

function syncControlVisibility() {
  game.classList.toggle('is-touch', touchMode);
  const playing = screen === 'play';
  controls.grips.hidden = !playing || touchMode;
  touchSurface.hidden = touchPause.hidden = !playing || !touchMode || rotationBlocked;
  technique.hud.hidden = !playing || rotationBlocked;
}

function setTouchMode(value) {
  if (touchMode === value) return;
  touchMode = value;
  touchPad.clear();
  syncOrientation();
  if (touchMode && document.pointerLockElement === canvas) document.exitPointerLock();
}

function canPlay() {
  return screen === 'play' && !rotationBlocked && match.winner === null && match.fighters[0].phase === 'ready';
}

function syncOrientation() {
  const blocked = touchMode && screen === 'play' && !landscape.matches;
  if (rotationBlocked !== blocked) {
    rotationBlocked = blocked;
    setTechniqueMenu(null);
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

function clearInput() {
  keys.clear();
  buttons.fill(false);
  jumpQueued = false;
  cardQueued = specialQueued = undefined;
  touchPad.clear();
}

function newRound(practice = false) {
  match?.free();
  match = newMatch(Math.random, { practice });
  view.reset();
  look.yaw = look.pitch = 0;
  resultAt = Infinity;
  shake = flash = timeBank = callUntil = 0;
  flashElement.style.opacity = '0';
  callout.textContent = '';
  clearInput();
  roundIntro = 2.7;
}

function show(next) {
  screen = next;
  setTechniqueMenu(null);
  overlay.hidden = next === 'play';
  overlay.dataset.screen = next;
  controls.hud.hidden = next === 'title' || match.practice;
  practiceIndicator.hidden = next !== 'play' || !match.practice;
  practiceStart.hidden = next !== 'title';
  controls.reticle.hidden = next !== 'play';
  syncOrientation();
  touch.setLocked(!canPlay());
  syncDisplayLabel();
  displayMode.hidden = next === 'result';
  restart.hidden = next !== 'pause';
  if (next === 'play') {
    primary.blur();
    practiceStart.blur();
    renderTechniques();
    return;
  }
  clearInput();
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  callout.textContent = '';
  status.textContent = '';
  secondary.hidden = next === 'title';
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
    const win = match.winner === 0;
    headline.textContent = win ? 'WIN' : 'KO';
    subtitle.textContent = win ? 'パイン対決、勝利！' : 'もう一度、リングで勝負！';
    primary.textContent = 'もう一度';
  }
}

function syncStartButtons() {
  primary.disabled = practiceStart.disabled = restart.disabled = starting || leaving;
}

async function startFromClick({ reset = false, practice = match?.practice ?? false } = {}) {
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
  if (fresh) newRound(practice);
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
primary.addEventListener('click', () => { void startFromClick(); });
practiceStart.addEventListener('click', () => { void startFromClick({ practice: true }); });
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
technique.cardButton.addEventListener('click', () => toggleTechniqueMenu('card'));
technique.specialButton.addEventListener('click', () => toggleTechniqueMenu('special'));
select('technique-close').addEventListener('click', () => setTechniqueMenu(null));
technique.cancel.addEventListener('click', () => chooseTechnique('cancel'));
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
  if (screen === 'play' && !rotationBlocked && !event.ctrlKey && !event.metaKey) {
    if (event.code === 'KeyC' || event.code === 'KeyE') {
      event.preventDefault();
      if (!event.repeat) toggleTechniqueMenu(event.code === 'KeyC' ? 'card' : 'special');
      return;
    }
    if (event.code === 'KeyX' && match.techniques.card) {
      event.preventDefault();
      if (!event.repeat) chooseTechnique('cancel');
      return;
    }
    if (techniqueMenu) {
      if (/^(Digit|Numpad)[123]$/.test(event.code)) {
        event.preventDefault();
        const option = technique.options.children[Number(event.code.at(-1)) - 1];
        if (!event.repeat && !option.disabled) option.click();
      }
      if (event.code !== 'Escape') return;
    }
  }
  if (event.code === 'Escape' && screen === 'play' && !rotationBlocked) {
    event.preventDefault();
    show('pause');
  }
  if (screen !== 'play' || !GAME_KEYS.has(event.code) || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (event.code === 'Space' && !event.repeat && canPlay()) jumpQueued = true;
  keys.add(event.code);
});
document.addEventListener('keyup', event => keys.delete(event.code));
const buttonIndex = button => button === 0 ? 0 : button === 2 ? 1 : -1;
canvas.addEventListener('mousedown', event => {
  const index = buttonIndex(event.button);
  if (!techniqueMenu && !touchMode && !event.sourceCapabilities?.firesTouchEvents && screen === 'play' && index >= 0) {
    event.preventDefault();
    buttons[index] = true;
  }
});
window.addEventListener('mouseup', event => {
  const index = buttonIndex(event.button);
  if (index >= 0) buttons[index] = false;
});
document.addEventListener('mousemove', event => {
  if (touchMode || !canPlay() || techniqueMenu || match.fighters[0].special || (!fallback && document.pointerLockElement !== canvas)) return;
  if (fallback && event.target !== canvas) return;
  turn(Math.max(-260, Math.min(260, event.movementX)), event.movementY, 0.0032, 0.0028);
});
canvas.addEventListener('contextmenu', event => event.preventDefault());

function chooseTechnique(id) {
  const menu = techniqueMenu;
  setTechniqueMenu(null);
  if (menu === 'special' && id !== 'cancel') specialQueued = id;
  else cardQueued = id;
}

function toggleTechniqueMenu(menu) {
  if (!canPlay()) return;
  if (menu === 'special' && technique.specialButton.disabled) return;
  setTechniqueMenu(techniqueMenu === menu ? null : menu);
}

function setTechniqueMenu(menu) {
  if (techniqueMenu === menu) return;
  techniqueMenu = menu;
  technique.panel.hidden = !menu;
  technique.cardButton.setAttribute('aria-expanded', String(menu === 'card'));
  technique.specialButton.setAttribute('aria-expanded', String(menu === 'special'));
  if (!menu) return;
  clearInput();
  technique.title.textContent = menu === 'card' ? 'チャレンジカード' : 'スペシャル技を選ぶ';
  const options = menu === 'card' ? CARDS : SPECIALS;
  technique.options.replaceChildren(...options.map(({ id, name, hint }, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    const key = document.createElement('kbd');
    key.className = 'desktop-guide';
    key.textContent = i + 1;
    const description = document.createElement('small');
    description.textContent = match.practice && id === 'hit' ? '対戦で挑戦できます' : hint;
    button.append(key, document.createTextNode(name), description);
    button.addEventListener('click', () => chooseTechnique(id));
    return button;
  }));
  renderTechniques();
}

function renderTechniques() {
  const { charge, card, result } = match.techniques;
  const player = match.fighters[0];
  const active = player.special;
  const full = charge === GAUGE_MAX;
  const playable = canPlay();
  const count = `${charge} / ${GAUGE_MAX}`;
  if (technique.count.textContent !== count) {
    technique.count.textContent = count;
    technique.meter.setAttribute('aria-valuenow', charge);
    segments.forEach((segment, i) => segment.toggleAttribute('data-filled', i < charge));
  }
  technique.hud.toggleAttribute('data-ready', full && !active);
  if (active) game.dataset.special = active.id;
  else if (game.hasAttribute('data-special')) delete game.dataset.special;
  technique.cardButton.disabled = !playable || Boolean(active);
  technique.specialButton.disabled = !playable || !full || Boolean(active);
  if (techniqueMenu && !playable) setTechniqueMenu(null);
  if (techniqueMenu === 'card') {
    technique.cancel.hidden = !card;
    CARDS.forEach(({ id }, i) => { technique.options.children[i].disabled = Boolean(card) || full || (match.practice && id === 'hit'); });
  } else if (techniqueMenu === 'special') {
    technique.cancel.hidden = true;
    SPECIALS.forEach(({ id }, i) => { technique.options.children[i].disabled = !full || (id !== 'impact' && !player.grounded); });
  }
  const resultText = { success: '成功 ＋1', failed: '失敗', cancelled: 'キャンセル' };
  let message = full ? '発動可能' : '';
  if (result) message = `${result.name}　${resultText[result.type]}`;
  if (card) message = `${card.name}　残り ${Math.ceil(card.deadline - match.time)} 秒`;
  if (active) message = `${SPECIALS.find(move => move.id === active.id).name}　${specialPhaseText[active.phase]}`;
  if (technique.status.textContent !== message) technique.status.textContent = message;
  technique.status.toggleAttribute('data-active', Boolean(card || active));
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
  const touchJump = touchMode && touch.consumeJump();
  const input = { ...readControls(keys, buttons, look.yaw, look.pitch), jump: jumpQueued || touchJump,
    card: cardQueued, special: specialQueued };
  jumpQueued = false;
  cardQueued = specialQueued = undefined;
  if (touchMode) {
    const touched = touch.held();
    input.held = input.held.map((held, index) => held || touched[index]);
  }
  for (const report of match.step(input)) {
    view.burst(report);
    if (report.type === 'special' && report.strength > 0.8) {
      sound('guard', 0.74);
      shake = Math.max(shake, 0.48);
    }
    if (report.type === 'wall') {
      sound('hit', report.strength);
      shake = Math.max(shake, report.strength * 0.64);
    }
    if (report.type !== 'hit' && report.type !== 'guard') continue;
    sound(report.type, report.strength);
    shake = Math.max(shake, report.strength * (report.defender === 0 ? 1 : 0.48));
    if (report.type === 'hit' && report.defender === 0) flash = Math.max(flash, 0.37 + report.strength * 0.42);
    const guard = report.type === 'guard' || report.blocked;
    callout.classList.toggle('small', guard);
    callout.textContent = report.piercesGuard ? 'ガード貫通!' : guard ? 'GUARD' : report.launched ? 'BOP!' : 'HIT!';
    callUntil = match.time + 0.27;
  }
  if (match.winner !== null && resultAt === Infinity) {
    const loser = match.fighters[1 - match.winner];
    resultAt = match.time + (loser.phase === 'launch' ? 1.16 : 0.31);
  }
  touch.setLocked(!canPlay());
  if (match.time >= resultAt) show('result');
}

function render(now) {
  const dt = Math.min((now - (previousFrame || now)) / 1000, 0.057);
  previousFrame = now;
  if (screen === 'play' && !rotationBlocked) {
    if (touchMode) {
      const delta = touch.consumeLook();
      if (canPlay() && !techniqueMenu && !match.fighters[0].special) turn(delta.x, delta.y, 0.006, 0.005);
    }
    timeBank += dt;
    while (timeBank >= STEP && screen === 'play') {
      updateMatch();
      timeBank -= STEP;
    }
    if (roundIntro > 0 && screen === 'play') {
      roundIntro -= dt;
      if (roundIntro > 0 && callUntil <= match.time) {
        callout.classList.add('small');
        callout.textContent = '床を狙って腕を伸ばすと、拳の方へ進む';
      }
    }
    if (roundIntro <= 0 && callUntil <= match.time) callout.textContent = '';
    updateHud();
    renderTechniques();
    if (touchMode && screen === 'play') touchPad.render(!canPlay() || Boolean(techniqueMenu), match.fighters[0].arms.map(arm => arm.planted));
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
