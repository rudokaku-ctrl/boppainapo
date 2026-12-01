import { newMatch, preparePhysics, STEP } from './physics.js';
import { createView } from './visuals.js';
import { GAME_KEYS, readControls } from './input.js';

const select = id => document.getElementById(id);
const canvas = select('arena');
const overlay = select('overlay');
const primary = select('primary');
const secondary = select('secondary');
const headline = select('headline');
const subtitle = select('subtitle');
const status = select('status');
const flashElement = select('flash');
const callout = select('callout');
const keys = new Set();
const buttons = [false, false];
const look = { yaw: 0, pitch: 0 };
let jumpQueued = false;
let match, view, audio, screen = 'title', starting = false, fallback = false;
let timeBank = 0, previousFrame = 0, shake = 0, flash = 0, callUntil = 0, roundIntro = 0;
let resultAt = Infinity;

const controls = {
  hud: select('hud'), reticle: select('reticle'), grips: select('grips'),
  bars: [select('bar-you'), select('bar-cpu')],
  hp: [select('hp-you'), select('hp-cpu')],
  reach: [select('reach-left'), select('reach-right')],
};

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
}

function newRound() {
  match?.free();
  match = newMatch();
  view.reset();
  look.yaw = look.pitch = 0;
  resultAt = Infinity;
  shake = flash = timeBank = callUntil = 0;
  flashElement.style.opacity = '0';
  callout.textContent = '';
  clearInput();
  roundIntro = 0.8;
}

function show(next) {
  screen = next;
  overlay.hidden = next === 'play';
  overlay.dataset.screen = next;
  controls.hud.hidden = next === 'title';
  controls.reticle.hidden = controls.grips.hidden = next !== 'play';
  if (next === 'play') {
    primary.blur();
    return;
  }
  clearInput();
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  callout.textContent = '';
  status.textContent = '';
  secondary.hidden = next === 'title';
  select('controls').hidden = next === 'result';
  if (next === 'title') {
    headline.replaceChildren(...['ボッ', 'パイナポー！'].map(text => {
      const span = document.createElement('span');
      span.textContent = text;
      return span;
    }));
    subtitle.textContent = '伸ばして、振って、パインを飛ばせ。';
    primary.textContent = '対戦スタート';
  } else if (next === 'pause') {
    headline.textContent = 'ポーズ';
    subtitle.textContent = 'リングに戻る準備はいい？';
    primary.textContent = '対戦に戻る';
  } else {
    const win = match.winner === 0;
    headline.textContent = win ? 'WIN' : 'KO';
    subtitle.textContent = win ? 'パイン対決、勝利！' : 'もう一度、リングで勝負！';
    primary.textContent = 'もう一度';
  }
}

async function startFromClick() {
  if (starting || !match) return;
  starting = true;
  primary.disabled = true;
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
  try {
    if (!canvas.requestPointerLock) throw new Error('Pointer lock unavailable');
    await lockPointer();
  } catch {
    fallback = true;
  }
  if (screen !== 'pause') newRound();
  show('play');
  if (fallback) {
    callout.textContent = 'Esc でポーズ';
    callout.classList.add('small');
    callUntil = match.time + 2.0;
    roundIntro = 0;
  }
  primary.disabled = false;
  starting = false;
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

primary.addEventListener('click', startFromClick);
secondary.addEventListener('click', () => {
  newRound();
  for (let n = 0; n < 48; n++) match.step(readControls(keys, buttons, false, look.yaw, look.pitch), false);
  show('title');
});
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) fallback = false;
  else if (screen === 'play' && !fallback && !starting) show('pause');
});
window.addEventListener('blur', () => { if (screen === 'play') show('pause'); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'play') show('pause');
});
document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && screen === 'play') {
    event.preventDefault();
    show('pause');
  }
  if (screen !== 'play' || !GAME_KEYS.has(event.code) || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (event.code === 'Space' && !event.repeat && match.winner === null && match.fighters[0].phase === 'ready') {
    jumpQueued = true;
  }
  keys.add(event.code);
});
document.addEventListener('keyup', event => keys.delete(event.code));
const buttonIndex = button => button === 0 ? 0 : button === 2 ? 1 : -1;
canvas.addEventListener('mousedown', event => {
  const index = buttonIndex(event.button);
  if (screen === 'play' && index >= 0) {
    event.preventDefault();
    buttons[index] = true;
  }
});
window.addEventListener('mouseup', event => {
  const index = buttonIndex(event.button);
  if (index >= 0) buttons[index] = false;
});
document.addEventListener('mousemove', event => {
  if (screen !== 'play' || (!fallback && document.pointerLockElement !== canvas)) return;
  if (fallback && event.target !== canvas) return;
  if (match.fighters[0].phase !== 'ready' || match.winner !== null) return;
  look.yaw -= Math.max(-260, Math.min(260, event.movementX)) * 0.0032;
  look.pitch = Math.max(-1.10, Math.min(1.10, look.pitch - event.movementY * 0.0028));
});
canvas.addEventListener('contextmenu', event => event.preventDefault());

function updateHud() {
  for (const fighter of match.fighters) {
    controls.bars[fighter.id].style.width = fighter.hp + '%';
    controls.hp[fighter.id].textContent = Math.ceil(fighter.hp);
  }
  match.fighters[0].arms.forEach((arm, i) => { controls.reach[i].style.width = arm.extension * 100 + '%'; });
}

function updateMatch() {
  const input = readControls(keys, buttons, jumpQueued, look.yaw, look.pitch);
  jumpQueued = false;
  for (const report of match.step(input)) {
    view.burst(report);
    sound(report.type, report.strength);
    shake = Math.max(shake, report.strength * (report.defender === 0 ? 1 : 0.48));
    if (report.type === 'hit' && report.defender === 0) flash = Math.max(flash, 0.37 + report.strength * 0.42);
    const guard = report.type === 'guard' || report.blocked;
    callout.classList.toggle('small', guard);
    callout.textContent = guard ? 'GUARD' : report.launched ? 'BOP!' : 'HIT!';
    callUntil = match.time + 0.27;
  }
  if (match.winner !== null && resultAt === Infinity) {
    const loser = match.fighters[1 - match.winner];
    resultAt = match.time + (loser.phase === 'launch' ? 1.16 : 0.31);
  }
  if (match.time >= resultAt) show('result');
}

function render(now) {
  const dt = Math.min((now - (previousFrame || now)) / 1000, 0.057);
  previousFrame = now;
  if (screen === 'play') {
    timeBank += dt;
    while (timeBank >= STEP && screen === 'play') {
      updateMatch();
      timeBank -= STEP;
    }
    if (roundIntro > 0 && screen === 'play') {
      roundIntro -= dt;
      if (roundIntro > 0 && callUntil <= match.time) {
        callout.classList.remove('small');
        callout.textContent = 'BOP!';
      }
    }
    if (roundIntro <= 0 && callUntil <= match.time) callout.textContent = '';
    updateHud();
  }
  if (screen !== 'pause') {
    shake *= Math.exp(-dt * 11);
    flash *= Math.exp(-dt * 7);
    flashElement.style.opacity = String(screen === 'play' ? flash : 0);
  }
  const cameraBlend = view.render(match, screen, look, screen === 'pause' ? 0 : dt, shake);
  controls.reticle.hidden = screen !== 'play' || cameraBlend > 0.06 || match.winner !== null;
  requestAnimationFrame(render);
}

try {
  await preparePhysics();
  view = createView(canvas);
  newRound();
  for (let n = 0; n < 48; n++) match.step(readControls(keys, buttons, false, look.yaw, look.pitch), false);
  show('title');
  primary.disabled = false;
  requestAnimationFrame(render);
} catch (error) {
  console.error(error);
  primary.textContent = '起動できませんでした';
  status.textContent = 'WebGL 2 が使える PC ブラウザでページを開き直してください。';
}
