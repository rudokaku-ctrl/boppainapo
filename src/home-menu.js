import { paintHome } from './home-paint.js';

const TITLE = 'ボッパイナポー';
const LETTER_POSES = [
  [-6, 0.02, 1.04], [7, 0.10, 0.94], [-4, -0.04, 1.09], [3, 0.04, 1],
  [-5, -0.01, 1.02], [4, 0.035, 1.07], [-4, 0.06, 0.96], [9, -0.045, 1.09],
];
const TITLE_NOTES = [289, 321, 341, 385, 430, 459, 513, 593];
const LETTER_INTERVAL = 112;
const FIRST_LETTER_DELAY = 80;
const TITLE_HOLD = 410;

function setLetters(container, title) {
  const letters = [...title].map((letter, index) => {
    const [tilt, drop, size] = LETTER_POSES[index];
    const element = document.createElement('b');
    element.textContent = letter;
    element.style.setProperty('--tilt', tilt + 'deg');
    element.style.setProperty('--drop', drop + 'em');
    element.style.setProperty('--size', size);
    return element;
  });
  container.replaceChildren(...letters);
  return letters;
}

export function createHomeMenu(root, { reducedMotion, getAudio, onFinish, onChoose }) {
  const launch = root.querySelector('#launch-title');
  const home = root.querySelector('#home-content');
  const settings = root.querySelector('#home-settings');
  const soundButton = root.querySelector('#launch-sound');
  const modes = [...root.querySelectorAll('.home-mode')];
  const letters = setLetters(launch.querySelector('.pine-letters'), TITLE + '！');
  setLetters(home.querySelector('.pine-letters'), TITLE);
  paintHome(root.querySelector('#home-paint'));

  let selected = 0;
  let timer;
  let playing = false;

  function pop(frequency, amplitude, duration, unlock = false) {
    const audio = getAudio(unlock);
    if (!audio) return;
    function play() {
      if (audio.state !== 'running') return;
      const start = audio.currentTime;
      const oscillator = audio.createOscillator();
      const volume = audio.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.frequency.exponentialRampToValueAtTime(frequency * .46, start + duration);
      volume.gain.setValueAtTime(.001, start);
      volume.gain.exponentialRampToValueAtTime(amplitude, start + .006);
      volume.gain.exponentialRampToValueAtTime(.001, start + duration);
      oscillator.connect(volume).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + duration);
    }
    if (unlock && audio.state !== 'running') audio.resume().then(play).catch(() => {});
    else play();
  }

  function selectMode(index, sound = false) {
    if (selected !== index && sound && (navigator.userActivation?.hasBeenActive || getAudio(false)?.state === 'running')) {
      pop(470, .045, .075, true);
    }
    selected = index;
    for (const [i, button] of modes.entries()) {
      if (i === selected) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }

  function finish(skipped = false) {
    if (!playing) return;
    playing = false;
    clearTimeout(timer);
    if (skipped) pop(430, .073, .13, true);
    onFinish();
  }

  function start() {
    playing = true;
    const canAutoplay = navigator.getAutoplayPolicy?.('audiocontext') === 'allowed';
    if (canAutoplay) getAudio(true);
    soundButton.hidden = canAutoplay || !(window.AudioContext ?? window.webkitAudioContext);
    const interval = reducedMotion.matches ? 62 : LETTER_INTERVAL;
    let index = 0;
    function reveal() {
      letters[index].setAttribute('data-landed', '');
      pop(TITLE_NOTES[index], index === letters.length - 1 ? .105 : .065, .12);
      index++;
      timer = setTimeout(index === letters.length ? finish : reveal, index === letters.length ? TITLE_HOLD : interval);
    }
    timer = setTimeout(reveal, FIRST_LETTER_DELAY);
  }

  function show(visible) {
    root.hidden = !visible;
    if (!visible) return;
    root.dataset.phase = 'ready';
    launch.hidden = true;
    home.hidden = false;
    settings.open = false;
    selectMode(0);
  }

  soundButton.addEventListener('click', event => {
    event.stopPropagation();
    pop(384, .055, .11, true);
    soundButton.textContent = 'サウンドオン';
    soundButton.disabled = true;
  });
  launch.addEventListener('click', () => finish(true));
  for (const [index, button] of modes.entries()) {
    button.addEventListener('pointermove', event => {
      if (event.pointerType === 'mouse' && !button.disabled && index !== selected) selectMode(index, true);
    });
    button.addEventListener('focus', () => selectMode(index));
    button.addEventListener('click', () => {
      if (root.hidden || home.hidden || button.disabled) return;
      selectMode(index);
      pop(337, .11, .16, true);
      onChoose(button.id);
    });
  }
  document.addEventListener('keydown', event => {
    if (root.hidden || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (playing) {
      if (!event.repeat && event.code === 'Escape') {
        event.preventDefault();
        finish(true);
      }
      return;
    }
    if (home.hidden || modes[selected].disabled || (event.target instanceof Element
      && event.target.closest('input,select,summary,button') && !modes.includes(event.target))) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.code];
    if (step) {
      event.preventDefault();
      selectMode((selected + step + modes.length) % modes.length, true);
      modes[selected].focus({ preventScroll: true });
    } else if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) modes[selected].click();
    }
  });

  return {
    start, show,
    focus() { modes[selected].focus({ preventScroll: true }); },
    setReady(ready) { for (const mode of modes) mode.disabled = !ready; },
  };
}
